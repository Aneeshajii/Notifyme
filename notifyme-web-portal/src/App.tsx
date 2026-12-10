import React, { useState, useEffect, useRef, Suspense, lazy, useCallback } from 'react';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import Peer from 'simple-peer/simplepeer.min.js';
import { AlertCircle, QrCode, Home, Shield, History, MapPin, EyeOff, FileText, Smartphone, Lock, Search, Eye, Download, Info, Activity, Star, Users, Phone, HelpCircle, ShieldCheck, Mail, Zap, X, Image as ImageIcon, Send, Clock, User, LogOut, CheckCircle2, ChevronRight, ChevronDown, Inbox, MessageSquare, CreditCard, Bell, ChevronLeft, Plus, Settings, TriangleAlert, ShieldAlert, FileSpreadsheet, List, Menu, Globe, Smile, Key, MessageCircle } from 'lucide-react';
import ChatInterface from './components/ChatInterface';
import QRDownloadModal from './components/QRDownloadModal';
import LoadingScreen from './components/LoadingScreen';
import FloatingAssistant from './components/FloatingAssistant';
import OnboardingFlow from './components/OnboardingFlow';
import DeliveryAddressModal from './components/DeliveryAddressModal';
import { SignatureCallOverlay } from './components/SignatureCallOverlay';
import { GoogleLogin, useGoogleLogin } from '@react-oauth/google';
import { Capacitor } from '@capacitor/core';
import { GoogleAuth } from '@codetrix-studio/capacitor-google-auth';
import { socket } from './socket';
import { motion, AnimatePresence } from 'framer-motion';
import './index.css';

const UserDashboard = lazy(() => import('./components/UserDashboard'));
const QRAnalytics = lazy(() => import('./components/QRAnalytics'));
const SpecializedModes = lazy(() => import('./components/SpecializedModes'));
const PrivacySecurity = lazy(() => import('./components/PrivacySecurity'));
import Subscriptions from './components/Subscriptions';
const ScanHistory = lazy(() => import('./components/ScanHistory'));
const SupportCenter = lazy(() => import('./components/SupportCenter'));
import AboutUs from './components/AboutUs';
import ContactUs from './components/ContactUs';
import PublicHomepage from './components/PublicHomepage';
import VerifyEmail from './pages/VerifyEmail';
import PrivacyPolicy from './components/PrivacyPolicy';
import TermsOfService from './components/TermsOfService';
import SupportPage from './components/SupportPage';
import NotificationsHistory from './components/NotificationsHistory';

const API_BASE = import.meta.env.VITE_API_URL || 'https://notifyme-api-px9n.onrender.com/api';

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];

const WEB_ICE_CACHE_KEY = 'getnotifye_ice_servers_v1';

// Do NOT persist TURN credentials in localStorage; keep ICE config strictly in-memory for the active session
const loadCachedWebIceServers = (): RTCIceServer[] => {
  try {
    localStorage.removeItem(WEB_ICE_CACHE_KEY);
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

const optimizeWebAudioPeer = async (pc: RTCPeerConnection) => {
  try {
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

interface UserType {
  id: string;
  name: string;
  lastName?: string;
  email: string;
  emailVerified?: boolean;
  phone?: string;
  address?: string;
  pincode?: string;
  city?: string;
  state?: string;
  isPremium: boolean;
  isOnboarded?: boolean;
  requiresPhoneVerification?: boolean;
  requiresDeliveryAddress?: boolean;
  tags?: TagType[];
  subscription?: {
    id?: string;
    name?: string;
    maxQrCodes?: number;
    hasPhysicalSticker?: boolean;
    [key: string]: any;
  } | null;
}

interface TagType {
  id: string;
  tagId: string;
  name: string;
  plateNumber: string;
  status: string;
  isActive?: boolean;
  adminReason?: string | null;
  qrCodeDataUrl: string;
}

interface MessageType {
  id: string;
  content: string;
  senderInfo: string;
  createdAt: string;
  tag: {
    name: string;
  };
}

// Setup Axios Interceptor for seamless token refresh
axios.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const reqUrl = originalRequest?.url || '';

    if (error.response && error.response.status === 403) {
      const msg = error.response.data?.message || '';
      if (msg === 'Account suspended. Contact support.' || msg === 'Account is blocked' || error.response.data?.code === 'ACCOUNT_BLOCKED') {
        window.dispatchEvent(new Event('user-blocked'));
      }
    }

    // Prevent infinite loop if the refresh token endpoint itself fails
    if (reqUrl.includes('/auth/refresh')) {
      localStorage.removeItem('userToken');
      localStorage.removeItem('refreshToken');
      delete axios.defaults.headers.common['Authorization'];
      return Promise.reject(error);
    }

    if (error.response && error.response.status === 401 && originalRequest && !originalRequest._retry) {
      originalRequest._retry = true;
      try {
        const refreshToken = localStorage.getItem('refreshToken');
        if (refreshToken) {
          if (!(window as any).__activeRefreshPromise) {
            (window as any).__activeRefreshPromise = axios
              .post(`${API_BASE}/auth/refresh`, { refreshToken })
              .then((res) => {
                if (!res.data?.accessToken) throw new Error('No accessToken returned');
                localStorage.setItem('userToken', res.data.accessToken);
                if (res.data.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken);
                axios.defaults.headers.common['Authorization'] = `Bearer ${res.data.accessToken}`;
                return res.data.accessToken as string;
              })
              .finally(() => {
                (window as any).__activeRefreshPromise = null;
              });
          }
          const newAccessToken = await (window as any).__activeRefreshPromise;
          if (newAccessToken) {
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers['Authorization'] = `Bearer ${newAccessToken}`;
            return axios(originalRequest);
          }
        }
      } catch (refreshError) {
        localStorage.removeItem('userToken');
        localStorage.removeItem('refreshToken');
        delete axios.defaults.headers.common['Authorization'];
        window.location.href = '/';
      }
    }
    return Promise.reject(error);
  }
);

function App() {
  const [isBlockedScreen, setIsBlockedScreen] = useState<boolean>(false);
  const [showSupportOnly, setShowSupportOnly] = useState<boolean>(false);
  useEffect(() => {
    const handleBlocked = () => setIsBlockedScreen(true);
    window.addEventListener('user-blocked', handleBlocked);
    return () => window.removeEventListener('user-blocked', handleBlocked);
  }, []);

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isCheckingSession, setIsCheckingSession] = useState<boolean>(true);
  const [user, setUser] = useState<UserType | null>(null);
  const [tags, setTags] = useState<TagType[]>([]);
  const [messages, setMessages] = useState<MessageType[]>([]);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [activeTabState, setActiveTabState] = useState<'dashboard'|'tags'|'analytics'|'inbox'|'notifications'|'scan_history'|'vehicle'|'home'|'emergency'|'business'|'subscriptions'|'privacy'|'security'|'family'|'about_us'|'support'|'profile'|'settings'>(() =>
    localStorage.getItem('userToken') ? 'dashboard' : 'home'
  );
  const introVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const handleUrlParams = async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const handoffToken = hashParams.get('handoff') || urlParams.get('handoff');
      const isSubRoute = window.location.pathname.includes('/account/subscriptions') || urlParams.get('tab') === 'subscriptions';

      if (handoffToken) {
        // Immediately scrub handoff token from browser URL/history BEFORE network exchange
        const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname + '#subscriptions';
        window.history.replaceState({ path: cleanUrl }, '', cleanUrl);
        setIsCheckingSession(true);
        try {
          const res = await axios.post(`${API_BASE}/auth/web-handoff/exchange`, { handoffToken });
          localStorage.setItem('userToken', res.data.accessToken);
          if (res.data.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken);
          axios.defaults.headers.common['Authorization'] = `Bearer ${res.data.accessToken}`;
          setUser(res.data.user);
          setProfileData(res.data.user);
          setIsAuthenticated(true);
          if (res.data.user?.id) {
            fetchTagsAndMessages(res.data.user.id);
          }

          sessionStorage.setItem('isFromMobileApp', 'true');
          setActiveTabState('subscriptions');
        } catch (e) {
          console.error("Handoff failed", e);
          if (isSubRoute) {
            setActiveTabState('subscriptions');
            setPendingAction('subscriptions');
            setShowLoginModal(true);
          }
        } finally {
          setIsCheckingSession(false);
        }
      } else {
        const hash = window.location.hash.replace('#', '') as any;
        if (isSubRoute) {
          setActiveTabState('subscriptions');
        } else if (window.location.pathname.includes('/about')) {
          setActiveTabState('about_us');
        } else if (hash) {
          setActiveTabState(hash);
        }
      }
    };
    handleUrlParams();
  }, []);

  // Profile Form State
  const [profileData, setProfileData] = useState<Partial<UserType>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [showEmailChangeBox, setShowEmailChangeBox] = useState(false);
  const [emailChangeStep, setEmailChangeStep] = useState<'request' | 'confirm'>('request');
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [emailOldOtp, setEmailOldOtp] = useState('');
  const [emailMfaCode, setEmailMfaCode] = useState('');
  const [emailNewOtp, setEmailNewOtp] = useState('');
  const [emailChangeBusy, setEmailChangeBusy] = useState(false);
  const [emailChangeStatus, setEmailChangeStatus] = useState('');
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [isVideoMuted, setIsVideoMuted] = useState(false);
  const isLoggingOutRef = useRef(false);

  const handleOpenSignIn = (playVideo = true) => {
    if (isLoggingOutRef.current) return;
    setIsVideoPlaying(playVideo);
    setShowLoginModal(true);
  };


  useEffect(() => {
    if (!isCheckingSession && !isAuthenticated) {
      const hash = window.location.hash.replace('#', '');
      if (['dashboard', 'tags', 'inbox', 'profile', 'subscriptions', 'analytics', 'notifications', 'scan_history', 'family', 'settings'].includes(hash)) {
        setPendingAction(hash);
        setShowLoginModal(true);
      }
    }
  }, [isCheckingSession, isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) {
      setShowLoginModal(false);
      if (pendingAction) {
        setActiveTabState(pendingAction as any);
        window.location.hash = pendingAction;
        setPendingAction(null);
      }
    }
  }, [isAuthenticated, pendingAction]);

  const activeTab = profileData?.requiresPhoneVerification ? 'subscriptions' : activeTabState;
  
  const handleProtectedAction = (action: string) => {
    setPendingAction(action);
    setShowLoginModal(true);
  };

  const setActiveTab = (tab: any) => {
    if (profileData?.requiresPhoneVerification) return;
    
    const protectedTabs = ['dashboard', 'tags', 'inbox', 'profile', 'subscriptions', 'analytics', 'notifications', 'scan_history', 'family'];
    if (!isAuthenticated && protectedTabs.includes(tab)) {
       handleProtectedAction(tab);
       return;
    }

    window.location.hash = tab;
    setActiveTabState(tab);
  };
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [downloadingTag, setDownloadingTag] = useState<any>(null);
  const [isChatActive, setIsChatActive] = useState(false);
  
  // Expanded sidebar category toggle state
  const [expandedCategories, setExpandedCategories] = useState<{ [key: string]: boolean }>({
    modes: true,
    account: true
  });
  
  const toggleCategory = (category: string) => {
    setExpandedCategories(prev => ({ ...prev, [category]: !prev[category] }));
  };
  
  // Auth Form State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'otp' | 'forgot' | 'reset'>('login');
  const [resetOtp, setResetOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [registrationToken, setRegistrationToken] = useState('');



  // WebRTC States
  const [incomingCall, setIncomingCall] = useState<any>(null);
  const [callAccepted, setCallAccepted] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isSpeaker, setIsSpeaker] = useState(true);
  const [callStartTime, setCallStartTime] = useState<number | null>(null);
  const [isWebAudioConnected, setIsWebAudioConnected] = useState(false);
  const [webCallDuration, setWebCallDuration] = useState(0);
  const callerAudio = useRef<HTMLAudioElement>(null);
  const connectionRef = useRef<any>(null);
  const webIceServersRef = useRef<RTCIceServer[]>(loadCachedWebIceServers());
  const pendingWebCandidatesRef = useRef<any[]>([]);
  const appliedWebCandidatesRef = useRef<Set<string>>(new Set());
  const webStatsIntervalRef = useRef<any>(null);
  const activeCallRef = useRef<any>(null);
  activeCallRef.current = incomingCall;
  const streamRef = useRef<MediaStream | null>(null);
  streamRef.current = stream;
  const callStartTimeRef = useRef<number | null>(null);
  callStartTimeRef.current = callStartTime;

  const terminateWebCall = useCallback((shouldNotify: boolean) => {
    if (webStatsIntervalRef.current) {
      clearInterval(webStatsIntervalRef.current);
      webStatsIntervalRef.current = null;
    }
    const currentIncoming = activeCallRef.current;
    if (shouldNotify && currentIncoming) {
      socket.emit('end-call', { to: currentIncoming.callerId, callerId: currentIncoming.callerId, callId: currentIncoming.callId });
      axios.post(`${API_BASE}/calls/end`, { callerId: currentIncoming.callerId, callId: currentIncoming.callId }).catch(() => {});
      if (callStartTimeRef.current) {
        const duration = Math.floor((Date.now() - callStartTimeRef.current) / 1000);
        logCall(currentIncoming.tagId, 'completed', duration, currentIncoming.scannerId || currentIncoming.callerId);
      }
    }
    pendingWebCandidatesRef.current = [];
    appliedWebCandidatesRef.current.clear();
    setCallAccepted(false);
    setIsWebAudioConnected(false);
    setWebCallDuration(0);
    setIncomingCall(null);
    setIsMuted(false);
    setIsCameraOn(false);
    setCallStartTime(null);
    if (callerAudio.current) {
      try {
        callerAudio.current.pause();
        callerAudio.current.removeAttribute('src');
        callerAudio.current.srcObject = null;
      } catch (e) {}
    }
    if (connectionRef.current) {
      try { connectionRef.current.destroy(); } catch (e) {}
      connectionRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      setStream(null);
    }
  }, []);

  const applyWebCandidate = (cand: any) => {
    if (!cand) return;
    if (typeof cand === 'object' && cand.candidate === '') return;
    const key = typeof cand === 'string' ? cand : (cand.candidate || JSON.stringify(cand));
    if (key && appliedWebCandidatesRef.current.has(key)) return;
    if (!connectionRef.current) {
      pendingWebCandidatesRef.current.push(cand);
      return;
    }
    try {
      if (key) appliedWebCandidatesRef.current.add(key);
      if (cand.candidate && typeof cand.candidate === 'object') {
        connectionRef.current.signal(cand);
      } else if (typeof cand === 'object' && ('sdpMid' in cand || 'sdpMLineIndex' in cand || 'candidate' in cand)) {
        connectionRef.current.signal({ candidate: cand });
      } else {
        connectionRef.current.signal(cand);
      }
    } catch (e) {}
  };

  useEffect(() => {
    let timer: any = null;
    if (callAccepted && isWebAudioConnected) {
      timer = setInterval(() => {
        setWebCallDuration(prev => prev + 1);
      }, 1000);
    } else if (!callAccepted) {
      setWebCallDuration(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [callAccepted, isWebAudioConnected]);

  const toggleMute = () => {
    const nextMuted = !isMuted;
    if (stream) {
      stream.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
    try {
      const pc = (connectionRef.current as any)?._pc as RTCPeerConnection | undefined;
      if (pc && typeof pc.getSenders === 'function') {
        pc.getSenders().forEach((sender) => {
          if (sender.track && sender.track.kind === 'audio') {
            sender.track.enabled = !nextMuted;
          }
        });
      }
    } catch {}
    setIsMuted(nextMuted);
  };
  const toggleCamera = () => {
    const videoTrack = stream?.getVideoTracks()?.[0];
    if (videoTrack) {
      videoTrack.enabled = !isCameraOn;
      setIsCameraOn(!isCameraOn);
    }
  };
  const toggleSpeaker = () => {
    setIsSpeaker((prev) => {
      const next = !prev;
      if (callerAudio.current) {
        callerAudio.current.muted = false;
        callerAudio.current.volume = next ? 1.0 : 0.45;
        if (callerAudio.current.paused && callerAudio.current.srcObject) {
          callerAudio.current.play().catch(() => {});
        }
      }
      return next;
    });
  };

  const logCall = async (tagId: string, status: string, duration?: number, callerId?: string) => {
    try {
        await axios.post(`${API_BASE}/calls/log`, {
            tagId, status, duration, callerId
        });
    } catch (e) {
        console.error("Failed to log call");
    }
  };

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/\-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

  useEffect(() => {
    if (user) {
      const joinOwnerRoom = () => {
        const token = localStorage.getItem('userToken');
        if (token) {
          socket.emit('join-owner-room', { userId: user.id, token });
        }
      };
      joinOwnerRoom();
      socket.on('connect', joinOwnerRoom);
      
      // Register Service Worker for Push Notifications
      if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
          navigator.serviceWorker.register('/sw.js').then(async (registration) => {
              try {
                  // Only attempt to subscribe if permission is granted or default (not denied)
                  let permission = Notification.permission;
                  if (permission === 'default') {
                      permission = await Notification.requestPermission();
                  }

                  if (permission === 'granted') {
                      const vapidRes = await axios.get(`${API_BASE}/push/vapid-public-key`);
                      const publicKey = vapidRes.data.publicKey;
                      
                      const subscription = await registration.pushManager.subscribe({
                          userVisibleOnly: true,
                          applicationServerKey: urlBase64ToUint8Array(publicKey)
                      });
                      await axios.post(`${API_BASE}/push/subscribe`, { subscription });
                  } else {
                      // console.warn('Push notification permission was denied or ignored by the user.');
                  }
              } catch (err) {
                  console.error('Failed to subscribe to push notifications:', err);
              }
          });
      }

      const handleAccountUpdated = async () => {
          try {
              const res = await axios.get(`${API_BASE}/auth/me`);
              setUser(res.data);
              setProfileData(res.data);
              fetchTagsAndMessages(res.data.id);
          } catch (e) {
              console.error("Failed to sync account updates.");
          }
      };

      const handleNewMessage = (msg: any) => {
          setMessages(prev => {
              if (prev.find(m => m.id === msg.id)) return prev;
              return [...prev, msg];
          });
      };

      socket.on('account-updated', handleAccountUpdated);
      socket.on(`user-${user.id}-new-message`, handleNewMessage);

      return () => {
          socket.off('connect', joinOwnerRoom);
          socket.off('account-updated', handleAccountUpdated);
          socket.off(`user-${user.id}-new-message`, handleNewMessage);
      };
    }
  }, [user?.id]);

  useEffect(() => {
    const refreshWebIceServers = () => {
      axios.get(`${API_BASE}/calls/ice-servers`).then((res) => {
        if (Array.isArray(res.data?.iceServers) && res.data.iceServers.length > 0) {
          webIceServersRef.current = res.data.iceServers;
        }
      }).catch(() => {});
    };
    refreshWebIceServers();
    // Refresh TURN credentials every 45 minutes (server TTL is 60 min)
    const iceRefreshInterval = setInterval(refreshWebIceServers, 45 * 60 * 1000);

    const handleIncomingCallAlert = (data: any) => {
      setIncomingCall((prev: any) => ({
        ...prev,
        ...data,
      }));
    };

    const handleRemoteCallEnded = (data?: any) => {
      const activeCall = activeCallRef.current;
      if (data?.callId && activeCall?.callId && data.callId !== activeCall.callId) return;
      terminateWebCall(false);
    };

    const handleRemoteCallRejected = (data?: any) => {
      const activeCall = activeCallRef.current;
      if (data?.callId && activeCall?.callId && data.callId !== activeCall.callId) return;
      terminateWebCall(false);
    };

    socket.on('incoming-call-alert', handleIncomingCallAlert);
    socket.on('call-ended', handleRemoteCallEnded);
    socket.on('call-rejected', handleRemoteCallRejected);

    socket.on('incoming-call', (data) => {
      pendingWebCandidatesRef.current = Array.isArray(data.callerCandidates) ? [...data.callerCandidates] : [];
      appliedWebCandidatesRef.current.clear();
      setIncomingCall({
        signal: data.signal,
        callerId: data.callerId,
        tagId: data.tagId,
        tagName: data.tagName,
        callerName: data.callerName,
        callId: data.callId,
        scannerId: data.scannerId,
        callerCandidates: data.callerCandidates || []
      });
    });

    const handleIncomingIceCandidate = (data: any) => {
      if (!data) return;
      const activeCallId = activeCallRef.current?.callId;
      if (data.callId && activeCallId && data.callId !== activeCallId) return;
      applyWebCandidate(data.candidate || data);
    };
    socket.on('ice-candidate', handleIncomingIceCandidate);

    const handleRenegotiate = async (data: any) => {
      const pc = (connectionRef.current as any)?._pc as RTCPeerConnection | undefined;
      let sig = data?.signalData || data?.signal;
      if (typeof sig === 'string') {
        try { sig = JSON.parse(sig); } catch {}
      }
      if (!pc || pc.signalingState === 'closed' || !sig?.sdp) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription({ type: sig.type || 'offer', sdp: tuneOpusRemoteSdp(sig.sdp) }));
        optimizeWebAudioPeer(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const activeCall = activeCallRef.current;
        socket.emit('answer-renegotiate', {
          callerId: data?.callerId || activeCall?.callerId,
          callId: data?.callId || activeCall?.callId,
          signalData: pc.localDescription
        });
      } catch (e) {
        console.warn('[VoIP Web] Renegotiation offer failed:', e);
      }
    };
    socket.on('call-renegotiate', handleRenegotiate);

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'incoming-call-action') {
          const { action, data } = event.data;
          if (action === 'decline') {
            if (data?.callerId || data?.callId) {
              socket.emit('reject-call', { callerId: data.callerId, callId: data.callId });
              axios.post(`${API_BASE}/calls/reject`, { callerId: data.callerId, callId: data.callId }).catch(() => {});
            }
            terminateWebCall(false);
            return;
          }
          setIncomingCall({
            signal: data?.signal,
            callerId: data?.callerId,
            tagId: data?.tagId,
            tagName: data?.tagName,
            callerName: data?.callerName,
            callId: data?.callId,
            scannerId: data?.scannerId
          });
      }
    };
    navigator.serviceWorker?.addEventListener('message', handleSwMessage);

    return () => {
      clearInterval(iceRefreshInterval);
      socket.off('incoming-call-alert', handleIncomingCallAlert);
      socket.off('call-ended', handleRemoteCallEnded);
      socket.off('call-rejected', handleRemoteCallRejected);
      socket.off('incoming-call');
      socket.off('ice-candidate', handleIncomingIceCandidate);
      socket.off('call-renegotiate', handleRenegotiate);
      navigator.serviceWorker?.removeEventListener('message', handleSwMessage);
    };
  }, []);

  // Ringtone Effect
  useEffect(() => {
      let ringAudio: HTMLAudioElement;
      if (incomingCall && !callAccepted) {
          ringAudio = new Audio('https://www.soundjay.com/phone/sounds/phone-calling-1.mp3');
          ringAudio.loop = true;
          ringAudio.play().catch(e => console.log('Audio autoplay blocked by browser', e));
      }
      return () => {
          if (ringAudio) {
              ringAudio.pause();
              ringAudio.currentTime = 0;
          }
      };
  }, [incomingCall, callAccepted]);

  const acceptCall = () => {
    setCallAccepted(true);
    setIsWebAudioConnected(false);
    setWebCallDuration(0);
    setCallStartTime(Date.now());
    const callSnapshot = incomingCall;
    if (callSnapshot?.callId || callSnapshot?.callerId) {
      socket.emit('call-answered', { callerId: callSnapshot.callerId, callId: callSnapshot.callId });
      axios.post(`${API_BASE}/calls/answer`, { callerId: callSnapshot.callerId, callId: callSnapshot.callId }).catch(() => {});
    }
    navigator.mediaDevices.getUserMedia({
      video: isCameraOn,
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    }).then(async (currentStream) => {
      setStream(currentStream);

      const peer = new Peer({
        initiator: false,
        trickle: true,
        stream: currentStream,
        config: {
          iceServers: webIceServersRef.current,
          iceCandidatePoolSize: 4,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require'
        }
      });

      peer.on('signal', (data: any) => {
        if (data?.type === 'answer') {
          socket.emit('answer-call', { signalData: data, callerId: callSnapshot?.callerId, callId: callSnapshot?.callId });
          axios.post(`${API_BASE}/calls/answer-sdp`, {
            callerId: callSnapshot?.callerId,
            callId: callSnapshot?.callId,
            signalData: data
          }).catch(() => {});
        } else if (data?.candidate) {
          socket.emit('ice-candidate', {
            to: callSnapshot?.callerId,
            callId: callSnapshot?.callId,
            role: 'recipient',
            candidate: data.candidate
          });
        }
      });

      peer.on('connect', () => {
        setIsWebAudioConnected(true);
        if (callerAudio.current && callerAudio.current.paused) {
          callerAudio.current.play().catch(() => {});
        }
      });

      peer.on('stream', (remoteStream: MediaStream) => {
        if (callerAudio.current && callerAudio.current.srcObject !== remoteStream) {
          callerAudio.current.srcObject = remoteStream;
          callerAudio.current.muted = false;
          callerAudio.current.volume = 1.0;
          callerAudio.current.play().catch(() => {});
        }
      });

      peer.on('error', (err: any) => {
        console.warn('[VoIP Web] Peer error:', err);
      });

      peer.on('close', () => {
        console.log('[VoIP Web] Peer closed');
        terminateWebCall(false);
      });

      if ((peer as any)._pc) {
        const pc = (peer as any)._pc as RTCPeerConnection;
        optimizeWebAudioPeer(pc);
        if (webStatsIntervalRef.current) clearInterval(webStatsIntervalRef.current);
        webStatsIntervalRef.current = setInterval(async () => {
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
              } else if (stat.type === 'outbound-rtp' && stat.kind === 'audio') {
                snap.packetsSent = stat.packetsSent || 0;
              } else if (stat.type === 'candidate-pair' && (stat.selected || stat.state === 'succeeded')) {
                snap.rttMs = stat.currentRoundTripTime ? +(stat.currentRoundTripTime * 1000).toFixed(1) : 0;
              }
            });
            (window as any).__voipWebStats = snap;
          } catch {}
        }, 5000);
        pc.addEventListener('iceconnectionstatechange', () => {
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            optimizeWebAudioPeer(pc);
            setIsWebAudioConnected(true);
          }
        });
      }

      connectionRef.current = peer;
      let offerSignal = callSnapshot?.signal;
      let sessionCandidates: any[] = [];
      if (callSnapshot?.callId) {
        try {
          const res = await axios.get(`${API_BASE}/calls/session/${callSnapshot.callId}`);
          if (!offerSignal && (res.data?.signal || res.data?.signalData)) {
            offerSignal = res.data.signal || res.data.signalData;
          }
          if (Array.isArray(res.data?.callerCandidates)) {
            sessionCandidates = res.data.callerCandidates;
          }
        } catch {}
      }
      if (offerSignal) {
        const tunedIncomingSignal = offerSignal?.sdp
          ? { ...offerSignal, sdp: tuneOpusRemoteSdp(offerSignal.sdp) }
          : offerSignal;
        peer.signal(tunedIncomingSignal);
      }
      while (pendingWebCandidatesRef.current.length > 0) {
        applyWebCandidate(pendingWebCandidatesRef.current.shift());
      }
      sessionCandidates.forEach((c: any) => applyWebCandidate(c));
    }).catch(() => {
      terminateWebCall(false);
      alert("Microphone permission denied.");
    });
  };

  const rejectCall = () => {
    const currentIncoming = activeCallRef.current || incomingCall;
    if (currentIncoming) {
      socket.emit('reject-call', { callerId: currentIncoming.callerId, callId: currentIncoming.callId });
      axios.post(`${API_BASE}/calls/reject`, { callerId: currentIncoming.callerId, callId: currentIncoming.callId }).catch(() => {});
      logCall(currentIncoming.tagId, 'rejected', 0, currentIncoming.scannerId || currentIncoming.callerId);
    }
    terminateWebCall(false);
  };

  const endCall = () => {
    terminateWebCall(true);
  };

  // Session persistence on load (defer if a ?handoff= token exchange is running)
  useEffect(() => {
      const hasHandoff = Boolean(new URLSearchParams(window.location.search).get('handoff'));
      if (hasHandoff) return;

      const storedToken = localStorage.getItem('userToken');
      if (storedToken) {
          axios.defaults.headers.common['Authorization'] = `Bearer ${storedToken}`;
          axios.get(`${API_BASE}/auth/me`).then(res => {
              setUser(res.data);
              setProfileData(res.data);
              setIsAuthenticated(true);
              fetchTagsAndMessages(res.data.id);
          }).catch(() => {
              localStorage.removeItem('userToken');
              localStorage.removeItem('refreshToken');
              delete axios.defaults.headers.common['Authorization'];
              setActiveTabState('home');
          }).finally(() => {
              setIsCheckingSession(false);
          });
      } else {
          setIsCheckingSession(false);
      }
  }, []);

  const handleLogout = async () => {
      isLoggingOutRef.current = true;
      const prevUserId = user?.id;
      const refreshToken = localStorage.getItem('refreshToken');
      terminateWebCall(false);
      if (prevUserId) {
          socket.emit('leave-owner-room', { userId: prevUserId });
      }
      try {
          await axios.post(`${API_BASE}/auth/logout`, { refreshToken });
      } catch (err) {
          console.error("Logout API failed", err);
      } finally {
          localStorage.removeItem('userToken');
          localStorage.removeItem('refreshToken');
          delete axios.defaults.headers.common['Authorization'];
          window.location.hash = '';
          setIsAuthenticated(false);
          setUser(null);
          setProfileData({});
          setTags([]);
          setMessages([]);
          setAnnouncements([]);
          setActiveTabState('home');
          setPendingAction(null);
          setShowLoginModal(false);
          setIsVideoPlaying(false);
          setTimeout(() => {
              isLoggingOutRef.current = false;
          }, 600);
      }
  };

  const fetchTagsAndMessages = async (userId: string) => {
    try {
      const [tagsRes, msgsRes, annRes] = await Promise.all([
        axios.get(`${API_BASE}/tags/user/${userId}`),
        axios.get(`${API_BASE}/messages/user/${userId}`),
        axios.get(`${API_BASE}/announcements/active`).catch(() => ({ data: [] }))
      ]);
      setTags(tagsRes.data);
      setMessages(msgsRes.data);
      if (Array.isArray(annRes?.data)) {
        setAnnouncements(annRes.data.filter((a: any) => !a.dismissed));
      }
    } catch (error) {
      console.error('Error fetching data', error);
    }
  };

    useEffect(() => {
        if (Capacitor.isNativePlatform()) {
            GoogleAuth.initialize({
                clientId: '908105327441-30fotv2b3e8omgono9r41gjqrq4dvo0u.apps.googleusercontent.com',
                scopes: ['profile', 'email'],
                grantOfflineAccess: true,
            });
        }
    }, []);

    const handleNativeGoogleLogin = async () => {
        try {
            const response = await GoogleAuth.signIn();
            const res = await axios.post(`${API_BASE}/auth/google/verify`, { 
                token: response.authentication.accessToken 
            });
            const loggedInUser = res.data.user; 
            if (loggedInUser && res.data.accessToken) {
                const token = res.data.accessToken;
                localStorage.setItem('userToken', token);
                if (res.data.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken);
                axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
                setUser(loggedInUser);
                setIsAuthenticated(true);
                setShowLoginModal(false);
                fetchTagsAndMessages(loggedInUser.id);
            }
        } catch (err: any) {
            console.error('Native Google login failed', err);
            const errorDetails = err.message || err.error || JSON.stringify(err);
            alert('Google Login Error: ' + errorDetails + (err.code ? ' (Code: ' + err.code + ')' : ''));
        }
    };

  const handleGoogleSuccessToken = async (token: string) => {
    try {
      setAuthError(null);
      const res = await axios.post(`${API_BASE}/auth/google/verify`, { token });
      const loggedInUser = res.data.user; 
      if (loggedInUser && res.data.accessToken) {
        const token = res.data.accessToken;
        localStorage.setItem('userToken', token);
        if (res.data.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken);
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;

        setUser(loggedInUser);
        setProfileData(loggedInUser);
        setIsAuthenticated(true);
        setShowLoginModal(false);
        setAuthError(null);
        fetchTagsAndMessages(loggedInUser.id);
      } else {
        throw new Error("Invalid response from server");
      }
    } catch (err: any) {
      console.error(err);
      const errMsg = err?.response?.data?.message || err?.response?.data?.error || 'Google login verification failed.';
      setAuthError(errMsg);
    }
  };

  const handleGoogleLogin = useGoogleLogin({
    onSuccess: async (tokenResponse) => {
      await handleGoogleSuccessToken(tokenResponse.access_token);
    },
    onError: () => setAuthError('Google sign-in popup was closed or blocked. Please try again.')
  });

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return alert('Please enter your email address.');
    setForgotLoading(true);
    try {
      const res = await axios.post(`${API_BASE}/auth/forgot-password`, { email: email.trim().toLowerCase() });
      setForgotMessage(res.data.message || 'If that email is registered, a 6-digit reset code has been sent.');
      setAuthMode('reset');
    } catch (err: any) {
      alert(err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to send reset code.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !resetOtp || !newPassword) return alert('Please fill in all fields.');
    setForgotLoading(true);
    try {
      const res = await axios.post(`${API_BASE}/auth/reset-password`, {
        email: email.trim().toLowerCase(),
        otp: resetOtp.trim(),
        newPassword
      });
      alert(res.data.message || 'Password reset successful! Please sign in with your new password.');
      setPassword(newPassword);
      setResetOtp('');
      setNewPassword('');
      setAuthMode('login');
    } catch (err: any) {
      alert(err.response?.data?.error || err.response?.data?.message || err.message || 'Failed to reset password. Please check the 6-digit code.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (authMode === 'otp') {
        if (!registrationToken || !otpCode.trim()) return;
        const res = await axios.post(`${API_BASE}/auth/verify-registration`, {
          registrationToken,
          otp: otpCode.trim()
        });
        if (!res.data.accessToken) throw new Error("Verification succeeded but no token provided.");
        const token = res.data.accessToken;
        localStorage.setItem('userToken', token);
        if (res.data.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken);
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
        setUser(res.data.user);
        setProfileData(res.data.user);
        setIsAuthenticated(true);
        setShowLoginModal(false);
        setAuthMode('login');
        setOtpCode('');
        setRegistrationToken('');
        setAuthError(null);
        fetchTagsAndMessages(res.data.user.id);
      } else if (authMode === 'register') {
        if (!email || !password) return;
        const res = await axios.post(`${API_BASE}/auth/register`, {
          email: email.trim().toLowerCase(),
          password,
          name
        });
        if (res.data?.requiresOtp && res.data?.registrationToken) {
          setRegistrationToken(res.data.registrationToken);
          setOtpCode('');
          setAuthMode('otp');
          setAuthError(null);
          return;
        }
        if (!res.data.accessToken) throw new Error("Registration succeeded but no token provided.");
        const token = res.data.accessToken;
        localStorage.setItem('userToken', token);
        if (res.data.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken);
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
        setUser(res.data.user);
        setProfileData(res.data.user);
        setIsAuthenticated(true);
        setShowLoginModal(false);
        setAuthError(null);
        fetchTagsAndMessages(res.data.user.id);
      } else {
        if (!email || !password) return;
        const res = await axios.post(`${API_BASE}/auth/login`, {
          email: email.trim().toLowerCase(),
          password
        });
        if (!res.data.accessToken) throw new Error("Login succeeded but no token provided.");
        const token = res.data.accessToken;
        localStorage.setItem('userToken', token);
        if (res.data.refreshToken) localStorage.setItem('refreshToken', res.data.refreshToken);
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
        setUser(res.data.user);
        setProfileData(res.data.user);
        setIsAuthenticated(true);
        setShowLoginModal(false);
        setAuthError(null);
        fetchTagsAndMessages(res.data.user.id);
      }
    } catch (error: any) {
      alert(error.response?.data?.message || error.message || "Authentication failed. Please check credentials.");
    }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    setIsSaving(true);
    try {
      const res = await axios.put(`${API_BASE}/auth/profile/${user.id}`, profileData);
      const mergedUser = { ...user, ...res.data.user, tags: res.data.user?.tags || user.tags };
      setUser(mergedUser);
      setProfileData(mergedUser);
      if (res.data?.pendingEmailChange) {
        setEmailChangeStep('confirm');
        setShowEmailChangeBox(true);
        setEmailChangeStatus(res.data.message || 'Enter the 6-digit code sent to your new email.');
      } else {
        alert("Profile saved successfully!");
      }
    } catch (error: any) {
      alert(error?.response?.data?.message || "Failed to save profile.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRequestOldEmailReauthOtp = async () => {
    setEmailChangeBusy(true);
    setEmailChangeStatus('');
    try {
      const res = await axios.post(`${API_BASE}/auth/email-change/request-reauth-otp`);
      setEmailChangeStatus(res.data?.message || 'Verification code sent to your current email.');
    } catch (err: any) {
      setEmailChangeStatus(err?.response?.data?.message || 'Failed to send code to current email.');
    } finally {
      setEmailChangeBusy(false);
    }
  };

  const handleRequestEmailChange = async () => {
    if (!newEmailInput.trim()) return;
    setEmailChangeBusy(true);
    setEmailChangeStatus('');
    try {
      const res = await axios.post(`${API_BASE}/auth/email-change/request`, {
        newEmail: newEmailInput.trim(),
        currentPassword: emailCurrentPassword || undefined,
        oldEmailOtp: emailOldOtp || undefined,
        mfaCode: emailMfaCode || undefined
      });
      setEmailChangeStep('confirm');
      setEmailChangeStatus(res.data?.message || 'Enter the 6-digit code sent to your new email address.');
    } catch (err: any) {
      setEmailChangeStatus(err?.response?.data?.message || 'Could not start email change.');
    } finally {
      setEmailChangeBusy(false);
    }
  };

  const handleConfirmEmailChange = async () => {
    if (!emailNewOtp.trim()) return;
    setEmailChangeBusy(true);
    setEmailChangeStatus('');
    try {
      const currentRefreshToken = localStorage.getItem('refreshToken') || undefined;
      const res = await axios.post(`${API_BASE}/auth/email-change/confirm`, {
        otp: emailNewOtp.trim(),
        currentRefreshToken
      });
      if (res.data?.accessToken) {
        localStorage.setItem('userToken', res.data.accessToken);
        axios.defaults.headers.common['Authorization'] = `Bearer ${res.data.accessToken}`;
      }
      if (res.data?.user && user) {
        const mergedUser = { ...user, ...res.data.user, tags: res.data.user?.tags || user.tags };
        setUser(mergedUser);
        setProfileData(mergedUser);
      }
      setShowEmailChangeBox(false);
      setEmailChangeStep('request');
      setNewEmailInput('');
      setEmailCurrentPassword('');
      setEmailOldOtp('');
      setEmailMfaCode('');
      setEmailNewOtp('');
      setEmailChangeStatus('');
      alert(res.data?.message || 'Email address updated successfully!');
    } catch (err: any) {
      setEmailChangeStatus(err?.response?.data?.message || 'Invalid verification code.');
    } finally {
      setEmailChangeBusy(false);
    }
  };

  const handleCreateTag = async () => {
    if (user && user.emailVerified === false) {
      alert('Please verify your email address to create QR codes.');
      return;
    }
    const tagName = prompt('Enter a name for this tag (e.g., My Tesla):');
    if (!tagName || !user) return;
    try {
      await axios.post(`${API_BASE}/tags/create`, {
        ownerId: user.id, name: tagName
      });
      fetchTagsAndMessages(user.id);
    } catch (error: any) {
      alert(error.response?.data?.message || 'Failed to create QR Code');
    }
  };

  const handleEditTag = async (tag: any) => {
    const newName = prompt('Enter new name for this tag:', tag.name);
    if (!newName || newName === tag.name) return;
    try {
      await axios.put(`${API_BASE}/tags/${tag.id}`, { name: newName });
      fetchTagsAndMessages(user!.id);
    } catch (error) {
      alert('Failed to edit tag');
    }
  };

  const handleToggleTagStatus = async (tag: any) => {
    const newStatus = tag.isActive ? false : true;
    const confirmMsg = newStatus ? 'Activate this tag?' : 'Pause this tag? Scanners will not be able to contact you.';
    if (!window.confirm(confirmMsg)) return;
    try {
      await axios.put(`${API_BASE}/tags/${tag.id}`, { 
          isActive: newStatus, 
          status: newStatus ? 'active' : 'paused' 
      });
      fetchTagsAndMessages(user!.id);
    } catch (error) {
      alert('Failed to toggle tag status');
    }
  };

  useEffect(() => {
    const el = introVideoRef.current;
    if (!isVideoPlaying || !el) return;
    el.muted = false;
    el.volume = 1.0;
    setIsVideoMuted(false);
    el.play().catch(() => {
      el.muted = true;
      setIsVideoMuted(true);
      el.play().catch(() => {});
    });
  }, [isVideoPlaying]);

  if (isBlockedScreen) {
    if (showSupportOnly) {
      return (
        <div style={{ backgroundColor: '#f8fafc', minHeight: '100vh', padding: '20px' }}>
          <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '20px' }}>
              <button onClick={() => setShowSupportOnly(false)} style={{ padding: '10px 20px', backgroundColor: '#e2e8f0', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
                ← Back
              </button>
              <button onClick={() => { localStorage.clear(); window.location.href = '/'; }} style={{ padding: '10px 20px', backgroundColor: '#ef4444', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
                Log Out
              </button>
            </div>
            <Suspense fallback={<p>Loading support...</p>}>
              {user ? <SupportCenter user={user} /> : <p>Loading support...</p>}
            </Suspense>
          </div>
        </div>
      );
    }
    return (
      <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#0f172a', color: 'white', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 9999 }}>
        <div style={{ backgroundColor: '#ef4444', padding: '20px', borderRadius: '50%', marginBottom: '20px' }}>
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line></svg>
        </div>
        <h1 style={{ fontSize: '32px', marginBottom: '10px', textAlign: 'center' }}>Account Suspended</h1>
        <p style={{ fontSize: '18px', color: '#94a3b8', maxWidth: '400px', textAlign: 'center', marginBottom: '10px' }}>
          Your account has been blocked by the administration. You can no longer access this portal or any associated tags.
        </p>
        <p style={{ fontSize: '16px', color: '#f87171', maxWidth: '400px', textAlign: 'center', marginBottom: '30px', fontWeight: 'bold' }}>
          Let us know if you think we made a mistake.
        </p>
        <div style={{ display: 'flex', gap: '16px' }}>
          <button onClick={() => setShowSupportOnly(true)} style={{ padding: '12px 24px', backgroundColor: '#3b82f6', color: 'white', border: 'none', borderRadius: '8px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer' }}>
            Contact Support
          </button>
          <button onClick={() => { localStorage.clear(); window.location.href = '/'; }} style={{ padding: '12px 24px', backgroundColor: '#334155', color: 'white', border: 'none', borderRadius: '8px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer' }}>
            Return to Login
          </button>
        </div>
      </div>
    );
  }

  if (window.location.pathname.includes('/verify-email')) {
    return <VerifyEmail />;
  }
  if (window.location.pathname.includes('/privacy')) {
    return <PrivacyPolicy />;
  }
  if (window.location.pathname.includes('/terms')) {
    return <TermsOfService />;
  }
  if (window.location.pathname.includes('/support') && !localStorage.getItem('userToken')) {
    return <SupportPage />;
  }
  if (window.location.pathname.includes('/about')) {
    return (
      <div style={{ backgroundColor: '#0B0B0E', minHeight: '100vh' }}>
        <AboutUs
          setActiveTab={() => { window.location.href = '/'; }}
          onContactClick={() => { window.location.href = '/contact'; }}
        />
      </div>
    );
  }
  if (window.location.pathname.includes('/contact')) {
    return (
      <div style={{ backgroundColor: '#0B0B0E', minHeight: '100vh' }}>
        <ContactUs />
      </div>
    );
  }

  if (isCheckingSession) {
      return <LoadingScreen />;
  }

  const isSubRoute = window.location.pathname.includes('/account/subscriptions') || new URLSearchParams(window.location.search).get('tab') === 'subscriptions' || activeTabState === 'subscriptions' || window.location.hash === '#subscriptions';
  const hasAnyTag = (Array.isArray(user?.tags) && user.tags.length > 0) || tags.length > 0;

  if (isAuthenticated && user && !hasAnyTag && !isSubRoute) {
    return <OnboardingFlow 
        user={user} 
        onComplete={(newUser: any) => {
            setUser(newUser);
            fetchTagsAndMessages(newUser.id);
            setActiveTabState('dashboard');
            window.location.hash = 'dashboard';
        }} 
    />;
  }

  if (isAuthenticated && user && user.requiresDeliveryAddress) {
    return (
      <DeliveryAddressModal 
        isOpen={true}
        isMandatory={true}
        initialData={profileData || user}
        onSuccess={(updatedUser: any) => {
          setUser((prev: any) => ({ ...prev, ...updatedUser, requiresDeliveryAddress: false }));
          setProfileData((prev: any) => ({ ...prev, ...updatedUser, requiresDeliveryAddress: false }));
          if (updatedUser?.id) fetchTagsAndMessages(updatedUser.id);
        }}
      />
    );
  }

  return (
    <div className="dashboard-container fade-in">
      <audio ref={callerAudio} />

      {/* Sidebar */}
      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`}>
        <div className="brand" style={{ padding: '0 20px 24px', display: 'flex', alignItems: 'center' }}>
          <div style={{ background: '#000000', padding: '10px 18px', borderRadius: '14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
            <img src="/logo-header.png" alt="GetNotifye" style={{ height: '28px', width: 'auto', objectFit: 'contain' }} />
          </div>
        </div>
        <nav className="nav-menu" style={{ overflowY: 'auto', maxHeight: 'calc(100vh - 140px)', paddingRight: '8px' }}>
          
          <div style={{ marginBottom: '16px' }}>
            <button className={`nav-item ${activeTab === 'home' ? 'active' : ''}`} onClick={() => { setActiveTab('home'); setMobileMenuOpen(false); window.location.hash = ''; }}><Home size={20} /> Home</button>
            <button className={`nav-item ${activeTab === 'dashboard' ? 'active' : ''}`} onClick={() => { setActiveTab('dashboard'); setMobileMenuOpen(false); }}><Activity size={20} /> Dashboard</button>
            <button className={`nav-item ${activeTab === 'tags' ? 'active' : ''}`} onClick={() => { setActiveTab('tags'); setMobileMenuOpen(false); }}><QrCode size={20} /> My Tags</button>
            <button className={`nav-item ${activeTab === 'inbox' ? 'active' : ''}`} onClick={() => { setActiveTab('inbox'); setMobileMenuOpen(false); }}><Inbox size={20} /> Call/Msg {messages.length > 0 && <span className="badge-count">{messages.length}</span>}</button>
            <button className={`nav-item ${activeTab === 'notifications' ? 'active' : ''}`} onClick={() => { setActiveTab('notifications'); setMobileMenuOpen(false); }}><Bell size={20} /> Notifications</button>
          </div>

          <div style={{ marginBottom: '16px' }}>
            <div style={{ padding: '0 16px', fontSize: '12px', fontWeight: 'bold', color: '#94a3b8', textTransform: 'uppercase', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }} onClick={() => toggleCategory('account')}>
              <span>ACCOUNT & SECURITY</span>
              {expandedCategories.account ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </div>
            {expandedCategories.account && (
              <>
                <button className={`nav-item ${activeTab === 'profile' ? 'active' : ''}`} onClick={() => { setActiveTab('profile'); setMobileMenuOpen(false); }}><User size={20} /> Profile</button>
                <button className={`nav-item ${activeTab === 'subscriptions' ? 'active' : ''}`} onClick={() => { setActiveTab('subscriptions'); setMobileMenuOpen(false); }}><CreditCard size={20} /> Subscriptions</button>
                <button className={`nav-item ${activeTab === 'privacy' ? 'active' : ''}`} onClick={() => { setActiveTab('privacy'); setMobileMenuOpen(false); }}><Eye size={20} /> Privacy Center</button>
                <button className={`nav-item ${activeTab === 'family' ? 'active' : ''}`} onClick={() => { setActiveTab('family'); setMobileMenuOpen(false); }}><Users size={20} /> Family Sharing</button>
              </>
            )}
          </div>

          <div style={{ marginBottom: '16px' }}>
            <button className={`nav-item ${activeTab === 'about_us' ? 'active' : ''}`} onClick={() => { setActiveTab('about_us'); setMobileMenuOpen(false); }}><Info size={20} /> About Us</button>
            <button className={`nav-item ${activeTab === 'support' ? 'active' : ''}`} onClick={() => { setActiveTab('support'); setMobileMenuOpen(false); }}><HelpCircle size={20} /> Support Center</button>
            <button className={`nav-item ${activeTab === 'contact' ? 'active' : ''}`} onClick={() => { setActiveTab('contact'); setMobileMenuOpen(false); }}><Phone size={20} /> Contact Us</button>
          </div>
        </nav>

        <div className="sidebar-bottom">
          {isAuthenticated ? (
            <button onClick={handleLogout} className="logout-btn">
              <LogOut size={18} /> Sign Out
            </button>
          ) : (
            <button onClick={() => handleOpenSignIn(true)} className="logout-btn" style={{ color: '#4f46e5' }}>
              <LogOut size={18} style={{ transform: 'rotate(180deg)' }} /> Sign In
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">
      {user && user.emailVerified === false && (
        <div style={{ backgroundColor: '#fef3c7', borderBottom: '1px solid #f59e0b', padding: '12px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <TriangleAlert size={18} color="#d97706" />
            <span style={{ color: '#92400e', fontSize: '14px', fontWeight: '500' }}>
              Please verify your email address to unlock full access to GetNotify features.
            </span>
          </div>
          <button 
            onClick={() => {
              axios.post(`${API_BASE}/auth/resend-verification`, {}, { headers: { Authorization: `Bearer ${localStorage.getItem('userToken')}` }
              }).then(() => alert('Verification email sent! Check your inbox.')).catch(err => alert(err.response?.data?.message || 'Failed to resend.'));
            }}
            style={{ backgroundColor: '#d97706', color: 'white', border: 'none', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: '600' }}
          >
            Resend Email
          </button>
        </div>
      )}

        <header className={`topbar ${(activeTab === 'inbox' && isChatActive) ? 'chat-hidden-topbar' : ''}`}>
          <button className="mobile-menu-btn" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
            {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
          <div className="search-bar">
            <Search size={18} color="#64748b" />
            <input type="text" placeholder="Search..." />
          </div>
        </header>

        <div className={`content-area ${(activeTab === 'inbox' && isChatActive) ? 'chat-active-fullscreen' : ''}`}>
          <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>Loading content...</div>}>
            <AnimatePresence mode="wait">
              <motion.div 
                key={activeTab}
                initial={{ opacity: 0, y: 15, scale: 0.98, filter: 'blur(5px)' }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: -15, scale: 0.98, filter: 'blur(5px)' }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                style={{ 
                  width: '100%', 
                  height: '100%',
                  transform: (activeTab === 'inbox' && isChatActive) ? 'none' : undefined,
                  filter: (activeTab === 'inbox' && isChatActive) ? 'none' : undefined
                }}
              >
            {activeTab === 'home' && <PublicHomepage handleProtectedAction={handleProtectedAction} setActiveTab={setActiveTab} />}
            {activeTab === 'dashboard' && <UserDashboard tags={tags} messages={messages} setActiveTab={setActiveTab} user={user} profileData={profileData} />}
          {activeTab === 'analytics' && <QRAnalytics />}

          {activeTab === 'tags' && (
            <>
              <div className="header-actions">
                <div><h1>My Privacy Tags</h1><p>Manage your secure QR codes seamlessly.</p></div>
                {(() => {
                  const limit = user?.subscription?.maxQrCodes || (user?.isPremium ? 10 : 1);
                  const isLimitReached = tags.length >= limit;
                  return (
                    <div className="header-actions-right">
                      <button 
                        className="primary-btn new-tag-btn" 
                        onClick={handleCreateTag} 
                        disabled={isLimitReached}
                        style={{ cursor: isLimitReached ? 'not-allowed' : 'pointer', opacity: isLimitReached ? 0.6 : 1 }}
                      >
                        <Plus size={20} /> Create New Tag
                      </button>
                      {isLimitReached && (
                        <span style={{ fontSize: '12px', color: '#ef4444', fontWeight: 'bold' }}>
                          Limit reached ({tags.length}/{limit} tags). Upgrade to create more.
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="tags-grid">
                {tags.map(tag => (
                  <div key={tag.id} className="tag-card" style={{ opacity: tag.isActive ? 1 : 0.6 }}>
                    <div className="tag-header">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <div className={`status-dot ${tag.status}`}></div>
                            <span className="status-text">{tag.status}</span>
                        </div>
                          <div className="tag-header-actions" style={{ display: 'flex', gap: '8px' }}>
                              <button onClick={() => handleEditTag(tag)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', fontSize: '12px', textDecoration: 'underline' }}>Edit Name</button>
                              {tag.status !== 'deleted' && (
                                <button onClick={() => handleToggleTagStatus(tag)} style={{ background: tag.isActive ? '#fef2f2' : '#ecfdf5', color: tag.isActive ? '#ef4444' : '#10b981', border: 'none', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' }}>
                                    {tag.isActive ? 'Pause' : 'Activate'}
                                </button>
                              )}
                          </div>
                      </div>
                      <h3>{tag.name}</h3>
                      <div className="qr-preview"><img src={tag.qrCodeDataUrl} alt="QR Code" style={{ width: '120px', height: '120px', opacity: tag.isActive ? 1 : 0.2 }} /></div>
                      {!tag.isActive && (
                          <div style={{ textAlign: 'center', color: '#ef4444', fontSize: '12px', fontWeight: 'bold', marginTop: '-10px', marginBottom: '10px' }}>
                              QR Status: {tag.status === 'deleted' ? 'Deleted' : 'Paused'}
                              {tag.adminReason && (
                                  <div style={{ marginTop: '8px', background: '#fef2f2', border: '1px solid #fecaca', padding: '8px', borderRadius: '4px', textAlign: 'left', fontWeight: 'normal' }}>
                                      <strong style={{ color: '#991b1b', display: 'block', marginBottom: '2px' }}>Reason from GetNotifyMe Admin:</strong>
                                      <span style={{ color: '#7f1d1d' }}>{tag.adminReason}</span>
                                  </div>
                              )}
                          </div>
                      )}
                      <div className="tag-footer"><span className="scans-count"><Eye size={16} /> 0 Scans</span>
                      <div className="tag-footer-buttons" style={{ display: 'flex', gap: '8px' }}>
                        <button className="secondary-btn" onClick={() => setDownloadingTag(tag)}>Download QR</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {activeTab === 'inbox' && (
            <>
              {!isChatActive && (
                <div className="header-actions"><div><h1>Secure Inbox</h1><p>Read anonymous and system messages.</p></div></div>
              )}
              <ChatInterface messages={messages} setMessages={setMessages} user={user} fetchTagsAndMessages={fetchTagsAndMessages} onChatStateChange={setIsChatActive} />
            </>
          )}

          {activeTab === 'profile' && (
            <>
              <div className="header-actions"><div><h1>Profile</h1><p>Manage your account details.</p></div></div>
              <div className="profile-container" style={{ background: 'white', padding: '32px', borderRadius: '16px', border: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '24px', marginBottom: '12px' }}>
                    <div className="avatar" style={{ width: '80px', height: '80px', fontSize: '32px' }}>{user?.name?.charAt(0).toUpperCase()}</div>
                    <div>
                        <h2 style={{ margin: 0, color: '#0f172a' }}>{profileData.name} {profileData.lastName}</h2>

                    </div>
                </div>
                
                <div className="profile-grid-2">
                    <div className="form-group">
                        <label style={{ display: 'block', marginBottom: '8px', color: '#475569', fontWeight: 'bold' }}>First Name</label>
                        <input type="text" value={profileData.name || ''} onChange={e => setProfileData({...profileData, name: e.target.value})} style={{ width: '100%', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    </div>
                    <div className="form-group">
                        <label style={{ display: 'block', marginBottom: '8px', color: '#475569', fontWeight: 'bold' }}>Last Name</label>
                        <input type="text" value={profileData.lastName || ''} onChange={e => setProfileData({...profileData, lastName: e.target.value})} style={{ width: '100%', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    </div>
                </div>

                <div className="profile-grid-2">
                    <div className="form-group">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <label style={{ margin: 0, color: '#475569', fontWeight: 'bold' }}>Email Address</label>
                            <button
                              type="button"
                              onClick={() => {
                                setShowEmailChangeBox(!showEmailChangeBox);
                                setEmailChangeStep('request');
                                setEmailChangeStatus('');
                              }}
                              style={{ background: 'none', border: 'none', color: '#4f46e5', fontWeight: 600, fontSize: '12px', cursor: 'pointer', padding: 0 }}
                            >
                              {showEmailChangeBox ? 'Cancel' : 'Change Email'}
                            </button>
                        </div>
                        <div style={{ position: 'relative', width: '100%' }}>
                            <input 
                              type="email" 
                              value={user?.email || profileData.email || ''} 
                              disabled 
                              readOnly 
                              style={{ 
                                width: '100%', 
                                padding: '12px 16px', 
                                borderRadius: '8px', 
                                border: '1px solid #cbd5e1', 
                                backgroundColor: '#f1f5f9', 
                                color: '#64748b', 
                                cursor: 'not-allowed',
                                fontWeight: '500' 
                              }} 
                            />
                        </div>
                        {showEmailChangeBox && (
                          <div style={{ marginTop: '10px', padding: '14px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {emailChangeStep === 'request' ? (
                              <>
                                <input
                                  type="email"
                                  placeholder="New email address"
                                  value={newEmailInput}
                                  onChange={(e) => setNewEmailInput(e.target.value)}
                                  style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                />
                                <input
                                  type="password"
                                  placeholder="Current password (if set)"
                                  value={emailCurrentPassword}
                                  onChange={(e) => setEmailCurrentPassword(e.target.value)}
                                  style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                />
                                <div style={{ display: 'flex', gap: '8px' }}>
                                  <input
                                    type="text"
                                    placeholder="Or current-email OTP (Google/Apple accounts)"
                                    value={emailOldOtp}
                                    onChange={(e) => setEmailOldOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                                    style={{ flex: 1, padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                  />
                                  <button
                                    type="button"
                                    disabled={emailChangeBusy}
                                    onClick={handleRequestOldEmailReauthOtp}
                                    style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                                  >
                                    Send Code
                                  </button>
                                </div>
                                {(user as any)?.mfaEnabled && (
                                  <input
                                    type="text"
                                    placeholder="6-digit MFA code"
                                    value={emailMfaCode}
                                    onChange={(e) => setEmailMfaCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                                    style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                  />
                                )}
                                <button
                                  type="button"
                                  disabled={emailChangeBusy || !newEmailInput.trim()}
                                  onClick={handleRequestEmailChange}
                                  style={{ padding: '10px 14px', borderRadius: '8px', border: 'none', background: '#4f46e5', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
                                >
                                  {emailChangeBusy ? 'Sending...' : 'Send Verification Code to New Email'}
                                </button>
                              </>
                            ) : (
                              <>
                                <input
                                  type="text"
                                  placeholder="Enter 6-digit code sent to new email"
                                  value={emailNewOtp}
                                  onChange={(e) => setEmailNewOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                                  style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                                />
                                <button
                                  type="button"
                                  disabled={emailChangeBusy || emailNewOtp.trim().length < 6}
                                  onClick={handleConfirmEmailChange}
                                  style={{ padding: '10px 14px', borderRadius: '8px', border: 'none', background: '#10b981', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
                                >
                                  {emailChangeBusy ? 'Confirming...' : 'Confirm Email Change'}
                                </button>
                              </>
                            )}
                            {emailChangeStatus && (
                              <span style={{ fontSize: '12px', color: '#475569' }}>{emailChangeStatus}</span>
                            )}
                          </div>
                        )}
                    </div>
                    <div className="form-group">
                        <label style={{ display: 'block', marginBottom: '8px', color: '#475569', fontWeight: 'bold' }}>Contact Number</label>
                        <input type="text" value={profileData.phone || ''} onChange={e => setProfileData({...profileData, phone: e.target.value})} style={{ width: '100%', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    </div>
                </div>

                <div className="form-group">
                    <label style={{ display: 'block', marginBottom: '8px', color: '#475569', fontWeight: 'bold' }}>Address</label>
                    <input type="text" value={profileData.address || ''} onChange={e => setProfileData({...profileData, address: e.target.value})} style={{ width: '100%', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                </div>

                <div className="profile-grid-3">
                    <div className="form-group">
                        <label style={{ display: 'block', marginBottom: '8px', color: '#475569', fontWeight: 'bold' }}>City</label>
                        <input type="text" value={profileData.city || ''} onChange={e => setProfileData({...profileData, city: e.target.value})} style={{ width: '100%', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    </div>
                    <div className="form-group">
                        <label style={{ display: 'block', marginBottom: '8px', color: '#475569', fontWeight: 'bold' }}>State</label>
                        <input type="text" value={profileData.state || ''} onChange={e => setProfileData({...profileData, state: e.target.value})} style={{ width: '100%', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    </div>
                    <div className="form-group">
                        <label style={{ display: 'block', marginBottom: '8px', color: '#475569', fontWeight: 'bold' }}>Pincode</label>
                        <input type="text" value={profileData.pincode || ''} onChange={e => setProfileData({...profileData, pincode: e.target.value})} style={{ width: '100%', padding: '12px 16px', borderRadius: '8px', border: '1px solid #e2e8f0' }} />
                    </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
                    <button onClick={handleSaveProfile} disabled={isSaving} className="primary-btn" style={{ minWidth: '150px', justifyContent: 'center' }}>
                        {isSaving ? 'Saving...' : 'Save Profile'}
                    </button>
                </div>
              </div>
            </>
          )}

          {activeTab === 'settings' && (
            <>
              <style>
                {`
                .contact-page-wrapper {
                    padding: 0 0 40px 0;
                }
                .contact-grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 32px;
                    max-width: 1000px;
                    margin: 0 auto;
                }
                @media (max-width: 768px) {
                    .contact-grid {
                        grid-template-columns: 1fr;
                        gap: 16px;
                        padding: 0;
                    }
                    .contact-card {
                        padding: 24px 16px;
                    }
                }
                .contact-card {
                    background: white;
                    padding: 40px 32px;
                    border-radius: 20px;
                    border: 1px solid #f1f5f9;
                    box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    text-align: center;
                    height: 100%;
                }
                .photo-placeholder {
                    width: 140px;
                    height: 140px;
                    border-radius: 50%;
                    background: #f8fafc;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    margin-bottom: 20px;
                    border: 3px solid #e2e8f0;
                    color: #94a3b8;
                    font-size: 14px;
                    font-weight: 500;
                    overflow: hidden;
                }
                .contact-link {
                    display: flex;
                    align-items: center;
                    gap: 16px;
                    padding: 18px 24px;
                    background: #f8fafc;
                    border-radius: 16px;
                    color: #0f172a;
                    text-decoration: none;
                    font-weight: 600;
                    font-size: 16px;
                    transition: all 0.2s;
                    width: 100%;
                    justify-content: center;
                    border: 1px solid #e2e8f0;
                    margin-bottom: 16px;
                }
                .contact-link:hover {
                    background: #e0e7ff;
                    border-color: #c7d2fe;
                    color: #4f46e5;
                    transform: translateY(-2px);
                    box-shadow: 0 4px 12px rgba(79, 70, 229, 0.1);
                }
                .contact-link.whatsapp:hover {
                    background: #dcfce7;
                    border-color: #86efac;
                    color: #166534;
                    box-shadow: 0 4px 12px rgba(22, 101, 52, 0.1);
                }
                .partner-area {
                    margin-top: auto;
                    padding-top: 32px;
                    border-top: 1px dashed #e2e8f0;
                    width: 100%;
                }
                .partner-placeholder {
                    background: #f8fafc;
                    border: 2px dashed #cbd5e1;
                    border-radius: 12px;
                    padding: 32px;
                    color: #94a3b8;
                    font-size: 14px;
                    margin-top: 16px;
                }
                `}
              </style>
              <div className="header-actions" style={{ marginBottom: '32px' }}>
                <div>
                  <h1>Contact Us</h1>
                  <p>Get in touch with the GetNotifye team</p>
                </div>
              </div>
              
              <div className="contact-page-wrapper">
                <div className="contact-grid">
                  
                  {/* Left Side: Owner Profile */}
                  <div className="contact-card">
                    <h2 style={{ color: '#64748b', fontSize: '13px', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '24px', fontWeight: 'bold' }}>Owner</h2>
                    <div className="photo-placeholder">
                      Photo Area
                    </div>
                    <h3 style={{ fontSize: '24px', color: '#0f172a', margin: '0 0 24px 0', fontWeight: 'bold' }}>Aneesh . A</h3>
                    
                    <div className="partner-area">
                      <h4 style={{ color: '#64748b', fontSize: '13px', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '8px', fontWeight: 'bold' }}>Partners</h4>
                      <div className="partner-placeholder">
                        Partner Photos / Logos Area
                      </div>
                    </div>
                  </div>

                  {/* Right Side: Contact Methods */}
                  <div className="contact-card" style={{ justifyContent: 'center' }}>
                    <h2 style={{ color: '#0f172a', fontSize: '24px', marginBottom: '40px', fontWeight: 'bold' }}>Contact Us</h2>
                    
                    <a href="https://wa.me/916238774181" target="_blank" rel="noopener noreferrer" className="contact-link whatsapp">
                      <Phone size={22} />
                      +91 6238774181
                    </a>
                    
                    <a href="mailto:getnotifyeowner@gmail.com" className="contact-link">
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                      getnotifyeowner@gmail.com
                    </a>
                  </div>

                </div>
              </div>
            </>
          )}

          {activeTab === 'scan_history' && <ScanHistory />}
          {activeTab === 'subscriptions' && (
              <Subscriptions 
                  profileData={profileData} 
                  onSubscriptionUpdate={() => {
                      setProfileData(prev => ({...prev, requiresPhoneVerification: false}));
                      setUser(prev => prev ? ({...prev, requiresPhoneVerification: false} as any) : null);
                  }}
              />
          )}
          {activeTab === 'privacy' && <PrivacySecurity mode="privacy" />}
          {activeTab === 'security' && <PrivacySecurity mode="security" />}
          {activeTab === 'support' && <SupportCenter user={user} />}
          {activeTab === 'about_us' && <AboutUs setActiveTab={setActiveTab} />}
          {activeTab === 'contact' && <ContactUs setActiveTab={setActiveTab} />}
          {activeTab === 'notifications' && <NotificationsHistory />}
          {activeTab === 'family' && (
              <div style={{ background: 'white', padding: '48px', borderRadius: '16px', textAlign: 'center', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', marginTop: '24px' }}>
                  <Lock size={48} color="#94a3b8" style={{ marginBottom: '16px' }} />
                  <h2 style={{ color: '#0f172a', marginBottom: '8px' }}>Family Share Module</h2>
                  <p style={{ color: '#64748b', maxWidth: '400px', margin: '0 auto' }}>Coming soon. We're working on this feature.</p>
              </div>
          )}
            </motion.div>
          </AnimatePresence>
          </Suspense>
          </div>
      </main>

            {/* Announcements Modal */}
      {announcements.length > 0 && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.8)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'white', padding: '32px', borderRadius: '24px', width: '100%', maxWidth: '500px', maxHeight: '80vh', overflowY: 'auto' }}>
            {announcements[0].imageUrl && <img src={announcements[0].imageUrl.startsWith('/') ? API_BASE.replace('/api', '') + announcements[0].imageUrl : announcements[0].imageUrl} alt="Announcement" style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: '16px', marginBottom: '16px' }} />}
            <h2 style={{ fontSize: '24px', fontWeight: '800', marginBottom: '12px', color: '#0f172a' }}>{announcements[0].title}</h2>
            <p style={{ fontSize: '16px', color: '#475569', lineHeight: '24px', marginBottom: '24px', whiteSpace: 'pre-wrap' }}>{announcements[0].description}</p>
            
            {announcements[0].actionUrl && /^https?:\/\//i.test(announcements[0].actionUrl) && announcements[0].actionButtonText && (
              <a href={announcements[0].actionUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'block', textAlign: 'center', background: '#4f46e5', color: 'white', padding: '16px', borderRadius: '12px', fontWeight: 'bold', textDecoration: 'none', marginBottom: '12px' }}>
                {announcements[0].actionButtonText}
              </a>
            )}
            
            <button onClick={() => {
              const currentAnn = announcements[0];
              if (currentAnn?.id) {
                axios.post(`${API_BASE}/announcements/${currentAnn.id}/dismiss`).catch(() => {});
              }
              setAnnouncements(prev => prev.slice(1));
            }} style={{ width: '100%', padding: '16px', background: '#f1f5f9', color: '#64748b', border: 'none', borderRadius: '12px', fontWeight: 'bold', cursor: 'pointer', fontSize: '16px' }}>
              I Understand
            </button>
          </div>
        </div>
      )}

      {/* GetNotifye Signature Call Experience */}
      <SignatureCallOverlay
        visible={Boolean(incomingCall || callAccepted)}
        mode={callAccepted ? 'connected' : 'incoming'}
        callerName={incomingCall?.callerName || 'Anonymous Caller'}
        tagName={incomingCall?.tagName}
        isAudioConnected={isWebAudioConnected}
        callDuration={webCallDuration}
        isMuted={isMuted}
        isSpeakerOn={isSpeaker}
        isCameraOn={isCameraOn}
        onAccept={acceptCall}
        onDecline={rejectCall}
        onEndCall={endCall}
        onToggleMute={toggleMute}
        onToggleSpeaker={toggleSpeaker}
        onToggleCamera={toggleCamera}
      />
      
      <audio ref={callerAudio} />

      {downloadingTag && (
        <QRDownloadModal 
          tag={downloadingTag} 
          onClose={() => setDownloadingTag(null)} 
        />
      )}

      {/* LOGIN MODAL */}
      {showLoginModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15,23,42,0.8)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '20px', overflowY: 'auto' }}>
          
          <AnimatePresence mode="wait">
            {isVideoPlaying ? (
              <motion.div
                key="video-intro-container"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.04, filter: 'blur(8px)' }}
                transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                style={{
                  position: 'relative',
                  maxWidth: '520px',
                  width: '92%',
                  maxHeight: '85vh',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 10000,
                  margin: 'auto'
                }}
              >
                {/* Floating Sound & Skip Controls */}
                <div style={{
                  position: 'absolute',
                  top: '16px',
                  right: '16px',
                  zIndex: 10002,
                  display: 'flex',
                  gap: '8px'
                }}>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const vid = document.getElementById('intro-video-element') as HTMLVideoElement | null;
                      if (vid) {
                        vid.muted = !vid.muted;
                        setIsVideoMuted(vid.muted);
                      }
                    }}
                    style={{
                      background: 'rgba(15, 23, 42, 0.85)',
                      backdropFilter: 'blur(8px)',
                      color: 'white',
                      border: '1px solid rgba(255, 255, 255, 0.25)',
                      borderRadius: '100px',
                      padding: '6px 14px',
                      fontSize: '12px',
                      fontWeight: '700',
                      cursor: 'pointer',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.3)'
                    }}
                  >
                    {isVideoMuted ? '🔇 Unmute' : '🔊 Sound On'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsVideoPlaying(false);
                    }}
                    style={{
                      background: 'rgba(15, 23, 42, 0.85)',
                      backdropFilter: 'blur(8px)',
                      color: 'white',
                      border: '1px solid rgba(255, 255, 255, 0.25)',
                      borderRadius: '100px',
                      padding: '6px 14px',
                      fontSize: '12px',
                      fontWeight: '700',
                      cursor: 'pointer',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.3)'
                    }}
                  >
                    Skip ✕
                  </button>
                </div>

                {/* High-Clarity Cinema Framing Container */}
                <div style={{
                  width: '100%',
                  borderRadius: '24px',
                  overflow: 'hidden',
                  boxShadow: '0 25px 60px -12px rgba(0, 0, 0, 0.85), 0 0 50px rgba(79, 70, 229, 0.35)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  backgroundColor: '#000',
                  lineHeight: 0
                }}>
                  <video
                    id="intro-video-element"
                    ref={introVideoRef}
                    src="/introofgetnotifye.mp4"
                    autoPlay
                    playsInline
                    controls={false}
                    disablePictureInPicture
                    disableRemotePlayback
                    onEnded={() => setIsVideoPlaying(false)}
                    onError={() => setIsVideoPlaying(false)}
                    style={{
                      width: '100%',
                      height: 'auto',
                      display: 'block',
                      objectFit: 'contain',
                      borderRadius: '24px',
                      imageRendering: '-webkit-optimize-contrast',
                      filter: 'contrast(1.08) brightness(1.02) saturate(1.06)',
                      transform: 'translateZ(0)',
                      backfaceVisibility: 'hidden'
                    }}
                  />
                </div>
              </motion.div>
            ) : (
            <motion.div 
              key="login-form"
              initial={{ opacity: 0, y: 40, scale: 0.95, filter: 'blur(10px)' }}
              animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
              transition={{ duration: 0.8, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className="login-card" style={{ background: 'white', padding: '32px 24px', borderRadius: '24px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.2)', maxWidth: '400px', width: '100%', textAlign: 'center', position: 'relative', margin: 'auto' }}>
            <button onClick={() => { 
                setShowLoginModal(false); 
                setPendingAction(null); 
                const protectedTabs = ['dashboard', 'tags', 'inbox', 'profile', 'subscriptions', 'analytics', 'notifications', 'scan_history', 'family'];
                if (!isAuthenticated && protectedTabs.includes(activeTabState)) {
                    setActiveTabState('home');
                    window.location.hash = '';
                }
            }} style={{ position: 'absolute', top: '16px', right: '16px', background: 'rgba(0,0,0,0.05)', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', cursor: 'pointer', color: '#64748b' }}><X size={20} /></button>
            
            <div className="brand login-brand" style={{ justifyContent: 'center', marginBottom: '20px' }}>
              <div style={{ background: '#000000', padding: '12px 24px', borderRadius: '16px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
                <img src="/logo-header.png" alt="GetNotifye" style={{ height: '34px', width: 'auto', objectFit: 'contain' }} />
              </div>
            </div>
            <h2 style={{ fontSize: '24px', color: '#0f172a', marginBottom: '8px' }}>
              {authMode === 'forgot' ? 'Reset Password' : authMode === 'reset' ? 'Set New Password' : authMode === 'register' ? 'Create Account' : authMode === 'otp' ? 'Verify Email' : 'Login to continue'}
            </h2>
            <p style={{ color: '#64748b', marginBottom: '20px', fontSize: '14px' }}>
              {authMode === 'forgot' ? 'Enter your email address to receive a 6-digit reset code.' : authMode === 'reset' ? `Enter the 6-digit code sent to ${email} and your new password.` : authMode === 'register' ? 'Join GetNotifye today.' : authMode === 'otp' ? `We sent a 6-digit code to ${email}` : 'Please log in to use this feature and manage your GetNotifye account.'}
            </p>
            
            {authMode === 'login' ? (
              <>
                  {authError && (
                    <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 14px', borderRadius: '12px', fontSize: '13px', marginBottom: '14px', textAlign: 'center' }}>
                      {authError}
                    </div>
                  )}

                  {Capacitor.isNativePlatform() ? (
                    <button type="button" onClick={handleNativeGoogleLogin} style={{ width: '100%', padding: '12px', background: 'white', border: '1px solid #e2e8f0', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer', marginBottom: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                        <img src="https://www.svgrepo.com/show/475656/google-color.svg" alt="Google" style={{ width: '24px', height: '24px' }} />
                        Continue with Google
                    </button>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'center', width: '100%', marginBottom: '16px' }}>
                      <GoogleLogin
                        onSuccess={async (credentialResponse) => {
                          if (credentialResponse.credential) {
                            await handleGoogleSuccessToken(credentialResponse.credential);
                          }
                        }}
                        onError={() => {
                          setAuthError('Google sign-in was cancelled or failed.');
                        }}
                        shape="rectangular"
                        size="large"
                        width="350"
                        text="continue_with"
                      />
                    </div>
                  )}
                  
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px', margin: '16px 0', color: '#cbd5e1' }}>
                      <div style={{ flex: 1, height: '1px', background: '#e2e8f0' }}></div>
                      <span style={{ fontSize: '14px' }}>OR</span>
                      <div style={{ flex: 1, height: '1px', background: '#e2e8f0' }}></div>
                  </div>
  
                  <form onSubmit={handleEmailAuth} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      <input type="email" placeholder="Email Address" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required style={{ padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '16px', outline: 'none' }} />
                      <input type="password" placeholder="Password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required style={{ padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '16px', outline: 'none' }} />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '-4px' }}>
                          <button type="button" onClick={() => { setAuthMode('forgot'); setForgotMessage(''); }} style={{ background: 'none', border: 'none', color: '#4f46e5', fontSize: '13px', fontWeight: '600', cursor: 'pointer', padding: 0 }}>
                              Forgot Password?
                          </button>
                      </div>
                      <button type="submit" style={{ padding: '12px', background: '#0f172a', color: 'white', border: 'none', borderRadius: '12px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer' }}>Sign In</button>
                  </form>
                  <div style={{ textAlign: 'center', marginTop: '12px' }}>
                      <span style={{ color: '#64748b' }}>Don't have an account? </span>
                      <button onClick={() => setAuthMode('register')} style={{ background: 'none', border: 'none', color: '#4f46e5', fontWeight: 'bold', cursor: 'pointer' }}>Sign Up</button>
                  </div>
              </>
            ) : authMode === 'forgot' ? (
              <form onSubmit={handleForgotPassword} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <input type="email" placeholder="Email Address" value={email} onChange={e => setEmail(e.target.value)} required style={{ padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '16px', outline: 'none' }} />
                  <button type="submit" disabled={forgotLoading} style={{ padding: '12px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '12px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer' }}>
                      {forgotLoading ? 'Sending Reset Code...' : 'Send Reset Code'}
                  </button>
                  <div style={{ textAlign: 'center', marginTop: '12px' }}>
                      <button type="button" onClick={() => setAuthMode('login')} style={{ background: 'none', border: 'none', color: '#64748b', fontSize: '14px', cursor: 'pointer' }}>
                          Back to Sign In
                      </button>
                  </div>
              </form>
            ) : authMode === 'reset' ? (
              <form onSubmit={handleResetPassword} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {forgotMessage ? <p style={{ color: '#16a34a', fontSize: '13px', margin: '0 0 4px', fontWeight: '500' }}>{forgotMessage}</p> : null}
                  <input type="text" placeholder="Enter 6-digit Code" value={resetOtp} onChange={e => setResetOtp(e.target.value)} maxLength={6} required style={{ padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '18px', letterSpacing: '4px', textAlign: 'center', outline: 'none' }} />
                  <input type="password" placeholder="New Password (10-128 characters)" minLength={10} maxLength={128} value={newPassword} onChange={e => setNewPassword(e.target.value)} required style={{ padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '16px', outline: 'none' }} />
                  <span style={{ fontSize: '12px', color: '#64748b', marginTop: '-6px' }}>Must be 10-128 characters and not a common password.</span>
                  <button type="submit" disabled={forgotLoading || resetOtp.length !== 6 || !newPassword} style={{ padding: '12px', background: (resetOtp.length === 6 && newPassword) ? '#4f46e5' : '#94a3b8', color: 'white', border: 'none', borderRadius: '12px', fontSize: '16px', fontWeight: 'bold', cursor: (resetOtp.length === 6 && newPassword) ? 'pointer' : 'not-allowed' }}>
                      {forgotLoading ? 'Resetting Password...' : 'Reset Password'}
                  </button>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px' }}>
                      <button type="button" onClick={() => setAuthMode('forgot')} style={{ background: 'none', border: 'none', color: '#64748b', fontSize: '13px', cursor: 'pointer' }}>
                          Resend Code
                      </button>
                      <button type="button" onClick={() => setAuthMode('login')} style={{ background: 'none', border: 'none', color: '#4f46e5', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer' }}>
                          Back to Sign In
                      </button>
                  </div>
              </form>
            ) : (
              <>
                  {authMode === 'otp' ? (
                    <form onSubmit={handleEmailAuth} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <div style={{ textAlign: 'center', marginBottom: '8px' }}>
                            <p style={{ color: '#64748b', fontSize: '14px', margin: 0 }}>We sent a 6-digit code to</p>
                            <p style={{ color: '#0f172a', fontWeight: 'bold', margin: '4px 0 16px 0' }}>{email}</p>
                        </div>
                        <input type="text" placeholder="Enter 6-digit code" value={otpCode} onChange={e => setOtpCode(e.target.value)} required maxLength={6} style={{ padding: '16px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '20px', letterSpacing: '4px', textAlign: 'center', outline: 'none' }} />
                        <button type="submit" disabled={otpCode.length !== 6} style={{ padding: '12px', background: otpCode.length === 6 ? '#4f46e5' : '#94a3b8', color: 'white', border: 'none', borderRadius: '12px', fontSize: '16px', fontWeight: 'bold', cursor: otpCode.length === 6 ? 'pointer' : 'not-allowed' }}>Verify & Create Account</button>
                        <button type="button" onClick={() => { setAuthMode('register'); setOtpCode(''); }} style={{ padding: '8px', background: 'transparent', color: '#64748b', border: 'none', fontSize: '14px', cursor: 'pointer' }}>Cancel</button>
                    </form>
                  ) : (
                    <>
                    <form onSubmit={handleEmailAuth} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <input type="text" placeholder="Full Name" value={name} onChange={e => setName(e.target.value)} required style={{ padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '16px', outline: 'none' }} />
                        <input type="email" placeholder="Email Address" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required style={{ padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '16px', outline: 'none' }} />
                        <input type="password" placeholder="Password (10-128 characters)" minLength={10} maxLength={128} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} required style={{ padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '16px', outline: 'none' }} />
                        <span style={{ fontSize: '12px', color: '#64748b', marginTop: '-6px' }}>Use 10-128 characters (avoid common passwords).</span>
                        <button type="submit" style={{ padding: '12px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '12px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer' }}>Create Account</button>
                    </form>
                    <div style={{ textAlign: 'center', marginTop: '12px' }}>
                        <span style={{ color: '#64748b' }}>Already have an account? </span>
                        <button type="button" onClick={() => setAuthMode('login')} style={{ background: 'none', border: 'none', color: '#4f46e5', fontWeight: 'bold', cursor: 'pointer' }}>Sign In</button>
                    </div>
                    </>
                  )}
              </>
            )}

            <div style={{ marginTop: '20px', paddingTop: '16px', borderTop: '1px solid #e2e8f0' }}>
              <button onClick={() => { 
                  setShowLoginModal(false); 
                  setPendingAction(null); 
                  const protectedTabs = ['dashboard', 'tags', 'inbox', 'profile', 'subscriptions', 'analytics', 'notifications', 'scan_history', 'family'];
                  if (!isAuthenticated && protectedTabs.includes(activeTabState)) {
                      setActiveTabState('home');
                      window.location.hash = '';
                  }
              }} style={{ background: 'none', border: 'none', color: '#64748b', fontSize: '15px', fontWeight: '500', cursor: 'pointer', transition: 'color 0.2s' }} onMouseOver={e=>e.currentTarget.style.color='#0f172a'} onMouseOut={e=>e.currentTarget.style.color='#64748b'}>
                Maybe later
              </button>
            </div>
          </motion.div>
          )}
          </AnimatePresence>
        </div>
      )}

      {/* AI Assistant Chatbot */}
      {isAuthenticated && (
        <div style={{ display: (activeTab === 'inbox' && isChatActive) ? 'none' : 'block' }}>
            <FloatingAssistant onNavigate={setActiveTab} />
        </div>
      )}
    </div>
  );
}

export default App;







