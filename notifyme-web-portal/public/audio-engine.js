    // Bridge logger: forwards everything to React Native console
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
        console.log('handleStartCall starting, offerSignal parsing...');
        var signal = offerSignal;
        if (typeof signal === 'string') {
          try { signal = JSON.parse(signal); } catch(e) {}
        }
        if (signal && signal.signalData) signal = signal.signalData;
        if (signal && signal.signal) signal = signal.signal;

        if (!signal || !signal.sdp) {
          throw new Error('Invalid offer signal received: ' + JSON.stringify(signal));
        }

        // Clean up any stale sessions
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
          console.log('Microphone acquired with active DSP suppression');
        } catch(err1) {
          console.warn('Advanced constraints rejected, falling back to audio: true', err1);
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            console.log('Microphone acquired with basic constraints');
          } catch(err2) {
            console.error('All getUserMedia attempts failed:', err2);
            window.isConnecting = false;
            sendMessage('ERROR', { message: 'Mic permission failed: ' + (err2.message || err2) });
            return;
          }
        }
        window.localStream = stream;

        // 2. Initialize RTCPeerConnection with Google & Mozilla STUN servers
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

        // 3. Attach local audio tracks
        stream.getTracks().forEach(function(track) {
          pc.addTrack(track, stream);
        });

        // 4. Remote audio playback on incoming track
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

          // Web Audio API routing backup for reliable mobile playback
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

    // Message dispatcher for React Native injectJavaScript or postMessage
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
