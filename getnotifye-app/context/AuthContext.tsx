import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { DeviceEventEmitter, AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { io, Socket } from 'socket.io-client';
import api from '../services/api';
import { SOCKET_URL } from '../constants/config';
import * as Notifications from 'expo-notifications';
import { registerForPushNotificationsAsync, unregisterPushTokenAsync, setAppCallActiveState, getCurrentPushToken } from '../services/notifications';

const SESSION_SNAPSHOT_KEY = 'getnotifye_session_snapshot_v1';

interface CachedSessionSnapshot {
  user: User;
  tags: any[];
  messages: any[];
  cachedAt: number;
}

const persistSessionSnapshot = async (userData: User | null, tagsData: any[], messagesData: any[]) => {
  if (!userData?.id) return;
  try {
    const payload: CachedSessionSnapshot = {
      user: userData,
      tags: Array.isArray(tagsData) ? tagsData : [],
      messages: Array.isArray(messagesData) ? messagesData.slice(0, 60) : [],
      cachedAt: Date.now(),
    };
    await AsyncStorage.setItem(SESSION_SNAPSHOT_KEY, JSON.stringify(payload));
  } catch {}
};

const clearSessionSnapshot = async () => {
  try {
    await AsyncStorage.removeItem(SESSION_SNAPSHOT_KEY);
  } catch {}
};

export type CallVisualState =
  | 'idle'
  | 'initiating'
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended'
  | 'failed';

interface User {
  id: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
  lastName?: string;
  phone?: string;
  profilePicUrl?: string;
  isPremium?: boolean;
  role?: string;
  isOnboarded?: boolean;
  phoneVerified?: boolean;
  tags?: any[];
  subscription?: any;
  subscriptionId?: string;
  premiumExpiresAt?: string;
  premiumGrantType?: string;
  requiresDeliveryAddress?: boolean;
  physicalStickerAddressCompleted?: boolean;
}

interface AuthContextType {
  user: User | null;
  tags: any[];
  messages: any[];
  socket: Socket | null;
  incomingCall: any | null;
  setIncomingCall: React.Dispatch<React.SetStateAction<any | null>>;
  callAccepted: boolean;
  setCallAccepted: React.Dispatch<React.SetStateAction<boolean>>;
  callState: CallVisualState;
  setCallState: React.Dispatch<React.SetStateAction<CallVisualState>>;
  acceptCall: () => void;
  rejectCall: () => void;
  endCall: () => void;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  loginWithApple: (identityToken: string) => Promise<void>;
  setAuthenticatedSession: (user: User, accessToken: string, refreshToken?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUserData: () => Promise<void>;
  fetchTagsAndMessages: (userId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [tags, setTags] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [socket, setSocketState] = useState<Socket | null>(null);
  const [incomingCall, setIncomingCall] = useState<any | null>(null);
  const [callAccepted, setCallAccepted] = useState(false);
  const [callState, setCallState] = useState<CallVisualState>('idle');
  const socketRef = useRef<Socket | null>(null);
  const userRef = useRef<User | null>(null);
  const incomingCallRef = useRef<any>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);
  const callStateRef = useRef(callState);
  callStateRef.current = callState;
  const callResetTimerRef = useRef<any>(null);

  const clearPendingCallReset = useCallback(() => {
    if (callResetTimerRef.current) {
      clearTimeout(callResetTimerRef.current);
      callResetTimerRef.current = null;
    }
  }, []);

  const scheduleCallReset = useCallback((delayMs = 1200) => {
    clearPendingCallReset();
    callResetTimerRef.current = setTimeout(() => {
      callResetTimerRef.current = null;
      setIncomingCall(null);
      setCallAccepted(false);
      setCallState('idle');
    }, delayMs);
  }, [clearPendingCallReset]);

  useEffect(() => {
    setAppCallActiveState(callState !== 'idle');
  }, [callState]);

  // Connect socket when user logs in
  const connectSocket = (userId: string, token: string) => {
    if (socketRef.current?.connected) {
      if (__DEV__) console.log('Socket already connected, re-verifying room');
      socketRef.current.emit('join-owner-room', { userId, token });
      return;
    }
    if (socketRef.current) socketRef.current.disconnect();
    const s = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    const joinWithLatestToken = async () => {
      const latestToken = (await SecureStore.getItemAsync('userToken')) || token;
      if (latestToken) {
        s.emit('join-owner-room', { userId, token: latestToken });
      }
      const curToken = getCurrentPushToken();
      if (curToken) {
        s.emit('register-push-token', { userId, pushToken: curToken });
      }
      const active = incomingCallRef.current;
      if (active?.callId) {
        if (__DEV__) console.log('[Socket] Rejoining active call on connect');
        s.emit('rejoin-call', { callId: active.callId, role: 'recipient' });
      }
    };
    s.on('connect', () => {
      if (__DEV__) console.log('Socket connected, joining room');
      joinWithLatestToken().catch(() => {});
    });
    s.io.on('reconnect', () => {
      if (__DEV__) console.log('Socket manager reconnected, joining room');
      joinWithLatestToken().catch(() => {});
    });
    s.on(`user-${userId}-new-message`, (msg: any) => {
      setMessages((prev) => {
        const exists = prev.find((m) => m.id === msg.id);
        if (exists) return prev;
        return [msg, ...prev];
      });
    });

    // Instant pre-alert from scanner (never disrupt an already connecting/connected call)
    s.on('incoming-call-alert', (data: any) => {
      if (callStateRef.current === 'connecting' || callStateRef.current === 'connected') {
        if (__DEV__) console.log('[VoIP RN] Ignoring incoming-call-alert while another call is active');
        return;
      }
      clearPendingCallReset();
      if (__DEV__) console.log('Incoming call pre-alert received in mobile app');
      setIncomingCall((prev: any) => ({
        ...prev,
        ...data,
      }));
      setCallState('ringing');
      setCallAccepted(false);
    });

    // Full offer signal arrived
    s.on('incoming-call', (data: any) => {
      const curState = callStateRef.current;
      const curCall = incomingCallRef.current;
      if ((curState === 'connecting' || curState === 'connected') && curCall?.callId && data?.callId && curCall.callId !== data.callId) {
        if (__DEV__) console.log('[VoIP RN] Ignoring incoming-call for different callId while active');
        return;
      }
      clearPendingCallReset();
      if (__DEV__) console.log('Incoming call offer received in mobile app');
      setIncomingCall((prev: any) => ({
        ...prev,
        ...data,
      }));
      setCallState((prev) => (prev === 'connecting' || prev === 'connected' ? prev : 'ringing'));
    });

    s.on('call-ended', (data?: any) => {
      if (__DEV__) console.log('Call ended event received from server in mobile app');
      Notifications.dismissAllNotificationsAsync().catch(() => {});
      const activeCall = incomingCallRef.current;
      if (data?.callId && activeCall?.callId && data.callId !== activeCall.callId) {
        if (__DEV__) console.log('[VoIP RN] Ignoring stale call-ended event');
        return;
      }
      setCallState('ended');
      scheduleCallReset(1200);
    });

    s.on('call-rejected', (data?: any) => {
      if (__DEV__) console.log('Call rejected event received from server in mobile app');
      Notifications.dismissAllNotificationsAsync().catch(() => {});
      const activeCall = incomingCallRef.current;
      if (data?.callId && activeCall?.callId && data.callId !== activeCall.callId) {
        if (__DEV__) console.log('[VoIP RN] Ignoring stale call-rejected event');
        return;
      }
      setCallState('ended');
      scheduleCallReset(1200);
    });

    socketRef.current = s;
    setSocketState(s);
  };

  const acceptCall = useCallback(() => {
    clearPendingCallReset();
    setCallAccepted(true);
    setCallState('connecting');
  }, [clearPendingCallReset]);

  const rejectCall = useCallback(() => {
    const active = incomingCallRef.current;
    if (active && socketRef.current) {
      socketRef.current.emit('reject-call', {
        callerId: active.callerId,
        callId: active.callId
      });
    }
    if (active?.callId || active?.callerId) {
      api.post('/calls/reject', {
        callerId: active.callerId,
        callId: active.callId
      }).catch(() => {});
    }
    Notifications.dismissAllNotificationsAsync().catch(() => {});
    setCallState('ended');
    scheduleCallReset(1000);
  }, [scheduleCallReset]);

  const endCall = useCallback(() => {
    const active = incomingCallRef.current;
    if (active && socketRef.current) {
      socketRef.current.emit('end-call', {
        to: active.callerId,
        callerId: active.callerId,
        callId: active.callId
      });
    }
    if (active?.callId || active?.callerId) {
      api.post('/calls/end', {
        callerId: active.callerId,
        callId: active.callId
      }).catch(() => {});
    }
    Notifications.dismissAllNotificationsAsync().catch(() => {});
    setCallState('ended');
    scheduleCallReset(1200);
  }, [scheduleCallReset]);

  const fetchTagsAndMessages = useCallback(async (userId: string) => {
    try {
      const [tagsRes, msgsRes] = await Promise.all([
        api.get(`/tags/user/${userId}`),
        api.get(`/messages/user/${userId}`),
      ]);
      const nextTags = tagsRes.data || [];
      const nextMsgs = msgsRes.data || [];
      setTags(nextTags);
      setMessages(nextMsgs);
      if (userRef.current?.id === userId) {
        persistSessionSnapshot(userRef.current, nextTags, nextMsgs);
      }
    } catch (e) {
      console.error('Failed to fetch tags/messages', e);
    }
  }, []);

  // Check saved session on app start with instant cached hydration so the home screen
  // renders simultaneously behind the launch reveal video without post-splash wait.
  useEffect(() => {
    let mounted = true;
    const checkSession = async () => {
      try {
        const [token, rawSnapshot] = await Promise.all([
          SecureStore.getItemAsync('userToken'),
          AsyncStorage.getItem(SESSION_SNAPSHOT_KEY).catch(() => null),
        ]);

        if (!token) {
          clearSessionSnapshot();
          if (mounted) {
            setIsAuthenticated(false);
            setIsLoading(false);
          }
          return;
        }

        let hydratedFromCache = false;
        if (rawSnapshot) {
          try {
            const parsed = JSON.parse(rawSnapshot) as CachedSessionSnapshot;
            if (parsed?.user?.id && mounted) {
              hydratedFromCache = true;
              setUser(parsed.user);
              setTags(Array.isArray(parsed.tags) ? parsed.tags : []);
              setMessages(Array.isArray(parsed.messages) ? parsed.messages : []);
              setIsAuthenticated(true);
              setIsLoading(false);
              connectSocket(parsed.user.id, token);
              registerForPushNotificationsAsync().catch(() => {});
            }
          } catch {}
        }

        // Refresh authoritative user, tags, and messages in parallel while splash plays
        const res = await api.get('/auth/me');
        if (!mounted) return;
        setUser(res.data);
        userRef.current = res.data;
        setIsAuthenticated(true);
        if (!hydratedFromCache) {
          setIsLoading(false);
          connectSocket(res.data.id, token);
          registerForPushNotificationsAsync().catch(() => {});
        }
        await fetchTagsAndMessages(res.data.id);
      } catch (err: any) {
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          await Promise.all([
            SecureStore.deleteItemAsync('userToken'),
            SecureStore.deleteItemAsync('refreshToken'),
            clearSessionSnapshot(),
          ]).catch(() => {});
          if (mounted) {
            setUser(null);
            setTags([]);
            setMessages([]);
            setIsAuthenticated(false);
          }
        } else {
          console.warn('[Auth] Session check failed due to network error; preserving stored session.');
        }
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };
    checkSession();
    const sessionSub = DeviceEventEmitter.addListener('session-expired', () => {
      clearPendingCallReset();
      clearSessionSnapshot();
      if (socketRef.current) {
        socketRef.current.emit('leave-owner-room', { userId: userRef.current?.id });
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setSocketState(null);
      setIncomingCall(null);
      setCallAccepted(false);
      setCallState('idle');
      setUser(null);
      setIsAuthenticated(false);
      setTags([]);
      setMessages([]);
    });

    const appStateSub = AppState.addEventListener('change', async (nextState) => {
      if (nextState === 'active') {
        const token = await SecureStore.getItemAsync('userToken');
        const currentUser = userRef.current;
        if (token && currentUser) {
          if (!socketRef.current || !socketRef.current.connected) {
            if (__DEV__) console.log('App resumed, restoring socket connection');
            connectSocket(currentUser.id, token);
          } else {
            if (__DEV__) console.log('App resumed, re-verifying room');
            socketRef.current.emit('join-owner-room', { userId: currentUser.id, token });
          }
        }
      }
    });

    return () => {
      mounted = false;
      sessionSub.remove();
      appStateSub.remove();
      socketRef.current?.disconnect();
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email, password });
    if (!res.data?.accessToken) {
      if (res.data?.mfaRequired) {
        throw new Error('Two-factor authentication is required. Please sign in via the admin portal.');
      }
      throw new Error(res.data?.message || 'Login failed. Please check your credentials.');
    }
    if (typeof res.data.accessToken === 'string') {
      await SecureStore.setItemAsync('userToken', res.data.accessToken);
    }
    if (typeof res.data.refreshToken === 'string') {
      await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
    }
    userRef.current = res.data.user;
    setUser(res.data.user);
    setIsAuthenticated(true);
    if (res.data.user?.id) {
      await fetchTagsAndMessages(res.data.user.id);
      connectSocket(res.data.user.id, res.data.accessToken);
      registerForPushNotificationsAsync().catch(() => {});
    }
  }, [fetchTagsAndMessages]);

  const loginWithGoogle = useCallback(async (token: string) => {
    const res = await api.post('/auth/google/verify', { token });
    if (!res.data?.accessToken) {
      throw new Error(res.data?.message || 'Google Sign-In failed.');
    }
    if (typeof res.data.accessToken === 'string') {
      await SecureStore.setItemAsync('userToken', res.data.accessToken);
    }
    if (typeof res.data.refreshToken === 'string') {
      await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
    }
    userRef.current = res.data.user;
    setUser(res.data.user);
    setIsAuthenticated(true);
    if (res.data.user?.id) {
      await fetchTagsAndMessages(res.data.user.id);
      connectSocket(res.data.user.id, res.data.accessToken);
      registerForPushNotificationsAsync().catch(() => {});
    }
  }, [fetchTagsAndMessages]);

  const loginWithApple = useCallback(async (identityToken: string) => {
    const res = await api.post('/auth/apple/verify', { identityToken });
    if (!res.data?.accessToken) {
      throw new Error(res.data?.message || 'Apple Sign-In failed.');
    }
    if (typeof res.data.accessToken === 'string') {
      await SecureStore.setItemAsync('userToken', res.data.accessToken);
    }
    if (typeof res.data.refreshToken === 'string') {
      await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
    }
    userRef.current = res.data.user;
    setUser(res.data.user);
    setIsAuthenticated(true);
    if (res.data.user?.id) {
      await fetchTagsAndMessages(res.data.user.id);
      connectSocket(res.data.user.id, res.data.accessToken);
      registerForPushNotificationsAsync().catch(() => {});
    }
  }, [fetchTagsAndMessages]);

  const setAuthenticatedSession = useCallback(async (userData: User, accessToken: string, refreshToken?: string) => {
    if (typeof accessToken === 'string' && accessToken) {
      await SecureStore.setItemAsync('userToken', accessToken);
    }
    if (typeof refreshToken === 'string' && refreshToken) {
      await SecureStore.setItemAsync('refreshToken', refreshToken);
    }
    userRef.current = userData;
    setUser(userData);
    setIsAuthenticated(true);
    if (userData?.id) {
      await fetchTagsAndMessages(userData.id);
      connectSocket(userData.id, accessToken);
      registerForPushNotificationsAsync().catch(() => {});
    }
  }, [fetchTagsAndMessages]);

  const logout = useCallback(async () => {
    clearPendingCallReset();
    const prevUserId = userRef.current?.id;
    const refreshToken = await SecureStore.getItemAsync('refreshToken').catch(() => null);
    try { await api.post('/auth/logout', { refreshToken }); } catch {}
    await unregisterPushTokenAsync().catch(() => {});
    await SecureStore.deleteItemAsync('userToken');
    await SecureStore.deleteItemAsync('refreshToken');
    await clearSessionSnapshot();
    if (socketRef.current) {
      if (prevUserId) socketRef.current.emit('leave-owner-room', { userId: prevUserId });
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    setSocketState(null);
    setIncomingCall(null);
    setCallAccepted(false);
    setCallState('idle');
    setUser(null);
    setTags([]);
    setMessages([]);
    setIsAuthenticated(false);
  }, [clearPendingCallReset]);

  const refreshUserData = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    try {
      const res = await api.get('/auth/me');
      userRef.current = res.data;
      setUser(res.data);
      await fetchTagsAndMessages(res.data.id);
    } catch (e) {
      console.error('Failed to refresh user data', e);
    }
  }, [fetchTagsAndMessages]);

  const contextValue = useMemo(() => ({
    user,
    tags,
    messages,
    socket: socket || socketRef.current,
    incomingCall,
    setIncomingCall,
    callAccepted,
    setCallAccepted,
    callState,
    setCallState,
    acceptCall,
    rejectCall,
    endCall,
    isLoading,
    isAuthenticated,
    login,
    loginWithGoogle,
    loginWithApple,
    setAuthenticatedSession,
    logout,
    refreshUserData,
    fetchTagsAndMessages,
  }), [
    user,
    tags,
    messages,
    socket,
    incomingCall,
    callAccepted,
    callState,
    isLoading,
    isAuthenticated,
    acceptCall,
    rejectCall,
    endCall,
    login,
    loginWithGoogle,
    loginWithApple,
    setAuthenticatedSession,
    logout,
    refreshUserData,
    fetchTagsAndMessages,
  ]);

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
