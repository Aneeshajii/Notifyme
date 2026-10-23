import React, { useRef, useImperativeHandle, forwardRef, useEffect } from 'react';
import { View, StyleSheet, Platform, PermissionsAndroid } from 'react-native';
import { WebView } from 'react-native-webview';

export interface WebRTCAudioEngineRef {
  startCall: (offerSignal: any) => Promise<void>;
  endCall: () => void;
  setMuted: (muted: boolean) => void;
  setSpeaker: (speakerOn: boolean) => void;
}

interface Props {
  onAnswerCreated: (answerSignal: any) => void;
  onCallConnected: () => void;
  onConnectionStateChange: (state: string) => void;
  onError: (error: string) => void;
}

const WEBRTC_HTML = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Audio Engine</title>
</head>
<body style="background:transparent;margin:0;padding:0;">
  <audio id="remoteAudio" autoplay playsinline></audio>
  <script>
    window.pc = null;
    window.localStream = null;

    function sendMessage(payload) {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    }

    async function handleStartCall(offerSignal) {
      try {
        if (window.pc) {
          try { window.pc.close(); } catch(e) {}
          window.pc = null;
        }
        if (window.localStream) {
          try { window.localStream.getTracks().forEach(t => t.stop()); } catch(e) {}
          window.localStream = null;
        }

        // 1. Capture microphone with optimal voice quality & noise suppression
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false
          });
        } catch (err1) {
          console.warn('Strict audio constraints failed, trying basic audio:', err1);
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false
          });
        }
        window.localStream = stream;

        // 2. Initialize PeerConnection with reliable public STUN servers
        const pc = new RTCPeerConnection({
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun.services.mozilla.com' }
          ]
        });
        window.pc = pc;

        // 3. Attach local audio tracks
        stream.getTracks().forEach(track => {
          pc.addTrack(track, stream);
        });

        // 4. Remote audio playback
        pc.ontrack = (event) => {
          console.log('Remote audio track received:', event.track);
          const remoteAudio = document.getElementById('remoteAudio');
          if (remoteAudio) {
            if (event.streams && event.streams[0]) {
              remoteAudio.srcObject = event.streams[0];
            } else {
              const newStream = new MediaStream([event.track]);
              remoteAudio.srcObject = newStream;
            }
            remoteAudio.play().catch(e => console.log('Remote audio play error:', e));
          }
          sendMessage({ type: 'CONNECTED' });
        };

        pc.onconnectionstatechange = () => {
          sendMessage({ type: 'STATE', state: pc.connectionState });
          if (pc.connectionState === 'connected') {
            sendMessage({ type: 'CONNECTED' });
          }
        };

        pc.oniceconnectionstatechange = () => {
          sendMessage({ type: 'ICE_STATE', state: pc.iceConnectionState });
        };

        // 5. Apply caller's offer
        await pc.setRemoteDescription(new RTCSessionDescription(offerSignal));

        // 6. Create Answer SDP
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        // 7. Complete ICE gathering for solid non-trickle answer
        let answered = false;
        const deliverAnswer = () => {
          if (answered) return;
          answered = true;
          sendMessage({
            type: 'ANSWER_CREATED',
            data: {
              type: pc.localDescription.type,
              sdp: pc.localDescription.sdp
            }
          });
        };

        pc.onicecandidate = (event) => {
          if (!event.candidate) {
            console.log('ICE gathering complete via null candidate');
            deliverAnswer();
          }
        };

        if (pc.iceGatheringState === 'complete') {
          deliverAnswer();
        } else {
          const iceHandler = () => {
            if (pc.iceGatheringState === 'complete') {
              pc.removeEventListener('icegatheringstatechange', iceHandler);
              deliverAnswer();
            }
          };
          pc.addEventListener('icegatheringstatechange', iceHandler);

          // Fast fallback timer so we never hang waiting for slow candidates
          setTimeout(() => {
            pc.removeEventListener('icegatheringstatechange', iceHandler);
            deliverAnswer();
          }, 2500);
        }

      } catch (err) {
        console.error('Error starting call in audio engine:', err);
        sendMessage({ type: 'ERROR', message: err.message || 'Failed to capture microphone' });
      }
    }

    function handleSetMute(muted) {
      if (window.localStream) {
        window.localStream.getAudioTracks().forEach(t => {
          t.enabled = !muted;
        });
      }
    }

    function handleEndCall() {
      if (window.localStream) {
        try { window.localStream.getTracks().forEach(t => t.stop()); } catch(e) {}
        window.localStream = null;
      }
      if (window.pc) {
        try { window.pc.close(); } catch(e) {}
        window.pc = null;
      }
      const remoteAudio = document.getElementById('remoteAudio');
      if (remoteAudio) {
        remoteAudio.srcObject = null;
      }
      sendMessage({ type: 'ENDED' });
    }

    function handleMessage(event) {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'START_CALL') {
          handleStartCall(msg.offer);
        } else if (msg.type === 'SET_MUTE') {
          handleSetMute(msg.muted);
        } else if (msg.type === 'END_CALL') {
          handleEndCall();
        }
      } catch(e) {
        console.error('JSON parse error in engine:', e);
      }
    }

    window.addEventListener('message', handleMessage);
    document.addEventListener('message', handleMessage);
    sendMessage({ type: 'ENGINE_READY' });
  </script>
</body>
</html>
`;

export const WebRTCAudioEngine = forwardRef<WebRTCAudioEngineRef, Props>(({
  onAnswerCreated,
  onCallConnected,
  onConnectionStateChange,
  onError
}, ref) => {
  const webViewRef = useRef<WebView>(null);

  useImperativeHandle(ref, () => ({
    startCall: async (offerSignal: any) => {
      if (Platform.OS === 'android') {
        try {
          const granted = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            {
              title: 'Microphone Permission',
              message: 'GetNotifye needs access to your microphone for clear voice calls.',
              buttonNeutral: 'Ask Later',
              buttonNegative: 'Cancel',
              buttonPositive: 'Allow',
            }
          );
          if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
            onError('Microphone permission was denied.');
            return;
          }
        } catch (e) {
          console.warn('Android audio permission error:', e);
        }
      }

      // Configure native audio session for call
      try {
        const { setAudioModeAsync } = await import('expo-audio');
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
          shouldRouteThroughEarpiece: false,
        });
      } catch (e) {
        console.log('Audio mode setup skipped:', e);
      }

      const script = `handleStartCall(${JSON.stringify(offerSignal)}); true;`;
      webViewRef.current?.injectJavaScript(script);
    },
    endCall: () => {
      webViewRef.current?.injectJavaScript('handleEndCall(); true;');
      try {
        import('expo-audio').then(({ setAudioModeAsync }) => {
          setAudioModeAsync({
            playsInSilentMode: true,
            allowsRecording: false,
            shouldRouteThroughEarpiece: false,
          }).catch(() => {});
        }).catch(() => {});
      } catch (e) {}
    },
    setMuted: (muted: boolean) => {
      webViewRef.current?.injectJavaScript(`handleSetMute(${muted}); true;`);
    },
    setSpeaker: async (speakerOn: boolean) => {
      try {
        const { setAudioModeAsync } = await import('expo-audio');
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
          shouldRouteThroughEarpiece: !speakerOn,
        });
      } catch (e) {
        console.log('Speaker setup error:', e);
      }
    }
  }));

  const handleMessage = (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'ANSWER_CREATED') {
        onAnswerCreated(data.data);
      } else if (data.type === 'CONNECTED') {
        onCallConnected();
      } else if (data.type === 'STATE') {
        onConnectionStateChange(data.state);
      } else if (data.type === 'ERROR') {
        onError(data.message);
      }
    } catch (e) {
      console.warn('WebView engine parse error:', e);
    }
  };

  return (
    <View style={styles.hiddenContainer} pointerEvents="none">
      <WebView
        ref={webViewRef}
        source={{ html: WEBRTC_HTML, baseUrl: 'https://notifyme-api-px9n.onrender.com' }}
        onMessage={handleMessage}
        originWhitelist={['*']}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grant"
        style={styles.hiddenWebView}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  hiddenContainer: {
    width: 2,
    height: 2,
    opacity: 0.01,
    position: 'absolute',
    bottom: 0,
    right: 0,
    overflow: 'hidden',
    zIndex: -999,
  },
  hiddenWebView: {
    width: 2,
    height: 2,
  }
});
