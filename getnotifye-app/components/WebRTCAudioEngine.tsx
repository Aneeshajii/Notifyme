import React, { useRef, useImperativeHandle, forwardRef } from 'react';
import { View, StyleSheet, Platform, PermissionsAndroid } from 'react-native';
import { WebView } from 'react-native-webview';

export interface WebRTCAudioEngineRef {
  startCall: (offerSignal: any) => Promise<void>;
  preWarmMic: () => void;
  unlockAudio: () => void;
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
    var pendingCandidates = [];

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
          var stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
              sampleRate: 48000
            },
            video: false
          });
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
        // 1. Acquire live microphone stream first
        var micStream = window.localStream;
        if (!micStream || !micStream.getAudioTracks()[0] || micStream.getAudioTracks()[0].readyState !== 'live') {
          console.log('[Engine] Acquiring live microphone stream...');
          try {
            micStream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
                channelCount: 1,
                sampleRate: 48000
              },
              video: false
            });
            window.localStream = micStream;
            console.log('[Engine] Live mic stream ready with constraints, tracks: ' + micStream.getAudioTracks().length);
          } catch(micErr) {
            console.warn('[Engine] getUserMedia with constraints failed, trying basic audio: true:', micErr);
            try {
              micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
              window.localStream = micStream;
              console.log('[Engine] Live mic stream ready with basic audio, tracks: ' + micStream.getAudioTracks().length);
            } catch(basicErr) {
              console.error('[Engine] getUserMedia basic audio failed:', basicErr);
            }
          }
        }
        var micTrack = (micStream && micStream.getAudioTracks()[0]) ? micStream.getAudioTracks()[0] : null;
        if (micTrack) {
          micTrack.enabled = true;
          console.log('[Engine] Local mic track ready: id=' + micTrack.id + ', readyState=' + micTrack.readyState + ', enabled=' + micTrack.enabled);
        }

        // 2. Instantly create RTCPeerConnection
        var pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        window.pc = pc;

        // 3. Setup remote audio listener with both <audio> element and Web Audio API destination
        pc.ontrack = function(event) {
          console.log('[Engine] Remote audio track received! ID:', event.track.id, 'Kind:', event.track.kind);
          var track = event.track;
          if (track) {
            track.enabled = true;
            track.onunmute = function() { console.log('[Engine] Remote track unmuted'); };
          }
          var mediaStream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
          var remoteAudio = document.getElementById('remoteAudio');
          if (remoteAudio) {
            remoteAudio.srcObject = mediaStream;
            remoteAudio.muted = false;
            remoteAudio.volume = 0.8;
            remoteAudio.play().then(function() {
              console.log('[Engine] Remote audio <audio> element playing successfully');
            }).catch(function(e) {
              console.warn('[Engine] remoteAudio.play() error:', e);
            });
          }

          // Unconditionally connect to Web Audio API destination with Studio Voice Dynamics & 3.0x Gain Boost
          try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
              if (!window.audioCtx || window.audioCtx.state === 'closed') {
                window.audioCtx = new AudioCtx();
              }
              if (window.audioCtx.state === 'suspended') {
                window.audioCtx.resume();
              }
              if (!window.remoteAudioSource) {
                var source = window.audioCtx.createMediaStreamSource(mediaStream);
                
                // 80Hz Highpass filter to eliminate low handling rumble
                var highpass = window.audioCtx.createBiquadFilter();
                highpass.type = 'highpass';
                highpass.frequency.setValueAtTime(80, window.audioCtx.currentTime);

                // Studio voice dynamics compressor to normalize speech
                var compressor = window.audioCtx.createDynamicsCompressor();
                compressor.threshold.setValueAtTime(-22, window.audioCtx.currentTime);
                compressor.knee.setValueAtTime(25, window.audioCtx.currentTime);
                compressor.ratio.setValueAtTime(10, window.audioCtx.currentTime);
                compressor.attack.setValueAtTime(0.003, window.audioCtx.currentTime);
                compressor.release.setValueAtTime(0.2, window.audioCtx.currentTime);

                // Initial earpiece gain (1.0x normal receiver level, boostable to 3.0x on speaker)
                var gainNode = window.audioCtx.createGain();
                gainNode.gain.setValueAtTime(1.0, window.audioCtx.currentTime);
                window.gainNode = gainNode;

                source.connect(highpass);
                highpass.connect(compressor);
                compressor.connect(gainNode);
                gainNode.connect(window.audioCtx.destination);
                window.remoteAudioSource = source;
                console.log('[Engine] Studio crystal-clear high-gain voice chain connected to destination');
              }
            }
          } catch(err) {
            console.warn('[Engine] AudioContext routing error:', err);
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

        // Smart Answer delivery mechanism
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
            // When candidate is discovered, deliver answer quickly
            if (candStr.indexOf('typ srflx') !== -1 || candStr.indexOf('typ relay') !== -1) {
              setTimeout(deliverAnswer, 100);
            }
          } else {
            console.log('[Engine] Local ICE candidate gathering completed');
            deliverAnswer();
          }
        };

        // 4. Add local audio tracks to peer connection BEFORE applying remote description
        // This ensures the transceiver is created in sendrecv mode with stream association!
        if (micStream && micTrack) {
          try {
            pc.addTrack(micTrack, micStream);
            console.log('[Engine] Local micTrack added to pc before setRemoteDescription');
          } catch(e) {
            console.warn('[Engine] Error in pc.addTrack:', e);
          }
        }

        // 5. Apply caller offer SDP
        console.log('[Engine] Setting remote description (offer)...');
        await pc.setRemoteDescription(new RTCSessionDescription(signal));
        console.log('[Engine] Remote description applied successfully');

        // Ensure all audio transceivers have sendrecv direction
        if (pc.getTransceivers) {
          pc.getTransceivers().forEach(function(t) {
            if (t.receiver && t.receiver.track && t.receiver.track.kind === 'audio') {
              t.direction = 'sendrecv';
              window.audioTransceiver = t;
              if (t.sender && micTrack && (!t.sender.track || t.sender.track.id !== micTrack.id)) {
                try {
                  t.sender.replaceTrack(micTrack);
                } catch(e) {}
              }
            }
          });
        }

        // 6. Apply any queued ICE candidates that arrived before setRemoteDescription
        if (pendingCandidates.length > 0) {
          console.log('[Engine] Draining ' + pendingCandidates.length + ' queued ICE candidates...');
          while (pendingCandidates.length > 0) {
            var queuedCand = pendingCandidates.shift();
            try {
              await pc.addIceCandidate(new RTCIceCandidate(queuedCand));
              console.log('[Engine] Successfully applied queued ICE candidate');
            } catch(err) {
              console.warn('[Engine] Error applying queued candidate:', err);
            }
          }
        }

        // 7. Create local Answer SDP - naturally sendrecv with 128kbps crystal-clear Opus voice
        console.log('[Engine] Generating answer SDP...');
        var answer = await pc.createAnswer();
        var sdpStr = answer.sdp || '';
        sdpStr = sdpStr.replace(/a=fmtp:(\d+) (.*)/g, function(match, pt, params) {
          if (params.indexOf('minptime') !== -1 || params.indexOf('useinbandfec') !== -1 || sdpStr.indexOf('opus/48000') !== -1) {
            var p = params;
            if (p.indexOf('maxaveragebitrate') === -1) p += ';maxaveragebitrate=128000';
            if (p.indexOf('useinbandfec') === -1) p += ';useinbandfec=1';
            return 'a=fmtp:' + pt + ' ' + p;
          }
          return match;
        });
        answer = new RTCSessionDescription({ type: answer.type, sdp: sdpStr });
        await pc.setLocalDescription(answer);
        console.log('[Engine] Local answer SDP set successfully with Opus HD voice');

        // Deliver answer after gathering starts or maximum 200ms
        setTimeout(deliverAnswer, 200);

      } catch(err) {
        console.error('[Engine] Error in handleStartCall:', err);
        window.isConnecting = false;
        sendMessage('ERROR', { message: err.message || String(err) });
      }
    }
    window.handleStartCall = handleStartCall;

    function handleAddIceCandidate(candidate) {
      if (!candidate) return;
      var candObj = candidate;
      if (typeof candObj === 'string') {
        try { candObj = JSON.parse(candObj); } catch(e) {}
      }
      if (candObj && candObj.candidate && typeof candObj.candidate === 'object') {
        candObj = candObj.candidate;
      }
      if (candObj && candObj.candidate === '') return; // Skip end-of-gathering empty candidate

      if (window.pc && window.pc.remoteDescription && window.pc.remoteDescription.type) {
        try {
          window.pc.addIceCandidate(new RTCIceCandidate(candObj)).then(function() {
            console.log('[Engine] Remote ICE candidate applied successfully');
          }).catch(function(e) {
            console.warn('[Engine] Error adding remote candidate:', e);
          });
        } catch(e) {
          console.warn('[Engine] RTCIceCandidate parse error:', e);
        }
      } else {
        console.log('[Engine] Queueing ICE candidate (remoteDescription not ready)');
        pendingCandidates.push(candObj);
      }
    }
    window.handleAddIceCandidate = handleAddIceCandidate;

    function unlockAudio() {
      try {
        var el = document.getElementById('remoteAudio');
        if (el) el.play().catch(function(){});
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          if (!window.audioCtx) window.audioCtx = new AudioCtx();
          if (window.audioCtx.state === 'suspended') window.audioCtx.resume();
        }
      } catch(e) {}
    }
    window.unlockAudio = unlockAudio;

    function handleSetMute(muted) {
      console.log('[Engine] handleSetMute:', muted);
      if (window.localStream) {
        window.localStream.getAudioTracks().forEach(function(t) {
          t.enabled = !muted;
        });
      }
      if (window.pc && window.pc.getSenders) {
        window.pc.getSenders().forEach(function(s) {
          if (s.track && s.track.kind === 'audio') {
            s.track.enabled = !muted;
          }
        });
      }
    }
    window.handleSetMute = handleSetMute;

    function handleSetSpeaker(speakerOn) {
      console.log('[Engine] handleSetSpeaker:', speakerOn);
      if (window.gainNode && window.audioCtx) {
        window.gainNode.gain.setValueAtTime(speakerOn ? 3.0 : 1.0, window.audioCtx.currentTime);
      }
      var remoteAudio = document.getElementById('remoteAudio');
      if (remoteAudio) {
        remoteAudio.volume = speakerOn ? 1.0 : 0.8;
      }
    }
    window.handleSetSpeaker = handleSetSpeaker;

    function handleEndCall() {
      console.log('[Engine] handleEndCall terminating resources');
      window.isConnecting = false;
      pendingCandidates = [];
      if (window.gainNode) {
        try { window.gainNode.disconnect(); } catch(e) {}
        window.gainNode = null;
      }
      if (window.remoteAudioSource) {
        try { window.remoteAudioSource.disconnect(); } catch(e) {}
        window.remoteAudioSource = null;
      }
      if (window.audioCtx && window.audioCtx.state !== 'closed') {
        try { window.audioCtx.close(); } catch(e) {}
        window.audioCtx = null;
      }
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
  const pendingCandidatesRNRef = useRef<any[]>([]);

  const flushPendingCandidatesRN = () => {
    if (!isEngineReadyRef.current) return;
    while (pendingCandidatesRNRef.current.length > 0) {
      const cand = pendingCandidatesRNRef.current.shift();
      if (cand) {
        console.log('[WebRTC Engine RN] Flushing queued candidate to WebView engine');
        const script = `handleAddIceCandidate(${JSON.stringify(cand)}); true;`;
        webViewRef.current?.injectJavaScript(script);
      }
    }
  };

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
    flushPendingCandidatesRN();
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
        const { AudioModule } = await import('expo-audio');
        if (AudioModule?.setAudioModeAsync) {
          await AudioModule.setAudioModeAsync({
            playsInSilentMode: true,
            interruptionMode: 'doNotMix',
            allowsRecording: false,
            shouldRouteThroughEarpiece: true,
          });
        }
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

    unlockAudio: () => {
      console.log('[WebRTC Engine RN] unlockAudio triggered');
      webViewRef.current?.injectJavaScript('if (typeof unlockAudio === "function") unlockAudio(); true;');
    },

    endCall: () => {
      isConnectingRef.current = false;
      pendingOfferRef.current = null;
      pendingCandidatesRNRef.current = [];
      webViewRef.current?.injectJavaScript('handleEndCall(); true;');
      try {
        import('expo-audio').then(({ AudioModule }) => {
          if (AudioModule?.setAudioModeAsync) {
            AudioModule.setAudioModeAsync({
              playsInSilentMode: true,
              interruptionMode: 'duckOthers',
              allowsRecording: false,
              shouldRouteThroughEarpiece: false,
            }).catch(() => {});
          }
        }).catch(() => {});
      } catch (e) {}
    },

    setMuted: (muted: boolean) => {
      webViewRef.current?.injectJavaScript(`handleSetMute(${muted}); true;`);
    },

    setSpeaker: async (speakerOn: boolean) => {
      try {
        const { AudioModule } = await import('expo-audio');
        if (AudioModule?.setAudioModeAsync) {
          await AudioModule.setAudioModeAsync({
            playsInSilentMode: true,
            interruptionMode: 'doNotMix',
            allowsRecording: false,
            shouldRouteThroughEarpiece: !speakerOn,
          });
        }
      } catch (e) {
        console.log('[WebRTC Engine RN] Speaker setup error:', e);
      }
      webViewRef.current?.injectJavaScript(`if (typeof handleSetSpeaker === "function") handleSetSpeaker(${speakerOn}); true;`);
    },

    addIceCandidate: (candidate: any) => {
      if (!candidate) return;
      if (isEngineReadyRef.current) {
        const script = `handleAddIceCandidate(${JSON.stringify(candidate)}); true;`;
        webViewRef.current?.injectJavaScript(script);
      } else {
        console.log('[WebRTC Engine RN] Engine not ready, queueing ICE candidate in RN');
        pendingCandidatesRNRef.current.push(candidate);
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
        flushPendingCandidatesRN();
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
        {...({
          onPermissionRequest: (request: any) => {
            console.log('[WebRTC Engine RN] Granting WebView native permissions:', request?.resources);
            request?.grant?.(request?.resources);
          }
        } as any)}
        onLoadEnd={() => {
          console.log('[WebRTC Engine RN] WebView onLoadEnd fired');
          setTimeout(() => {
            if (!isEngineReadyRef.current) {
              isEngineReadyRef.current = true;
              flushPendingCandidatesRN();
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
    bottom: 0,
    right: 0,
    width: 2,
    height: 2,
    opacity: 0.01,
    zIndex: -1,
    overflow: 'hidden',
  },
  hiddenWebView: {
    width: 2,
    height: 2,
  }
});
