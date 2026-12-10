import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Stack } from 'expo-router';
import { View, Text, StyleSheet, TouchableOpacity, Modal, ScrollView, Image, Linking, Vibration, Platform, AppState, DeviceEventEmitter } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../../services/api';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { ApplePressable } from '../../components/AppleMotion';
import { WebRTCAudioEngine, WebRTCAudioEngineRef } from '../../components/WebRTCAudioEngine';
import { CallScreenModal } from '../../components/CallScreenModal';
import { CallReliabilityModal } from '../../components/CallReliabilityModal';
import { MobileDeliveryAddressModal } from '../../components/MobileDeliveryAddressModal';
import { AIAssistantModal } from '../../components/AIAssistantModal';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { THEME } from '../../constants/theme';
import { hasLaunchAnimationFinished } from '../../components/LaunchVideoSplash';
import {
  startNativeIncomingRingtone,
  stopNativeIncomingRingtone,
  getAndroidCallReliabilityStatus,
} from '../../services/notifications';

export default function AppLayout() {
  const insets = useSafeAreaInsets();

  const {
    user,
    incomingCall,
    setIncomingCall,
    callAccepted,
    setCallAccepted,
    callState,
    setCallState,
    acceptCall,
    rejectCall,
    endCall,
    socket,
    refreshUserData
  } = useAuth();

  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [callDuration, setCallDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(false);
  const [isAIOpen, setIsAIOpen] = useState(false);
  const [showCallReliabilityModal, setShowCallReliabilityModal] = useState(false);
  const [isSplashDone, setIsSplashDone] = useState(() => hasLaunchAnimationFinished());

  useEffect(() => {
    if (isSplashDone) return;
    const sub = DeviceEventEmitter.addListener('launch-splash-finished', () => {
      setIsSplashDone(true);
    });
    return () => sub.remove();
  }, [isSplashDone]);
  const audioEngineRef = useRef<WebRTCAudioEngineRef>(null);
  const incomingCallRef = useRef<any>(null);
  const socketRef = useRef<any>(null);
  const callStartedRef = useRef(false);
  const callOfferFetchingRef = useRef<string | null>(null);
  const ringtonePlayerRef = useRef<any>(null);
  const iceServersLoadedAtRef = useRef<number>(0);
  const iceServersPromiseRef = useRef<Promise<void> | null>(null);
  const callStateRef = useRef(callState);
  callStateRef.current = callState;
  const endCallRef = useRef(endCall);
  endCallRef.current = endCall;

  // Refresh Cloudflare TURN credentials if older than 45 min (server TTL is 60 min)
  const ICE_REFRESH_TTL_MS = 45 * 60 * 1000;

  const ensureIceServersLoaded = useCallback(() => {
    if (iceServersLoadedAtRef.current && Date.now() - iceServersLoadedAtRef.current < ICE_REFRESH_TTL_MS) {
      return Promise.resolve();
    }
    if (!iceServersPromiseRef.current) {
      iceServersPromiseRef.current = api.get('/calls/ice-servers').then((res) => {
        if (Array.isArray(res.data?.iceServers) && res.data.iceServers.length > 0) {
          audioEngineRef.current?.setIceServers(res.data.iceServers);
          iceServersLoadedAtRef.current = Date.now();
        }
      }).catch(() => {}).finally(() => {
        iceServersPromiseRef.current = null;
      });
    }
    return iceServersPromiseRef.current;
  }, []);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('open-ai-assistant', () => setIsAIOpen(true));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
    if (incomingCall?.callId && !callAccepted) {
      ensureIceServersLoaded();
    }
  }, [incomingCall, callAccepted, ensureIceServersLoaded]);

  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);

  // Call duration timer when connected
  useEffect(() => {
    let timer: any = null;
    if (callState === 'connected') {
      timer = setInterval(() => setCallDuration(prev => prev + 1), 1000);
    } else if (callState === 'idle' || callState === 'ended' || callState === 'failed') {
      setCallDuration(0);
      setIsMuted(false);
      setIsSpeakerOn(false);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [callState]);

  // Once user accepts call, recover offer SDP if omitted from large push payload, sync candidates, and connect audio engine
  useEffect(() => {
    if (callState === 'connecting' && incomingCall) {
      if (!incomingCall.signal && incomingCall.callId) {
        if (callOfferFetchingRef.current !== incomingCall.callId) {
          callOfferFetchingRef.current = incomingCall.callId;
          api.get(`/calls/session/${incomingCall.callId}`).then((res) => {
            const data = res.data;
            if (data && !data.active) {
              setCallState('ended');
              setTimeout(() => {
                setIncomingCall(null);
                setCallAccepted(false);
                setCallState('idle');
              }, 1200);
              return;
            }
            if (data?.active && data?.signal) {
              setIncomingCall((prev: any) => prev ? {
                ...prev,
                signal: data.signal,
                callerId: data.callerId || prev.callerId,
                callerCandidates: data.callerCandidates || prev.callerCandidates
              } : prev);
              if (Array.isArray(data.callerCandidates)) {
                data.callerCandidates.forEach((cand: any) => {
                  audioEngineRef.current?.addIceCandidate(cand);
                });
              }
            }
          }).catch((err) => {
            console.warn('[VoIP RN] Error fetching call session, resetting fetch ref to retry:', err?.message || err);
            callOfferFetchingRef.current = null;
          });
        }
        return;
      }

      if (incomingCall.signal && !callStartedRef.current) {
        callStartedRef.current = true;
        stopNativeIncomingRingtone();
        try { Vibration.cancel(); } catch {}
        if (ringtonePlayerRef.current) {
          try {
            if (typeof ringtonePlayerRef.current.pause === 'function') ringtonePlayerRef.current.pause();
            if (typeof ringtonePlayerRef.current.remove === 'function') ringtonePlayerRef.current.remove();
          } catch (e) {}
          ringtonePlayerRef.current = null;
        }
        audioEngineRef.current?.unlockAudio();
        setIsSpeakerOn(false);

        const activeCall = incomingCallRef.current || incomingCall;
        const activeSocket = socketRef.current;
        if (activeCall?.callerId && activeSocket?.connected) {
          console.log('[VoIP RN] Emitting call-answered to callerId:', activeCall.callerId);
          activeSocket.emit('call-answered', {
            callerId: activeCall.callerId,
            callId: activeCall.callId
          });
        }

        // Ensure TURN/ICE servers finished loading before creating RTCPeerConnection (capped at 700ms)
        const signalToStart = incomingCall.signal;
        Promise.race([
          ensureIceServersLoaded(),
          new Promise<void>((r) => setTimeout(r, 700))
        ]).finally(() => {
          if (!callStartedRef.current) return;
          console.log('Initiating audio engine connection for callerId:', activeCall?.callerId);
          audioEngineRef.current?.startCall(signalToStart);
          if (Array.isArray(activeCall?.callerCandidates)) {
            activeCall.callerCandidates.forEach((cand: any) => {
              audioEngineRef.current?.addIceCandidate(cand);
            });
          }
        });

        if (activeCall?.callerId || activeCall?.callId) {
          api.post('/calls/answer', {
            callerId: activeCall?.callerId,
            callId: activeCall?.callId
          }).then((res) => {
            const cands = res?.data?.callerCandidates;
            if (Array.isArray(cands)) {
              cands.forEach((cand: any) => audioEngineRef.current?.addIceCandidate(cand));
            }
          }).catch(() => {});
        }
      }
    } else if (callState === 'idle' || callState === 'ended' || callState === 'failed') {
      const wasActive = callStartedRef.current;
      callStartedRef.current = false;
      callOfferFetchingRef.current = null;
      stopNativeIncomingRingtone();
      if (wasActive || callState === 'ended' || callState === 'failed') {
        audioEngineRef.current?.endCall();
      }
      try { Vibration.cancel(); } catch {}
      if (ringtonePlayerRef.current) {
        try {
          if (typeof ringtonePlayerRef.current.pause === 'function') ringtonePlayerRef.current.pause();
          if (typeof ringtonePlayerRef.current.remove === 'function') ringtonePlayerRef.current.remove();
        } catch {}
        ringtonePlayerRef.current = null;
      }
    }
  }, [incomingCall?.signal, incomingCall?.callId, callState]);

  // Socket listener for remote ICE candidates, ICE-restart renegotiation, and reconnect recovery
  useEffect(() => {
    if (!socket) return;
    const onCandidate = (data: any) => {
      if (data?.candidate && audioEngineRef.current) {
        audioEngineRef.current.addIceCandidate(data.candidate);
      }
    };
    const onRenegotiate = (data: any) => {
      const sig = data?.signalData || data?.signal;
      if (sig && audioEngineRef.current) {
        audioEngineRef.current.handleRenegotiateOffer(sig);
      }
    };
    const onSocketReconnect = () => {
      const activeCall = incomingCallRef.current;
      if (activeCall?.callId) {
        socket.emit('rejoin-call', { callId: activeCall.callId, role: 'recipient' });
      }
    };
    socket.on('ice-candidate', onCandidate);
    socket.on('call-renegotiate', onRenegotiate);
    socket.on('connect', onSocketReconnect);
    return () => {
      socket.off('ice-candidate', onCandidate);
      socket.off('call-renegotiate', onRenegotiate);
      socket.off('connect', onSocketReconnect);
    };
  }, [socket]);

  const handleAcceptCall = useCallback(async () => {
    console.log('[VoIP RN] User answered call, setting callState to connecting');
    stopNativeIncomingRingtone();
    try { Vibration.cancel(); } catch {}
    if (ringtonePlayerRef.current) {
      try {
        if (typeof ringtonePlayerRef.current.pause === 'function') ringtonePlayerRef.current.pause();
        if (typeof ringtonePlayerRef.current.remove === 'function') ringtonePlayerRef.current.remove();
      } catch {}
      ringtonePlayerRef.current = null;
    }
    acceptCall();
  }, [acceptCall]);

  const handleAnswerCreated = useCallback((answerSignal: any) => {
    const activeCall = incomingCallRef.current;
    const activeSocket = socketRef.current;
    console.log('[VoIP RN] Answer SDP created by engine. Sending to callerId:', activeCall?.callerId);
    if (activeCall?.callerId && activeSocket?.connected) {
      activeSocket.emit('answer-call', {
        callerId: activeCall.callerId,
        callId: activeCall.callId,
        signalData: answerSignal
      });
    }
    if (activeCall?.callerId || activeCall?.callId) {
      api.post('/calls/answer-sdp', {
        callerId: activeCall?.callerId,
        callId: activeCall?.callId,
        signalData: answerSignal
      }).then((res) => {
        const cands = res?.data?.callerCandidates;
        if (Array.isArray(cands)) {
          cands.forEach((cand: any) => audioEngineRef.current?.addIceCandidate(cand));
        }
      }).catch((err) => {
        console.warn('[VoIP RN] REST answer-sdp fallback error:', err?.message || err);
      });
    }
    setCallAccepted(true);
  }, [setCallAccepted]);

  const handleRenegotiateAnswer = useCallback((answerSignal: any) => {
    const activeCall = incomingCallRef.current;
    const activeSocket = socketRef.current;
    if (!answerSignal || !activeSocket?.connected) return;
    if (activeCall?.callerId || activeCall?.callId) {
      activeSocket.emit('answer-renegotiate', {
        callerId: activeCall?.callerId,
        callId: activeCall?.callId,
        signalData: answerSignal
      });
    }
  }, []);

  const handleIceCandidate = useCallback((candidate: any) => {
    const activeCall = incomingCallRef.current;
    const activeSocket = socketRef.current;
    if (!candidate || (!activeCall?.callerId && !activeCall?.callId)) return;
    if (activeSocket?.connected) {
      activeSocket.emit('ice-candidate', {
        to: activeCall.callerId,
        callId: activeCall.callId,
        role: 'recipient',
        candidate
      });
    }
    // Mirror via REST while connecting (guards against stale/half-open sockets right after lock-screen wakeup)
    if (!activeSocket?.connected || callStateRef.current !== 'connected') {
      api.post('/calls/ice-candidate', {
        to: activeCall.callerId,
        callId: activeCall.callId,
        role: 'recipient',
        candidate
      }).catch(() => {});
    }
  }, []);

  const handleCallConnected = useCallback(() => {
    console.log('WebRTC audio connected successfully!');
    setCallAccepted(true);
    setCallState('connected');
  }, [setCallAccepted, setCallState]);

  const handleAudioEngineError = useCallback((err: string) => {
    console.warn('WebRTC Audio Engine error:', err);
  }, []);

  const handleEndCall = useCallback(() => {
    audioEngineRef.current?.endCall();
    endCallRef.current();
  }, []);

  const handleConnectionStateChange = useCallback((state: string) => {
    console.log('WebRTC connection state change:', state);
    if (state === 'connected') {
      setCallState('connected');
      setCallAccepted(true);
    } else if (state === 'disconnected' || state === 'reconnecting') {
      console.log('[VoIP RN] WebRTC transient disconnect, retaining call screen');
      setCallState('reconnecting');
    } else if (state === 'failed') {
      console.log('[VoIP RN] WebRTC connection failed');
      setCallState('failed');
      setTimeout(() => {
        handleEndCall();
      }, 1500);
    }
  }, [setCallState, setCallAccepted, handleEndCall]);

  const handleToggleMute = useCallback(() => {
    setIsMuted(prev => {
      const next = !prev;
      audioEngineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleToggleSpeaker = useCallback(() => {
    setIsSpeakerOn(prev => {
      const next = !prev;
      audioEngineRef.current?.setSpeaker(next);
      return next;
    });
  }, []);

  const handleDeclineCall = useCallback(() => {
    stopNativeIncomingRingtone();
    audioEngineRef.current?.endCall();
    rejectCall();
  }, [rejectCall]);

  const formatDuration = useCallback((secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }, []);

  // Ringtone & Vibration for incoming calls
  useEffect(() => {
    let soundObj: any = null;
    let isCancelled = false;
    let autoMissTimer: any = null;

    if (incomingCall && !callAccepted && (callState === 'idle' || callState === 'ringing')) {
      autoMissTimer = setTimeout(() => {
        console.log('[VoIP RN] Ringing timeout reached without answer, clearing incoming call');
        stopNativeIncomingRingtone();
        setCallState('ended');
        setTimeout(() => {
          setIncomingCall(null);
          setCallAccepted(false);
          setCallState('idle');
        }, 1200);
      }, 50000);

      // Pre-warm the microphone hardware capture so when user answers, mic is already live
      audioEngineRef.current?.preWarmMic();

      // Phase 3: On Android, native IncomingCallRingtoneManager is the SINGLE ringtone + vibration source of truth
      // (deduplicated by activeRingingCallId — never run a competing JS expo-audio ringtone on Android)
      if (Platform.OS === 'android') {
        startNativeIncomingRingtone(incomingCall.callId || '');
      } else {
        try {
          Vibration.vibrate([500, 1000, 500, 1000], true);
        } catch {}

        (async () => {
          try {
            const { createAudioPlayer, AudioModule } = await import('expo-audio');
            if (isCancelled) return;
            if (AudioModule?.setAudioModeAsync) {
              await AudioModule.setAudioModeAsync({
                playsInSilentMode: true,
                interruptionMode: 'duckOthers',
                allowsRecording: false,
              }).catch(() => {});
            }
            if (isCancelled) return;
            const localRingtone = require('../../assets/ringtone.wav');
            const player = createAudioPlayer(localRingtone);
            if (isCancelled) {
              try { player.remove(); } catch {}
              return;
            }
            player.loop = true;
            player.play();
            soundObj = player;
            ringtonePlayerRef.current = player;
          } catch (e) {
            console.log('Audio ringtone playback skipped:', e);
          }
        })();
      }
    }

    return () => {
      isCancelled = true;
      if (autoMissTimer) clearTimeout(autoMissTimer);
      try {
        Vibration.cancel();
      } catch {}
      const activePlayer = soundObj || ringtonePlayerRef.current;
      if (activePlayer) {
        try {
          if (typeof activePlayer.pause === 'function') activePlayer.pause();
          if (typeof activePlayer.remove === 'function') activePlayer.remove();
          else if (typeof activePlayer.stopAsync === 'function') activePlayer.stopAsync().catch(() => {}).then(() => activePlayer.unloadAsync().catch(() => {}));
        } catch {}
      }
      ringtonePlayerRef.current = null;
    };
  }, [incomingCall?.callId, Boolean(incomingCall), callAccepted, callState]);

  useEffect(() => {
    fetchAnnouncements();
    ensureIceServersLoaded();

    if (Platform.OS === 'android') {
      // Phase 3: Walk user calmly one-by-one through missing lock-screen call permissions (mic, alerts, FSI, battery, OEM autostart)
      AsyncStorage.getItem('getnotifye_call_reliability_snooze_until_v1').then(async (snoozeUntilRaw) => {
        const snoozeUntil = Number(snoozeUntilRaw || 0);
        const status = await getAndroidCallReliabilityStatus();
        const needsFsi = status.apiLevel >= 34 && !status.fullScreenIntentGranted;
        const needsAutostart = status.needsOemAutostart && !status.oemAutostartConfirmed;
        const hasMissingCritical =
          !status.microphoneGranted ||
          !status.notificationsGranted ||
          needsFsi ||
          !status.batteryOptimizationIgnored ||
          needsAutostart;
        if (!hasMissingCritical) return;
        if (snoozeUntil && Date.now() < snoozeUntil) return;
        setShowCallReliabilityModal(true);
      }).catch(() => {});
    }

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        fetchAnnouncements();
      }
    });

    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!socket) return;
    const handleUpdate = () => {
      fetchAnnouncements();
    };
    socket.on('announcement-published', handleUpdate);
    socket.on('announcement-updated', handleUpdate);
    socket.on('announcement-deleted', handleUpdate);
    return () => {
      socket.off('announcement-published', handleUpdate);
      socket.off('announcement-updated', handleUpdate);
      socket.off('announcement-deleted', handleUpdate);
    };
  }, [socket]);

  const fetchAnnouncements = useCallback(async () => {
    try {
      const res = await api.get('/announcements/active');
      setAnnouncements(Array.isArray(res.data) ? res.data.filter((a: any) => !a.dismissed) : []);
    } catch (err) {
      console.log('Failed to fetch announcements:', err);
    }
  }, []);

  const handleDismiss = useCallback((id: string) => {
    api.post(`/announcements/${id}/dismiss`).catch(() => {});
    setAnnouncements(prev => prev.filter(a => a.id !== id));
  }, []);

  return (

    <>
    {user && user.emailVerified === false && (
      <View style={{ backgroundColor: '#1B160A', padding: 12, paddingTop: Math.max(insets.top + 8, 44), borderBottomWidth: 1, borderBottomColor: THEME.goldBorderStrong, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: 10 }}>
          <Ionicons name="warning" size={18} color={THEME.gold} />
          <Text style={{ color: THEME.textPrimary, marginLeft: 8, fontSize: 13, fontWeight: '500', flexShrink: 1 }}>
            Please verify your email to unlock all features.
          </Text>
        </View>
        <TouchableOpacity
          style={{ backgroundColor: THEME.goldDark, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 }}
          onPress={() => {
            api.post('/auth/resend-verification', {})
              .then(() => alert('Verification email sent! Check your inbox.'))
              .catch(err => alert(err?.response?.data?.message || 'Failed to resend.'));
          }}
        >
          <Text style={{ color: THEME.inkOnGold, fontWeight: '700', fontSize: 12 }}>Resend</Text>
        </TouchableOpacity>
      </View>
    )}
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: THEME.bg },
        animation: Platform.OS === 'ios' ? 'default' : 'ios_from_right',
        animationDuration: Platform.OS === 'ios' ? 230 : undefined,
        gestureEnabled: true,
        gestureDirection: 'horizontal',
        fullScreenGestureEnabled: Platform.OS === 'ios',
        freezeOnBlur: false,
      }}
    >
      <Stack.Screen
        name="(tabs)"
        options={{
          headerShown: false,
          gestureEnabled: false,
          fullScreenGestureEnabled: false,
        }}
      />
      <Stack.Screen name="subscriptions" />
      <Stack.Screen name="privacy" />
      <Stack.Screen name="about" />
      <Stack.Screen name="support" />
      <Stack.Screen name="create-ticket" />
      <Stack.Screen name="contact" />
      <Stack.Screen name="legal" />
    </Stack>

    {isSplashDone && announcements.length > 0 && (() => {
      const announcement = announcements[0];
      return (
        <Modal key={announcement.id} visible={true} animationType="fade" transparent={true}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.8)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
            <View style={{ backgroundColor: THEME.surface, borderWidth: 1, borderColor: THEME.goldBorder, width: '100%', borderRadius: 28, ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}), padding: 24, maxHeight: '80%', shadowColor: '#000', shadowOffset: { width: 0, height: 16 }, shadowOpacity: 0.45, shadowRadius: 32 }}>
              {!!announcement.imageUrl && (
                <Image source={{ uri: announcement.imageUrl.startsWith('/') ? api.defaults.baseURL?.replace('/api', '') + announcement.imageUrl : announcement.imageUrl }} style={{ width: '100%', height: 200, borderRadius: 18, marginBottom: 16 }} resizeMode="cover" />
              )}
              <ScrollView>
                <Text style={{ fontFamily: THEME.serifFont, fontSize: 24, fontWeight: '700', marginBottom: 12, color: THEME.textPrimary, letterSpacing: -0.3 }}>{announcement.title}</Text>
                <Text style={{ fontSize: 15, color: THEME.textSecondary, lineHeight: 23, marginBottom: 24 }}>{announcement.description}</Text>
              </ScrollView>
              {!!announcement.actionUrl && /^https?:\/\//i.test(announcement.actionUrl) && !!announcement.actionButtonText && (
                <ApplePressable onPress={() => Linking.openURL(announcement.actionUrl).catch(() => {})} style={{ backgroundColor: THEME.gold, padding: 16, borderRadius: 14, alignItems: 'center', marginBottom: 12 }}>
                  <Text style={{ color: THEME.inkOnGold, fontWeight: '700', fontSize: 16 }}>{announcement.actionButtonText}</Text>
                </ApplePressable>
              )}
              <ApplePressable onPress={() => handleDismiss(announcement.id)} style={{ padding: 16, alignItems: 'center', backgroundColor: THEME.surfaceElevated, borderWidth: 1, borderColor: THEME.borderSubtle, borderRadius: 14 }}>
                <Text style={{ color: THEME.textSecondary, fontWeight: '700', fontSize: 15 }}>I Understand</Text>
              </ApplePressable>
            </View>
          </View>
        </Modal>
      );
    })()}

    {/* Android Call Reliability Onboarding Modal (deferred cleanly until launch intro completes) */}
    <CallReliabilityModal
      visible={isSplashDone && showCallReliabilityModal}
      onClose={() => {
        setShowCallReliabilityModal(false);
        AsyncStorage.setItem(
          'getnotifye_call_reliability_snooze_until_v1',
          String(Date.now() + 12 * 60 * 60 * 1000)
        ).catch(() => {});
      }}
    />

    {/* WebRTC Audio Engine (hidden background WebView communicating bidirectional audio) */}
    <WebRTCAudioEngine
      ref={audioEngineRef}
      onAnswerCreated={handleAnswerCreated}
      onRenegotiateAnswer={handleRenegotiateAnswer}
      onIceCandidate={handleIceCandidate}
      onCallConnected={handleCallConnected}
      onConnectionStateChange={handleConnectionStateChange}
      onError={handleAudioEngineError}
    />

    {/* Native iPhone-style Incoming & Active Call Screen Modal */}
    <CallScreenModal
      visible={callState !== 'idle' || !!incomingCall || callAccepted}
      state={callState === 'idle' ? 'ringing' : callState}
      callerName={incomingCall?.callerName || incomingCall?.scannedByName || 'Anonymous Caller'}
      tagName={incomingCall?.tagName}
      callDuration={callDuration}
      isMuted={isMuted}
      isSpeakerOn={isSpeakerOn}
      onAccept={handleAcceptCall}
      onDecline={handleDeclineCall}
      onEndCall={handleEndCall}
      onToggleMute={handleToggleMute}
      onToggleSpeaker={handleToggleSpeaker}
    />

    {/* Mandatory Delivery Address Collection for Physical QR Subscriptions */}
    <MobileDeliveryAddressModal
      visible={isSplashDone && Boolean(user?.requiresDeliveryAddress)}
      onSuccess={() => {
        refreshUserData();
      }}
    />

    {/* GetNotifye AI Assistant Modal */}
    <AIAssistantModal visible={isAIOpen} onClose={() => setIsAIOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  callModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  callModalCard: {
    backgroundColor: '#ffffff',
    borderRadius: 32,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    padding: 28,
    alignItems: 'center',
    width: '100%',
    maxWidth: 360,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.14,
    shadowRadius: 36,
    elevation: 24,
  },
  callIconContainer: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#d1fae5',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  callTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0f172a',
    textAlign: 'center',
    marginBottom: 8,
  },
  callSubtitle: {
    fontSize: 14,
    color: '#64748b',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  callTimerText: {
    fontSize: 32,
    fontWeight: '800',
    color: '#4f46e5',
    marginBottom: 8,
  },
  callActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    gap: 16,
  },
  callBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 18,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  acceptBtn: {
    backgroundColor: '#10b981',
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
  },
  declineBtn: {
    backgroundColor: '#ef4444',
    shadowColor: '#ef4444',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
  },
  callBtnText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
});


