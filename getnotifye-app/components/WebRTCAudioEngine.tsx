import React, { useRef, useImperativeHandle, forwardRef, useState } from 'react';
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

const AUDIO_ENGINE_PRIMARY_URI = 'https://notifymehh.vercel.app/audio-engine.html';
const AUDIO_ENGINE_BACKUP_URI = 'https://notifyme-api-px9n.onrender.com/audio-engine.html';

const WEBRTC_HTML = `<!DOCTYPE html>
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
    var msgQueue = [];
    var bridgeReady = false;

    function flushQueue() {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        bridgeReady = true;
        while (msgQueue.length > 0) {
          var item = msgQueue.shift();
          try {
            window.ReactNativeWebView.postMessage(JSON.stringify(item));
          } catch (e) {}
        }
      }
    }

    function sendMessage(type, payload) {
      var msg = Object.assign({ type: type }, payload);
      msgQueue.push(msg);
      flushQueue();
    }
    window.sendMessage = sendMessage;

    (function() {
      var origLog = console.log;
      var origWarn = console.warn;
      var origError = console.error;

      console.log = function() {
        var str = Array.prototype.slice.call(arguments).map(function(a) {
          return typeof a === 'object' ? JSON.stringify(a) : String(a);
        }).join(' ');
        origLog.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine] ' + str });
      };

      console.warn = function() {
        var str = Array.prototype.slice.call(arguments).map(function(a) {
          return typeof a === 'object' ? JSON.stringify(a) : String(a);
        }).join(' ');
        origWarn.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine Warn] ' + str });
      };

      console.error = function() {
        var str = Array.prototype.slice.call(arguments).map(function(a) {
          return typeof a === 'object' ? JSON.stringify(a) : String(a);
        }).join(' ');
        origError.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine Err] ' + str });
      };

      window.onerror = function(msg, url, line, col, err) {
        sendMessage('LOG', { msg: '[Engine Exception] ' + msg + ' at ' + line + ':' + col });
        return false;
      };
    })();

    var readyCheckInterval = setInterval(function() {
      flushQueue();
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        sendMessage('ENGINE_READY', { ts: Date.now() });
      }
    }, 150);

    setTimeout(function() {
      clearInterval(readyCheckInterval);
      setInterval(flushQueue, 500);
    }, 5000);

    window.pc = null;
    window.localStream = null;
    window.isConnecting = false;

    var ICE_SERVERS = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun4.l.google.com:19302' },
      { urls: 'stun:stun.services.mozilla.com' },
      { urls: 'stun:stun.relay.metered.ca:80' }
    ];

    async function handleStartCall(offerSignal) {
      if (window.isConnecting) {
        console.log('[Engine] handleStartCall: resetting previous peer');
        handleEndCall();
      }
      window.isConnecting = true;

      try {
        console.log('[Engine] handleStartCall starting, parsing offerSignal...');
        var signal = offerSignal;
        if (typeof signal === 'string') {
          try { signal = JSON.parse(signal); } catch(e) {}
        }
        if (signal && signal.signalData) signal = signal.signalData;
        if (signal && signal.signal) signal = signal.signal;

        if (!signal || !signal.sdp) {
          throw new Error('Invalid offer signal received');
        }

        console.log('[Engine] Offer SDP type:', signal.type, 'SDP length:', signal.sdp.length);

        var stream = null;
        console.log('[Engine] Attempting microphone acquisition...');
        try {
          if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: true
                },
                video: false
              });
              console.log('[Engine] Microphone acquired with DSP');
            } catch(e1) {
              console.warn('[Engine] DSP constraints rejected, retrying with audio: true', e1);
              stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              console.log('[Engine] Microphone acquired with basic audio: true');
            }
          } else if (navigator.getUserMedia || navigator.webkitGetUserMedia) {
            var gum = navigator.getUserMedia || navigator.webkitGetUserMedia;
            stream = await new Promise(function(resolve, reject) {
              gum.call(navigator, { audio: true, video: false }, resolve, reject);
            });
            console.log('[Engine] Microphone acquired via legacy getUserMedia');
          } else {
            console.warn('[Engine] getUserMedia API not available in this context');
          }
        } catch(micErr) {
          console.error('[Engine] Microphone acquisition error (continuing with receive audio):', micErr);
          sendMessage('LOG', { msg: '[Engine] Microphone warning: ' + (micErr.message || micErr) });
        }

        window.localStream = stream;

        var pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        window.pc = pc;

        if (stream && stream.getAudioTracks().length > 0) {
          stream.getAudioTracks().forEach(function(track) {
            pc.addTrack(track, stream);
            console.log('[Engine] Added local audio track to pc:', track.id);
          });
        } else {
          if (pc.addTransceiver) {
            pc.addTransceiver('audio', { direction: 'recvonly' });
            console.log('[Engine] Added recvonly audio transceiver to pc');
          }
        }

        pc.ontrack = function(event) {
          console.log('[Engine] Remote audio track received! Track ID:', event.track.id);
          var remoteAudio = document.getElementById('remoteAudio');
          if (remoteAudio) {
            var mediaStream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
            remoteAudio.srcObject = mediaStream;
            remoteAudio.muted = false;
            remoteAudio.volume = 1.0;
            remoteAudio.play().then(function() {
              console.log('[Engine] Remote audio <audio> element playing successfully');
            }).catch(function(e) {
              console.warn('[Engine] remoteAudio.play() error:', e);
            });
          }

          try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
              if (!window.audioCtx) window.audioCtx = new AudioCtx();
              if (window.audioCtx.state === 'suspended') window.audioCtx.resume();
              var audioStream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
              var source = window.audioCtx.createMediaStreamSource(audioStream);
              source.connect(window.audioCtx.destination);
              console.log('[Engine] Web AudioContext connected to destination');
            }
          } catch(e) {
            console.warn('[Engine] AudioContext routing error:', e);
          }

          sendMessage('CONNECTED', {});
        };

        pc.onconnectionstatechange = function() {
          console.log('[Engine] pc connectionState change:', pc.connectionState);
          sendMessage('STATE', { state: pc.connectionState });
          if (pc.connectionState === 'connected') {
            sendMessage('CONNECTED', {});
          }
        };

        pc.oniceconnectionstatechange = function() {
          console.log('[Engine] pc iceConnectionState change:', pc.iceConnectionState);
          sendMessage('ICE_STATE', { state: pc.iceConnectionState });
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            sendMessage('CONNECTED', {});
          }
        };

        console.log('[Engine] Applying remote description (offer)...');
        await pc.setRemoteDescription(new RTCSessionDescription(signal));
        console.log('[Engine] Remote description applied successfully');

        console.log('[Engine] Generating answer SDP...');
        var answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        console.log('[Engine] Local answer SDP set, gathering ICE candidates...');

        var answerDelivered = false;
        function deliverAnswer() {
          if (answerDelivered) return;
          answerDelivered = true;
          console.log('[Engine] Delivering Answer SDP to React Native now!');
          sendMessage('ANSWER_CREATED', {
            data: {
              type: pc.localDescription.type,
              sdp: pc.localDescription.sdp
            }
          });
        }

        pc.onicecandidate = function(event) {
          if (event.candidate) {
            console.log('[Engine] Local ICE candidate gathered:', event.candidate.candidate);
            sendMessage('ICE_CANDIDATE', { candidate: event.candidate });
            if (event.candidate.candidate && event.candidate.candidate.indexOf('srflx') !== -1) {
              setTimeout(deliverAnswer, 100);
            }
          } else {
            console.log('[Engine] Local ICE candidate gathering completed');
            deliverAnswer();
          }
        };

        if (pc.iceGatheringState === 'complete') {
          deliverAnswer();
        } else {
          setTimeout(function() {
            console.log('[Engine] Safety gathering timer elapsed, delivering answer SDP now');
            deliverAnswer();
          }, 300);
        }

      } catch(err) {
        console.error('[Engine] Error in handleStartCall:', err);
        window.isConnecting = false;
        sendMessage('ERROR', { message: err.message || String(err) });
      }
    }
    window.handleStartCall = handleStartCall;

    function handleAddIceCandidate(candidate) {
      if (window.pc && candidate) {
        try {
          window.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(function(e) {
            console.warn('[Engine] Error adding remote candidate:', e);
          });
        } catch(e) {
          console.warn('[Engine] RTCIceCandidate parse error:', e);
        }
      }
    }
    window.handleAddIceCandidate = handleAddIceCandidate;

    function handleSetMute(muted) {
      console.log('[Engine] handleSetMute:', muted);
      if (window.localStream) {
        window.localStream.getAudioTracks().forEach(function(t) {
          t.enabled = !muted;
        });
      }
    }
    window.handleSetMute = handleSetMute;

    function handleEndCall() {
      console.log('[Engine] handleEndCall terminating resources');
      window.isConnecting = false;
      if (window.localStream) {
        try {
          window.localStream.getTracks().forEach(function(t) { t.stop(); });
        } catch(e) {}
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
    window.handleEndCall = handleEndCall;

    function handleMessage(event) {
      try {
        var msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!msg) return;
        console.log('[Engine] Received message from React Native:', msg.type);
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
        console.error('[Engine] handleMessage parse error:', e);
      }
    }
    window.handleMessage = handleMessage;

    window.addEventListener('message', handleMessage);
    document.addEventListener('message', handleMessage);

    console.log('[Engine] Script initialized, ready for calls');
    sendMessage('ENGINE_READY', { ts: Date.now() });
  </script>
</body>
</html>`;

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
  const [webViewUri, setWebViewUri] = useState<string>(AUDIO_ENGINE_PRIMARY_URI);
  const [useInlineHtml, setUseInlineHtml] = useState<boolean>(false);

  const doInjectStartCall = (offerSignal: any) => {
    console.log('[WebRTC Engine RN] Injecting handleStartCall into WebView');
    const signalStr = JSON.stringify(offerSignal);
    const script = `
      (function() {
        try {
          if (typeof handleStartCall === 'function') {
            handleStartCall(${signalStr});
          } else if (window.handleStartCall) {
            window.handleStartCall(${signalStr});
          } else {
            console.error('[Engine] handleStartCall function not defined in window');
          }
        } catch(err) {
          console.error('[Engine] Injection error:', err);
        }
      })();
      true;
    `;
    webViewRef.current?.injectJavaScript(script);
    webViewRef.current?.postMessage(JSON.stringify({ type: 'START_CALL', offer: offerSignal }));
  };

  useImperativeHandle(ref, () => ({
    startCall: async (offerSignal: any) => {
      if (isConnectingRef.current) {
        console.log('[WebRTC Engine RN] startCall already in progress, resetting previous state');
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
              console.warn('[WebRTC Engine RN] Android microphone permission denied by user');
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

  const webViewSource = useInlineHtml
    ? { html: WEBRTC_HTML, baseUrl: 'https://notifymehh.vercel.app' }
    : { uri: webViewUri };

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
        onPermissionRequest={(event: any) => {
          console.log('[WebRTC Engine RN] onPermissionRequest granting resources:', event?.resources);
          if (event && event.grant) {
            try { event.grant(event.resources); } catch(e) {}
          }
        }}
        onError={(syntheticEvent) => {
          const { nativeEvent } = syntheticEvent;
          console.warn('[WebRTC Engine RN] WebView load error:', nativeEvent);
          if (webViewUri === AUDIO_ENGINE_PRIMARY_URI) {
            console.log('[WebRTC Engine RN] Switching to backup hosted audio engine');
            setWebViewUri(AUDIO_ENGINE_BACKUP_URI);
          } else if (!useInlineHtml) {
            console.log('[WebRTC Engine RN] Switching to inline audio engine fallback');
            setUseInlineHtml(true);
          }
        }}
        onLoadEnd={() => {
          console.log('[WebRTC Engine RN] WebView onLoadEnd fired');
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
    position: 'absolute',
    bottom: -100,
    left: -100,
    width: 2,
    height: 2,
    opacity: 1, // Keep opacity 1 so Chromium compositor marks view active and doesn't throttle WebRTC
    overflow: 'hidden',
    zIndex: -999,
  },
  hiddenWebView: {
    width: 2,
    height: 2,
    opacity: 1,
  }
});
