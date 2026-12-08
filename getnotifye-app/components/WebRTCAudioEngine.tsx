import React, { memo, useRef, useImperativeHandle, forwardRef, useMemo, useEffect } from 'react';
import { View, StyleSheet, Platform, PermissionsAndroid, NativeModules } from 'react-native';
import { WebView } from 'react-native-webview';

const CallAudioRouter = Platform.OS === 'android' ? NativeModules.CallAudioRouter : null;

export interface WebRTCAudioEngineRef {
  startCall: (offerSignal: any) => Promise<void>;
  handleRenegotiateOffer: (offerSignal: any) => Promise<void>;
  setIceServers: (servers: any[]) => void;
  preWarmMic: () => void;
  unlockAudio: () => void;
  endCall: () => void;
  setMuted: (muted: boolean) => void;
  setSpeaker: (speakerOn: boolean) => void;
  addIceCandidate: (candidate: any) => void;
}

interface Props {
  onAnswerCreated: (answerSignal: any) => void;
  onRenegotiateAnswer?: (answerSignal: any) => void;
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
      var origWarn = console.warn;
      var origError = console.error;

      function safeArg(a) {
        if (a instanceof Error) return a.name + ': ' + a.message;
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a); } catch (e) { return String(a); }
        }
        return String(a);
      }

      // Only bridge warnings/errors/exceptions to React Native so active voice calls incur zero bridge JSON overhead
      console.warn = function() {
        var str = Array.prototype.slice.call(arguments).map(safeArg).join(' ');
        origWarn.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine Warn] ' + str });
      };

      console.error = function() {
        var str = Array.prototype.slice.call(arguments).map(safeArg).join(' ');
        origError.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine Err] ' + str });
      };

      window.onerror = function(msg, url, line, col) {
        sendMessage('LOG', { msg: '[Engine Exception] ' + msg + ' at ' + line + ':' + col });
        return false;
      };
    })();

    var engineReadyEmitted = false;
    var readyCheckInterval = setInterval(function() {
      flushQueue();
      if (!engineReadyEmitted && window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        engineReadyEmitted = true;
        clearInterval(readyCheckInterval);
        sendMessage('ENGINE_READY', { ts: Date.now() });
      }
    }, 50);

    setTimeout(function() {
      clearInterval(readyCheckInterval);
    }, 5000);

    window.pc = null;
    window.localStream = null;
    window.audioTransceiver = null;
    window.isConnecting = false;
    window.desiredMuted = false;
    window.statsTimer = null;
    var pendingCandidates = [];

    var AUDIO_CONSTRAINTS = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 48000
      },
      video: false
    };

    window.ICE_SERVERS = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.relay.metered.ca:80' }
    ];

    window.setIceServers = function(servers) {
      if (Array.isArray(servers) && servers.length > 0) {
        window.ICE_SERVERS = servers;
      }
    };

    function tuneOpusRemoteSdp(sdp) {
      if (!sdp || typeof sdp !== 'string') return sdp;
      var match = sdp.match(new RegExp('a=rtpmap:([0-9]+) opus/48000', 'i'));
      if (!match) return sdp;
      var pt = match[1];
      var eol = sdp.indexOf(String.fromCharCode(13, 10)) !== -1
        ? String.fromCharCode(13, 10)
        : String.fromCharCode(10);
      var lines = sdp.split(eol);
      var hasFmtp = false;
      function buildParams(existing) {
        var map = {};
        if (existing) {
          existing.split(';').forEach(function(part) {
            var idx = part.indexOf('=');
            if (idx > 0) {
              var k = part.slice(0, idx).trim();
              var v = part.slice(idx + 1).trim();
              if (k) map[k] = v;
            }
          });
        }
        map['useinbandfec'] = '1';
        map['usedtx'] = '0';
        map['stereo'] = '0';
        map['sprop-stereo'] = '0';
        map['maxaveragebitrate'] = '48000';
        map['cbr'] = '0';
        map['ptime'] = '20';
        map['maxptime'] = '40';
        map['minptime'] = '10';
        return Object.keys(map).map(function(k) { return k + '=' + map[k]; }).join(';');
      }
      var prefix = 'a=fmtp:' + pt + ' ';
      for (var i = 0; i < lines.length; i++) {
        if (lines[i].indexOf(prefix) === 0) {
          hasFmtp = true;
          lines[i] = prefix + buildParams(lines[i].slice(prefix.length));
          break;
        }
      }
      if (!hasFmtp) {
        var rtpPrefix = 'a=rtpmap:' + pt + ' ';
        for (var j = 0; j < lines.length; j++) {
          if (lines[j].indexOf(rtpPrefix) === 0) {
            lines.splice(j + 1, 0, prefix + buildParams(''));
            break;
          }
        }
      }
      return lines.join(eol);
    }

    function applySenderAndJitterTuning(pc) {
      try {
        if (pc.getSenders) {
          pc.getSenders().forEach(function(sender) {
            if (sender.track && sender.track.kind === 'audio' && sender.getParameters && sender.setParameters) {
              try {
                var params = sender.getParameters();
                if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
                params.encodings[0].maxBitrate = 48000;
                params.encodings[0].priority = 'high';
                params.encodings[0].networkPriority = 'high';
                sender.setParameters(params).catch(function() {});
              } catch(e) {}
            }
          });
        }
      } catch(e) {}
    }

    async function acquireMicStream() {
      if (window.localStream && window.localStream.getAudioTracks()[0] && window.localStream.getAudioTracks()[0].readyState === 'live') {
        sendMessage('AUDIO_ACTIVE', { source: 'mic_cached' });
        return window.localStream;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;
      try {
        var s = await navigator.mediaDevices.getUserMedia(AUDIO_CONSTRAINTS);
        window.localStream = s;
        sendMessage('AUDIO_ACTIVE', { source: 'mic' });
        return s;
      } catch(err) {
        try {
          var fallback = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          window.localStream = fallback;
          sendMessage('AUDIO_ACTIVE', { source: 'mic_fallback' });
          return fallback;
        } catch(e2) {
          return null;
        }
      }
    }

    async function preWarmMic() {
      await acquireMicStream();
    }
    window.preWarmMic = preWarmMic;

    function ensureRemoteAudioPlaying() {
      var remoteAudio = document.getElementById('remoteAudio');
      if (remoteAudio && remoteAudio.srcObject) {
        remoteAudio.muted = false;
        remoteAudio.volume = 1.0;
        if (remoteAudio.paused) {
          remoteAudio.play().catch(function() {});
        }
      }
    }
    window.ensureRemoteAudioPlaying = ensureRemoteAudioPlaying;

    var prevInboundPacketsLost = 0;
    var prevInboundPacketsReceived = 0;
    var currentAdaptiveBitrate = 48000;

    function adaptBitrate(pc, targetBitrate) {
      if (currentAdaptiveBitrate === targetBitrate) return;
      currentAdaptiveBitrate = targetBitrate;
      try {
        if (pc.getSenders) {
          pc.getSenders().forEach(function(sender) {
            if (sender.track && sender.track.kind === 'audio' && sender.getParameters && sender.setParameters) {
              try {
                var params = sender.getParameters();
                if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
                params.encodings[0].maxBitrate = targetBitrate;
                sender.setParameters(params).catch(function() {});
              } catch(e) {}
            }
          });
        }
      } catch(e) {}
    }

    function startStatsMonitor(pc) {
      if (window.statsTimer) clearInterval(window.statsTimer);
      window.statsTimer = setInterval(async function() {
        if (!window.pc || window.pc !== pc) return;
        try {
          var stats = await pc.getStats();
          var inbound = null, outbound = null, pair = null;
          var byId = {};
          stats.forEach(function(s) { byId[s.id] = s; });
          stats.forEach(function(s) {
            if (s.type === 'inbound-rtp' && s.kind === 'audio') inbound = s;
            if (s.type === 'outbound-rtp' && s.kind === 'audio') outbound = s;
            if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.bytesSent > 0)) {
              var loc = byId[s.localCandidateId];
              var rem = byId[s.remoteCandidateId];
              pair = {
                localType: loc ? loc.candidateType : null,
                remoteType: rem ? rem.candidateType : null,
                rttMs: s.currentRoundTripTime != null ? Math.round(s.currentRoundTripTime * 1000) : null
              };
            }
          });
          if (inbound || outbound) {
            var currentLost = inbound ? (inbound.packetsLost || 0) : 0;
            var currentRecv = inbound ? (inbound.packetsReceived || 0) : 0;
            var deltaLost = Math.max(0, currentLost - prevInboundPacketsLost);
            var deltaRecv = Math.max(0, currentRecv - prevInboundPacketsReceived);
            prevInboundPacketsLost = currentLost;
            prevInboundPacketsReceived = currentRecv;

            var lossRate = (deltaLost + deltaRecv > 20) ? (deltaLost / (deltaLost + deltaRecv)) : 0;
            var rtt = pair && pair.rttMs != null ? pair.rttMs : 0;

            // Adaptive bitrate adjustments for mobile cellular stability
            if (lossRate > 0.08 || rtt > 380) {
              adaptBitrate(pc, 24000);
            } else if (lossRate > 0.03 || rtt > 220) {
              adaptBitrate(pc, 32000);
            } else if (lossRate < 0.01 && rtt < 160) {
              adaptBitrate(pc, 48000);
            }

            window.__lastVoipStats = {
              rttMs: pair ? pair.rttMs : null,
              pair: pair,
              packetsLost: currentLost,
              packetsReceived: currentRecv,
              jitterMs: inbound && inbound.jitter != null ? Math.round(inbound.jitter * 1000) : null,
              concealedSamples: inbound ? inbound.concealedSamples : 0,
              bytesSent: outbound ? outbound.bytesSent : 0,
              bytesReceived: inbound ? inbound.bytesReceived : 0,
              adaptiveBitrate: currentAdaptiveBitrate
            };
            sendMessage('STATS', window.__lastVoipStats);
          }
        } catch(e) {}
      }, 5000);
    }

    async function handleStartCall(offerSignal) {
      var signal = offerSignal;
      if (typeof signal === 'string') {
        try { signal = JSON.parse(signal); } catch(e) {}
      }
      if (signal && signal.signalData) signal = signal.signalData;
      if (signal && signal.signal) signal = signal.signal;

      if (!signal || !signal.sdp) {
        return;
      }

      if (window.statsTimer) {
        clearInterval(window.statsTimer);
        window.statsTimer = null;
      }
      if (window.pc) {
        try { window.pc.close(); } catch(e) {}
        window.pc = null;
      }
      window.isConnecting = true;

      try {
        // Create RTCPeerConnection immediately with bundle & pre-allocated ICE candidate pool
        var pc = new RTCPeerConnection({
          iceServers: window.ICE_SERVERS,
          iceCandidatePoolSize: 4,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require'
        });
        window.pc = pc;

        function ensureRemoteAudioPlaying() {
          var remoteAudio = document.getElementById('remoteAudio');
          if (remoteAudio && remoteAudio.srcObject) {
            remoteAudio.muted = false;
            remoteAudio.volume = 1.0;
            if (remoteAudio.paused) {
              remoteAudio.play().catch(function() {});
            }
          }
        }

        pc.ontrack = function(event) {
          var track = event.track;
          if (track) {
            track.enabled = true;
            track.onunmute = ensureRemoteAudioPlaying;
          }
          var mediaStream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
          var remoteAudio = document.getElementById('remoteAudio');
          if (remoteAudio) {
            try {
              remoteAudio.pause();
              remoteAudio.removeAttribute('src');
              remoteAudio.load();
            } catch(e) {}
            remoteAudio.srcObject = mediaStream;
            remoteAudio.muted = false;
            remoteAudio.volume = 1.0;
            remoteAudio.play().then(function() {
              sendMessage('AUDIO_ACTIVE', { source: 'remote_play' });
            }).catch(function() {});
          }
        };

        pc.onconnectionstatechange = function() {
          sendMessage('STATE', { state: pc.connectionState });
          if (pc.connectionState === 'connected') {
            ensureRemoteAudioPlaying();
            startStatsMonitor(pc);
            sendMessage('CONNECTED', {});
          } else if (pc.connectionState === 'disconnected') {
            sendMessage('STATE', { state: 'reconnecting' });
          }
        };

        pc.oniceconnectionstatechange = function() {
          sendMessage('ICE_STATE', { state: pc.iceConnectionState });
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            ensureRemoteAudioPlaying();
            startStatsMonitor(pc);
            sendMessage('CONNECTED', {});
            sendMessage('STATE', { state: 'connected' });
          } else if (pc.iceConnectionState === 'disconnected') {
            sendMessage('STATE', { state: 'reconnecting' });
          } else if (pc.iceConnectionState === 'failed') {
            sendMessage('STATE', { state: 'failed' });
          }
        };

        var answerDelivered = false;
        function deliverAnswer() {
          if (answerDelivered) return;
          if (!pc.localDescription || !pc.localDescription.sdp) return;
          answerDelivered = true;
          sendMessage('ANSWER_CREATED', {
            data: {
              type: pc.localDescription.type,
              sdp: pc.localDescription.sdp
            }
          });
        }

        pc.onicecandidate = function(event) {
          if (event.candidate) {
            sendMessage('ICE_CANDIDATE', {
              candidate: {
                candidate: event.candidate.candidate,
                sdpMid: event.candidate.sdpMid,
                sdpMLineIndex: event.candidate.sdpMLineIndex,
                usernameFragment: event.candidate.usernameFragment || null
              }
            });
          } else {
            deliverAnswer();
          }
        };

        // Run remote SDP tuning/setup IN PARALLEL with microphone acquisition for minimum connection latency
        var tunedRemote = new RTCSessionDescription({
          type: signal.type || 'offer',
          sdp: tuneOpusRemoteSdp(signal.sdp)
        });
        var results = await Promise.all([
          pc.setRemoteDescription(tunedRemote),
          acquireMicStream()
        ]);
        var micStream = results[1];
        var micTrack = (micStream && micStream.getAudioTracks()[0]) ? micStream.getAudioTracks()[0] : null;
        if (micTrack) {
          micTrack.enabled = !window.desiredMuted;
        }

        // Bind local mic track directly onto existing sendrecv transceiver cleanly (avoids duplicate audio m-lines)
        var attached = false;
        if (pc.getTransceivers) {
          var transceivers = pc.getTransceivers();
          for (var i = 0; i < transceivers.length; i++) {
            var t = transceivers[i];
            if (t.receiver && t.receiver.track && t.receiver.track.kind === 'audio') {
              t.direction = 'sendrecv';
              window.audioTransceiver = t;
              if (t.setCodecPreferences && window.RTCRtpSender && window.RTCRtpSender.getCapabilities) {
                try {
                  var caps = window.RTCRtpSender.getCapabilities('audio');
                  if (caps && caps.codecs) {
                    var opus = caps.codecs.filter(function(c) { return c.mimeType.toLowerCase() === 'audio/opus'; });
                    var rest = caps.codecs.filter(function(c) { return c.mimeType.toLowerCase() !== 'audio/opus'; });
                    if (opus.length > 0) t.setCodecPreferences(opus.concat(rest));
                  }
                } catch(e) {}
              }
              if (micTrack && t.sender && t.sender.replaceTrack) {
                try {
                  await t.sender.replaceTrack(micTrack);
                  attached = true;
                } catch(e) {}
              }
              break;
            }
          }
        }
        if (!attached && micStream && micTrack) {
          pc.addTrack(micTrack, micStream);
        }

        if (pendingCandidates.length > 0) {
          while (pendingCandidates.length > 0) {
            var queuedCand = pendingCandidates.shift();
            try {
              await pc.addIceCandidate(new RTCIceCandidate(queuedCand));
            } catch(err) {}
          }
        }

        var answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        applySenderAndJitterTuning(pc);

        // Immediately dispatch Answer SDP for zero-delay trickle ICE handshake
        deliverAnswer();

      } catch(err) {
        window.isConnecting = false;
        sendMessage('ERROR', { message: err.message || String(err) });
      }
    }
    window.handleStartCall = handleStartCall;

    async function handleRenegotiateOffer(offerSignal) {
      if (!window.pc || !offerSignal || !offerSignal.sdp) return;
      try {
        var tuned = new RTCSessionDescription({
          type: offerSignal.type || 'offer',
          sdp: tuneOpusRemoteSdp(offerSignal.sdp)
        });
        await window.pc.setRemoteDescription(tuned);
        var ans = await window.pc.createAnswer();
        await window.pc.setLocalDescription(ans);
        applySenderAndJitterTuning(window.pc);
        sendMessage('RENEGOTIATE_ANSWER', {
          data: {
            type: window.pc.localDescription.type,
            sdp: window.pc.localDescription.sdp
          }
        });
      } catch(err) {
        console.warn('[Engine] Renegotiation offer failed:', err && err.message ? err.message : err);
      }
    }
    window.handleRenegotiateOffer = handleRenegotiateOffer;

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
      } catch(e) {}
    }
    window.unlockAudio = unlockAudio;

    function handleSetMute(muted) {
      try {
        window.desiredMuted = Boolean(muted);
        console.log('[Engine] handleSetMute:', window.desiredMuted);
        if (window.localStream) {
          var tracks = window.localStream.getAudioTracks();
          for (var i = 0; i < tracks.length; i++) {
            tracks[i].enabled = !window.desiredMuted;
          }
        }
        if (window.pc && typeof window.pc.getSenders === 'function') {
          var senders = window.pc.getSenders();
          for (var j = 0; j < senders.length; j++) {
            var s = senders[j];
            if (s && s.track && s.track.kind === 'audio') {
              s.track.enabled = !window.desiredMuted;
            }
          }
        }
      } catch(e) {
        console.warn('[Engine] handleSetMute error:', e);
      }
    }
    window.handleSetMute = handleSetMute;

    function handleSetSpeaker(speakerOn) {
      console.log('[Engine] handleSetSpeaker:', speakerOn);
      ensureRemoteAudioPlaying();
      setTimeout(ensureRemoteAudioPlaying, 100);
      setTimeout(ensureRemoteAudioPlaying, 300);
      setTimeout(ensureRemoteAudioPlaying, 600);
    }
    window.handleSetSpeaker = handleSetSpeaker;

    function handleEndCall() {
      window.isConnecting = false;
      window.desiredMuted = false;
      pendingCandidates = [];
      prevInboundPacketsLost = 0;
      prevInboundPacketsReceived = 0;
      currentAdaptiveBitrate = 48000;
      if (window.statsTimer) {
        clearInterval(window.statsTimer);
        window.statsTimer = null;
      }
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
    if (!engineReadyEmitted) {
      engineReadyEmitted = true;
      clearInterval(readyCheckInterval);
      sendMessage('ENGINE_READY', { ts: Date.now() });
    }
  </script>
</body>
</html>`;

export const WebRTCAudioEngine = memo(forwardRef<WebRTCAudioEngineRef, Props>(({
  onAnswerCreated,
  onRenegotiateAnswer,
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
  const iceServersRef = useRef<any[] | null>(null);
  const hasAudioPermissionRef = useRef(false);
  const desiredSpeakerRef = useRef(false);

  const configureCallAudioMode = async (speakerOn: boolean, isStart = false) => {
    desiredSpeakerRef.current = speakerOn;
    if (Platform.OS === 'android') {
      if (CallAudioRouter) {
        try {
          if (isStart) {
            await CallAudioRouter.startCallAudio(speakerOn);
          } else {
            await CallAudioRouter.setSpeaker(speakerOn);
          }
        } catch (e) {
          if (__DEV__) console.log('[WebRTC Engine RN] CallAudioRouter failed:', e);
        }
      }
      return;
    }

    try {
      const { AudioModule } = await import('expo-audio');
      if (AudioModule?.setAudioModeAsync) {
        await AudioModule.setAudioModeAsync({
          playsInSilentMode: true,
          interruptionMode: 'mixWithOthers',
          allowsRecording: true,
          shouldPlayInBackground: true,
          allowsBackgroundRecording: true,
          shouldRouteThroughEarpiece: !speakerOn,
        });
      }
    } catch (e) {
      if (__DEV__) console.log('[WebRTC Engine RN] Audio mode setup skipped:', e);
    }
  };

  const flushIceServersRN = () => {
    if (!isEngineReadyRef.current || !iceServersRef.current?.length) return;
    webViewRef.current?.injectJavaScript(`if (typeof setIceServers === "function") setIceServers(${JSON.stringify(iceServersRef.current)}); true;`);
  };

  const flushPendingCandidatesRN = () => {
    if (!isEngineReadyRef.current) return;
    while (pendingCandidatesRNRef.current.length > 0) {
      const cand = pendingCandidatesRNRef.current.shift();
      if (cand) {
        if (__DEV__) console.log('[WebRTC Engine RN] Flushing queued candidate to WebView engine');
        const script = `handleAddIceCandidate(${JSON.stringify(cand)}); true;`;
        webViewRef.current?.injectJavaScript(script);
      }
    }
  };

  const doInjectStartCall = (offerSignal: any) => {
    if (__DEV__) console.log('[WebRTC Engine RN] Injecting handleStartCall into WebView');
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
      isConnectingRef.current = true;

      if (Platform.OS === 'android' && !hasAudioPermissionRef.current) {
        try {
          const hasPermission = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
          if (hasPermission) {
            hasAudioPermissionRef.current = true;
          } else {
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
            hasAudioPermissionRef.current = granted === PermissionsAndroid.RESULTS.GRANTED;
          }
        } catch (e) {
          if (__DEV__) console.warn('[WebRTC Engine RN] Android audio permission error:', e);
        }
      }

      if (!isConnectingRef.current) return;

      // Configure native full-duplex voice call audio session BEFORE mic capture initializes
      await configureCallAudioMode(false, true);
      if (!isConnectingRef.current) {
        if (Platform.OS === 'android' && CallAudioRouter?.stopCallAudio) {
          CallAudioRouter.stopCallAudio().catch(() => {});
        }
        return;
      }

      if (isEngineReadyRef.current) {
        flushIceServersRN();
        doInjectStartCall(offerSignal);
      } else {
        pendingOfferRef.current = offerSignal;
      }
    },

    handleRenegotiateOffer: async (offerSignal: any) => {
      if (!offerSignal || !isEngineReadyRef.current) return;
      webViewRef.current?.injectJavaScript(`if (typeof handleRenegotiateOffer === "function") handleRenegotiateOffer(${JSON.stringify(offerSignal)}); true;`);
    },

    setIceServers: (servers: any[]) => {
      if (Array.isArray(servers) && servers.length > 0) {
        iceServersRef.current = servers;
        flushIceServersRN();
      }
    },

    preWarmMic: () => {
      if (__DEV__) console.log('[WebRTC Engine RN] preWarmMic triggered');
      webViewRef.current?.injectJavaScript('if (typeof preWarmMic === "function") preWarmMic(); true;');
    },

    unlockAudio: () => {
      if (__DEV__) console.log('[WebRTC Engine RN] unlockAudio triggered');
      webViewRef.current?.injectJavaScript('if (typeof unlockAudio === "function") unlockAudio(); true;');
    },

    endCall: () => {
      isConnectingRef.current = false;
      desiredSpeakerRef.current = false;
      pendingOfferRef.current = null;
      pendingCandidatesRNRef.current = [];
      webViewRef.current?.injectJavaScript('handleEndCall(); true;');
      if (Platform.OS === 'android' && CallAudioRouter?.stopCallAudio) {
        CallAudioRouter.stopCallAudio().catch(() => {});
        return;
      }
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
      if (Platform.OS === 'android' && CallAudioRouter?.setMicrophoneMute) {
        CallAudioRouter.setMicrophoneMute(Boolean(muted)).catch(() => {});
      }
      webViewRef.current?.injectJavaScript(`if (typeof handleSetMute === "function") { handleSetMute(${Boolean(muted)}); } true;`);
    },

    setSpeaker: async (speakerOn: boolean) => {
      await configureCallAudioMode(speakerOn, false);
      webViewRef.current?.injectJavaScript(`
        if (typeof handleSetSpeaker === "function") handleSetSpeaker(${speakerOn});
        if (typeof ensureRemoteAudioPlaying === "function") ensureRemoteAudioPlaying();
        true;
      `);
    },

    addIceCandidate: (candidate: any) => {
      if (!candidate) return;
      if (isEngineReadyRef.current) {
        const script = `handleAddIceCandidate(${JSON.stringify(candidate)}); true;`;
        webViewRef.current?.injectJavaScript(script);
      } else {
        if (__DEV__) console.log('[WebRTC Engine RN] Engine not ready, queueing ICE candidate in RN');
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
        if (__DEV__) console.log('[WebRTC Engine RN] Engine ready signal received');
        isEngineReadyRef.current = true;
        flushIceServersRN();
        flushPendingCandidatesRN();
        if (pendingOfferRef.current) {
          const offer = pendingOfferRef.current;
          pendingOfferRef.current = null;
          doInjectStartCall(offer);
        }
      } else if (data.type === 'ANSWER_CREATED') {
        onAnswerCreated(data.data);
      } else if (data.type === 'RENEGOTIATE_ANSWER') {
        if (onRenegotiateAnswer) {
          onRenegotiateAnswer(data.data);
        } else {
          onAnswerCreated(data.data);
        }
      } else if (data.type === 'ICE_CANDIDATE') {
        if (onIceCandidate && data.candidate) {
          onIceCandidate(data.candidate);
        }
      } else if (data.type === 'AUDIO_ACTIVE') {
        if (Platform.OS === 'android' && CallAudioRouter?.reapplySpeaker) {
          CallAudioRouter.reapplySpeaker().catch(() => {});
        }
      } else if (data.type === 'CONNECTED') {
        if (Platform.OS === 'android' && CallAudioRouter?.reapplySpeaker) {
          CallAudioRouter.reapplySpeaker().catch(() => {});
        }
        onCallConnected();
      } else if (data.type === 'STATE') {
        onConnectionStateChange(data.state);
      } else if (data.type === 'STATS') {
        // Monitored network health stats from WebRTC peer connection
      } else if (data.type === 'ERROR') {
        console.error('[WebRTC Engine RN] Error received:', data.message);
        isConnectingRef.current = false;
        onError(data.message);
      }
    } catch (e) {
      if (__DEV__) console.warn('[WebRTC Engine RN] WebView engine parse error:', e);
    }
  };

  useEffect(() => {
    return () => {
      isConnectingRef.current = false;
      if (Platform.OS === 'android' && CallAudioRouter?.stopCallAudio) {
        CallAudioRouter.stopCallAudio().catch(() => {});
      }
    };
  }, []);

  // Memoize source so 1s callDuration timer renders never re-serialize WEBRTC_HTML across RN bridge
  const webViewSource = useMemo(() => ({ html: WEBRTC_HTML, baseUrl: 'https://notifymehh.vercel.app' }), []);
  const TRUSTED_WEBRTC_HOSTS = useMemo(
    () => new Set(['notifymehh.vercel.app', 'notifyme-api-px9n.onrender.com', 'getnotifye.com', 'www.getnotifye.com']),
    []
  );

  const handleShouldStartLoad = (request: any) => {
    const url = String(request?.url || '');
    if (!url || url === 'about:blank') return true;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && TRUSTED_WEBRTC_HOSTS.has(parsed.hostname.toLowerCase());
    } catch {
      return false;
    }
  };

  return (
    <View style={styles.hiddenContainer} pointerEvents="none">
      <WebView
        ref={webViewRef}
        source={webViewSource}
        onMessage={handleMessage}
        originWhitelist={['https://notifymehh.vercel.app', 'https://notifyme-api-px9n.onrender.com', 'https://getnotifye.com', 'about:blank']}
        onShouldStartLoadWithRequest={handleShouldStartLoad}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        cacheEnabled={true}
        mixedContentMode="never"
        androidLayerType="none"
        ignoreSilentHardwareSwitch={true}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grantIfSameHostElseDeny"
        {...({
          onPermissionRequest: (request: any) => {
            try {
              const origin = String(request?.origin || '').trim();
              const parsedOrigin = origin ? new URL(origin) : null;
              const originOk = Boolean(
                parsedOrigin &&
                parsedOrigin.protocol === 'https:' &&
                TRUSTED_WEBRTC_HOSTS.has(parsedOrigin.hostname.toLowerCase())
              );
              const resources = Array.isArray(request?.resources) ? request.resources : [];
              const audioOnly = resources.filter((r: string) => /AUDIO_CAPTURE/i.test(String(r)));
              if (originOk && audioOnly.length > 0) {
                request?.grant?.(audioOnly);
              } else {
                request?.deny?.();
              }
            } catch {
              request?.deny?.();
            }
          }
        } as any)}
        onLoadEnd={() => {
          setTimeout(() => {
            if (!isEngineReadyRef.current) {
              isEngineReadyRef.current = true;
              flushIceServersRN();
              flushPendingCandidatesRN();
              if (pendingOfferRef.current) {
                const offer = pendingOfferRef.current;
                pendingOfferRef.current = null;
                doInjectStartCall(offer);
              }
            }
          }, 100);
        }}
        style={styles.hiddenWebView}
      />
    </View>
  );
}));

const styles = StyleSheet.create({
  hiddenContainer: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 1,
    height: 1,
    opacity: 1,
    backgroundColor: 'transparent',
    zIndex: -1,
    overflow: 'hidden',
  },
  hiddenWebView: {
    width: 1,
    height: 1,
    backgroundColor: 'transparent',
  }
});
