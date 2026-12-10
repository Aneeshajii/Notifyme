import React, { useState, useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { useRouter, useSegments } from 'expo-router';
import { ActivityIndicator, View, Text, DeviceEventEmitter, TouchableOpacity, TextInput, Alert, ScrollView, LogBox, Platform, AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import api from '../services/api';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { LaunchVideoSplash, hasLaunchAnimationFinished } from '../components/LaunchVideoSplash';
import { setupNotificationChannels, setupNotificationCategories, registerForPushNotificationsAsync, wakeDeviceScreen, stopNativeIncomingRingtone, consumePendingNativeCall, consumePendingNativeDecline } from '../services/notifications';

// Keep native #000000 splash screen visible until first video frame renders (or fallback triggers)
SplashScreen.preventAutoHideAsync().catch(() => {});
try {
  SplashScreen.setOptions({ duration: 250, fade: true });
} catch {}

LogBox.ignoreLogs([
  'PushNotificationIOS has been extracted',
  'InteractionManager has been deprecated',
  'Clipboard has been extracted',
  'SafeAreaView has been deprecated',
  'ProgressBarAndroid has been extracted',
]);

function RootLayoutNav() {
  const [isBlocked, setIsBlocked] = useState(false);
  const [showSupportForm, setShowSupportForm] = useState(false);
  const [supportDescription, setSupportDescription] = useState('');
  const [isSubmittingSupport, setIsSubmittingSupport] = useState(false);

  const handleSupportSubmit = async () => {
    if (!supportDescription.trim()) {
      Alert.alert('Error', 'Please provide a description of the issue');
      return;
    }
    setIsSubmittingSupport(true);
    try {
      await api.post('/tickets', {
        subject: 'Account Blocked Issue',
        description: supportDescription,
        priority: 'high'
      });
      Alert.alert('Success', 'Your support ticket has been submitted. We will review your account soon.', [
        { text: 'OK', onPress: () => { setShowSupportForm(false); setSupportDescription(''); } }
      ]);
    } catch (error) {
      Alert.alert('Error', 'Failed to submit ticket. Please try again.');
    } finally {
      setIsSubmittingSupport(false);
    }
  };
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('user-blocked', () => setIsBlocked(true));
    return () => sub.remove();
  }, []);

  const {
    isAuthenticated,
    isLoading,
    user,
    socket,
    incomingCall,
    setIncomingCall,
    callAccepted,
    setCallAccepted,
    callState,
    setCallState,
    logout,
  } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const pendingCallActionRef = React.useRef<{ payload: any; action: 'ANSWER' | 'RING' } | null>(null);

  useEffect(() => {
    setupNotificationChannels().catch(() => {});
    setupNotificationCategories().catch(() => {});
  }, []);

  useEffect(() => {
    if (isAuthenticated && user?.id) {
      registerForPushNotificationsAsync().catch(() => {});
    }
  }, [isAuthenticated, user?.id]);

  const handledResponsesRef = React.useRef<Set<string>>(new Set());
  const latestPushStateRef = React.useRef({ socket, callState, incomingCall, isLoading, isAuthenticated });
  latestPushStateRef.current = { socket, callState, incomingCall, isLoading, isAuthenticated };

  // Handle push notification responses (registered once so callState changes never re-trigger cold-boot responses)
  useEffect(() => {
    let isMounted = true;

    const processNotificationResponse = async (response: Notifications.NotificationResponse) => {
      try {
        const { socket: curSocket, isLoading: curLoading, isAuthenticated: curAuthed } = latestPushStateRef.current;
        const actionId = response.actionIdentifier;
        const data = (response.notification.request.content.data || {}) as Record<string, any>;
        const notifId = response.notification.request.identifier;

        Notifications.dismissNotificationAsync(notifId).catch(() => {});

        if (data.type === 'CALL') {
          wakeDeviceScreen();
          if (actionId === 'DECLINE') {
            api.post('/calls/reject', { callId: data.callId, callerId: data.callerId }).catch(() => {});
            if (curSocket) {
              curSocket.emit('reject-call', { callId: data.callId, callerId: data.callerId });
            }
            Notifications.dismissAllNotificationsAsync().catch(() => {});
            setIncomingCall(null);
            setCallAccepted(false);
            setCallState('idle');
            return;
          }

          const callPayload = {
            callId: data.callId,
            callerId: data.callerId,
            tagId: data.tagId,
            tagName: data.tagName,
            signal: data.signal,
            scannerId: data.scannerId,
          };

          if (curLoading || !curAuthed) {
            pendingCallActionRef.current = {
              payload: callPayload,
              action: actionId === 'ANSWER' ? 'ANSWER' : 'RING'
            };
          } else {
            setIncomingCall(callPayload);
            router.replace('/(app)/(tabs)/dashboard');

            if (actionId === 'ANSWER') {
              setCallAccepted(true);
              setCallState('connecting');
              api.post('/calls/answer', { callId: data.callId, callerId: data.callerId }).catch(() => {});
              if (curSocket) {
                curSocket.emit('call-answered', { callerId: data.callerId, callId: data.callId });
                curSocket.emit('rejoin-call', { callId: data.callId, role: 'recipient' });
              }
            } else {
              setCallAccepted(false);
              setCallState('ringing');
              if (curSocket) {
                curSocket.emit('rejoin-call', { callId: data.callId, role: 'recipient' });
              }
            }
          }
        } else if (data.type === 'MESSAGE') {
          if (curAuthed) {
            if (data.conversationId || data.tagId) {
              router.push({
                pathname: '/(app)/(tabs)/inbox',
                params: {
                  conversationId: data.conversationId,
                  tagId: data.tagId,
                },
              });
            } else {
              router.push('/(app)/(tabs)/inbox');
            }
          }
        }
      } catch (e) {
        console.warn('[Push] Error handling notification response:', e);
      }
    };

    // 1. Cold boot from notification tap (processed strictly once per notification ID)
    Notifications.getLastNotificationResponseAsync().then((response) => {
      if (!isMounted || !response) return;
      try {
        const id = response.notification?.request?.identifier;
        if (id && !handledResponsesRef.current.has(id)) {
          handledResponsesRef.current.add(id);
          processNotificationResponse(response);
        }
      } catch (err) {
        console.warn('[Push] Error processing cold boot notification:', err);
      }
    }).catch((err) => {
      console.warn('[Push] Error fetching last notification response:', err);
    });

    // 2. Notification tap or action button while app in background / foreground
    const responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
      if (!isMounted || !response) return;
      try {
        const id = response.notification?.request?.identifier;
        if (id && !handledResponsesRef.current.has(id)) {
          handledResponsesRef.current.add(id);
          processNotificationResponse(response);
        }
      } catch (err) {
        console.warn('[Push] Error processing received notification response:', err);
      }
    });

    // 3. Notification received while app is running
    const receivedSub = Notifications.addNotificationReceivedListener((notification) => {
      const { callState: curCallState, incomingCall: curIncoming } = latestPushStateRef.current;
      const data = (notification.request.content.data || {}) as Record<string, any>;
      if (data.type === 'CALL') {
        wakeDeviceScreen();
        if (curCallState === 'idle') {
          setIncomingCall({
            callId: data.callId,
            callerId: data.callerId,
            tagId: data.tagId,
            tagName: data.tagName,
            signal: data.signal,
            scannerId: data.scannerId,
          });
          setCallAccepted(false);
          setCallState('ringing');
        }
      } else if (data.type === 'CALL_ENDED' || data.type === 'CALL_CANCELLED') {
        stopNativeIncomingRingtone();
        Notifications.dismissAllNotificationsAsync().catch(() => {});
        if (curIncoming?.callId === data.callId || !data.callId) {
          setCallState('ended');
          setTimeout(() => {
            if (latestPushStateRef.current.callState === 'ended') {
              setIncomingCall(null);
              setCallAccepted(false);
              setCallState('idle');
            }
          }, 1200);
        }
      }
    });

    // 4. Native Android lock-screen full-screen incoming call bridge
    const handleNativeCallPayload = (raw: any) => {
      if (!isMounted || !raw) return;
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!parsed || typeof parsed !== 'object') return;
        const { socket: curSocket, isLoading: curLoading, isAuthenticated: curAuthed, callState: curCallState, incomingCall: curIncoming } = latestPushStateRef.current;
        const action = String(parsed.action || 'RING').toUpperCase();

        if (action === 'ENDED') {
          stopNativeIncomingRingtone();
          if (!parsed.callId || curIncoming?.callId === parsed.callId) {
            setCallState('ended');
            setTimeout(() => {
              if (latestPushStateRef.current.callState === 'ended') {
                setIncomingCall(null);
                setCallAccepted(false);
                setCallState('idle');
              }
            }, 1200);
          }
          return;
        }

        if (action === 'DECLINE') {
          stopNativeIncomingRingtone();
          api.post('/calls/reject', { callId: parsed.callId, callerId: parsed.callerId }).catch(() => {});
          if (curSocket) {
            curSocket.emit('reject-call', { callId: parsed.callId, callerId: parsed.callerId });
          }
          setIncomingCall(null);
          setCallAccepted(false);
          setCallState('idle');
          return;
        }

        if (!parsed.callId) return;
        const parsedExpiresAt = Number(parsed.expiresAt || 0);
        if (parsedExpiresAt > 0 && Date.now() > parsedExpiresAt) {
          stopNativeIncomingRingtone();
          return;
        }
        const callPayload = {
          callId: parsed.callId,
          callerId: parsed.callerId,
          tagId: parsed.tagId,
          tagName: parsed.tagName || 'Vehicle Tag',
          scannerId: parsed.scannerId,
          sessionRef: parsed.sessionRef,
          expiresAt: parsedExpiresAt || undefined,
        };

        if (action === 'ANSWER') {
          stopNativeIncomingRingtone();
        }
        DeviceEventEmitter.emit('urgent-native-call-launch');

        if (curLoading || !curAuthed) {
          pendingCallActionRef.current = {
            payload: callPayload,
            action: action === 'ANSWER' ? 'ANSWER' : 'RING'
          };
          return;
        }

        if (action === 'RING' && (curCallState === 'connecting' || curCallState === 'connected') && curIncoming?.callId === parsed.callId) {
          return;
        }

        setIncomingCall((prev: any) => ({ ...prev, ...callPayload }));
        if (action === 'ANSWER') {
          setCallAccepted(true);
          setCallState('connecting');
          api.post('/calls/answer', { callId: parsed.callId, callerId: parsed.callerId }).catch(() => {});
          if (curSocket) {
            curSocket.emit('call-answered', { callerId: parsed.callerId, callId: parsed.callId });
            curSocket.emit('rejoin-call', { callId: parsed.callId, role: 'recipient' });
          }
        } else {
          setCallAccepted(false);
          setCallState('ringing');
          if (curSocket) {
            curSocket.emit('rejoin-call', { callId: parsed.callId, role: 'recipient' });
          }
        }
      } catch (err) {
        console.warn('[NativeCallBridge] Error handling native call event:', err);
      }
    };

    const syncQueuedNativeDecline = () => {
      consumePendingNativeDecline().then((declined) => {
        if (declined?.callId || declined?.callerId) {
          api.post('/calls/reject', { callId: declined.callId, callerId: declined.callerId }).catch(() => {});
        }
      }).catch(() => {});
    };

    const nativeCallSub = DeviceEventEmitter.addListener('native-incoming-call', handleNativeCallPayload);
    consumePendingNativeCall().then((pending) => {
      if (pending) handleNativeCallPayload(pending);
    }).catch(() => {});
    syncQueuedNativeDecline();

    const appStateNativeSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        consumePendingNativeCall().then((pending) => {
          if (pending) handleNativeCallPayload(pending);
        }).catch(() => {});
        syncQueuedNativeDecline();
      }
    });

    return () => {
      isMounted = false;
      responseSub.remove();
      receivedSub.remove();
      nativeCallSub.remove();
      appStateNativeSub.remove();
    };
  }, []);

  useEffect(() => {
    if (isLoading) return;
    const inAuthGroup = segments[0] === '(auth)';
    const inAppGroup = segments[0] === '(app)';
    const secondSegment = (segments as string[])[1];

    if (!isAuthenticated && !inAuthGroup) {
      router.replace('/(auth)/login');
    } else if (isAuthenticated) {
      // If user launched or answered call while app was closed / cold booting, process it immediately
      if (pendingCallActionRef.current) {
        const { payload, action } = pendingCallActionRef.current;
        pendingCallActionRef.current = null;
        setIncomingCall(payload);
        router.replace('/(app)/(tabs)/dashboard');

        if (action === 'ANSWER') {
          setCallAccepted(true);
          setCallState('connecting');
          api.post('/calls/answer', { callId: payload.callId, callerId: payload.callerId }).catch(() => {});
          if (socket) {
            socket.emit('call-answered', { callerId: payload.callerId, callId: payload.callId });
            socket.emit('rejoin-call', { callId: payload.callId, role: 'recipient' });
          }
        } else {
          setCallAccepted(false);
          setCallState('ringing');
          if (socket) {
            socket.emit('rejoin-call', { callId: payload.callId, role: 'recipient' });
          }
        }
        return;
      }

      const needsOnboarding = user && (!user.tags || user.tags.length === 0);
      if (needsOnboarding && secondSegment !== 'onboarding') {
        router.replace('/(auth)/onboarding');
      } else if (!needsOnboarding && !inAppGroup) {
        router.replace('/(app)/(tabs)/dashboard');
      }
    }
  }, [isAuthenticated, isLoading, user, segments, socket]);

  if (isBlocked) {
    if (showSupportForm) {
      return (
        <View style={{ flex: 1, backgroundColor: '#0B0B0E', padding: 20, paddingTop: 60 }}>
          <TouchableOpacity onPress={() => setShowSupportForm(false)} style={{ marginBottom: 24 }}>
            <Text style={{ color: '#F6D365', fontSize: 16, fontWeight: '600' }}>← Back</Text>
          </TouchableOpacity>
          <Text style={{ fontFamily: Platform.select({ ios: 'Georgia', android: 'serif' }), fontSize: 26, fontWeight: '700', color: '#F8FAFC', marginBottom: 16 }}>Contact Support</Text>
          <Text style={{ color: '#9CA3AF', marginBottom: 12, fontSize: 15 }}>Please describe why you think your account should be unblocked:</Text>
          <TextInput
            style={{ backgroundColor: '#141418', color: '#F8FAFC', borderWidth: 1, borderColor: 'rgba(246, 211, 101, 0.22)', borderRadius: 14, padding: 16, minHeight: 150, fontSize: 15, marginBottom: 24 }}
            multiline
            textAlignVertical="top"
            placeholder="Type your message here..."
            placeholderTextColor="#6B7280"
            value={supportDescription}
            onChangeText={setSupportDescription}
          />
          <TouchableOpacity
            style={{ backgroundColor: '#F6D365', padding: 16, borderRadius: 14, alignItems: 'center' }}
            onPress={handleSupportSubmit}
            disabled={isSubmittingSupport}>
            {isSubmittingSupport ? <ActivityIndicator color="#0B0B0E" /> : <Text style={{ color: '#0B0B0E', fontWeight: '700', fontSize: 16 }}>Submit Ticket</Text>}
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <View style={{ flex: 1, backgroundColor: '#0B0B0E', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <View style={{ backgroundColor: 'rgba(239, 68, 68, 0.14)', borderWidth: 1, borderColor: 'rgba(239, 68, 68, 0.35)', padding: 22, borderRadius: 50, marginBottom: 20 }}>
          <Text style={{ fontSize: 36 }}>🚫</Text>
        </View>
        <Text style={{ fontFamily: Platform.select({ ios: 'Georgia', android: 'serif' }), fontSize: 24, fontWeight: '700', color: '#F8FAFC', marginBottom: 10 }}>Account Suspended</Text>
        <Text style={{ fontSize: 15, color: '#9CA3AF', textAlign: 'center', marginBottom: 10, lineHeight: 22 }}>
          Your account has been blocked by the administration. You can no longer access the app.
        </Text>
        <Text style={{ fontSize: 14, color: '#F87171', textAlign: 'center', marginBottom: 30, fontWeight: '600' }}>
          Let us know if you think we made a mistake.
        </Text>
        <TouchableOpacity
          style={{ backgroundColor: '#F6D365', paddingHorizontal: 24, paddingVertical: 14, borderRadius: 14, marginBottom: 12, width: '100%', alignItems: 'center' }}
          onPress={() => setShowSupportForm(true)}>
          <Text style={{ color: '#0B0B0E', fontWeight: '700', fontSize: 16 }}>Contact Support</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={{ backgroundColor: '#141418', borderWidth: 1, borderColor: 'rgba(246, 211, 101, 0.22)', paddingHorizontal: 24, paddingVertical: 14, borderRadius: 14, width: '100%', alignItems: 'center' }}
          onPress={async () => {
             await logout();
             setIsBlocked(false);
             router.replace('/(auth)/login');
          }}>
          <Text style={{ color: '#F8FAFC', fontWeight: '600', fontSize: 16 }}>Return to Login</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0B0B0E' }}>
        {hasLaunchAnimationFinished() && <ActivityIndicator size="large" color="#F6D365" />}
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: '#0B0B0E' },
        animation: 'fade',
        animationDuration: 150,
        gestureEnabled: false,
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false, animation: 'none' }} />
      <Stack.Screen
        name="(auth)"
        options={{
          headerShown: false,
          animation: 'fade',
          animationTypeForReplace: 'pop',
        }}
      />
      <Stack.Screen
        name="(app)"
        options={{
          headerShown: false,
          animation: 'fade',
          animationTypeForReplace: 'push',
        }}
      />
    </Stack>
  );
}

export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <View style={{ flex: 1, backgroundColor: '#05070a', justifyContent: 'center', alignItems: 'center', padding: 24 }}>
      <Text style={{ color: '#ef4444', fontSize: 18, fontWeight: 'bold', marginBottom: 8 }}>An error occurred</Text>
      <Text style={{ color: '#f87171', fontSize: 14, textAlign: 'center', marginBottom: 12, fontWeight: '600' }}>
        {error?.name ? `${error.name}: ` : ''}{error?.message || 'Unexpected application error'}
      </Text>
      {Boolean(error?.stack) && (
        <ScrollView style={{ maxHeight: 200, width: '100%', backgroundColor: '#1e293b', padding: 12, borderRadius: 8, marginBottom: 16 }}>
          <Text selectable style={{ color: '#94a3b8', fontSize: 11, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' }}>
            {error.stack}
          </Text>
        </ScrollView>
      )}
      <TouchableOpacity
        onPress={retry}
        style={{ backgroundColor: '#4f46e5', paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12 }}
      >
        <Text style={{ color: '#ffffff', fontWeight: 'bold' }}>Try Again</Text>
      </TouchableOpacity>
    </View>
  );
}

function RootLayoutContent() {
  const { callState, incomingCall, callAccepted } = useAuth();
  const [showLaunchSplash, setShowLaunchSplash] = useState(() => !hasLaunchAnimationFinished());
  const [urgentNativeCall, setUrgentNativeCall] = useState(false);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('urgent-native-call-launch', () => {
      setUrgentNativeCall(true);
    });
    return () => sub.remove();
  }, []);

  const hasUrgentIncomingCall =
    urgentNativeCall || callState !== 'idle' || Boolean(incomingCall) || callAccepted;

  return (
    <>
      <StatusBar style="light" />
      <RootLayoutNav />
      {showLaunchSplash && (
        <LaunchVideoSplash
          forceSkip={hasUrgentIncomingCall}
          onFinish={() => setShowLaunchSplash(false)}
        />
      )}
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000000' }}>
      <SafeAreaProvider style={{ flex: 1, backgroundColor: '#000000' }}>
        <AuthProvider>
          <RootLayoutContent />
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
