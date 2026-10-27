import React, { useRef, useImperativeHandle, forwardRef } from 'react';
import { View, StyleSheet, Platform, PermissionsAndroid } from 'react-native';
import { WebView } from 'react-native-webview';

export interface WebRTCAudioEngineRef {
  startCall: (offerSignal: any) => Promise<void>;
  preWarmMic: () => void;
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

    function flushQueue() {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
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
    window.audioTransceiver = null;
    window.isConnecting = false;

    var ICE_SERVERS = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun4.l.google.com:19302' },
      { urls: 'stun:stun.services.mozilla.com' },
      { urls: 'stun:stun.metered.ca:80' },
      { urls: 'stun:relay.metered.ca:80' },
      {
        urls: 'turn:relay.metered.ca:80',
        username: 'openrelayproject',
        credential: 'openrelayproject'
      },
      {
        urls: 'turn:relay.metered.ca:443?transport=tcp',
        username: 'openrelayproject',
        credential: 'openrelayproject'
      },
      {
        urls: 'turn:staticauth.openrelay.metered.ca:80',
        username: 'openrelayproject',
        credential: 'openrelayprojectsecret'
      }
    ];

    async function preWarmMic() {
      console.log('[Engine] preWarmMic invoked');
      if (window.localStream) {
        console.log('[Engine] Microphone already pre-warmed');
        return;
      }
      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          var stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          window.localStream = stream;
          console.log('[Engine] Pre-warmed microphone stream acquired! Tracks:', stream.getAudioTracks().length);
        }
      } catch (err) {
        console.warn('[Engine] preWarmMic error:', err.message || err);
      }
    }
    window.preWarmMic = preWarmMic;

    async function handleStartCall(offerSignal) {
      console.log('[Engine] handleStartCall invoked with offerSignal');
      var signal = offerSignal;
      if (typeof signal === 'string') {
        try { signal = JSON.parse(signal); } catch(e) {}
      }
      if (signal && signal.signalData) signal = signal.signalData;
      if (signal && signal.signal) signal = signal.signal;

      if (!signal || !signal.sdp) {
        console.error('[Engine] Invalid offer signal received:', signal);
        return;
      }

      // Reset any previous connection cleanly
      if (window.pc) {
        try { window.pc.close(); } catch(e) {}
        window.pc = null;
      }
      window.isConnecting = true;

      try {
        // 1. Instantly create RTCPeerConnection
        var pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        window.pc = pc;

        // 2. Setup bidirectional audio transceiver
        var transceiver = null;
        try {
          if (pc.addTransceiver) {
            transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
            window.audioTransceiver = transceiver;
            console.log('[Engine] Audio transceiver (sendrecv) added to RTCPeerConnection');
          }
        } catch(e) {
          console.warn('[Engine] addTransceiver error:', e);
        }

        // 3. Attach pre-warmed microphone track immediately if available
        if (window.localStream) {
          var track = window.localStream.getAudioTracks()[0];
          if (track) {
            try {
              if (transceiver && transceiver.sender && transceiver.sender.replaceTrack) {
                await transceiver.sender.replaceTrack(track);
              } else {
                pc.addTrack(track, window.localStream);
              }
              console.log('[Engine] Attached pre-warmed microphone track to connection');
            } catch(e) {
              console.warn('[Engine] Error attaching pre-warmed track:', e);
            }
          }
        } else {
          // Fast capture basic audio before createAnswer
          try {
            if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
              var stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              window.localStream = stream;
              var t = stream.getAudioTracks()[0];
              if (t) {
                if (transceiver && transceiver.sender && transceiver.sender.replaceTrack) {
                  await transceiver.sender.replaceTrack(t);
                } else {
                  pc.addTrack(t, stream);
                }
                console.log('[Engine] Attached fresh microphone track to connection');
              }
            }
          } catch(e) {
            console.warn('[Engine] Fast mic capture error:', e.message || e);
          }
        }

        // 4. Setup remote audio listener immediately
        pc.ontrack = function(event) {
          console.log('[Engine] Remote audio track received! ID:', event.track.id, 'Kind:', event.track.kind);
          var remoteAudio = document.getElementById('remoteAudio');
          if (remoteAudio) {
            var mediaStream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
            remoteAudio.srcObject = mediaStream;
            remoteAudio.muted = false;
            remoteAudio.volume = 1.0;
            remoteAudio.play().then(function() {
              console.log('[Engine] Remote audio <audio> element playing');
            }).catch(function(e) {
              console.warn('[Engine] remoteAudio.play() error:', e);
            });
          }

          // Web Audio routing backup
          try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
              if (!window.audioCtx) window.audioCtx = new AudioCtx();
              if (window.audioCtx.state === 'suspended') window.audioCtx.resume();
              var audioStream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
              var source = window.audioCtx.createMediaStreamSource(audioStream);
              source.connect(window.audioCtx.destination);
              console.log('[Engine] AudioContext destination connected for remote audio');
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

        // 5. Smart Answer delivery mechanism
        var answerDelivered = false;
        function deliverAnswer() {
          if (answerDelivered) return;
          answerDelivered = true;
          if (!pc.localDescription) return;
          console.log('[Engine] Delivering Answer SDP to React Native now (iceGatheringState: ' + pc.iceGatheringState + ')');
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
            var candStr = event.candidate.candidate || '';
            // When public/relay candidate is discovered, wait briefly and deliver answer
            if (candStr.indexOf('typ srflx') !== -1 || candStr.indexOf('typ relay') !== -1) {
              setTimeout(deliverAnswer, 120);
            }
          } else {
            console.log('[Engine] Local ICE candidate gathering completed');
            deliverAnswer();
          }
        };

        // 6. Apply caller offer SDP immediately
        console.log('[Engine] Setting remote description (offer)...');
        await pc.setRemoteDescription(new RTCSessionDescription(signal));
        console.log('[Engine] Remote description applied successfully');

        // 7. Create local Answer SDP immediately
        console.log('[Engine] Generating answer SDP...');
        var answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        console.log('[Engine] Local answer SDP set successfully');

        // Deliver answer after gathering starts or maximum 1000ms
        setTimeout(deliverAnswer, 1000);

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
  };

  useImperativeHandle(ref, () => ({
    startCall: async (offerSignal: any) => {
      console.log('[WebRTC Engine RN] startCall requested');
      isConnectingRef.current = true;

      if (Platform.OS === 'android') {
        try {
          const hasPermission = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
          if (!hasPermission) {
            await PermissionsAndroid.request(
              PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
              {
                title: 'Microphone Permission',
                message: 'GetNotifye needs microphone access for voice calling.',
                buttonNeutral: 'Ask Later',
                buttonNegative: 'Cancel',
                buttonPositive: 'Allow',
              }
            );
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

    preWarmMic: () => {
      console.log('[WebRTC Engine RN] preWarmMic triggered');
      webViewRef.current?.injectJavaScript('if (typeof preWarmMic === "function") preWarmMic(); true;');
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

  const webViewSource = { html: WEBRTC_HTML, baseUrl: 'https://notifymehh.vercel.app' };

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
          }, 200);
        }}
        style={styles.hiddenWebView}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  hiddenContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 1,
    height: 1,
    opacity: 0.01,
    overflow: 'hidden',
    zIndex: -1,
  },
  hiddenWebView: {
    width: 1,
    height: 1,
  }
});
