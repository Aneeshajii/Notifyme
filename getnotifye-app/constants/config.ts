const DEFAULT_PRODUCTION_API_BASE = 'https://notifyme-api-px9n.onrender.com/api';

function resolveHttpsApiBase(raw?: string): string {
  const candidate = (raw || '').trim().replace(/\/+$/, '');
  if (!candidate) return DEFAULT_PRODUCTION_API_BASE;
  if (!candidate.startsWith('https://')) {
    throw new Error(`EXPO_PUBLIC_API_BASE_URL must use https:// (got: ${candidate})`);
  }
  return candidate.endsWith('/api') ? candidate : `${candidate}/api`;
}

export const API_BASE = resolveHttpsApiBase(process.env.EXPO_PUBLIC_API_BASE_URL);
export const SOCKET_URL = API_BASE.replace(/\/api$/, '');
export const WEB_APP_URL = 'https://notifymehh.vercel.app';
export const APP_NAME = 'GetNotifye';
export const RAZORPAY_KEY_ID = 'rzp_live_TqH9sW94JjVoux';

