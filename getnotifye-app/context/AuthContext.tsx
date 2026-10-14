import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { DeviceEventEmitter } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { io, Socket } from 'socket.io-client';
import api from '../services/api';
import { SOCKET_URL } from '../constants/config';

interface User {
  id: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
  lastName?: string;
  phone?: string;
  profilePicUrl?: string;
  isPremium?: boolean;
  isOnboarded?: boolean;
  phoneVerified?: boolean;
  tags?: any[];
  subscription?: any;
  subscriptionId?: string;
  premiumExpiresAt?: string;
}

interface AuthContextType {
  user: User | null;
  tags: any[];
  messages: any[];
  socket: Socket | null;
  incomingCall: any | null;
  callAccepted: boolean;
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
  const socketRef = useRef<Socket | null>(null);

  // Connect socket when user logs in
  const connectSocket = (userId: string, token: string) => {
    if (socketRef.current) socketRef.current.disconnect();
    const s = io(SOCKET_URL, { transports: ['websocket'] });
    s.on('connect', () => {
      console.log('Socket connected');
      s.emit('join-owner-room', { userId, token });
    });
    s.on(`user-${userId}-new-message`, (msg: any) => {
      setMessages((prev) => {
        const exists = prev.find((m) => m.id === msg.id);
        if (exists) return prev;
        return [msg, ...prev];
      });
    });
    s.on('incoming-call', (data: any) => {
      console.log('Incoming call received in mobile app:', data);
      setIncomingCall(data);
      setCallAccepted(false);
    });
    s.on('call-ended', () => {
      console.log('Call ended by remote caller');
      setIncomingCall(null);
      setCallAccepted(false);
    });
    socketRef.current = s;
    setSocketState(s);
  };

  const acceptCall = () => {
    if (incomingCall && socketRef.current) {
      socketRef.current.emit('answer-call', {
        callerId: incomingCall.callerId,
        signalData: incomingCall.signal
      });
      setCallAccepted(true);
    }
  };

  const rejectCall = () => {
    if (incomingCall && socketRef.current) {
      socketRef.current.emit('reject-call', {
        callerId: incomingCall.callerId
      });
    }
    setIncomingCall(null);
    setCallAccepted(false);
  };

  const endCall = () => {
    if (incomingCall && socketRef.current) {
      socketRef.current.emit('end-call', {
        to: incomingCall.callerId
      });
    }
    setIncomingCall(null);
    setCallAccepted(false);
  };

  const fetchTagsAndMessages = async (userId: string) => {
    try {
      const [tagsRes, msgsRes] = await Promise.all([
        api.get(`/tags/user/${userId}`),
        api.get(`/messages/user/${userId}`),
      ]);
      setTags(tagsRes.data || []);
      setMessages(msgsRes.data || []);
    } catch (e) {
      console.error('Failed to fetch tags/messages', e);
    }
  };

  // Check saved session on app start
  useEffect(() => {
    const checkSession = async () => {
      try {
        const token = await SecureStore.getItemAsync('userToken');
        if (token) {
          const res = await api.get('/auth/me');
          setUser(res.data);
          setIsAuthenticated(true);
          await fetchTagsAndMessages(res.data.id);
          connectSocket(res.data.id, token);
        }
      } catch {
        await SecureStore.deleteItemAsync('userToken');
        await SecureStore.deleteItemAsync('refreshToken');
        setUser(null);
        setIsAuthenticated(false);
      } finally {
        setIsLoading(false);
      }
    };
    checkSession();
    const sessionSub = DeviceEventEmitter.addListener('session-expired', () => {
      setUser(null);
      setIsAuthenticated(false);
      setTags([]);
      setMessages([]);
    });
    return () => {
      sessionSub.remove();
      socketRef.current?.disconnect();
    };
  }, []);

  const login = async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email, password });
    await SecureStore.setItemAsync('userToken', res.data.accessToken);
    await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
    setUser(res.data.user);
    setIsAuthenticated(true);
    await fetchTagsAndMessages(res.data.user.id);
    connectSocket(res.data.user.id, res.data.accessToken);
  };

    const loginWithGoogle = async (token: string) => {
    const res = await api.post('/auth/google/verify', { token });
    await SecureStore.setItemAsync('userToken', res.data.accessToken);
    await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
    setUser(res.data.user);
    setIsAuthenticated(true);
    await fetchTagsAndMessages(res.data.user.id);
    connectSocket(res.data.user.id, res.data.accessToken);
  };

  const loginWithApple = async (identityToken: string) => {
    const res = await api.post('/auth/apple/verify', { identityToken });
    await SecureStore.setItemAsync('userToken', res.data.accessToken);
    await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
    setUser(res.data.user);
    setIsAuthenticated(true);
    await fetchTagsAndMessages(res.data.user.id);
    connectSocket(res.data.user.id, res.data.accessToken);
  };

  const setAuthenticatedSession = async (userData: User, accessToken: string, refreshToken?: string) => {
    await SecureStore.setItemAsync('userToken', accessToken);
    if (refreshToken) await SecureStore.setItemAsync('refreshToken', refreshToken);
    setUser(userData);
    setIsAuthenticated(true);
    await fetchTagsAndMessages(userData.id);
    connectSocket(userData.id, accessToken);
  };

  const logout = async () => {
    try { await api.post('/auth/logout'); } catch {}
    await SecureStore.deleteItemAsync('userToken');
    await SecureStore.deleteItemAsync('refreshToken');
    socketRef.current?.disconnect();
    setUser(null);
    setTags([]);
    setMessages([]);
    setIsAuthenticated(false);
  };

  const refreshUserData = async () => {
    if (!user) return;
    const res = await api.get('/auth/me');
    setUser(res.data);
    await fetchTagsAndMessages(res.data.id);
  };

  return (
    <AuthContext.Provider value={{
      user, tags, messages, socket: socket || socketRef.current,
      incomingCall, callAccepted, acceptCall, rejectCall, endCall,
      isLoading, isAuthenticated,
      login, loginWithGoogle, loginWithApple, setAuthenticatedSession, logout, refreshUserData, fetchTagsAndMessages
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

