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
import { setupNotificationChannels, setupNotificationCategories, registerForPushNotificationsAsync, wakeDeviceScreen, stopNativeIncomingRingtone, consumePendingNativeCall, consumePendingNativeDecline } from '../services/notifications';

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
            router.replace('/(app)/dashboard');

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
                pathname: '/(app)/inbox',
                params: {
                  conversationId: data.conversationId,
                  tagId: data.tagId,
                },
              });
            } else {
              router.push('/(app)/inbox');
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
        router.replace('/(app)/dashboard');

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
        router.replace('/(app)/dashboard');
      }
    }
  }, [isAuthenticated, isLoading, user, segments, socket]);

  if (isBlocked) {
    if (showSupportForm) {
      return (
        <View style={{ flex: 1, backgroundColor: '#0f172a', padding: 20, paddingTop: 60 }}>
          <TouchableOpacity onPress={() => setShowSupportForm(false)} style={{ marginBottom: 24 }}>
            <Text style={{ color: '#94a3b8', fontSize: 16, fontWeight: 'bold' }}>← Back</Text>
          </TouchableOpacity>
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: 'white', marginBottom: 20 }}>Contact Support</Text>
          <Text style={{ color: '#94a3b8', marginBottom: 8, fontSize: 16 }}>Please describe why you think your account should be unblocked:</Text>
          <TextInput
            style={{ backgroundColor: 'white', borderRadius: 8, padding: 16, minHeight: 150, fontSize: 16, marginBottom: 24 }}
            multiline
            textAlignVertical="top"
            placeholder="Type your message here..."
            value={supportDescription}
            onChangeText={setSupportDescription}
          />
          <TouchableOpacity 
            style={{ backgroundColor: '#3b82f6', padding: 16, borderRadius: 8, alignItems: 'center' }}
            onPress={handleSupportSubmit}
            disabled={isSubmittingSupport}>
            {isSubmittingSupport ? <ActivityIndicator color="white" /> : <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 16 }}>Submit Ticket</Text>}
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <View style={{ flex: 1, backgroundColor: '#0f172a', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
        <View style={{ backgroundColor: '#ef4444', padding: 20, borderRadius: 50, marginBottom: 20 }}>
          <Text style={{ fontSize: 40 }}>🚫</Text>
        </View>
        <Text style={{ fontSize: 24, fontWeight: 'bold', color: 'white', marginBottom: 10 }}>Account Suspended</Text>
        <Text style={{ fontSize: 16, color: '#94a3b8', textAlign: 'center', marginBottom: 10 }}>
          Your account has been blocked by the administration. You can no longer access the app.
        </Text>
        <Text style={{ fontSize: 14, color: '#f87171', textAlign: 'center', marginBottom: 30, fontWeight: 'bold' }}>
          Let us know if you think we made a mistake.
        </Text>
        <TouchableOpacity 
          style={{ backgroundColor: '#3b82f6', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 8, marginBottom: 16, width: '100%', alignItems: 'center' }}
          onPress={() => setShowSupportForm(true)}>
          <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 16 }}>Contact Support</Text>
        </TouchableOpacity>
        <TouchableOpacity 
          style={{ backgroundColor: '#334155', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 8, width: '100%', alignItems: 'center' }}
          onPress={async () => {
             await logout();
             setIsBlocked(false);
             router.replace('/(auth)/login');
          }}>
          <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 16 }}>Return to Login</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0f172a' }}>
        <ActivityIndicator size="large" color="#6366f1" />
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        animationDuration: 280,
        gestureEnabled: true,
        gestureDirection: 'horizontal',
        fullScreenGestureEnabled: true,
      }}
    >
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      <Stack.Screen name="(app)" options={{ headerShown: false }} />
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

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <AuthProvider>
          <StatusBar style="light" />
          <RootLayoutNav />
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
