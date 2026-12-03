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

    function safeArgToString(a) {
      if (a instanceof Error) return a.name + ': ' + a.message;
      if (typeof a === 'object' && a !== null) {
        try { return JSON.stringify(a); } catch (e) { return String(a); }
      }
      return String(a);
    }

    (function() {
      var origLog = console.log;
      var origWarn = console.warn;
      var origError = console.error;

      console.log = function() {
        var str = Array.prototype.slice.call(arguments).map(safeArgToString).join(' ');
        origLog.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine] ' + str });
      };

      console.warn = function() {
        var str = Array.prototype.slice.call(arguments).map(safeArgToString).join(' ');
        origWarn.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine Warn] ' + str });
      };

      console.error = function() {
        var str = Array.prototype.slice.call(arguments).map(safeArgToString).join(' ');
        origError.apply(console, arguments);
        sendMessage('LOG', { msg: '[Engine Err] ' + str });
      };

      window.onerror = function(msg, url, line, col) {
        sendMessage('LOG', { msg: '[Engine Exception] ' + msg + ' at ' + line + ':' + col });
        return false;
      };
    })();

    var engineReadySent = false;
    var readyCheckInterval = setInterval(function() {
      flushQueue();
      if (!engineReadySent && window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        engineReadySent = true;
        sendMessage('ENGINE_READY', { ts: Date.now() });
        clearInterval(readyCheckInterval);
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
    window.isMutedState = false;
    window.pendingCandidates = [];
    window.callGeneration = 0;

    var ICE_SERVERS = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun4.l.google.com:19302' }
    ];

    function setIceServers(servers) {
      if (Array.isArray(servers) && servers.length > 0) {
        ICE_SERVERS = servers;
      }
    }
    window.setIceServers = setIceServers;

    try {
      fetch('https://notifyme-api-px9n.onrender.com/api/calls/ice-servers')
        .then(function(r) { return r.json(); })
        .then(function(d) {
          if (d && Array.isArray(d.iceServers) && d.iceServers.length > 0) {
            ICE_SERVERS = d.iceServers;
          }
        })
        .catch(function() {});
    } catch (e) {}

    function flushPendingCandidates(pc) {
      if (!pc || !pc.remoteDescription) return;
      while (window.pendingCandidates.length > 0) {
        var cand = window.pendingCandidates.shift();
        if (cand) {
          pc.addIceCandidate(new RTCIceCandidate(cand)).catch(function(e) {
            console.warn('[Engine] Error flushing remote candidate:', e);
          });
        }
      }
    }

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

      var myGen = ++window.callGeneration;
      window.pendingCandidates = [];

      if (window.pc) {
        try { window.pc.close(); } catch(e) {}
        window.pc = null;
      }
      if (window.localStream) {
        try { window.localStream.getTracks().forEach(function(t) { t.stop(); }); } catch(e) {}
        window.localStream = null;
      }
      window.isConnecting = true;

      try {
        var pc = new RTCPeerConnection({
          iceServers: ICE_SERVERS,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require'
        });
        window.pc = pc;

        pc.ontrack = function(event) {
          if (window.callGeneration !== myGen) return;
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
          sendMessage('CONNECTED', {});
        };

        pc.onconnectionstatechange = function() {
          if (window.callGeneration !== myGen) return;
          console.log('[Engine] pc connectionState change:', pc.connectionState);
          sendMessage('STATE', { state: pc.connectionState });
          if (pc.connectionState === 'connected') {
            sendMessage('CONNECTED', {});
          }
        };

        pc.oniceconnectionstatechange = function() {
          if (window.callGeneration !== myGen) return;
          console.log('[Engine] pc iceConnectionState change:', pc.iceConnectionState);
          sendMessage('ICE_STATE', { state: pc.iceConnectionState });
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            sendMessage('CONNECTED', {});
          }
        };

        var answerDelivered = false;
        function deliverAnswer() {
          if (answerDelivered || window.callGeneration !== myGen) return;
          if (!pc.localDescription) return;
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
          if (window.callGeneration !== myGen) return;
          if (event.candidate) {
            sendMessage('ICE_CANDIDATE', { candidate: event.candidate });
            setTimeout(deliverAnswer, 80);
          } else {
            deliverAnswer();
          }
        };

        // 1. Apply remote description FIRST per Unified Plan JSEP (RFC 8829)
        console.log('[Engine] Setting remote description (offer)...');
        await pc.setRemoteDescription(new RTCSessionDescription(signal));
        if (window.callGeneration !== myGen || window.pc !== pc) return;
        flushPendingCandidates(pc);

        // 2. Acquire local microphone before creating answer so transceiver is associated as sendrecv
        var micStream = null;
        var gumPromise = null;
        try {
          if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
            gumPromise = navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
              video: false
            });
          } else if (navigator.getUserMedia) {
            gumPromise = new Promise(function(res, rej) {
              navigator.getUserMedia({ audio: true, video: false }, res, rej);
            });
          }
          if (gumPromise) {
            var timedOut = false;
            var timeoutPromise = new Promise(function(_, rej) {
              setTimeout(function() { timedOut = true; rej(new Error('Mic timeout 2500ms')); }, 2500);
            });
            gumPromise.then(function(lateStream) {
              if (timedOut || window.callGeneration !== myGen || window.pc !== pc) {
                try { lateStream.getTracks().forEach(function(t) { t.stop(); }); } catch(e) {}
              }
            }).catch(function() {});
            micStream = await Promise.race([gumPromise, timeoutPromise]);
          }
        } catch (err) {
          console.warn('[Engine] DSP microphone acquisition fallback:', err.message || err);
          if (window.callGeneration === myGen && window.pc === pc && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
            try {
              micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            } catch (e2) {
              console.warn('[Engine] Basic mic fallback error:', e2.message || e2);
            }
          }
        }

        if (window.callGeneration !== myGen || window.pc !== pc) {
          if (micStream) {
            try { micStream.getTracks().forEach(function(t) { t.stop(); }); } catch(e) {}
          }
          return;
        }

        var micTrack = null;
        if (micStream) {
          window.localStream = micStream;
          micTrack = micStream.getAudioTracks()[0] || null;
          if (micTrack) {
            micTrack.enabled = !window.isMutedState;
          }
        }

        // 3. Bind local audio track onto the offer's existing audio transceiver (Unified Plan)
        var attached = false;
        if (pc.getTransceivers) {
          var transceivers = pc.getTransceivers();
          for (var i = 0; i < transceivers.length; i++) {
            var tr = transceivers[i];
            if (tr.receiver && tr.receiver.track && tr.receiver.track.kind === 'audio') {
              tr.direction = 'sendrecv';
              window.audioTransceiver = tr;
              if (micTrack && tr.sender && tr.sender.replaceTrack) {
                await tr.sender.replaceTrack(micTrack);
                attached = true;
              }
              break;
            }
          }
        }
        if (!attached && micTrack && micStream) {
          pc.addTrack(micTrack, micStream);
        }

        // 4. Create and set local answer SDP
        console.log('[Engine] Generating answer SDP...');
        var answer = await pc.createAnswer();
        if (window.callGeneration !== myGen || window.pc !== pc) return;
        await pc.setLocalDescription(answer);
        console.log('[Engine] Local answer SDP set successfully');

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
      if (window.pc && window.pc.remoteDescription) {
        try {
          window.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(function(e) {
            console.warn('[Engine] Error adding remote candidate:', e);
          });
        } catch(e) {
          console.warn('[Engine] RTCIceCandidate parse error:', e);
        }
      } else {
        window.pendingCandidates.push(candidate);
      }
    }
    window.handleAddIceCandidate = handleAddIceCandidate;

    function handleSetMute(muted) {
      window.isMutedState = !!muted;
      console.log('[Engine] handleSetMute:', window.isMutedState);
      if (window.localStream) {
        window.localStream.getAudioTracks().forEach(function(t) {
          t.enabled = !window.isMutedState;
        });
      }
    }
    window.handleSetMute = handleSetMute;

    function handleEndCall() {
      console.log('[Engine] handleEndCall terminating resources');
      window.callGeneration++;
      window.isConnecting = false;
      window.isMutedState = false;
      window.pendingCandidates = [];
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
      window.audioTransceiver = null;
      var remoteAudio = document.getElementById('remoteAudio');
      if (remoteAudio) {
        try { remoteAudio.pause(); } catch(e) {}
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
        } else if (msg.type === 'SET_ICE_SERVERS') {
          setIceServers(msg.iceServers);
        } else if (msg.type === 'END_CALL') {
          handleEndCall();
        }
      } catch (e) {}
    }

    document.addEventListener('message', handleMessage);
    window.addEventListener('message', handleMessage);
