import React, { useState, useEffect, useRef } from 'react';
import { Routes, Route, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import Peer from 'simple-peer/simplepeer.min.js';
import { Shield, Phone, MessageSquare, MapPin, Send, CheckCircle, PhoneOff, Camera, Image as ImageIcon, Lock, ScanLine, ShieldCheck, ChevronRight, Mic, MicOff, Volume2, VolumeX, Paperclip, X, CheckCheck } from 'lucide-react';
import { Html5QrcodeScanner } from 'html5-qrcode';
import './index.css';

const API_BASE = 'https://notifyme-api-px9n.onrender.com/api';
const socket = io('https://notifyme-api-px9n.onrender.com');

// Helper for WhatsApp-style message time (e.g., "10:45 AM")
const formatMessageTime = (dateStr?: string) => {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch {
    return '';
  }
};

interface TagData {
  id: string;
  name: string;
  status: string;
  ownerId?: string;
  ownerName: string;
  isPremium?: boolean;
  allowMessages?: boolean;
  allowAudioCalls?: boolean;
  allowVideoCalls?: boolean;
  allowImageSharing?: boolean;
  allowVoiceNotes?: boolean;
  allowLocationShare?: boolean;
}

const GetNotifyeLogo = ({ size = 48 }: { size?: number }) => (
    <div style={{ width: size, height: size, borderRadius: '50%', background: 'linear-gradient(135deg, #1d9bf0 0%, #005bb5 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
        <ShieldCheck size={size * 0.55} color="white" />
    </div>
);

function ScannerProfile() {
  const { uuid } = useParams<{ uuid: string }>();
  
  const [tagData, setTagData] = useState<TagData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorState, setErrorState] = useState<{ message: string, placeholderMessage?: string } | null>(null);
  
  // Messaging state
  const [showMsgInput, setShowMsgInput] = useState<boolean>(false);
  const [message, setMessage] = useState<string>('');
  const [isSendingMsg, setIsSendingMsg] = useState<boolean>(false);
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const scannerId = useRef<string>(localStorage.getItem('scannerId') || "anon_" + Math.random().toString(36).substr(2, 9));
  
  const [chatStatus, setChatStatus] = useState<string>('open');
  const [ownerIsTyping, setOwnerIsTyping] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingTime, setRecordingTime] = useState<number>(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchMessages = async () => {
    if (!uuid) return;
    try {
      const res = await axios.get(`${API_BASE}/messages/scanner/${uuid}/${scannerId.current}`);
      setChatMessages(res.data);
    } catch (e) {}
  };

  useEffect(() => {
    localStorage.setItem('scannerId', scannerId.current);
  }, []);

  useEffect(() => {
      let interval: any;
      if (uuid && showMsgInput) {
          fetchMessages();
          interval = setInterval(fetchMessages, 2000);
      }
      return () => clearInterval(interval);
  }, [uuid, showMsgInput]);
  
  // WebRTC Call States
  const [isCalling, setIsCalling] = useState<boolean>(false);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [callAccepted, setCallAccepted] = useState<boolean>(false);
  const [isRingingConfirmed, setIsRingingConfirmed] = useState<boolean>(false);
  const [callTerminationState, setCallTerminationState] = useState<'none' | 'ended' | 'declined' | 'failed' | 'reconnecting'>('none');
  const [callDuration, setCallDuration] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState<boolean>(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ownerAudio = useRef<HTMLAudioElement | null>(null);
  const connectionRef = useRef<any>(null);
  const pendingAnswerRef = useRef<any>(null);
  const pendingCandidatesRef = useRef<any[]>([]);
  const recipientTargetRef = useRef<string | null>(null);
  const remoteAudioSourceRef = useRef<any>(null);
  const remoteStreamAttachedRef = useRef<boolean>(false);
  const gainNodeRef = useRef<GainNode | null>(null);
  const currentCallIdRef = useRef<string | null>(null);
  const callAcceptedRef = useRef<boolean>(false);

  useEffect(() => {
    callAcceptedRef.current = callAccepted;
  }, [callAccepted]);

  useEffect(() => {
    let timer: any = null;
    if (callAccepted) {
      timer = setInterval(() => {
        setCallDuration(prev => prev + 1);
      }, 1000);
    } else {
      setCallDuration(0);
      setIsMuted(false);
      setIsSpeakerOn(false);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [callAccepted]);

  const toggleMute = () => {
    const next = !isMuted;
    if (stream) {
      stream.getAudioTracks().forEach(track => {
        track.enabled = !next;
      });
    }
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach(track => {
        track.enabled = !next;
      });
    }
    setIsMuted(next);
  };

  const toggleSpeaker = () => {
    setIsSpeakerOn(prev => {
      const next = !prev;
      if (gainNodeRef.current && window.audioCtx) {
        gainNodeRef.current.gain.setValueAtTime(next ? 3.0 : 1.0, window.audioCtx.currentTime);
      }
      if (ownerAudio.current) {
        ownerAudio.current.volume = next ? 1.0 : 0.8;
      }
      return next;
    });
  };

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  useEffect(() => {
    const fetchTag = async () => {
      try {
        const res = await axios.get(`${API_BASE}/tags/${uuid}`, {
            headers: { 'x-scanner-id': scannerId.current }
        });
        setTagData(res.data);
        setLoading(false);
      } catch (err: any) {
        if (err.response && err.response.status === 403) {
            setErrorState({ message: err.response.data.message, placeholderMessage: err.response.data.placeholderMessage });
        } else if (err.response && err.response.status === 429) {
            setErrorState({ message: 'Too many requests. Please try again later.' });
        } else {
            setErrorState({ message: 'This QR code is invalid or no longer exists.' });
        }
        setLoading(false);
      }
    };
    if (uuid) fetchTag();
  }, [uuid]);

  useEffect(() => {
    const handleCallAccepted = (signal: any) => {
      console.log('[VoIP Scanner] Received call-accepted event from server:', signal);
      if (signal?.callId) currentCallIdRef.current = signal.callId;
      setIsConnecting(true);
      setIsRingingConfirmed(true);
      if (signal?.recipientSocketId) {
        recipientTargetRef.current = signal.recipientSocketId;
      } else if (signal?.ownerId) {
        recipientTargetRef.current = signal.ownerId;
      }
      let s = signal;
      if (typeof s === 'string') {
        try { s = JSON.parse(s); } catch (e) {}
      }
      if (s && s.signalData) s = s.signalData;
      if (s && s.signal) s = s.signal;

      if (connectionRef.current) {
        try {
          connectionRef.current.signal(s);
          console.log('[VoIP Scanner] Successfully signaled answer to connectionRef peer');
        } catch (e) {
          console.error('[VoIP Scanner] Error applying answer signal to peer:', e);
        }
      } else {
        console.warn('[VoIP Scanner] connectionRef.current is not ready when call-accepted arrived, buffering answer');
        pendingAnswerRef.current = s;
      }
    };

    const handleRecipientAnswered = (data?: any) => {
      console.log('[VoIP Scanner] Recipient answered call notification! Transitioning to connecting...', data);
      if (data?.callId) currentCallIdRef.current = data.callId;
      if (data?.recipientSocketId) {
        recipientTargetRef.current = data.recipientSocketId;
      }
      setIsConnecting(true);
      setIsRingingConfirmed(true);
    };

    const handleRinging = (data?: any) => {
      console.log('[VoIP Scanner] Ringing confirmed by server:', data);
      if (data?.callId) currentCallIdRef.current = data.callId;
      setIsRingingConfirmed(true);
    };

    const handleIceCandidate = (data: any) => {
      if (!data) return;
      let cand = data.candidate || data;
      if (!cand) return;
      if (typeof cand === 'object' && cand.candidate === '') return;
      console.log('[VoIP Scanner] Received incoming remote ICE candidate:', cand);

      if (!connectionRef.current) {
        console.log('[VoIP Scanner] Queueing remote ICE candidate (peer not ready yet)');
        pendingCandidatesRef.current.push(cand);
        return;
      }

      try {
        if (cand.candidate && typeof cand.candidate === 'object') {
          connectionRef.current.signal(cand);
        } else if (typeof cand === 'object' && ('sdpMid' in cand || 'sdpMLineIndex' in cand || 'candidate' in cand)) {
          connectionRef.current.signal({ candidate: cand });
        } else if (typeof cand === 'string') {
          connectionRef.current.signal({ candidate: { candidate: cand } });
        } else {
          connectionRef.current.signal(cand);
        }
      } catch (e) {
        console.warn('[VoIP Scanner] Error adding ICE candidate to peer:', e);
      }
    };

    const handleOwnerOffline = () => {
      console.log('[VoIP Scanner] Owner offline');
      setCallTerminationState('failed');
      if (remoteAudioSourceRef.current) {
        try { remoteAudioSourceRef.current.disconnect(); } catch (e) {}
        remoteAudioSourceRef.current = null;
      }
      if (ownerAudio.current) {
        ownerAudio.current.srcObject = null;
      }
      if (connectionRef.current) {
        try { connectionRef.current.destroy(); } catch (e) {}
        connectionRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
      setStream(null);
      fetchMessages();
      setTimeout(() => {
        setIsCalling(false);
        setIsConnecting(false);
        setCallAccepted(false);
        setIsRingingConfirmed(false);
        setCallTerminationState('none');
      }, 1500);
    };

    const handleCallRejected = (data?: any) => {
      console.log('[VoIP Scanner] Owner declined call:', data);
      if (data?.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) {
        console.log('[VoIP Scanner] Ignoring stale call-rejected event');
        return;
      }
      currentCallIdRef.current = null;
      setCallTerminationState('declined');
      remoteStreamAttachedRef.current = false;
      if (remoteAudioSourceRef.current) {
        try { remoteAudioSourceRef.current.disconnect(); } catch (e) {}
        remoteAudioSourceRef.current = null;
      }
      if (ownerAudio.current) {
        ownerAudio.current.srcObject = null;
      }
      if (connectionRef.current) {
        try { connectionRef.current.destroy(); } catch (e) {}
        connectionRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
      setStream(null);
      fetchMessages();
      setTimeout(() => {
        setIsCalling(false);
        setIsConnecting(false);
        setCallAccepted(false);
        setIsRingingConfirmed(false);
        setCallTerminationState('none');
      }, 1200);
    };

    const handleCallEnded = (data?: any) => {
      console.log('[VoIP Scanner] Remote ended the call:', data);
      if (data?.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) {
        console.log('[VoIP Scanner] Ignoring stale call-ended event');
        return;
      }
      currentCallIdRef.current = null;
      setCallTerminationState('ended');
      remoteStreamAttachedRef.current = false;
      if (remoteAudioSourceRef.current) {
        try { remoteAudioSourceRef.current.disconnect(); } catch (e) {}
        remoteAudioSourceRef.current = null;
      }
      if (ownerAudio.current) {
        ownerAudio.current.srcObject = null;
      }
      if (connectionRef.current) {
        try { connectionRef.current.destroy(); } catch (e) {}
        connectionRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
      setStream(null);
      fetchMessages();
      setTimeout(() => {
        setIsCalling(false);
        setIsConnecting(false);
        setCallAccepted(false);
        setIsRingingConfirmed(false);
        setCallTerminationState('none');
      }, 1200);
    };

    socket.on('call-accepted', handleCallAccepted);
    socket.on('recipient-answered', handleRecipientAnswered);
    socket.on('ringing', handleRinging);
    socket.on('ringing-push', handleRinging);
    socket.on('ice-candidate', handleIceCandidate);
    socket.on('owner-offline', handleOwnerOffline);
    socket.on('call-rejected', handleCallRejected);
    socket.on('call-ended', handleCallEnded);

    return () => {
      socket.off('call-accepted', handleCallAccepted);
      socket.off('recipient-answered', handleRecipientAnswered);
      socket.off('ringing', handleRinging);
      socket.off('ringing-push', handleRinging);
      socket.off('ice-candidate', handleIceCandidate);
      socket.off('owner-offline', handleOwnerOffline);
      socket.off('call-rejected', handleCallRejected);
      socket.off('call-ended', handleCallEnded);
    };
  }, []);

  useEffect(() => {
    const handleScannerMsg = (msg: any) => {
      setChatMessages(prev => {
        if (prev.find(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    };
    socket.on(`scanner-${scannerId.current}-new-message`, handleScannerMsg);

    if (chatMessages.length > 0 && chatMessages[0].conversationId) {
      socket.on(`conversation-${chatMessages[0].conversationId}`, (data: any) => {
        if (data.action === 'status_changed') {
          setChatStatus(data.status);
        } else if (data.id) {
          setChatMessages(prev => {
            if (prev.find((m: any) => m.id === data.id)) return prev;
            return [...prev, data];
          });
        }
      });
    }
    socket.on('typing', (data: any) => {
      if (data.from !== socket.id) setOwnerIsTyping(true);
    });
    socket.on('stop-typing', (data: any) => {
      if (data.from !== socket.id) setOwnerIsTyping(false);
    });

    return () => {
      socket.off(`scanner-${scannerId.current}-new-message`, handleScannerMsg);
      if (chatMessages.length > 0) socket.off(`conversation-${chatMessages[0].conversationId}`);
      socket.off('typing');
      socket.off('stop-typing');
    };
  }, [chatMessages]);

  const initiateCall = () => {
    if (isCalling) {
      console.log('Call already in progress');
      return;
    }
    setCallTerminationState('none');
    setIsCalling(true);
    setIsRingingConfirmed(false);

    // Unlock HTML5 <audio> element during direct user touch gesture with a silent audio prime to comply with mobile autoplay policies
    if (ownerAudio.current) {
      try {
        if (!ownerAudio.current.src && !ownerAudio.current.srcObject) {
          ownerAudio.current.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
        }
        ownerAudio.current.play().catch(() => {});
      } catch (e) {}
    }

    // Unlock Web Audio API context during user gesture to comply with mobile autoplay policies
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        if (!window.audioCtx || window.audioCtx.state === 'closed') window.audioCtx = new AudioCtx();
        if (window.audioCtx.state === 'suspended') window.audioCtx.resume();
      }
    } catch (e) {}

    if (tagData) {
      // Send instant ringing alert to wake recipient up without waiting for ICE gathering
      socket.emit('call-ringing', {
        tagId: tagData.id,
        callerId: socket.id,
        scannerId: scannerId.current
      });
    }

    navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 48000
      }
    }).then((currentStream) => {
      setStream(currentStream);
      streamRef.current = currentStream;

      const peer = new Peer({
        initiator: true,
        trickle: true,
        stream: currentStream,
        config: {
          iceServers: [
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
          ]
        }
      });

      connectionRef.current = peer;

      // Drain any buffered answer signal that arrived before peer was ready
      if (pendingAnswerRef.current) {
        console.log('[VoIP Scanner] Draining buffered answer signal to peer');
        try {
          peer.signal(pendingAnswerRef.current);
          pendingAnswerRef.current = null;
        } catch(e) {
          console.warn('[VoIP Scanner] Error applying buffered answer:', e);
        }
      }

      // Drain any buffered remote ICE candidates that arrived before peer was ready
      while (pendingCandidatesRef.current.length > 0) {
        const cand = pendingCandidatesRef.current.shift();
        try {
          if (cand.candidate && typeof cand.candidate === 'object') {
            peer.signal(cand);
          } else if (typeof cand === 'object' && ('sdpMid' in cand || 'sdpMLineIndex' in cand || 'candidate' in cand)) {
            peer.signal({ candidate: cand });
          } else if (typeof cand === 'string') {
            peer.signal({ candidate: { candidate: cand } });
          } else {
            peer.signal(cand);
          }
        } catch(e) {
          console.warn('[VoIP Scanner] Error applying buffered candidate:', e);
        }
      }

      // Underlying RTCPeerConnection state monitoring
      if ((peer as any)._pc) {
        const pc = (peer as any)._pc;
        try {
          const origAdd = pc.addIceCandidate.bind(pc);
          pc.addIceCandidate = function(cand: any) {
            return origAdd(cand).catch((err: any) => {
              console.warn('[VoIP Scanner] Harmless ICE candidate addition ignored:', err?.message || err);
            });
          };
        } catch(e) {}

        pc.onconnectionstatechange = () => {
          console.log('[VoIP Scanner] Underlying peer connectionState:', pc.connectionState);
          if (pc.connectionState === 'connected') {
            setCallAccepted(true);
            setIsConnecting(false);
            setCallTerminationState('none');
          } else if (pc.connectionState === 'disconnected') {
            setCallTerminationState('reconnecting');
          } else if (pc.connectionState === 'failed') {
            setCallTerminationState('failed');
            setTimeout(() => endCall(), 1500);
          }
        };
        pc.oniceconnectionstatechange = () => {
          console.log('[VoIP Scanner] Underlying peer iceConnectionState:', pc.iceConnectionState);
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            setCallAccepted(true);
            setIsConnecting(false);
            setCallTerminationState('none');
          } else if (pc.iceConnectionState === 'disconnected') {
            setCallTerminationState('reconnecting');
          }
        };
      }

      peer.on('signal', (data: any) => {
        if (!tagData) return;
        if (data.type === 'offer') {
          console.log('[VoIP Scanner] Emitting call-owner with SDP offer');
          if (data.sdp) {
            data.sdp = data.sdp.replace(/a=fmtp:(\d+) (.*)/g, (match: string, pt: string, params: string) => {
              if (params.indexOf('minptime') !== -1 || params.indexOf('useinbandfec') !== -1) {
                let p = params;
                if (p.indexOf('maxaveragebitrate') === -1) p += ';maxaveragebitrate=128000';
                if (p.indexOf('useinbandfec') === -1) p += ';useinbandfec=1';
                return `a=fmtp:${pt} ${p}`;
              }
              return match;
            });
          }
          socket.emit('call-owner', {
            tagId: tagData.id,
            signalData: data,
            callerId: socket.id,
            scannerId: scannerId.current
          });
        } else if (data.candidate) {
          console.log('[VoIP Scanner] Emitting trickle ICE candidate to owner');
          socket.emit('ice-candidate', {
            to: recipientTargetRef.current || (tagData ? tagData.ownerId : undefined),
            tagId: tagData.id,
            candidate: data.candidate
          });
        }
      });

      peer.on('connect', () => {
        console.log('[VoIP Scanner] WebRTC peer connected! Two-way audio channel established.');
        setCallAccepted(true);
        setIsConnecting(false);
      });

      const handleRemoteStream = (remoteStream: MediaStream) => {
        if (!remoteStream) return;
        console.log('[VoIP Scanner] Remote audio stream received! Audio track count:', remoteStream.getAudioTracks().length);
        const tracks = remoteStream.getAudioTracks();
        tracks.forEach(track => {
          track.enabled = true;
          console.log('[VoIP Scanner] Remote track:', track.id, 'enabled:', track.enabled, 'readyState:', track.readyState, 'muted:', track.muted);
          track.onunmute = () => console.log('[VoIP Scanner] Remote track unmuted');
        });

        setCallAccepted(true);
        setIsConnecting(false);

        // Attach once to HTML5 audio element
        if (!remoteStreamAttachedRef.current && ownerAudio.current) {
          remoteStreamAttachedRef.current = true;
          ownerAudio.current.src = '';
          ownerAudio.current.srcObject = remoteStream;
          ownerAudio.current.muted = false;
          ownerAudio.current.volume = 1.0;
          const playPromise = ownerAudio.current.play();
          if (playPromise !== undefined) {
            playPromise.then(() => {
              console.log('[VoIP Scanner] HTML5 remote audio playing successfully');
            }).catch(e => {
              console.warn('[VoIP Scanner] HTML5 audio play error:', e);
            });
          }
        }

        // Unconditionally connect to Web Audio API AudioContext with Studio Voice Dynamics & 3.0x Gain Boost
        try {
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            if (!window.audioCtx || window.audioCtx.state === 'closed') window.audioCtx = new AudioCtx();
            if (window.audioCtx.state === 'suspended') window.audioCtx.resume();
            if (!remoteAudioSourceRef.current) {
              const source = window.audioCtx.createMediaStreamSource(remoteStream);
              
              // 80Hz Highpass filter to eliminate low rumble
              const highpass = window.audioCtx.createBiquadFilter();
              highpass.type = 'highpass';
              highpass.frequency.setValueAtTime(80, window.audioCtx.currentTime);

              // Studio Voice Dynamics Compressor
              const compressor = window.audioCtx.createDynamicsCompressor();
              compressor.threshold.setValueAtTime(-22, window.audioCtx.currentTime);
              compressor.knee.setValueAtTime(25, window.audioCtx.currentTime);
              compressor.ratio.setValueAtTime(10, window.audioCtx.currentTime);
              compressor.attack.setValueAtTime(0.003, window.audioCtx.currentTime);
              compressor.release.setValueAtTime(0.2, window.audioCtx.currentTime);

              // High-gain output boost (+9.5dB / 3.0x volume)
              const gain = window.audioCtx.createGain();
              gain.gain.setValueAtTime(isSpeakerOn ? 3.0 : 1.0, window.audioCtx.currentTime);
              gainNodeRef.current = gain;

              source.connect(highpass);
              highpass.connect(compressor);
              compressor.connect(gain);
              gain.connect(window.audioCtx.destination);
              remoteAudioSourceRef.current = source;
              console.log('[VoIP Scanner] Studio crystal-clear high-gain voice chain connected');
            }
          }
        } catch (err) {
          console.warn('[VoIP Scanner] AudioContext routing error:', err);
        }
      };

      peer.on('stream', handleRemoteStream);

      if ((peer as any)._pc) {
        const pc = (peer as any)._pc;
        pc.addEventListener('track', (event: RTCTrackEvent) => {
          console.log('[VoIP Scanner] Underlying pc track event fired! Kind:', event.track?.kind, 'ID:', event.track?.id);
          const s = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
          handleRemoteStream(s);
        });
      }

      peer.on('error', (err: any) => {
        console.warn('[VoIP Scanner] WebRTC peer error:', err);
      });

      peer.on('close', () => {
        console.log('[VoIP Scanner] WebRTC peer connection closed');
        if (callAcceptedRef.current) {
          endCall();
        }
      });
    }).catch(err => {
      console.error('[VoIP Scanner] Microphone access denied:', err);
      setIsCalling(false);
      setIsConnecting(false);
      setIsRingingConfirmed(false);
      alert('Please allow microphone access to call the owner.');
    });
  };

  const endCall = () => {
    console.log('[VoIP Scanner] endCall releasing resources');
    const cId = currentCallIdRef.current;
    currentCallIdRef.current = null;
    setCallTerminationState('ended');
    pendingAnswerRef.current = null;
    pendingCandidatesRef.current = [];
    remoteStreamAttachedRef.current = false;
    if (gainNodeRef.current) {
      try { gainNodeRef.current.disconnect(); } catch (e) {}
      gainNodeRef.current = null;
    }
    if (remoteAudioSourceRef.current) {
      try { remoteAudioSourceRef.current.disconnect(); } catch (e) {}
      remoteAudioSourceRef.current = null;
    }
    if (ownerAudio.current) {
      ownerAudio.current.srcObject = null;
    }
    if (connectionRef.current) {
      try { connectionRef.current.destroy(); } catch (e) {}
      connectionRef.current = null;
    }
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      setStream(null);
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (tagData?.ownerId) {
      socket.emit('end-call', { to: tagData.ownerId, callerId: socket.id, callId: cId });
    }
    fetchMessages();
    setTimeout(() => {
      setIsCalling(false);
      setIsConnecting(false);
      setCallAccepted(false);
      setIsRingingConfirmed(false);
      setCallDuration(0);
      setCallTerminationState('none');
    }, 1000);
  };

  const handleSendMessage = async (text: string, type: 'text'|'image'|'audio'|'location' = 'text', mediaUrl: string|null = null, lat: number|null = null, lng: number|null = null) => {
    if (!text.trim() && type === 'text' && !mediaUrl && !lat) return;
    setIsSendingMsg(true);

    try {
        await axios.post(`${API_BASE}/messages/send`, {
            tagId: tagData?.id,
            content: text,
            senderInfo: 'Anonymous Scanner',
            scannerId: scannerId.current,
            mediaUrl,
            mediaType: type !== 'text' && type !== 'location' ? type : null,
            latitude: lat,
            longitude: lng
        });
        setMessage('');
        socket.emit('stop-typing', { to: tagData?.ownerId, from: socket.id });
        const res = await axios.get(`${API_BASE}/messages/scanner/${uuid}/${scannerId.current}`);
        setChatMessages(res.data);
    } catch (e: any) {
        if (e.response && e.response.status === 400) {
            setChatStatus('closed');
        } else {
            alert('Failed to send message.');
        }
    } finally {
        setIsSendingMsg(false);
    }
  };

  const uploadMedia = async (file: File | Blob, ext: string = 'jpg'): Promise<string|null> => {
      const formData = new FormData();
      formData.append('media', file, `upload.${ext}`);
      try {
          const res = await axios.post(`${API_BASE}/messages/upload`, formData);
          return res.data.url;
      } catch (err) {
          alert('Failed to upload media.');
          return null;
      }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files[0]) {
          const file = e.target.files[0];
          setIsSendingMsg(true);
          const url = await uploadMedia(file, file.name.split('.').pop() || 'jpg');
          if (url) {
              await handleSendMessage('', 'image', url);
          }
          setIsSendingMsg(false);
      }
  };

  const shareLocation = async () => {
      if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(async (position) => {
              await handleSendMessage("My Location", 'location', null, position.coords.latitude, position.coords.longitude);
          }, () => {
              alert('Location access denied.');
          });
      } else {
          alert('Geolocation is not supported by this browser.');
      }
  };

  const toggleRecording = async () => {
      if (isRecording) {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
              try {
                  mediaRecorderRef.current.requestData();
              } catch (e) {}
              mediaRecorderRef.current.stop();
          }
          setIsRecording(false);
          setRecordingTime(0);
      } else {
          try {
              const stream = await navigator.mediaDevices.getUserMedia({
                  audio: {
                      echoCancellation: false,
                      noiseSuppression: false,
                      autoGainControl: true
                  }
              });

              // Select best supported mime type for current device browser (iOS vs Android)
              let mimeType = '';
              if (typeof MediaRecorder.isTypeSupported === 'function') {
                  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
                      mimeType = 'audio/webm;codecs=opus';
                  } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
                      mimeType = 'audio/mp4';
                  } else if (MediaRecorder.isTypeSupported('audio/webm')) {
                      mimeType = 'audio/webm';
                  } else if (MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')) {
                      mimeType = 'audio/ogg;codecs=opus';
                  }
              }

              const mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
              mediaRecorderRef.current = mediaRecorder;
              audioChunksRef.current = [];
              
              mediaRecorder.ondataavailable = (e) => {
                  if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
              };
              
              mediaRecorder.onstop = async () => {
                  const finalMime = mediaRecorder.mimeType || mimeType || 'audio/webm';
                  let ext = 'webm';
                  if (finalMime.includes('mp4') || finalMime.includes('m4a') || finalMime.includes('aac')) {
                      ext = 'mp4';
                  } else if (finalMime.includes('ogg')) {
                      ext = 'ogg';
                  }
                  
                  const audioBlob = new Blob(audioChunksRef.current, { type: finalMime });
                  stream.getTracks().forEach(t => t.stop());
                  
                  if (audioBlob.size < 100) {
                      alert("Audio recording was too short or failed. Please try again.");
                      return;
                  }

                  setIsSendingMsg(true);
                  const url = await uploadMedia(audioBlob, ext);
                  if (url) await handleSendMessage('Voice Message', 'audio', url);
                  setIsSendingMsg(false);
              };
              
              // Flush audio chunks every 250ms to prevent buffer truncation on mobile
              mediaRecorder.start(250);
              setIsRecording(true);
              setRecordingTime(0);
          } catch (err) {
              alert('Microphone access denied.');
          }
      }
  };

  useEffect(() => {
      let interval: any;
      if (isRecording) {
          interval = setInterval(() => setRecordingTime(prev => prev + 1), 1000);
      }
      return () => clearInterval(interval);
  }, [isRecording]);

  if (loading) return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
              <div style={{ animation: 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite' }}>
                  <GetNotifyeLogo size={64} />
              </div>
              <p style={{ color: '#64748b', fontWeight: '500' }}>Establishing Secure Connection...</p>
          </div>
          <style>{`@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .5; } }`}</style>
      </div>
  );

  if (errorState) return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', padding: '24px' }}>
          <div style={{ background: 'white', padding: '48px 32px', borderRadius: '32px', textAlign: 'center', maxWidth: '440px', width: '100%', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.05)' }}>
              <div style={{ display: 'inline-flex', background: '#fef2f2', padding: '20px', borderRadius: '50%', marginBottom: '24px' }}>
                  <Lock size={40} color="#ef4444" />
              </div>
              <h2 style={{ color: '#0f172a', marginBottom: '16px', fontSize: '28px', letterSpacing: '-0.5px' }}>Access Restricted</h2>
              <p style={{ color: '#64748b', marginBottom: '32px', fontSize: '16px', lineHeight: '1.6' }}>{errorState.message}</p>
              {errorState.placeholderMessage && (
                  <div style={{ background: '#f8fafc', padding: '24px', borderRadius: '16px', border: '1px solid #e2e8f0', color: '#334155', fontStyle: 'italic', fontWeight: '500', fontSize: '15px' }}>
                      "{errorState.placeholderMessage}"
                  </div>
              )}
          </div>
      </div>
  );

  if (!tagData) return <div style={{ padding: '40px', textAlign: 'center' }}>This QR code is invalid or no longer exists.</div>;

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', paddingBottom: '60px' }}>
      <audio ref={ownerAudio} autoPlay playsInline />
      
      {/* Trustful Branding Banner */}
      <div style={{ background: 'rgba(255,255,255,0.8)', backdropFilter: 'blur(12px)', padding: '16px', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8px', borderBottom: '1px solid rgba(0,0,0,0.05)', position: 'sticky', top: 0, zIndex: 50 }}>
          <ShieldCheck size={24} color="#1d9bf0" />
          <span style={{ fontWeight: '700', color: '#0f172a', fontSize: '18px', letterSpacing: '-0.5px' }}>Verified by GetNotifye</span>
      </div>

      <main style={{ maxWidth: '480px', margin: '40px auto 0', padding: '0 20px' }}>
        
        {/* Connection Header / Wallet Pass Style */}
        <div className="animate-fade-in" style={{ background: 'white', borderRadius: '32px', padding: '40px 32px', textAlign: 'center', boxShadow: '0 20px 40px rgba(0,0,0,0.04)', marginBottom: '32px', border: '1px solid rgba(0,0,0,0.02)' }}>
            <div style={{ marginBottom: '24px', display: 'flex', justifyContent: 'center' }}>
                <GetNotifyeLogo size={72} />
            </div>
            <h1 style={{ margin: '0 0 8px', color: '#0f172a', fontSize: '32px', letterSpacing: '-1px' }}>Connect</h1>
            <p style={{ color: '#64748b', fontSize: '16px', margin: '0 0 32px', lineHeight: '1.5' }}>You are securely connecting to the owner of this item.</p>
            
            <div style={{ background: '#f8fafc', padding: '20px', borderRadius: '20px', border: '1px solid rgba(0,0,0,0.03)' }}>
                <span style={{ fontSize: '13px', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '1.5px', fontWeight: '700', display: 'block', marginBottom: '4px' }}>Owner</span>
                <h2 style={{ margin: '0', color: '#0f172a', fontSize: '28px', letterSpacing: '-0.5px' }}>{tagData.ownerName || 'User'}</h2>
            </div>
        </div>

        {/* Full-Screen GetNotifye VoIP Call Overlay */}
        {(isCalling || callAccepted || isConnecting || callTerminationState !== 'none') && (
          <div style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            backgroundColor: '#000000',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '48px 32px 56px',
            color: '#ffffff',
            fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, sans-serif',
            boxSizing: 'border-box',
          }}>
            {/* Top Minimal Branding */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              paddingTop: '8px',
            }}>
              <ShieldCheck size={14} color="#9ca3af" />
              <span style={{
                color: '#9ca3af',
                fontSize: '12px',
                fontWeight: 500,
                letterSpacing: '0.3px',
              }}>
                GetNotifye Internet Call
              </span>
            </div>

            {/* Recipient Identity Section */}
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              width: '100%',
              maxWidth: '360px',
            }}>
              {/* Minimal Avatar Circle with Subtle Line Pulse */}
              <div style={{
                position: 'relative',
                width: '104px',
                height: '104px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '20px',
              }}>
                {!callAccepted && callTerminationState === 'none' && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: '50%',
                      border: '1.5px solid rgba(255, 255, 255, 0.4)',
                      animation: 'getnotifye-pulse 2.2s cubic-bezier(0.2, 0, 0, 1) infinite',
                    }}
                  />
                )}
                <div style={{
                  width: '96px',
                  height: '96px',
                  borderRadius: '50%',
                  backgroundColor: '#1c1c1e',
                  border: '1px solid #2c2c2e',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                  <Phone size={42} color="#ffffff" />
                </div>
              </div>

              {/* Recipient Name */}
              <h2 style={{
                fontSize: '28px',
                fontWeight: 600,
                color: '#ffffff',
                margin: '0 0 4px',
                letterSpacing: '-0.4px',
                lineHeight: 1.2,
                wordBreak: 'break-word',
              }}>
                {tagData.ownerName || 'Vehicle Owner'}
              </h2>

              {/* Tag Name */}
              {tagData.name && (
                <div style={{
                  fontSize: '15px',
                  color: '#9ca3af',
                  fontWeight: 400,
                  marginBottom: '10px',
                }}>
                  {tagData.name}
                </div>
              )}

              {/* Accurate Call State Label */}
              <div style={{ minHeight: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {callTerminationState === 'ended' && (
                  <span style={{ fontSize: '16px', color: '#9ca3af', fontWeight: 400 }}>
                    Call Ended
                  </span>
                )}
                {callTerminationState === 'declined' && (
                  <span style={{ fontSize: '16px', color: '#ef4444', fontWeight: 400 }}>
                    Call Declined
                  </span>
                )}
                {callTerminationState === 'failed' && (
                  <span style={{ fontSize: '16px', color: '#ef4444', fontWeight: 400 }}>
                    Unavailable
                  </span>
                )}
                {callTerminationState === 'reconnecting' && (
                  <span style={{ fontSize: '16px', color: '#f59e0b', fontWeight: 400 }}>
                    Reconnecting...
                  </span>
                )}
                {callTerminationState === 'none' && (
                  callAccepted ? (
                    <span style={{
                      fontSize: '20px',
                      fontWeight: 600,
                      color: '#ffffff',
                      fontVariantNumeric: 'tabular-nums',
                      letterSpacing: '0.5px',
                    }}>
                      {formatDuration(callDuration)}
                    </span>
                  ) : isConnecting ? (
                    <span style={{ fontSize: '16px', color: '#d4d4d8', fontWeight: 400 }}>
                      Connecting...
                    </span>
                  ) : isRingingConfirmed ? (
                    <span style={{ fontSize: '16px', color: '#9ca3af', fontWeight: 400 }}>
                      Ringing...
                    </span>
                  ) : (
                    <span style={{ fontSize: '16px', color: '#9ca3af', fontWeight: 400 }}>
                      Calling...
                    </span>
                  )
                )}
              </div>
            </div>

            {/* Bottom Call Controls */}
            <div style={{
              width: '100%',
              maxWidth: '340px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              paddingBottom: '16px',
            }}>
              {callAccepted && callTerminationState === 'none' ? (
                /* Connected State: Mute + Speaker + End Call */
                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '36px' }}>
                  {/* Utility Controls Row */}
                  <div style={{ display: 'flex', justifyContent: 'center', gap: '52px' }}>
                    {/* Mute Toggle */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                      <button
                        onClick={toggleMute}
                        style={{
                          width: '64px',
                          height: '64px',
                          borderRadius: '50%',
                          backgroundColor: isMuted ? '#ffffff' : '#1c1c1e',
                          color: isMuted ? '#000000' : '#ffffff',
                          border: '1px solid #2c2c2e',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          outline: 'none',
                          transition: 'background-color 0.15s ease, color 0.15s ease',
                        }}
                      >
                        {isMuted ? <MicOff size={26} /> : <Mic size={26} />}
                      </button>
                      <span style={{ color: '#9ca3af', fontSize: '13px', fontWeight: 500, marginTop: '8px' }}>
                        {isMuted ? 'Muted' : 'Mute'}
                      </span>
                    </div>

                    {/* Speaker Toggle */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                      <button
                        onClick={toggleSpeaker}
                        style={{
                          width: '64px',
                          height: '64px',
                          borderRadius: '50%',
                          backgroundColor: isSpeakerOn ? '#ffffff' : '#1c1c1e',
                          color: isSpeakerOn ? '#000000' : '#ffffff',
                          border: '1px solid #2c2c2e',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          outline: 'none',
                          transition: 'background-color 0.15s ease, color 0.15s ease',
                        }}
                      >
                        {isSpeakerOn ? <Volume2 size={26} /> : <VolumeX size={26} />}
                      </button>
                      <span style={{ color: '#9ca3af', fontSize: '13px', fontWeight: 500, marginTop: '8px' }}>
                        {isSpeakerOn ? 'Speaker On' : 'Speaker'}
                      </span>
                    </div>
                  </div>

                  {/* End Call Button */}
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <button
                      onClick={endCall}
                      style={{
                        width: '72px',
                        height: '72px',
                        borderRadius: '50%',
                        backgroundColor: '#ef4444',
                        color: '#ffffff',
                        border: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        outline: 'none',
                        transition: 'transform 0.1s ease',
                      }}
                      onMouseDown={e => e.currentTarget.style.transform = 'scale(0.92)'}
                      onMouseUp={e => e.currentTarget.style.transform = 'scale(1)'}
                      onTouchStart={e => e.currentTarget.style.transform = 'scale(0.92)'}
                      onTouchEnd={e => e.currentTarget.style.transform = 'scale(1)'}
                    >
                      <PhoneOff size={32} color="#ffffff" />
                    </button>
                    <span style={{ color: '#9ca3af', fontSize: '13px', fontWeight: 500, marginTop: '10px' }}>
                      End Call
                    </span>
                  </div>
                </div>
              ) : callTerminationState === 'none' ? (
                /* Dialing / Ringing / Connecting State: Cancel Call Button */
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <button
                    onClick={endCall}
                    style={{
                      width: '72px',
                      height: '72px',
                      borderRadius: '50%',
                      backgroundColor: '#ef4444',
                      color: '#ffffff',
                      border: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      outline: 'none',
                      transition: 'transform 0.1s ease',
                    }}
                    onMouseDown={e => e.currentTarget.style.transform = 'scale(0.92)'}
                    onMouseUp={e => e.currentTarget.style.transform = 'scale(1)'}
                    onTouchStart={e => e.currentTarget.style.transform = 'scale(0.92)'}
                    onTouchEnd={e => e.currentTarget.style.transform = 'scale(1)'}
                  >
                    <PhoneOff size={32} color="#ffffff" />
                  </button>
                  <span style={{ color: '#9ca3af', fontSize: '13px', fontWeight: 500, marginTop: '10px' }}>
                    Cancel
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              
              {/* Premium Calling Feature */}
              {tagData.isPremium && tagData.allowAudioCalls !== false ? (
                  <button onClick={initiateCall} style={{ background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)', color: 'white', border: 'none', padding: '24px', borderRadius: '24px', display: 'flex', alignItems: 'center', gap: '20px', cursor: 'pointer', width: '100%', boxShadow: '0 10px 25px -5px rgba(16, 185, 129, 0.3)', transition: 'all 0.2s', fontSize: '20px', fontWeight: '700' }} onMouseOver={e => e.currentTarget.style.transform = 'translateY(-2px)'} onMouseOut={e => e.currentTarget.style.transform = 'translateY(0)'}>
                    <div style={{ background: 'rgba(255,255,255,0.2)', padding: '16px', borderRadius: '50%' }}>
                        <Phone size={28} />
                    </div>
                    Call Owner
                  </button>
              ) : (
                  <button disabled style={{ background: '#f8fafc', color: '#94a3b8', border: '1px solid #e2e8f0', padding: '24px', borderRadius: '24px', display: 'flex', alignItems: 'center', gap: '20px', cursor: 'not-allowed', width: '100%', fontSize: '20px', fontWeight: '700' }}>
                    <div style={{ background: '#e2e8f0', padding: '16px', borderRadius: '50%', color: '#94a3b8' }}>
                        <Lock size={28} />
                    </div>
                    <div style={{ textAlign: 'left' }}>
                        <div style={{ marginBottom: '4px', color: '#64748b' }}>Call Owner</div>
                        <div style={{ fontSize: '13px', fontWeight: '500' }}>{tagData.allowAudioCalls === false ? 'Calling Disabled by Owner' : 'Calling Disabled (Free Tag)'}</div>
                    </div>
                  </button>
              )}

              {tagData.allowMessages !== false ? (
                <button onClick={() => setShowMsgInput(!showMsgInput)} style={{ background: 'white', color: '#0f172a', border: '1px solid rgba(0,0,0,0.05)', padding: '24px', borderRadius: '24px', display: 'flex', alignItems: 'center', gap: '20px', cursor: 'pointer', width: '100%', boxShadow: '0 10px 25px -5px rgba(0,0,0,0.03)', transition: 'all 0.2s', fontSize: '20px', fontWeight: '700' }} onMouseOver={e => e.currentTarget.style.transform = 'translateY(-2px)'} onMouseOut={e => e.currentTarget.style.transform = 'translateY(0)'}>
                  <div style={{ background: '#f1f5f9', padding: '16px', borderRadius: '50%' }}>
                      <MessageSquare size={28} color="#4f46e5" />
                  </div>
                  Message Owner
                </button>
              ) : (
                <button disabled style={{ background: '#f8fafc', color: '#94a3b8', border: '1px solid #e2e8f0', padding: '24px', borderRadius: '24px', display: 'flex', alignItems: 'center', gap: '20px', cursor: 'not-allowed', width: '100%', fontSize: '20px', fontWeight: '700' }}>
                  <div style={{ background: '#e2e8f0', padding: '16px', borderRadius: '50%', color: '#94a3b8' }}>
                      <Lock size={28} />
                  </div>
                  <div style={{ textAlign: 'left' }}>
                      <div style={{ marginBottom: '4px', color: '#64748b' }}>Message Owner</div>
                      <div style={{ fontSize: '13px', fontWeight: '500' }}>Messaging Disabled by Owner</div>
                  </div>
                </button>
              )}

            {showMsgInput && (
                <div className="animate-fade-in" style={{ background: 'white', borderRadius: '24px', border: '1px solid rgba(0,0,0,0.05)', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 40px rgba(0,0,0,0.06)', marginTop: '8px' }}>
                    <div style={{ padding: '20px 24px', borderBottom: '1px solid #f1f5f9', background: '#f8fafc', fontWeight: '700', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <ShieldCheck size={18} color="#10b981" /> Secure Chat
                    </div>
                    
                    <div style={{ height: '320px', overflowY: 'auto', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', background: 'white' }}>
                        {chatMessages.length === 0 ? (
                            <div style={{ margin: 'auto', color: '#94a3b8', fontSize: '15px', textAlign: 'center', padding: '0 24px' }}>
                                Start the conversation. Your messages are secure and anonymous.
                            </div>
                        ) : (
                            chatMessages.map(msg => (
                                <div key={msg.id} style={{ alignSelf: msg.senderRole === 'scanner' ? 'flex-end' : 'flex-start', background: msg.senderRole === 'scanner' ? '#4f46e5' : '#f1f5f9', color: msg.senderRole === 'scanner' ? 'white' : '#0f172a', padding: '14px 18px', borderRadius: '20px', borderBottomRightRadius: msg.senderRole === 'scanner' ? '4px' : '20px', borderBottomLeftRadius: msg.senderRole === 'scanner' ? '20px' : '4px', maxWidth: '85%', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
                                    {msg.mediaType === 'call_event' ? (
                                        (() => {
                                            let callData = { type: 'completed', duration: 0 };
                                            try { callData = JSON.parse(msg.content); } catch (e) {}
                                            const isMissed = callData.type === 'missed' || callData.type === 'rejected';
                                            const formatDuration = (seconds: number) => {
                                                if (!seconds) return '';
                                                const m = Math.floor(seconds / 60);
                                                const s = seconds % 60;
                                                if (m > 0) return `${m} min ${s} sec`;
                                                return `${s} sec`;
                                            };
                                            return (
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                    <div style={{ width: '38px', height: '38px', borderRadius: '50%', background: isMissed ? '#fee2e2' : '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                        {isMissed ? <PhoneOff size={18} color="#ef4444" /> : <Phone size={18} color="#22c55e" />}
                                                    </div>
                                                    <div>
                                                        <div style={{ fontWeight: 'bold', color: msg.senderRole === 'scanner' ? 'white' : (isMissed ? '#ef4444' : '#0f172a'), fontSize: '15px' }}>
                                                            {isMissed ? 'Missed voice call' : 'Voice call'}
                                                        </div>
                                                        <div style={{ fontSize: '12px', color: msg.senderRole === 'scanner' ? 'rgba(255,255,255,0.85)' : '#64748b', marginTop: '2px' }}>
                                                            {callData.duration > 0 ? formatDuration(callData.duration) : (isMissed ? 'No answer' : 'Voice call')}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })()
                                    ) : (
                                        <>
                                            {msg.mediaType === 'image' && msg.mediaUrl && (
                                                <div style={{ marginBottom: '8px', borderRadius: '12px', overflow: 'hidden' }}>
                                                    <img src={msg.mediaUrl.startsWith('http') ? msg.mediaUrl : `${API_BASE.replace('/api', '')}${msg.mediaUrl}`} alt="Attached" style={{ maxWidth: '100%', maxHeight: '200px', objectFit: 'cover' }} />
                                                </div>
                                            )}
                                            {msg.mediaType === 'audio' && msg.mediaUrl && (
                                                <div style={{ marginBottom: '8px' }}>
                                                    <audio controls src={msg.mediaUrl.startsWith('http') ? msg.mediaUrl : `${API_BASE.replace('/api', '')}${msg.mediaUrl}`} style={{ width: '200px', height: '36px' }} />
                                                </div>
                                            )}
                                            {msg.latitude && msg.longitude && (
                                                <a href={`https://maps.google.com/?q=${msg.latitude},${msg.longitude}`} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'inherit', textDecoration: 'none', background: 'rgba(255,255,255,0.2)', padding: '12px', borderRadius: '12px', marginBottom: '8px' }}>
                                                    <MapPin size={24} />
                                                    <div style={{ fontSize: '14px', fontWeight: 'bold' }}>View Shared Location</div>
                                                </a>
                                            )}
                                            {msg.content && (msg.mediaType !== 'audio' || msg.content !== 'Voice Message') && <div style={{ fontSize: '15px', lineHeight: '1.5' }}>{msg.content}</div>}
                                        </>
                                    )}
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '3px', marginTop: '4px', alignSelf: 'flex-end' }}>
                                        <span style={{ fontSize: '11px', color: msg.senderRole === 'scanner' ? 'rgba(255, 255, 255, 0.75)' : '#94a3b8', lineHeight: 1 }}>
                                            {formatMessageTime(msg.createdAt)}
                                        </span>
                                        {msg.senderRole === 'scanner' && (
                                            <CheckCheck size={13} color="rgba(255, 255, 255, 0.75)" style={{ display: 'inline-block' }} />
                                        )}
                                    </div>
                                </div>
                            ))
                        )}
                        {ownerIsTyping && (
                            <div style={{ alignSelf: 'flex-start', color: '#94a3b8', fontSize: '13px', fontWeight: '500', animation: 'pulse 1.5s infinite' }}>Owner is typing...</div>
                        )}
                        {isSendingMsg && (
                            <div style={{ alignSelf: 'flex-end', color: '#94a3b8', fontSize: '13px', fontWeight: '500' }}>Sending...</div>
                        )}
                    </div>

                    <div style={{ padding: '16px', borderTop: '1px solid #f1f5f9', background: 'white', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {chatStatus === 'closed' ? (
                            <div style={{ flex: 1, textAlign: 'center', color: '#ef4444', fontWeight: 'bold', padding: '10px', fontSize: '14px' }}>
                                GetNotifye Agent ended this conversation.
                            </div>
                        ) : (
                            <>
                                <input type="file" ref={fileInputRef} onChange={handleFileChange} style={{ display: 'none' }} accept="image/*,audio/*" />
                                {tagData.allowImageSharing !== false && (
                                    <button onClick={() => fileInputRef.current?.click()} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                                        <Paperclip size={22} />
                                    </button>
                                )}
                                {tagData.allowVoiceNotes !== false && (<button onClick={toggleRecording} style={{ background: isRecording ? '#ef4444' : 'transparent', borderRadius: '50%', padding: '6px', border: 'none', cursor: 'pointer', color: isRecording ? 'white' : '#64748b' }}>
                                    {isRecording ? <MicOff size={22} /> : <Mic size={22} />}
                                </button>)}
                                
                                {isRecording ? (
                                    <div style={{ flex: 1, color: '#ef4444', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#ef4444', animation: 'pulse 1s infinite' }}></div>
                                        Recording {recordingTime}s
                                    </div>
                                ) : (
                                    <input 
                                        type="text"
                                        value={message} 
                                        onChange={e => {
                                            setMessage(e.target.value);
                                            socket.emit('typing', { to: tagData?.ownerId, from: socket.id });
                                        }} 
                                        onBlur={() => socket.emit('stop-typing', { to: tagData?.ownerId, from: socket.id })}
                                        onKeyDown={e => e.key === 'Enter' && handleSendMessage(message)}
                                        placeholder="Type a message..." 
                                        style={{ flex: 1, padding: '12px 16px', borderRadius: '100px', border: '1px solid #e2e8f0', outline: 'none', fontSize: '15px', background: '#f8fafc' }} 
                                    />
                                )}
                                
                                <button onClick={() => isRecording ? toggleRecording() : handleSendMessage(message)} disabled={isSendingMsg || (!message.trim() && !isRecording)} style={{ background: message.trim() || isRecording ? '#4f46e5' : '#e2e8f0', color: message.trim() || isRecording ? 'white' : '#94a3b8', border: 'none', padding: '12px', borderRadius: '50%', cursor: message.trim() || isRecording ? 'pointer' : 'not-allowed', display: 'flex', justifyContent: 'center', alignItems: 'center', transition: 'all 0.2s', boxShadow: message.trim() ? '0 4px 12px rgba(79, 70, 229, 0.3)' : 'none' }}>
                                    {isRecording ? <Send size={20} style={{ transform: 'translateX(2px)' }} /> : <Send size={18} style={{ transform: 'translateX(2px)' }} />}
                                </button>
                            </>
                        )}
                    </div>
                </div>
            )}

            {tagData.allowLocationShare !== false && (<button onClick={shareLocation} style={{ background: 'white', color: '#0f172a', border: '1px solid rgba(0,0,0,0.05)', padding: '24px', borderRadius: '24px', display: 'flex', alignItems: 'center', gap: '20px', cursor: 'pointer', width: '100%', boxShadow: '0 10px 25px -5px rgba(0,0,0,0.03)', transition: 'all 0.2s', fontSize: '20px', fontWeight: '700' }} onMouseOver={e => e.currentTarget.style.transform = 'translateY(-2px)'} onMouseOut={e => e.currentTarget.style.transform = 'translateY(0)'}>
              <div style={{ background: '#fef2f2', padding: '16px', borderRadius: '50%' }}>
                  <MapPin size={28} color="#ef4444" />
              </div>
              Send Live Location
            </button>)}

          </div>

      </main>
      
      <style>{`
        @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-15%); } }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .animate-fade-in { animation: fadeIn 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
      `}</style>
    </div>
  );
}

function Home() {
    const [tagId, setTagId] = useState('');
    const [isScanning, setIsScanning] = useState(false);
    
    useEffect(() => {
        if (isScanning) {
            const scanner = new Html5QrcodeScanner(
                'reader',
                { fps: 10, qrbox: { width: 250, height: 250 } },
                false
            );
            
            scanner.render((decodedText) => {
                scanner.clear();
                setIsScanning(false);
                if (decodedText.includes('/scan/')) {
                    const url = new URL(decodedText);
                    window.location.href = url.pathname + url.search;
                } else {
                    alert('Invalid GetNotifye QR Code');
                }
            }, (error) => {});
            
            return () => { scanner.clear().catch(e => console.error(e)); };
        }
    }, [isScanning]);
    
    return (
        <div style={{ minHeight: '100vh', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
            <main className="animate-fade-in" style={{ maxWidth: '440px', width: '100%', padding: '48px 32px', background: 'white', borderRadius: '32px', boxShadow: '0 20px 40px rgba(0,0,0,0.04)', border: '1px solid rgba(0,0,0,0.02)', textAlign: 'center' }}>
                <div style={{ marginBottom: '32px', display: 'flex', justifyContent: 'center' }}>
                    <GetNotifyeLogo size={80} />
                </div>
                <h1 style={{ margin: '0 0 12px', color: '#0f172a', fontSize: '32px', letterSpacing: '-1px' }}>GetNotifye Scanner</h1>
                <p style={{ color: '#64748b', margin: '0 0 40px', fontSize: '16px', lineHeight: '1.5' }}>Scan a secure QR code or enter a Tag ID manually.</p>
                
                {isScanning ? (
                    <div style={{ marginBottom: '24px', animation: 'fadeIn 0.3s ease' }}>
                        <div id="reader" style={{ width: '100%', borderRadius: '16px', overflow: 'hidden', border: '2px solid #e2e8f0' }}></div>
                        <button 
                            onClick={() => setIsScanning(false)}
                            style={{ marginTop: '20px', background: '#f1f5f9', color: '#64748b', border: 'none', padding: '16px', borderRadius: '16px', fontWeight: '700', fontSize: '16px', width: '100%', cursor: 'pointer', transition: 'background 0.2s' }}
                            onMouseOver={e => e.currentTarget.style.background = '#e2e8f0'} onMouseOut={e => e.currentTarget.style.background = '#f1f5f9'}
                        >
                            Cancel Scan
                        </button>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                        <button 
                            onClick={() => setIsScanning(true)}
                            style={{ background: 'linear-gradient(135deg, #1d9bf0 0%, #005bb5 100%)', color: 'white', border: 'none', padding: '20px', borderRadius: '20px', fontWeight: '700', fontSize: '18px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', boxShadow: '0 10px 20px rgba(29, 155, 240, 0.25)', transition: 'transform 0.1s' }}
                            onMouseDown={e => e.currentTarget.style.transform = 'scale(0.98)'} onMouseUp={e => e.currentTarget.style.transform = 'scale(1)'}
                        >
                            <ScanLine size={24} /> Scan QR Code
                        </button>
                        
                        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', color: '#94a3b8', fontSize: '14px', margin: '8px 0' }}>
                            <div style={{ flex: 1, height: '1px', background: '#e2e8f0' }}></div>
                            <span style={{ fontWeight: '600', letterSpacing: '1px' }}>OR</span>
                            <div style={{ flex: 1, height: '1px', background: '#e2e8f0' }}></div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            <input 
                                type="text" 
                                value={tagId}
                                onChange={e => setTagId(e.target.value)}
                                placeholder="Enter Secure ID" 
                                style={{ padding: '18px', borderRadius: '16px', border: '2px solid #e2e8f0', fontSize: '14px', textAlign: 'center', letterSpacing: '1px', outline: 'none', transition: 'border-color 0.2s', background: '#f8fafc' }}
                                onFocus={e => e.currentTarget.style.borderColor = '#1d9bf0'}
                                onBlur={e => e.currentTarget.style.borderColor = '#e2e8f0'}
                            />
                            <button 
                                onClick={() => { if (tagId.trim()) window.location.href = '/scan/' + tagId.trim(); }}
                                style={{ background: '#f8fafc', color: '#0f172a', border: '1px solid #e2e8f0', padding: '16px', borderRadius: '16px', fontWeight: '700', fontSize: '16px', cursor: 'pointer', transition: 'all 0.2s' }}
                                onMouseOver={e => e.currentTarget.style.background = '#f1f5f9'} onMouseOut={e => e.currentTarget.style.background = '#f8fafc'}
                            >
                                Look Up QR
                            </button>
                        </div>
                    </div>
                )}
            </main>
            <style>{`.animate-fade-in { animation: fadeIn 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; } @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }`}</style>
        </div>
    );
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/scan/:uuid" element={<ScannerProfile />} />
    </Routes>
  );
}
export default App;

