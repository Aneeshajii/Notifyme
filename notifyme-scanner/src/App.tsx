import React, { useState, useEffect, useRef } from 'react';
import { Routes, Route, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import Peer from 'simple-peer/simplepeer.min.js';
import { Shield, Phone, PhoneCall, MessageSquare, MapPin, Send, CheckCircle, PhoneOff, Camera, Image as ImageIcon, Lock, ScanLine, ShieldCheck, ChevronRight, Mic, MicOff, Paperclip, X, CheckCheck } from 'lucide-react';
import { Html5QrcodeScanner } from 'html5-qrcode';
import { SignatureCallOverlay } from './components/SignatureCallOverlay';
import './index.css';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';
const socket = io(import.meta.env.VITE_SOCKET_URL || 'https://notifyme-api-px9n.onrender.com', {
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionDelay: 500,
  reconnectionDelayMax: 3000,
  timeout: 15000,
});

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];

const ICE_CACHE_KEY = 'getnotifye_ice_servers_v1';

// Do NOT persist TURN credentials in localStorage; keep ICE config strictly in-memory for the active session
const loadCachedIceServers = (): RTCIceServer[] => {
  try {
    localStorage.removeItem(ICE_CACHE_KEY);
  } catch {}
  return DEFAULT_ICE_SERVERS;
};

const tuneOpusRemoteSdp = (sdp?: string): string | undefined => {
  if (!sdp || typeof sdp !== 'string') return sdp;
  const match = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
  if (!match) return sdp;
  const pt = match[1];
  const lines = sdp.split(/\r?\n/);
  let hasFmtp = false;
  const applyParams = (existing: string) => {
    const map: Record<string, string> = {};
    existing.split(';').forEach((part) => {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k) map[k] = v;
      }
    });
    map['useinbandfec'] = '1';
    map['usedtx'] = '0';
    map['stereo'] = '0';
    map['sprop-stereo'] = '0';
    map['maxaveragebitrate'] = '48000';
    map['cbr'] = '0';
    map['ptime'] = '20';
    map['maxptime'] = '40';
    map['minptime'] = '10';
    return Object.entries(map).map(([k, v]) => `${k}=${v}`).join(';');
  };
  const updated = lines.map((line) => {
    if (line.startsWith(`a=fmtp:${pt} `)) {
      hasFmtp = true;
      return `a=fmtp:${pt} ${applyParams(line.slice(`a=fmtp:${pt} `.length))}`;
    }
    return line;
  });
  if (!hasFmtp) {
    const idx = updated.findIndex((l) => l.startsWith(`a=rtpmap:${pt} `));
    if (idx !== -1) {
      updated.splice(idx + 1, 0, `a=fmtp:${pt} ${applyParams('')}`);
    }
  }
  return updated.join('\r\n');
};

const optimizeAudioPeer = async (pc: RTCPeerConnection) => {
  try {
    // Note: Do NOT set jitterBufferTarget = 0. Zero buffer target forces NetEQ to discard packets
    // with minor network jitter, directly causing voice cutting and broken syllables.
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind === 'audio' && typeof sender.getParameters === 'function') {
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
          params.encodings[0].maxBitrate = 48000;
          (params.encodings[0] as any).priority = 'high';
          (params.encodings[0] as any).networkPriority = 'high';
          await sender.setParameters(params);
        } catch {}
      }
    }
  } catch {}
};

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
  hasCellularCall?: boolean;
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
  const generateStrongScannerId = () => {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return 'anon_' + crypto.randomUUID().replace(/-/g, '');
      }
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        return 'anon_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch {}
    return 'anon_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
  };
  const scannerId = useRef<string>(localStorage.getItem('scannerId') || generateStrongScannerId());
  const scannerTokenRef = useRef<string | null>(uuid ? localStorage.getItem(`scannerToken_${uuid}`) : null);
  
  const [chatStatus, setChatStatus] = useState<string>('open');
  const [ownerIsTyping, setOwnerIsTyping] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingTime, setRecordingTime] = useState<number>(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Cellular Cloud Telephony state
  const [showCellularModal, setShowCellularModal] = useState<boolean>(false);
  const [callerPhoneInput, setCallerPhoneInput] = useState<string>('');
  const [cellularCallingState, setCellularCallingState] = useState<'idle' | 'calling' | 'success' | 'error'>('idle');
  const [cellularStatusMessage, setCellularStatusMessage] = useState<string>('');

  const fetchMessages = async () => {
    if (!uuid) return;
    try {
      const headers: Record<string, string> = {};
      if (scannerTokenRef.current) headers['x-scanner-token'] = scannerTokenRef.current;
      const res = await axios.get(`${API_BASE}/messages/scanner/${uuid}/${scannerId.current}`, { headers });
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
          interval = setInterval(() => {
              if (!socket.connected) {
                  fetchMessages();
              }
          }, 3000);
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
  const [isSpeakerOn, setIsSpeakerOn] = useState<boolean>(true);
  const isSpeakerOnRef = useRef<boolean>(true);
  isSpeakerOnRef.current = isSpeakerOn;
  const [stream, setStream] = useState<MediaStream | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ownerAudio = useRef<HTMLAudioElement | null>(null);
  const connectionRef = useRef<any>(null);
  const pendingAnswerRef = useRef<any>(null);
  const pendingCandidatesRef = useRef<any[]>([]);
  const localOutgoingCandidatesRef = useRef<any[]>([]);
  const iceServersRef = useRef<RTCIceServer[]>(loadCachedIceServers());
  const appliedRemoteSignalsRef = useRef<Set<string>>(new Set());
  const answerAppliedRef = useRef<boolean>(false);
  const recipientTargetRef = useRef<string | null>(null);
  const remoteAudioSourceRef = useRef<any>(null);
  const remoteStreamAttachedRef = useRef<boolean>(false);
  const gainNodeRef = useRef<GainNode | null>(null);
  const currentCallIdRef = useRef<string | null>(null);
  const currentCallerTokenRef = useRef<string | null>(null);
  const callAcceptedRef = useRef<boolean>(false);
  const tagDataRef = useRef<TagData | null>(null);
  const statsIntervalRef = useRef<any>(null);
  const iceRestartTimerRef = useRef<any>(null);
  const lastIceRestartRef = useRef<number>(0);
  const isCallingRef = useRef<boolean>(false);
  const callAttemptIdRef = useRef<number>(0);
  const terminationTimerRef = useRef<any>(null);
  const isEndingCallRef = useRef<boolean>(false);
  const iceServersPromiseRef = useRef<Promise<void> | null>(null);
  const isRecordingStartingRef = useRef<boolean>(false);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const typingTimeoutRef = useRef<any>(null);

  const scheduleCallReset = (delayMs: number) => {
    if (terminationTimerRef.current) {
      clearTimeout(terminationTimerRef.current);
      terminationTimerRef.current = null;
    }
    terminationTimerRef.current = setTimeout(() => {
      terminationTimerRef.current = null;
      isEndingCallRef.current = false;
      isCallingRef.current = false;
      setIsCalling(false);
      setIsConnecting(false);
      setCallAccepted(false);
      setIsRingingConfirmed(false);
      setCallDuration(0);
      setCallTerminationState('none');
    }, delayMs);
  };

  useEffect(() => {
    tagDataRef.current = tagData;
  }, [tagData]);

  useEffect(() => {
    isCallingRef.current = isCalling;
  }, [isCalling]);

  useEffect(() => {
    if (!showMsgInput && isRecording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach(t => t.stop());
        recordingStreamRef.current = null;
      }
      setIsRecording(false);
      setRecordingTime(0);
    }
  }, [showMsgInput, isRecording]);

  useEffect(() => {
    return () => {
      callAttemptIdRef.current++;
      if (terminationTimerRef.current) clearTimeout(terminationTimerRef.current);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach(t => t.stop());
        recordingStreamRef.current = null;
      }
      cleanupCallResources();
    };
  }, []);

  const cleanupCallResources = () => {
    if (statsIntervalRef.current) {
      clearInterval(statsIntervalRef.current);
      statsIntervalRef.current = null;
    }
    if (iceRestartTimerRef.current) {
      clearTimeout(iceRestartTimerRef.current);
      iceRestartTimerRef.current = null;
    }
    lastIceRestartRef.current = 0;
    pendingAnswerRef.current = null;
    pendingCandidatesRef.current = [];
    localOutgoingCandidatesRef.current = [];
    appliedRemoteSignalsRef.current.clear();
    answerAppliedRef.current = false;
    remoteStreamAttachedRef.current = false;
    if (gainNodeRef.current) {
      try { gainNodeRef.current.disconnect(); } catch (e) {}
      gainNodeRef.current = null;
    }
    if (remoteAudioSourceRef.current) {
      try { remoteAudioSourceRef.current.disconnect(); } catch (e) {}
      remoteAudioSourceRef.current = null;
    }
    setIsSpeakerOn(true);
    isSpeakerOnRef.current = true;
    if (ownerAudio.current) {
      try {
        ownerAudio.current.pause();
        ownerAudio.current.srcObject = null;
        ownerAudio.current.volume = 1.0;
      } catch (e) {}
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
  };

  const applyRemoteCandidate = (cand: any) => {
    if (!cand) return;
    if (typeof cand === 'object' && cand.candidate === '') return;
    const key = typeof cand === 'string' ? cand : (cand.candidate || JSON.stringify(cand));
    if (key && appliedRemoteSignalsRef.current.has(key)) return;
    if (!connectionRef.current) {
      pendingCandidatesRef.current.push(cand);
      return;
    }
    try {
      if (key) appliedRemoteSignalsRef.current.add(key);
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
      setIsSpeakerOn(true);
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
    try {
      const pc = (connectionRef.current as any)?._pc as RTCPeerConnection | undefined;
      if (pc && typeof pc.getSenders === 'function') {
        pc.getSenders().forEach(sender => {
          if (sender.track && sender.track.kind === 'audio') {
            sender.track.enabled = !next;
          }
        });
      }
    } catch {}
    setIsMuted(next);
  };

  const applyAudioSink = async (isSpeaker: boolean) => {
    if (!ownerAudio.current) return;
    if (typeof (ownerAudio.current as any).setSinkId === 'function') {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioOutputs = devices.filter(d => d.kind === 'audiooutput');
        if (audioOutputs.length > 0) {
          if (isSpeaker) {
            const speaker = audioOutputs.find(d => 
              d.label.toLowerCase().includes('speaker') || 
              d.deviceId.toLowerCase().includes('speaker')
            );
            if (speaker) {
              await (ownerAudio.current as any).setSinkId(speaker.deviceId);
            }
          } else {
            const earpiece = audioOutputs.find(d => 
              d.label.toLowerCase().includes('earpiece') || 
              d.label.toLowerCase().includes('receiver') || 
              d.label.toLowerCase().includes('telephony')
            );
            if (earpiece) {
              await (ownerAudio.current as any).setSinkId(earpiece.deviceId);
            } else {
              await (ownerAudio.current as any).setSinkId('default');
            }
          }
        }
      } catch (e) {
        console.warn('[VoIP Scanner] Audio sink routing error:', e);
      }
    }
  };

  const toggleSpeaker = () => {
    setIsSpeakerOn(prev => {
      const next = !prev;
      isSpeakerOnRef.current = next;
      if (ownerAudio.current) {
        ownerAudio.current.muted = false;
        ownerAudio.current.volume = next ? 1.0 : 0.45;
        if (ownerAudio.current.paused && ownerAudio.current.srcObject) {
          ownerAudio.current.play().catch(() => {});
        }
      }
      applyAudioSink(next);
      return next;
    });
  };

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  useEffect(() => {
    iceServersPromiseRef.current = axios.get(`${API_BASE}/calls/ice-servers`).then((res) => {
      if (Array.isArray(res.data?.iceServers) && res.data.iceServers.length > 0) {
        iceServersRef.current = res.data.iceServers;
      }
    }).catch(() => {});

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
    const applyAnswerSignal = (signal: any) => {
      if (answerAppliedRef.current) return;
      let s = signal;
      if (typeof s === 'string') {
        try { s = JSON.parse(s); } catch (e) {}
      }
      if (s && s.signalData) s = s.signalData;
      if (s && s.signal) s = s.signal;
      if (!s || (!s.sdp && !s.type)) return;
      if (s.sdp) {
        s = { ...s, sdp: tuneOpusRemoteSdp(s.sdp) };
      }

      answerAppliedRef.current = true;
      if (connectionRef.current) {
        try {
          connectionRef.current.signal(s);
          console.log('[VoIP Scanner] Successfully signaled answer to connectionRef peer');
        } catch (e) {
          answerAppliedRef.current = false;
          console.error('[VoIP Scanner] Error applying answer signal to peer:', e);
        }
      } else {
        console.warn('[VoIP Scanner] connectionRef.current is not ready when call-accepted arrived, buffering answer');
        pendingAnswerRef.current = s;
      }
    };

    const handleCallAccepted = (signal: any) => {
      if (!isCallingRef.current) return;
      if (signal?.callId && currentCallIdRef.current && signal.callId !== currentCallIdRef.current) return;
      console.log('[VoIP Scanner] Received call-accepted event from server:', signal);
      if (signal?.callId) currentCallIdRef.current = signal.callId;
      setIsConnecting(true);
      setIsRingingConfirmed(true);
      if (signal?.recipientSocketId) {
        recipientTargetRef.current = signal.recipientSocketId;
      } else if (signal?.ownerId) {
        recipientTargetRef.current = signal.ownerId;
      }
      applyAnswerSignal(signal);
    };

    const handleRecipientAnswered = (data?: any) => {
      if (!isCallingRef.current) return;
      if (data?.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) return;
      console.log('[VoIP Scanner] Recipient answered call notification! Transitioning to connecting...', data);
      if (data?.callId) currentCallIdRef.current = data.callId;
      if (data?.recipientSocketId) {
        recipientTargetRef.current = data.recipientSocketId;
      }
      setIsConnecting(true);
      setIsRingingConfirmed(true);
    };

    const handleRinging = (data?: any) => {
      if (!isCallingRef.current) return;
      console.log('[VoIP Scanner] Ringing confirmed by server:', data);
      if (data?.callId) {
        currentCallIdRef.current = data.callId;
        if (data?.callerToken) {
          currentCallerTokenRef.current = data.callerToken;
        }
        if (data?.scannerToken && !scannerTokenRef.current) {
          scannerTokenRef.current = data.scannerToken;
          if (uuid) localStorage.setItem(`scannerToken_${uuid}`, data.scannerToken);
        }
        // Flush any early trickle ICE candidates that were gathered before callId returned
        const latestTag = tagDataRef.current;
        const toTarget = recipientTargetRef.current || latestTag?.ownerId;
        for (const cand of localOutgoingCandidatesRef.current) {
          if (socket.connected) {
            socket.emit('ice-candidate', {
              to: toTarget,
              callId: data.callId,
              callerToken: currentCallerTokenRef.current,
              role: 'caller',
              tagId: latestTag?.id,
              candidate: cand
            });
          }
          axios.post(`${API_BASE}/calls/ice-candidate`, {
            to: toTarget,
            callId: data.callId,
            callerToken: currentCallerTokenRef.current,
            role: 'caller',
            candidate: cand
          }).catch(() => {});
        }
      }
      setIsRingingConfirmed(true);
    };

    const handleIceCandidate = (data: any) => {
      if (!data || !isCallingRef.current) return;
      if (data.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) return;
      const cand = data.candidate || data;
      if (!cand) return;
      console.log('[VoIP Scanner] Received incoming remote ICE candidate:', cand);
      applyRemoteCandidate(cand);
    };

    const handleRenegotiateAnswer = async (data: any) => {
      if (!isCallingRef.current) return;
      if (data?.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) return;
      let s = data?.signalData || data?.signal || data;
      if (typeof s === 'string') {
        try { s = JSON.parse(s); } catch {}
      }
      if (!s?.sdp) return;
      const pc = (connectionRef.current as any)?._pc;
      if (pc && pc.signalingState !== 'closed') {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription({ type: s.type || 'answer', sdp: tuneOpusRemoteSdp(s.sdp) }));
          optimizeAudioPeer(pc);
        } catch (e) {
          console.warn('[VoIP Scanner] Error applying renegotiation answer:', e);
        }
      }
    };

    const handleSocketReconnect = () => {
      if (currentCallIdRef.current) {
        socket.emit('rejoin-call', {
          callId: currentCallIdRef.current,
          callerToken: currentCallerTokenRef.current,
          role: 'caller'
        });
      }
    };

    const handleOwnerOffline = (data?: any) => {
      if (!isCallingRef.current) return;
      if (data?.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) return;
      console.log('[VoIP Scanner] Owner offline');
      callAttemptIdRef.current++;
      isEndingCallRef.current = true;
      callAcceptedRef.current = false;
      currentCallIdRef.current = null;
      setCallTerminationState('failed');
      cleanupCallResources();
      fetchMessages();
      scheduleCallReset(1500);
    };

    const handleCallRejected = (data?: any) => {
      if (!isCallingRef.current) return;
      console.log('[VoIP Scanner] Owner declined call:', data);
      if (data?.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) {
        console.log('[VoIP Scanner] Ignoring stale call-rejected event');
        return;
      }
      callAttemptIdRef.current++;
      isEndingCallRef.current = true;
      callAcceptedRef.current = false;
      currentCallIdRef.current = null;
      setCallTerminationState('declined');
      cleanupCallResources();
      fetchMessages();
      scheduleCallReset(1200);
    };

    const handleCallEnded = (data?: any) => {
      if (!isCallingRef.current) return;
      console.log('[VoIP Scanner] Remote ended the call:', data);
      if (data?.callId && currentCallIdRef.current && data.callId !== currentCallIdRef.current) {
        console.log('[VoIP Scanner] Ignoring stale call-ended event');
        return;
      }
      callAttemptIdRef.current++;
      isEndingCallRef.current = true;
      callAcceptedRef.current = false;
      currentCallIdRef.current = null;
      setCallTerminationState('ended');
      cleanupCallResources();
      fetchMessages();
      scheduleCallReset(1200);
    };

    socket.on('connect', handleSocketReconnect);
    socket.on('call-accepted', handleCallAccepted);
    socket.on('recipient-answered', handleRecipientAnswered);
    socket.on('ringing', handleRinging);
    socket.on('ringing-push', handleRinging);
    socket.on('ice-candidate', handleIceCandidate);
    socket.on('answer-renegotiate', handleRenegotiateAnswer);
    socket.on('owner-offline', handleOwnerOffline);
    socket.on('call-rejected', handleCallRejected);
    socket.on('call-ended', handleCallEnded);

    return () => {
      socket.off('connect', handleSocketReconnect);
      socket.off('call-accepted', handleCallAccepted);
      socket.off('recipient-answered', handleRecipientAnswered);
      socket.off('ringing', handleRinging);
      socket.off('ringing-push', handleRinging);
      socket.off('ice-candidate', handleIceCandidate);
      socket.off('answer-renegotiate', handleRenegotiateAnswer);
      socket.off('owner-offline', handleOwnerOffline);
      socket.off('call-rejected', handleCallRejected);
      socket.off('call-ended', handleCallEnded);
    };
  }, []);

  // Poll call session while connecting/ringing as resilient fallback for missed socket answers or terminal events
  useEffect(() => {
    if (!isCalling || callAccepted) return;
    const pollId = setInterval(async () => {
      const cId = currentCallIdRef.current;
      if (!cId) return;
      try {
        const headers: Record<string, string> = {};
        if (currentCallerTokenRef.current) headers['x-caller-token'] = currentCallerTokenRef.current;
        const res = await axios.get(`${API_BASE}/calls/session/${cId}`, { headers });
        const s = res.data;
        if (s && s.active === false) {
          callAttemptIdRef.current++;
          isEndingCallRef.current = true;
          callAcceptedRef.current = false;
          currentCallIdRef.current = null;
          setCallTerminationState('ended');
          cleanupCallResources();
          fetchMessages();
          scheduleCallReset(1200);
          return;
        }
        if (!s?.active) return;
        if (s.answerSignal && !answerAppliedRef.current && connectionRef.current) {
          let ans = s.answerSignal;
          if (typeof ans === 'string') {
            try { ans = JSON.parse(ans); } catch {}
          }
          if (ans?.signalData) ans = ans.signalData;
          if (ans?.signal) ans = ans.signal;
          if (ans?.sdp || ans?.type) {
            if (ans.sdp) ans = { ...ans, sdp: tuneOpusRemoteSdp(ans.sdp) };
            answerAppliedRef.current = true;
            setIsConnecting(true);
            try {
              connectionRef.current.signal(ans);
            } catch (e) {
              answerAppliedRef.current = false;
            }
          }
        }
        if (Array.isArray(s.recipientCandidates)) {
          for (const cand of s.recipientCandidates) {
            applyRemoteCandidate(cand);
          }
        }
      } catch {}
    }, 1500);
    return () => clearInterval(pollId);
  }, [isCalling, callAccepted]);

  const activeConversationId = chatMessages.length > 0 ? chatMessages[0].conversationId : null;

  useEffect(() => {
    const handleScannerMsg = (msg: any) => {
      const currentTagId = tagDataRef.current?.id;
      if (currentTagId && msg?.tagId && msg.tagId !== currentTagId) return;
      setChatMessages(prev => {
        if (prev.find(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    };
    const handleConversationEvent = (data: any) => {
      if (data.action === 'status_changed') {
        setChatStatus(data.status);
      } else if (data.id) {
        setChatMessages(prev => {
          if (prev.find((m: any) => m.id === data.id)) return prev;
          return [...prev, data];
        });
      }
    };
    const handleTyping = (data: any) => {
      const currentTagId = tagDataRef.current?.id;
      if (data?.tagId && currentTagId && data.tagId !== currentTagId) return;
      if (data?.from !== socket.id) {
        setOwnerIsTyping(true);
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => setOwnerIsTyping(false), 4000);
      }
    };
    const handleStopTyping = (data: any) => {
      const currentTagId = tagDataRef.current?.id;
      if (data?.tagId && currentTagId && data.tagId !== currentTagId) return;
      if (data?.from !== socket.id) {
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        setOwnerIsTyping(false);
      }
    };

    const joinVerifiedScannerRoom = () => {
      if (!scannerTokenRef.current) return;
      socket.emit('join-conversation', {
        conversationId: activeConversationId || undefined,
        tagId: tagData?.id || undefined,
        scannerId: scannerId.current,
        scannerToken: scannerTokenRef.current
      });
    };

    const scannerEvent = `scanner-${scannerId.current}-new-message`;
    socket.on(scannerEvent, handleScannerMsg);
    if (activeConversationId) {
      socket.on(`conversation-${activeConversationId}`, handleConversationEvent);
    }
    socket.on('typing', handleTyping);
    socket.on('stop-typing', handleStopTyping);
    socket.on('connect', joinVerifiedScannerRoom);
    joinVerifiedScannerRoom();

    return () => {
      socket.off(scannerEvent, handleScannerMsg);
      if (activeConversationId) {
        socket.off(`conversation-${activeConversationId}`, handleConversationEvent);
      }
      socket.off('typing', handleTyping);
      socket.off('stop-typing', handleStopTyping);
      socket.off('connect', joinVerifiedScannerRoom);
    };
  }, [activeConversationId, tagData?.id]);

  const initiateCall = async () => {
    if (isCalling || isCallingRef.current) {
      console.log('Call already in progress');
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      alert('Voice calling requires a secure HTTPS browser with microphone support.');
      return;
    }

    if (terminationTimerRef.current) {
      clearTimeout(terminationTimerRef.current);
      terminationTimerRef.current = null;
    }
    const myAttemptId = ++callAttemptIdRef.current;
    isEndingCallRef.current = false;
    isCallingRef.current = true;
    currentCallIdRef.current = null;
    recipientTargetRef.current = null;
    pendingAnswerRef.current = null;
    pendingCandidatesRef.current = [];
    localOutgoingCandidatesRef.current = [];
    appliedRemoteSignalsRef.current.clear();
    answerAppliedRef.current = false;
    remoteStreamAttachedRef.current = false;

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

    if (tagData) {
      // Send instant ringing alert to wake recipient up without waiting for ICE gathering
      socket.emit('call-ringing', {
        tagId: tagData.id,
        callerId: socket.id,
        scannerId: scannerId.current
      });
    }

    // Brief grace window if TURN/ICE servers are still warming up (capped at 350ms; trickle ICE adds TURN candidates dynamically)
    if (iceServersPromiseRef.current) {
      await Promise.race([
        iceServersPromiseRef.current,
        new Promise<void>((r) => setTimeout(r, 350))
      ]).catch(() => {});
    }

    navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    }).then((currentStream) => {
      if (callAttemptIdRef.current !== myAttemptId || !isCallingRef.current) {
        currentStream.getTracks().forEach(t => t.stop());
        return;
      }
      setStream(currentStream);
      streamRef.current = currentStream;

      const peer = new Peer({
        initiator: true,
        trickle: true,
        stream: currentStream,
        config: {
          iceServers: iceServersRef.current,
          iceCandidatePoolSize: 4,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require'
        }
      });

      connectionRef.current = peer;

      // Drain any buffered answer signal that arrived before peer was ready
      if (pendingAnswerRef.current) {
        console.log('[VoIP Scanner] Draining buffered answer signal to peer');
        try {
          peer.signal(pendingAnswerRef.current);
          pendingAnswerRef.current = null;
          answerAppliedRef.current = true;
        } catch(e) {
          console.warn('[VoIP Scanner] Error applying buffered answer:', e);
        }
      }

      // Drain any buffered remote ICE candidates that arrived before peer was ready
      while (pendingCandidatesRef.current.length > 0) {
        const cand = pendingCandidatesRef.current.shift();
        applyRemoteCandidate(cand);
      }

      const ensureOwnerAudioPlaying = () => {
        if (ownerAudio.current && ownerAudio.current.srcObject) {
          ownerAudio.current.muted = false;
          ownerAudio.current.volume = isSpeakerOnRef.current ? 1.0 : 0.45;
          if (ownerAudio.current.paused) {
            ownerAudio.current.play().catch(() => {});
          }
        }
      };

      // Underlying RTCPeerConnection state monitoring + Opus/jitter/ICE-restart optimization
      if ((peer as any)._pc) {
        const pc = (peer as any)._pc as RTCPeerConnection;
        optimizeAudioPeer(pc);
        try {
          const origAdd = pc.addIceCandidate.bind(pc);
          pc.addIceCandidate = function(cand: any) {
            return origAdd(cand).catch((err: any) => {
              console.warn('[VoIP Scanner] Harmless ICE candidate addition ignored:', err?.message || err);
            });
          };
        } catch(e) {}

        const triggerIceRestart = async () => {
          const now = Date.now();
          if (now - lastIceRestartRef.current < 6000) return;
          if (!socket.connected || !currentCallIdRef.current || pc.signalingState !== 'stable') return;
          lastIceRestartRef.current = now;
          try {
            if (typeof pc.restartIce === 'function') pc.restartIce();
            const offer = await pc.createOffer({ iceRestart: true });
            if (!socket.connected || pc.signalingState !== 'stable') return;
            await pc.setLocalDescription(offer);
            socket.emit('call-renegotiate', {
              callId: currentCallIdRef.current,
              signalData: pc.localDescription
            });
          } catch (e) {
            console.warn('[VoIP Scanner] ICE restart failed:', e);
          }
        };

        let lastStatsTs = 0;
        let lastBytesSent = 0;
        let lastBytesRecv = 0;
        let lastInboundLost = 0;
        let lastInboundRecv = 0;
        let currentScannerAdaptiveBitrate = 48000;
        if (statsIntervalRef.current) clearInterval(statsIntervalRef.current);
        statsIntervalRef.current = setInterval(async () => {
          if (!pc || pc.connectionState === 'closed' || (pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed')) return;
          try {
            const report = await pc.getStats();
            const snap: any = { ts: Date.now() };
            report.forEach((stat: any) => {
              if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
                snap.packetsReceived = stat.packetsReceived || 0;
                snap.packetsLost = stat.packetsLost || 0;
                snap.jitterMs = stat.jitter ? +(stat.jitter * 1000).toFixed(2) : 0;
                snap.jitterBufferMs = stat.jitterBufferEmittedCount ? +((stat.jitterBufferDelay * 1000) / stat.jitterBufferEmittedCount).toFixed(1) : 0;
                snap.concealedSamples = stat.concealedSamples || 0;
                if (lastStatsTs) {
                  const dt = (stat.timestamp - lastStatsTs) / 1000;
                  if (dt > 0) snap.rxBitrateKbps = +(((stat.bytesReceived - lastBytesRecv) * 8) / dt / 1000).toFixed(1);
                }
                lastBytesRecv = stat.bytesReceived || 0;
              } else if (stat.type === 'outbound-rtp' && stat.kind === 'audio') {
                snap.packetsSent = stat.packetsSent || 0;
                if (lastStatsTs) {
                  const dt = (stat.timestamp - lastStatsTs) / 1000;
                  if (dt > 0) snap.txBitrateKbps = +(((stat.bytesSent - lastBytesSent) * 8) / dt / 1000).toFixed(1);
                }
                lastBytesSent = stat.bytesSent || 0;
                lastStatsTs = stat.timestamp;
              } else if (stat.type === 'candidate-pair' && (stat.selected || stat.state === 'succeeded')) {
                snap.rttMs = stat.currentRoundTripTime ? +(stat.currentRoundTripTime * 1000).toFixed(1) : 0;
              }
            });

            const deltaLost = Math.max(0, (snap.packetsLost || 0) - lastInboundLost);
            const deltaRecv = Math.max(0, (snap.packetsReceived || 0) - lastInboundRecv);
            lastInboundLost = snap.packetsLost || 0;
            lastInboundRecv = snap.packetsReceived || 0;
            const lossRate = (deltaLost + deltaRecv > 20) ? (deltaLost / (deltaLost + deltaRecv)) : 0;
            const rtt = snap.rttMs || 0;

            let targetBitrate = 48000;
            if (lossRate > 0.08 || rtt > 380) {
              targetBitrate = 24000;
            } else if (lossRate > 0.03 || rtt > 220) {
              targetBitrate = 32000;
            }

            if (targetBitrate !== currentScannerAdaptiveBitrate) {
              currentScannerAdaptiveBitrate = targetBitrate;
              for (const sender of pc.getSenders()) {
                if (sender.track?.kind === 'audio' && typeof sender.getParameters === 'function') {
                  try {
                    const params = sender.getParameters();
                    if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
                    params.encodings[0].maxBitrate = targetBitrate;
                    sender.setParameters(params).catch(() => {});
                  } catch {}
                }
              }
            }

            (window as any).__voipStats = snap;
          } catch {}
        }, 5000);

        pc.addEventListener('connectionstatechange', () => {
          if (callAttemptIdRef.current !== myAttemptId) return;
          console.log('[VoIP Scanner] Underlying peer connectionState:', pc.connectionState);
          if (pc.connectionState === 'connected') {
            if (iceRestartTimerRef.current) {
              clearTimeout(iceRestartTimerRef.current);
              iceRestartTimerRef.current = null;
            }
            optimizeAudioPeer(pc);
            ensureOwnerAudioPlaying();
            setCallAccepted(true);
            setIsConnecting(false);
            setCallTerminationState('none');
          } else if (pc.connectionState === 'disconnected') {
            setCallTerminationState('reconnecting');
            if (!iceRestartTimerRef.current) {
              iceRestartTimerRef.current = setTimeout(() => {
                iceRestartTimerRef.current = null;
                if (callAttemptIdRef.current === myAttemptId && (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected')) {
                  triggerIceRestart();
                }
              }, 3000);
            }
          } else if (pc.connectionState === 'failed') {
            if (Date.now() - lastIceRestartRef.current >= 6000) {
              setCallTerminationState('reconnecting');
              triggerIceRestart();
            } else {
              setCallTerminationState('failed');
              if (terminationTimerRef.current) clearTimeout(terminationTimerRef.current);
              terminationTimerRef.current = setTimeout(() => {
                if (callAttemptIdRef.current === myAttemptId) endCall();
              }, 1500);
            }
          }
        });
        pc.addEventListener('iceconnectionstatechange', () => {
          if (callAttemptIdRef.current !== myAttemptId) return;
          console.log('[VoIP Scanner] Underlying peer iceConnectionState:', pc.iceConnectionState);
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            if (iceRestartTimerRef.current) {
              clearTimeout(iceRestartTimerRef.current);
              iceRestartTimerRef.current = null;
            }
            optimizeAudioPeer(pc);
            ensureOwnerAudioPlaying();
            setCallAccepted(true);
            setIsConnecting(false);
            setCallTerminationState('none');
          } else if (pc.iceConnectionState === 'disconnected') {
            setCallTerminationState('reconnecting');
          } else if (pc.iceConnectionState === 'failed') {
            triggerIceRestart();
          }
        });
      }

      peer.on('signal', (data: any) => {
        if (!tagData) return;
        if (data.type === 'offer') {
          console.log('[VoIP Scanner] Emitting call-owner with SDP offer');
          socket.emit('call-owner', {
            tagId: tagData.id,
            signalData: data,
            callerId: socket.id,
            scannerId: scannerId.current
          });
        } else if (data.candidate) {
          const serializedCandidate = {
            candidate: data.candidate.candidate,
            sdpMid: data.candidate.sdpMid,
            sdpMLineIndex: data.candidate.sdpMLineIndex,
            usernameFragment: data.candidate.usernameFragment || null
          };
          localOutgoingCandidatesRef.current.push(serializedCandidate);
          const toTarget = recipientTargetRef.current || tagData.ownerId;
          if (socket.connected) {
            socket.emit('ice-candidate', {
              to: toTarget,
              callId: currentCallIdRef.current,
              role: 'caller',
              tagId: tagData.id,
              candidate: serializedCandidate
            });
          }
          if (currentCallIdRef.current && (!socket.connected || !callAcceptedRef.current)) {
            axios.post(`${API_BASE}/calls/ice-candidate`, {
              to: toTarget,
              callId: currentCallIdRef.current,
              callerToken: currentCallerTokenRef.current,
              role: 'caller',
              candidate: serializedCandidate
            }).catch(() => {});
          }
        }
      });

      peer.on('connect', () => {
        console.log('[VoIP Scanner] WebRTC peer connected! Two-way audio channel established.');
        ensureOwnerAudioPlaying();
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
          track.onunmute = () => {
            console.log('[VoIP Scanner] Remote track unmuted');
            ensureOwnerAudioPlaying();
          };
        });

        const pc = (peer as any)?._pc;
        if (pc && (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed' || pc.connectionState === 'connected')) {
          setCallAccepted(true);
          setIsConnecting(false);
        }

        // Attach cleanly to HTML5 audio element without breaking iOS Safari autoplay unlock
        if (ownerAudio.current && ownerAudio.current.srcObject !== remoteStream) {
          remoteStreamAttachedRef.current = true;
          ownerAudio.current.srcObject = remoteStream;
          ownerAudio.current.muted = false;
          ownerAudio.current.volume = isSpeakerOnRef.current ? 1.0 : 0.45;
          applyAudioSink(isSpeakerOnRef.current);
          const playPromise = ownerAudio.current.play();
          if (playPromise !== undefined) {
            playPromise.then(() => {
              console.log('[VoIP Scanner] HTML5 remote audio playing successfully');
            }).catch(e => {
              console.warn('[VoIP Scanner] HTML5 audio play error (attaching touch-unlock listener):', e);
              const unlockOnTouch = () => {
                if (ownerAudio.current && ownerAudio.current.paused && ownerAudio.current.srcObject) {
                  ownerAudio.current.play().catch(() => {});
                }
                window.removeEventListener('touchstart', unlockOnTouch);
                window.removeEventListener('click', unlockOnTouch);
              };
              window.addEventListener('touchstart', unlockOnTouch, { passive: true });
              window.addEventListener('click', unlockOnTouch, { passive: true });
            });
          }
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
        if (callAcceptedRef.current && !isEndingCallRef.current) {
          endCall();
        }
      });
    }).catch(err => {
      console.error('[VoIP Scanner] Microphone access denied:', err);
      isCallingRef.current = false;
      setIsCalling(false);
      setIsConnecting(false);
      setIsRingingConfirmed(false);
      alert('Please allow microphone access to call the owner.');
    });
  };

  const endCall = () => {
    if (isEndingCallRef.current) return;
    isEndingCallRef.current = true;
    callAttemptIdRef.current++;
    callAcceptedRef.current = false;
    console.log('[VoIP Scanner] endCall releasing resources');
    const cId = currentCallIdRef.current;
    const cToken = currentCallerTokenRef.current;
    currentCallIdRef.current = null;
    currentCallerTokenRef.current = null;
    setCallTerminationState('ended');
    cleanupCallResources();
    if (tagData?.ownerId || cId) {
      if (socket.connected) {
        socket.emit('end-call', { to: tagData?.ownerId, callerId: socket.id, callId: cId, callerToken: cToken });
      } else {
        axios.post(`${API_BASE}/calls/end`, { callerId: socket.id, callId: cId, callerToken: cToken }).catch(() => {});
      }
    }
    fetchMessages();
    scheduleCallReset(1000);
  };

  const handleInitiateCellularCall = async () => {
    const clean = callerPhoneInput.replace(/\D/g, '');
    if (clean.length !== 10 || !/^[6-9]\d{9}$/.test(clean)) {
      setCellularCallingState('error');
      setCellularStatusMessage('Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setCellularCallingState('calling');
    setCellularStatusMessage('Connecting private cellular bridge...');

    try {
      const res = await axios.post(`${API_BASE}/calls/cellular-call`, {
        tagId: tagData?.id || uuid,
        callerPhone: clean,
        scannerId: scannerId.current
      });

      setCellularCallingState('success');
      setCellularStatusMessage(res.data?.message || 'Call initiated! Your phone will ring in a few moments from our private number.');
      fetchMessages();
    } catch (err: any) {
      setCellularCallingState('error');
      const msg = err.response?.data?.error || err.response?.data?.message || 'Failed to connect cellular call. Please try again.';
      setCellularStatusMessage(msg);
    }
  };

  const handleSendMessage = async (text: string, type: 'text'|'image'|'audio'|'location' = 'text', mediaUrl: string|null = null, lat: number|null = null, lng: number|null = null) => {
    if (!text.trim() && type === 'text' && !mediaUrl && !lat) return;
    setIsSendingMsg(true);

    try {
        const sendHeaders: Record<string, string> = {};
        if (scannerTokenRef.current) sendHeaders['x-scanner-token'] = scannerTokenRef.current;
        const sendRes = await axios.post(`${API_BASE}/messages/send`, {
            tagId: tagData?.id,
            content: text,
            senderInfo: 'Anonymous Scanner',
            scannerId: scannerId.current,
            mediaUrl,
            mediaType: type !== 'text' && type !== 'location' ? type : null,
            latitude: lat,
            longitude: lng
        }, { headers: sendHeaders });
        if (sendRes.data?.scannerToken) {
            scannerTokenRef.current = sendRes.data.scannerToken;
            if (uuid) localStorage.setItem(`scannerToken_${uuid}`, sendRes.data.scannerToken);
            socket.emit('join-conversation', {
                conversationId: sendRes.data.conversationId || activeConversationId || undefined,
                tagId: tagData?.id || undefined,
                scannerId: scannerId.current,
                scannerToken: sendRes.data.scannerToken
            });
        }
        setMessage('');
        socket.emit('stop-typing', { tagId: tagData?.id, from: socket.id });
        const headers: Record<string, string> = {};
        if (scannerTokenRef.current) headers['x-scanner-token'] = scannerTokenRef.current;
        const res = await axios.get(`${API_BASE}/messages/scanner/${uuid}/${scannerId.current}`, { headers });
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
          const headers: Record<string, string> = {};
          if (scannerTokenRef.current) headers['x-scanner-token'] = scannerTokenRef.current;
          if (tagData?.id || uuid) headers['x-tag-id'] = String(tagData?.id || uuid);
          if (scannerId.current) headers['x-scanner-id'] = scannerId.current;
          const res = await axios.post(`${API_BASE}/messages/upload`, formData, { headers });
          return res.data.url;
      } catch (err) {
          alert('Failed to upload media.');
          return null;
      }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const inputEl = e.target;
      if (inputEl.files && inputEl.files[0]) {
          const file = inputEl.files[0];
          const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
          const isAllowedType = file.type.startsWith('image/') || file.type.startsWith('audio/');
          if (!isAllowedType) {
              alert('Unsupported file type. Only image and audio files are allowed.');
              inputEl.value = '';
              return;
          }
          if (file.size > MAX_UPLOAD_BYTES) {
              alert('File is too large. Maximum allowed size is 20 MB.');
              inputEl.value = '';
              return;
          }
          const isAudio = file.type.startsWith('audio/');
          setIsSendingMsg(true);
          try {
              const url = await uploadMedia(file, file.name.split('.').pop() || (isAudio ? 'mp3' : 'jpg'));
              if (url) {
                  await handleSendMessage(isAudio ? 'Voice Message' : '', isAudio ? 'audio' : 'image', url);
              }
          } finally {
              setIsSendingMsg(false);
              inputEl.value = '';
          }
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
          if (isRecordingStartingRef.current) return;
          isRecordingStartingRef.current = true;
          let recStream: MediaStream | null = null;
          try {
              recStream = await navigator.mediaDevices.getUserMedia({
                  audio: {
                      echoCancellation: false,
                      noiseSuppression: false,
                      autoGainControl: true
                  }
              });
              recordingStreamRef.current = recStream;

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

              const mediaRecorder = mimeType ? new MediaRecorder(recStream, { mimeType }) : new MediaRecorder(recStream);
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
                  recStream?.getTracks().forEach(t => t.stop());
                  recordingStreamRef.current = null;
                  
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
              recStream?.getTracks().forEach(t => t.stop());
              recordingStreamRef.current = null;
              alert('Microphone access denied.');
          } finally {
              isRecordingStartingRef.current = false;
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

        {/* Full-Screen GetNotifye Signature Calling Experience */}
        <SignatureCallOverlay
          visible={isCalling || callAccepted || isConnecting || callTerminationState !== 'none'}
          ownerName={tagData.ownerName}
          tagName={tagData.name}
          callAccepted={callAccepted}
          isConnecting={isConnecting}
          isRingingConfirmed={isRingingConfirmed}
          callTerminationState={callTerminationState}
          callDuration={callDuration}
          isMuted={isMuted}
          isSpeakerOn={isSpeakerOn}
          onToggleMute={toggleMute}
          onToggleSpeaker={toggleSpeaker}
          onEndCall={endCall}
        />

        {/* Cellular Direct Calling Modal */}
        {showCellularModal && (
          <div
            className="animate-fade-in"
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: 'rgba(15, 23, 42, 0.6)',
              backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px',
              zIndex: 9999
            }}
            onClick={() => {
              if (cellularCallingState !== 'calling') setShowCellularModal(false);
            }}
          >
            <div
              style={{
                background: 'white',
                borderRadius: '32px',
                maxWidth: '440px',
                width: '100%',
                padding: '32px 28px',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                position: 'relative'
              }}
              onClick={e => e.stopPropagation()}
            >
              <button
                onClick={() => setShowCellularModal(false)}
                style={{
                  position: 'absolute',
                  top: '20px',
                  right: '20px',
                  background: '#f1f5f9',
                  border: 'none',
                  borderRadius: '50%',
                  width: '36px',
                  height: '36px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: '#64748b'
                }}
              >
                <X size={18} />
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '16px' }}>
                <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <PhoneCall size={24} color="#2563eb" />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '20px', fontWeight: '700', color: '#0f172a' }}>Direct Phone Call</h3>
                  <span style={{ fontSize: '12px', color: '#059669', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <ShieldCheck size={14} color="#059669" /> 100% Private & Masked
                  </span>
                </div>
              </div>

              <p style={{ color: '#64748b', fontSize: '14px', lineHeight: '1.5', margin: '0 0 20px' }}>
                Enter your mobile number to receive a direct cellular call. Our secure cloud bridge connects you to the owner without either of you seeing each other's private number.
              </p>

              {cellularCallingState === 'success' ? (
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '20px', padding: '20px', textAlign: 'center', marginBottom: '20px' }}>
                  <CheckCircle size={36} color="#16a34a" style={{ margin: '0 auto 12px' }} />
                  <div style={{ fontSize: '16px', fontWeight: '700', color: '#15803d', marginBottom: '6px' }}>Calling Your Phone!</div>
                  <p style={{ fontSize: '13px', color: '#166534', margin: 0, lineHeight: '1.4' }}>{cellularStatusMessage}</p>
                  <button
                    onClick={() => setShowCellularModal(false)}
                    style={{
                      marginTop: '16px',
                      background: '#16a34a',
                      color: 'white',
                      border: 'none',
                      padding: '12px 24px',
                      borderRadius: '16px',
                      fontWeight: '700',
                      cursor: 'pointer',
                      width: '100%'
                    }}
                  >
                    Done
                  </button>
                </div>
              ) : (
                <>
                  <div style={{ marginBottom: '16px' }}>
                    <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>
                      Your Mobile Number
                    </label>
                    <div style={{ display: 'flex', alignItems: 'center', border: '1.5px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden', background: '#f8fafc' }}>
                      <div style={{ padding: '14px 16px', background: '#f1f5f9', borderRight: '1px solid #e2e8f0', fontSize: '15px', fontWeight: '700', color: '#334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>🇮🇳</span> +91
                      </div>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={callerPhoneInput}
                        onChange={e => {
                          const digits = e.target.value.replace(/\D/g, '');
                          if (digits.length <= 10) setCallerPhoneInput(digits);
                          if (cellularCallingState === 'error') setCellularCallingState('idle');
                        }}
                        placeholder="10-digit mobile number"
                        style={{
                          flex: 1,
                          padding: '14px 16px',
                          border: 'none',
                          outline: 'none',
                          fontSize: '16px',
                          background: 'transparent',
                          fontWeight: '600',
                          color: '#0f172a'
                        }}
                      />
                    </div>
                  </div>

                  {cellularCallingState === 'error' && (
                    <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '14px', padding: '12px 14px', color: '#dc2626', fontSize: '13px', fontWeight: '500', marginBottom: '16px' }}>
                      {cellularStatusMessage}
                    </div>
                  )}

                  <div style={{ background: '#f8fafc', borderRadius: '14px', padding: '12px 14px', marginBottom: '20px', border: '1px solid #f1f5f9' }}>
                    <div style={{ fontSize: '12px', color: '#64748b', lineHeight: '1.4' }}>
                      🔒 <strong>Zero Privacy Exposure:</strong> Both phones will ring from our virtual caller ID. Normal carrier rates apply to the owner. Max 5 mins per call.
                    </div>
                  </div>

                  <button
                    onClick={handleInitiateCellularCall}
                    disabled={cellularCallingState === 'calling' || callerPhoneInput.length !== 10}
                    style={{
                      background: callerPhoneInput.length === 10 ? 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)' : '#e2e8f0',
                      color: callerPhoneInput.length === 10 ? 'white' : '#94a3b8',
                      border: 'none',
                      padding: '16px',
                      borderRadius: '18px',
                      fontSize: '16px',
                      fontWeight: '700',
                      width: '100%',
                      cursor: callerPhoneInput.length === 10 && cellularCallingState !== 'calling' ? 'pointer' : 'not-allowed',
                      boxShadow: callerPhoneInput.length === 10 ? '0 10px 25px -5px rgba(37, 99, 235, 0.4)' : 'none',
                      transition: 'all 0.2s'
                    }}
                  >
                    {cellularCallingState === 'calling' ? 'Connecting Bridge...' : 'Connect Cellular Call'}
                  </button>
                </>
              )}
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

              {/* Direct Cellular Phone Call Feature (Number Masked via Exotel) */}
              {tagData.isPremium && tagData.allowAudioCalls !== false && tagData.hasCellularCall !== false && (
                <button 
                  onClick={() => {
                    setShowCellularModal(true);
                    setCellularCallingState('idle');
                    setCellularStatusMessage('');
                  }} 
                  style={{ 
                    background: 'white', 
                    color: '#0f172a', 
                    border: '1px solid rgba(0,0,0,0.05)', 
                    padding: '24px', 
                    borderRadius: '24px', 
                    display: 'flex', 
                    alignItems: 'center', 
                    gap: '20px', 
                    cursor: 'pointer', 
                    width: '100%', 
                    boxShadow: '0 10px 25px -5px rgba(0,0,0,0.03)', 
                    transition: 'all 0.2s', 
                    fontSize: '20px', 
                    fontWeight: '700',
                    textAlign: 'left'
                  }} 
                  onMouseOver={e => e.currentTarget.style.transform = 'translateY(-2px)'} 
                  onMouseOut={e => e.currentTarget.style.transform = 'translateY(0)'}
                >
                  <div style={{ background: '#eff6ff', padding: '16px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <PhoneCall size={28} color="#2563eb" />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ color: '#0f172a', fontSize: '20px', fontWeight: '700' }}>Direct Phone Call</div>
                    <div style={{ fontSize: '13px', color: '#64748b', fontWeight: '500', marginTop: '2px' }}>
                      Normal cellular call • 100% Number Masked
                    </div>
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
                                            const isCellular = callData.type === 'cellular';
                                            const formatDuration = (seconds: number) => {
                                                if (!seconds) return '';
                                                const m = Math.floor(seconds / 60);
                                                const s = seconds % 60;
                                                if (m > 0) return `${m} min ${s} sec`;
                                                return `${s} sec`;
                                            };
                                            return (
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                    <div style={{ width: '38px', height: '38px', borderRadius: '50%', background: isMissed ? '#fee2e2' : (isCellular ? '#eff6ff' : '#dcfce7'), display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                        {isMissed ? <PhoneOff size={18} color="#ef4444" /> : (isCellular ? <PhoneCall size={18} color="#2563eb" /> : <Phone size={18} color="#22c55e" />)}
                                                    </div>
                                                    <div>
                                                        <div style={{ fontWeight: 'bold', color: msg.senderRole === 'scanner' ? 'white' : (isMissed ? '#ef4444' : '#0f172a'), fontSize: '15px' }}>
                                                            {isMissed ? 'Missed voice call' : (isCellular ? 'Direct cellular call' : 'Voice call')}
                                                        </div>
                                                        <div style={{ fontSize: '12px', color: msg.senderRole === 'scanner' ? 'rgba(255,255,255,0.85)' : '#64748b', marginTop: '2px' }}>
                                                            {callData.duration > 0 ? formatDuration(callData.duration) : (isCellular ? 'Masked cellular bridge' : (isMissed ? 'No answer' : 'Voice call'))}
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
                                            socket.emit('typing', { to: tagData?.ownerId, from: socket.id, tagId: tagData?.id });
                                        }} 
                                        onBlur={() => socket.emit('stop-typing', { to: tagData?.ownerId, from: socket.id, tagId: tagData?.id })}
                                        onKeyDown={e => { if (e.key === 'Enter' && !isSendingMsg) handleSendMessage(message); }}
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
                setIsScanning(false);
                try {
                    const url = new URL(decodedText);
                    if ((url.protocol === 'https:' || url.protocol === 'http:') && /^\/scan\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
                        window.location.href = url.pathname + url.search;
                        return;
                    }
                } catch {}
                alert('Invalid GetNotifye QR Code');
            }, () => {});
            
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

