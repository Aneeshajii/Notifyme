import { DeviceEventEmitter } from 'react-native';
import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import { API_BASE } from '../constants/config';

const api = axios.create({ baseURL: API_BASE, timeout: 12000 });
let activeRefreshPromise: Promise<string | null> | null = null;

api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync('userToken');
  if (token && config.headers) {
    if (typeof config.headers.set === 'function') {
      config.headers.set('Authorization', `Bearer ${token}`);
    } else {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const originalRequest = error.config;
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !String(originalRequest.url || '').includes('/auth/refresh')) {
      originalRequest._retry = true;
      try {
        if (!activeRefreshPromise) {
          activeRefreshPromise = (async () => {
            const refreshToken = await SecureStore.getItemAsync('refreshToken');
            if (!refreshToken) throw new Error('No refresh token');
            const res = await axios.post(`${API_BASE}/auth/refresh`, { refreshToken });
            if (!res.data?.accessToken) throw new Error('Refresh returned no access token');
            await SecureStore.setItemAsync('userToken', res.data.accessToken);
            if (res.data.refreshToken) {
              await SecureStore.setItemAsync('refreshToken', res.data.refreshToken);
            }
            return res.data.accessToken as string;
          })().finally(() => {
            activeRefreshPromise = null;
          });
        }
        const newAccessToken = await activeRefreshPromise;
        if (newAccessToken) {
          if (originalRequest.headers) {
            if (typeof originalRequest.headers.set === 'function') {
              originalRequest.headers.set('Authorization', `Bearer ${newAccessToken}`);
            } else {
              originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
            }
          }
          return api(originalRequest);
        }
      } catch {
        await SecureStore.deleteItemAsync('userToken');
        await SecureStore.deleteItemAsync('refreshToken');
        DeviceEventEmitter.emit('session-expired');
      }
    }
    if (error.response?.status === 403) {
      if (error.response.data?.message === 'Account suspended. Contact support.' || error.response.data?.message === 'Account is blocked') {
        DeviceEventEmitter.emit('user-blocked');
      }
    }
    return Promise.reject(error);
  }
);

export default api;
