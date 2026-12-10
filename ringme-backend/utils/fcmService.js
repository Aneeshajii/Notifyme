const { getApps, getApp, initializeApp, cert } = require('firebase-admin/app');
const { getMessaging: getAdminMessaging } = require('firebase-admin/messaging');

const PERMANENT_FCM_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
  'messaging/mismatched-credential',
]);

const RETRYABLE_FCM_ERROR_CODES = new Set([
  'messaging/internal-error',
  'messaging/server-unavailable',
  'messaging/quota-exceeded',
  'timeout',
]);

const MAX_CALL_TTL_MS = 45000;
const FCM_SEND_TIMEOUT_MS = 4500;

let messagingInstance = null;
let initAttempted = false;
let configuredProjectId = null;

function parseServiceAccountFromEnv() {
  const b64 = (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 || '').trim();
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const jsonStr = b64 ? Buffer.from(b64, 'base64').toString('utf8') : raw;
  if (!jsonStr) return null;
  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' || !parsed.project_id || !parsed.private_key || !parsed.client_email) {
      console.warn('[FCM] Service account JSON is missing required fields (project_id, private_key, client_email).');
      return null;
    }
    if (typeof parsed.private_key === 'string' && parsed.private_key.includes('\\n')) {
      parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    }
    return parsed;
  } catch (err) {
    console.warn('[FCM] Failed to parse Firebase service account JSON from env:', err.message);
    return null;
  }
}

function getMessaging() {
  if (messagingInstance) return messagingInstance;
  if (initAttempted) return null;
  initAttempted = true;

  const serviceAccount = parseServiceAccountFromEnv();
  if (!serviceAccount) return null;

  try {
    const existingApps = getApps();
    const app = existingApps.length > 0
      ? getApp()
      : initializeApp({ credential: cert(serviceAccount) });
    messagingInstance = getAdminMessaging(app);
    configuredProjectId = serviceAccount.project_id || null;
    console.log(`[FCM] Firebase Admin SDK HTTP v1 initialized for project: ${configuredProjectId}`);
    return messagingInstance;
  } catch (err) {
    console.warn('[FCM] Firebase Admin initialization failed:', err.message);
    return null;
  }
}

function isConfigured() {
  return Boolean(getMessaging());
}

function getProjectInfo() {
  const configured = isConfigured();
  return {
    configured,
    projectId: configured ? configuredProjectId : null,
  };
}

/**
 * Builds a strict high-priority, DATA-ONLY FCM HTTP v1 message (no `notification` block)
 * with TTL capped <= 45s so Android delivers directly to IncomingCallMessagingService.onMessageReceived().
 */
function buildAdminMessage(token, payload) {
  const rawTtl = Number(payload?.android?.ttl || MAX_CALL_TTL_MS);
  const clampedTtl = Math.max(5000, Math.min(Number.isFinite(rawTtl) ? rawTtl : MAX_CALL_TTL_MS, MAX_CALL_TTL_MS));

  const data = {};
  for (const [k, v] of Object.entries(payload?.data || {})) {
    if (v === undefined || v === null) continue;
    data[String(k)] = String(v);
  }

  return {
    token: String(token),
    android: {
      priority: 'high',
      ttl: clampedTtl,
    },
    data,
  };
}

function classifyFcmError(err) {
  const code = String(err?.code || err?.errorInfo?.code || '').trim();
  const msg = String(err?.message || code || 'fcm_error');
  const invalidToken = PERMANENT_FCM_ERROR_CODES.has(code);
  const retryable = !invalidToken && (RETRYABLE_FCM_ERROR_CODES.has(code) || /timeout|ETIMEDOUT|ECONNRESET|EAI_AGAIN/i.test(msg));
  return { ok: false, errorCode: code || 'unknown', reason: msg, invalidToken, retryable };
}

async function sendDataMessage(token, payload, deps = {}) {
  const messaging = deps.messaging !== undefined ? deps.messaging : getMessaging();
  if (!messaging) {
    return { ok: false, errorCode: 'not_configured', reason: 'FCM not configured', invalidToken: false, retryable: false };
  }
  if (!token || typeof token !== 'string') {
    return { ok: false, errorCode: 'invalid_token', reason: 'Missing FCM token', invalidToken: true, retryable: false };
  }

  const message = buildAdminMessage(token, payload);
  let timer = null;
  try {
    const sendPromise = messaging.send(message);
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const e = new Error('FCM send timeout');
        e.code = 'timeout';
        reject(e);
      }, deps.timeoutMs || FCM_SEND_TIMEOUT_MS);
    });
    const messageId = await Promise.race([sendPromise, timeoutPromise]);
    return { ok: true, messageId };
  } catch (err) {
    return classifyFcmError(err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = {
  isConfigured,
  getProjectInfo,
  buildAdminMessage,
  classifyFcmError,
  sendDataMessage,
  MAX_CALL_TTL_MS,
  PERMANENT_FCM_ERROR_CODES,
};
