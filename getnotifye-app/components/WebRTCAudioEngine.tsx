import React, { useRef, useImperativeHandle, forwardRef, useState, useEffect } from 'react';
import { View, StyleSheet, Platform, PermissionsAndroid } from 'react-native';
import { WebView } from 'react-native-webview';

export interface WebRTCAudioEngineRef {
  startCall: (offerSignal: any) => Promise<void>;
  endCall: () => void;
  setMuted: (muted: boolean) => void;
  setSpeaker: (speakerOn: boolean) => void;
  addIceCandidate: (candidate: any) => void;
}

interface Props {
  onAnswerCreated: (answerSignal: any) => void;
  onIceCandidate?: (candidate: any) => void;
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
  <title>GetNotifye Audio Engine</title>
</head>
<body style="background:#0f172a;color:#fff;margin:0;padding:8px;font-family:sans-serif;font-size:11px;">
  <div id="status">Audio Engine Ready</div>
  <audio id="remoteAudio" autoplay playsinline></audio>

  <script>
    (function() {
      function send(type, payload) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(Object.assign({ type: type }, payload)));
        }
      }
      window.sendMessage = send;

      var origLog = console.log;
      var origWarn = console.warn;
      var origError = console.error;
      console.log = function() {
        var str = Array.prototype.slice.call(arguments).map(function(a) {
          return typeof a === 'object' ? JSON.stringify(a) : String(a);
        }).join(' ');
        origLog.apply(console, arguments);
        send('LOG', { msg: '[Engine] ' + str });
      };
      console.warn = function() {
        var str = Array.prototype.slice.call(arguments).map(function(a) {
          return typeof a === 'object' ? JSON.stringify(a) : String(a);
        }).join(' ');
        origWarn.apply(console, arguments);
        send('LOG', { msg: '[Engine Warn] ' + str });
      };
      console.error = function() {
        var str = Array.prototype.slice.call(arguments).map(function(a) {
          return typeof a === 'object' ? JSON.stringify(a) : String(a);
        }).join(' ');
        origError.apply(console, arguments);
        send('LOG', { msg: '[Engine Err] ' + str });
      };
      window.onerror = function(msg, url, line, col, err) {
        send('LOG', { msg: '[Engine Exception] ' + msg + ' at ' + line + ':' + col });
        return false;
      };
    })();

    window.pc = null;
    window.localStream = null;
    window.isConnecting = false;

    async function handleStartCall(offerSignal) {
      if (window.isConnecting) {
        console.log('handleStartCall: call already in progress or connecting, skipping');
        return;
      }
      window.isConnecting = true;

      try {
        console.log('handleStartCall starting, parsing offer signal...');
        var signal = offerSignal;
        if (typeof signal === 'string') {
          try { signal = JSON.parse(signal); } catch(e) {}
        }
        if (signal && signal.signalData) signal = signal.signalData;
        if (signal && signal.signal) signal = signal.signal;

        if (!signal || !signal.sdp) {
          throw new Error('Invalid offer signal received: ' + JSON.stringify(signal));
        }

        if (window.pc) {
          try { window.pc.close(); } catch(e) {}
          window.pc = null;
        }
        if (window.localStream) {
          try { window.localStream.getTracks().forEach(function(t) { t.stop(); }); } catch(e) {}
          window.localStream = null;
        }

        // 1. Microphone capture
        console.log('Capturing microphone stream...');
        var stream = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            },
            video: false
          });
          console.log('Microphone acquired with active DSP');
        } catch(err1) {
          console.warn('Advanced constraints rejected, falling back to audio: true', err1);
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            console.log('Microphone acquired with basic audio: true');
          } catch(err2) {
            console.error('All getUserMedia attempts failed:', err2);
            window.isConnecting = false;
            sendMessage('ERROR', { message: 'Mic permission failed: ' + (err2.message || err2) });
            return;
          }
        }
        window.localStream = stream;

        // 2. Initialize RTCPeerConnection with STUN
        var pc = new RTCPeerConnection({
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
            { urls: 'stun:stun3.l.google.com:19302' },
            { urls: 'stun:stun4.l.google.com:19302' },
            { urls: 'stun:stun.services.mozilla.com' },
            { urls: 'stun:stun.relay.metered.ca:80' }
          ]
        });
        window.pc = pc;

        // 3. Attach local tracks
        stream.getTracks().forEach(function(track) {
          pc.addTrack(track, stream);
        });

        // 4. Remote audio playback
        pc.ontrack = function(event) {
          console.log('pc.ontrack: remote audio track received!', event.track.id);
          var remoteAudio = document.getElementById('remoteAudio');
          if (remoteAudio) {
            var mediaStream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
            remoteAudio.srcObject = mediaStream;
            remoteAudio.play().then(function() {
              console.log('Remote audio element playing successfully');
            }).catch(function(e) {
              console.warn('remoteAudio.play() error:', e);
            });
          }

          // Web Audio API routing backup
          try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
              if (!window.audioCtx) window.audioCtx = new AudioCtx();
              if (window.audioCtx.state === 'suspended') window.audioCtx.resume();
              var audioStream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
              var source = window.audioCtx.createMediaStreamSource(audioStream);
              source.connect(window.audioCtx.destination);
              console.log('AudioContext destination connected');
            }
          } catch(e) {
            console.warn('AudioContext routing error:', e);
          }

          sendMessage('CONNECTED', {});
        };

        pc.onconnectionstatechange = function() {
          console.log('pc connectionState change:', pc.connectionState);
          sendMessage('STATE', { state: pc.connectionState });
          if (pc.connectionState === 'connected') {
            sendMessage('CONNECTED', {});
          }
        };

        pc.oniceconnectionstatechange = function() {
          console.log('pc iceConnectionState change:', pc.iceConnectionState);
          sendMessage('ICE_STATE', { state: pc.iceConnectionState });
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            sendMessage('CONNECTED', {});
          }
        };

        // 5. Apply caller's offer
        console.log('Applying remote description (offer)...');
        await pc.setRemoteDescription(new RTCSessionDescription(signal));
        console.log('Remote description applied successfully');

        // 6. Create Answer SDP
        console.log('Generating answer SDP...');
        var answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        console.log('Local answer SDP set, collecting ICE candidates...');

        // 7. Answer delivery handling
        var answerDelivered = false;
        function deliverAnswer() {
          if (answerDelivered) return;
          answerDelivered = true;
          console.log('Delivering Answer SDP to React Native now!');
          sendMessage('ANSWER_CREATED', {
            data: {
              type: pc.localDescription.type,
              sdp: pc.localDescription.sdp
            }
          });
        }

        pc.onicecandidate = function(event) {
          if (event.candidate) {
            console.log('ICE candidate gathered:', event.candidate.candidate);
            sendMessage('ICE_CANDIDATE', { candidate: event.candidate });
            if (event.candidate.candidate && event.candidate.candidate.indexOf('srflx') !== -1) {
              console.log('STUN srflx candidate found, scheduling answer delivery in 350ms');
              setTimeout(deliverAnswer, 350);
            }
          } else {
            console.log('ICE candidate gathering completed (null candidate)');
            deliverAnswer();
          }
        };

        if (pc.iceGatheringState === 'complete') {
          deliverAnswer();
        } else {
          setTimeout(function() {
            console.log('ICE gathering 2.5s window elapsed, delivering current answer');
            deliverAnswer();
          }, 2500);
        }

      } catch(err) {
        console.error('Error starting call in audio engine:', err);
        window.isConnecting = false;
        sendMessage('ERROR', { message: err.message || String(err) });
      }
    }

    function handleAddIceCandidate(candidate) {
      if (window.pc && candidate) {
        try {
          window.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(function(e) {
            console.warn('Error adding remote ICE candidate:', e);
          });
        } catch(e) {}
      }
    }

    function handleSetMute(muted) {
      if (window.localStream) {
        window.localStream.getAudioTracks().forEach(function(t) {
          t.enabled = !muted;
        });
      }
    }

    function handleEndCall() {
      window.isConnecting = false;
      if (window.localStream) {
        try { window.localStream.getTracks().forEach(function(t) { t.stop(); }); } catch(e) {}
        window.localStream = null;
      }
      if (window.pc) {
        try { window.pc.close(); } catch(e) {}
        window.pc = null;
      }
      var remoteAudio = document.getElementById('remoteAudio');
      if (remoteAudio) {
        remoteAudio.srcObject = null;
      }
      sendMessage('ENDED', {});
    }

    function handleMessage(event) {
      try {
        var msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!msg) return;
        if (msg.type === 'START_CALL') {
          handleStartCall(msg.offer);
        } else if (msg.type === 'ADD_CANDIDATE') {
          handleAddIceCandidate(msg.candidate);
        } else if (msg.type === 'SET_MUTE') {
          handleSetMute(msg.muted);
        } else if (msg.type === 'END_CALL') {
          handleEndCall();
        }
      } catch(e) {
        console.error('handleMessage parse error:', e);
      }
    }

    window.addEventListener('message', handleMessage);
    document.addEventListener('message', handleMessage);

    console.log('Audio engine script ready');
    sendMessage('ENGINE_READY', {});
  </script>
</body>
</html>
`;

export const WebRTCAudioEngine = forwardRef<WebRTCAudioEngineRef, Props>(({
  onAnswerCreated,
  onIceCandidate,
  onCallConnected,
  onConnectionStateChange,
  onError
}, ref) => {
  const webViewRef = useRef<WebView>(null);
  const isConnectingRef = useRef(false);
  const isEngineReadyRef = useRef(false);
  const pendingOfferRef = useRef<any>(null);
  const [useFallbackHtml, setUseFallbackHtml] = useState(false);

  const doInjectStartCall = (offerSignal: any) => {
    console.log('[WebRTC Engine RN] Injecting handleStartCall into WebView');
    const script = `handleStartCall(${JSON.stringify(offerSignal)}); true;`;
    webViewRef.current?.injectJavaScript(script);
  };

  useImperativeHandle(ref, () => ({
    startCall: async (offerSignal: any) => {
      if (isConnectingRef.current) {
        console.log('[WebRTC Engine RN] startCall already in progress, ignoring duplicate');
        return;
      }
      isConnectingRef.current = true;

      if (Platform.OS === 'android') {
        try {
          const hasPermission = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
          if (!hasPermission) {
            const granted = await PermissionsAndroid.request(
              PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
              {
                title: 'Microphone Permission',
                message: 'GetNotifye needs microphone access for voice calling.',
                buttonNeutral: 'Ask Later',
                buttonNegative: 'Cancel',
                buttonPositive: 'Allow',
              }
            );
            if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
              isConnectingRef.current = false;
              onError('Microphone permission was denied.');
              return;
            }
          }
        } catch (e) {
          console.warn('[WebRTC Engine RN] Android audio permission error:', e);
        }
      }

      // Configure native audio session for voice call
      try {
        const { setAudioModeAsync } = await import('expo-audio');
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
          shouldRouteThroughEarpiece: false,
        });
      } catch (e) {
        console.log('[WebRTC Engine RN] Audio mode setup skipped:', e);
      }

      if (isEngineReadyRef.current) {
        doInjectStartCall(offerSignal);
      } else {
        console.log('[WebRTC Engine RN] WebView engine not ready yet, queuing offer signal');
        pendingOfferRef.current = offerSignal;
      }
    },

    endCall: () => {
      isConnectingRef.current = false;
      pendingOfferRef.current = null;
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
        console.log('[WebRTC Engine RN] Speaker setup error:', e);
      }
    },

    addIceCandidate: (candidate: any) => {
      if (candidate) {
        const script = `handleAddIceCandidate(${JSON.stringify(candidate)}); true;`;
        webViewRef.current?.injectJavaScript(script);
      }
    }
  }));

  const handleMessage = (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'LOG') {
        console.log('[AudioEngine WebView]', data.msg);
      } else if (data.type === 'ENGINE_READY') {
        console.log('[WebRTC Engine RN] Engine ready signal received');
        isEngineReadyRef.current = true;
        if (pendingOfferRef.current) {
          const offer = pendingOfferRef.current;
          pendingOfferRef.current = null;
          doInjectStartCall(offer);
        }
      } else if (data.type === 'ANSWER_CREATED') {
        console.log('[WebRTC Engine RN] Answer SDP received from WebView engine!');
        onAnswerCreated(data.data);
      } else if (data.type === 'ICE_CANDIDATE') {
        if (onIceCandidate && data.candidate) {
          onIceCandidate(data.candidate);
        }
      } else if (data.type === 'CONNECTED') {
        console.log('[WebRTC Engine RN] Connected signal received!');
        onCallConnected();
      } else if (data.type === 'STATE') {
        console.log('[WebRTC Engine RN] Connection state:', data.state);
        onConnectionStateChange(data.state);
      } else if (data.type === 'ERROR') {
        console.error('[WebRTC Engine RN] Error received:', data.message);
        isConnectingRef.current = false;
        onError(data.message);
      }
    } catch (e) {
      console.warn('[WebRTC Engine RN] WebView engine parse error:', e);
    }
  };

  const webViewSource = useFallbackHtml
    ? { html: WEBRTC_HTML, baseUrl: 'https://notifymehh.vercel.app' }
    : { uri: 'https://notifymehh.vercel.app/audio-engine.html' };

  return (
    <View style={styles.hiddenContainer} pointerEvents="none">
      <WebView
        ref={webViewRef}
        source={webViewSource}
        onMessage={handleMessage}
        originWhitelist={['*']}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grant"
        onError={(syntheticEvent) => {
          const { nativeEvent } = syntheticEvent;
          console.warn('[WebRTC Engine RN] WebView load error, switching to inline fallback:', nativeEvent);
          if (!useFallbackHtml) {
            setUseFallbackHtml(true);
          }
        }}
        onHttpError={(syntheticEvent) => {
          const { nativeEvent } = syntheticEvent;
          console.warn('[WebRTC Engine RN] WebView HTTP error, switching to inline fallback:', nativeEvent.statusCode);
          if (!useFallbackHtml) {
            setUseFallbackHtml(true);
          }
        }}
        onLoadEnd={() => {
          console.log('[WebRTC Engine RN] WebView onLoadEnd fired');
          // Fallback engine ready in case script postMessage delayed
          setTimeout(() => {
            if (!isEngineReadyRef.current) {
              isEngineReadyRef.current = true;
              if (pendingOfferRef.current) {
                const offer = pendingOfferRef.current;
                pendingOfferRef.current = null;
                doInjectStartCall(offer);
              }
            }
          }, 300);
        }}
        style={styles.hiddenWebView}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  hiddenContainer: {
    width: 48,
    height: 48,
    opacity: 0.01,
    position: 'absolute',
    bottom: 0,
    right: 0,
    overflow: 'hidden',
    zIndex: -1,
  },
  hiddenWebView: {
    width: 48,
    height: 48,
  }
});
