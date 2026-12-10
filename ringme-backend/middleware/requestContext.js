const crypto = require('crypto');
const { sanitizeControlChars } = require('../utils/logSanitizer');

const ALLOWED_PLATFORMS = new Set(['android', 'ios', 'web', 'scanner', 'admin', 'api']);

function detectPlatform(req) {
  const explicit = sanitizeControlChars(req.headers['x-platform'] || req.headers['x-client-platform'] || '').toLowerCase();
  if (ALLOWED_PLATFORMS.has(explicit)) return explicit;
  const ua = sanitizeControlChars(req.headers['user-agent'] || '').toLowerCase();
  if (!ua) return 'api';
  if (ua.includes('expo') || ua.includes('okhttp') || ua.includes('android')) return 'android';
  if (ua.includes('cfnetwork') || ua.includes('iphone') || ua.includes('ipad') || ua.includes('ios')) return 'ios';
  if (ua.includes('mozilla') || ua.includes('chrome') || ua.includes('safari') || ua.includes('firefox')) return 'web';
  return 'api';
}

function attachRequestContext(req, res, next) {
  const requestId = crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const ip = sanitizeControlChars(req.ip || req.socket?.remoteAddress || '').slice(0, 64) || null;
  const ua = sanitizeControlChars(req.headers['user-agent'] || '').slice(0, 160) || null;
  const appVersion = sanitizeControlChars(req.headers['x-app-version'] || '').slice(0, 32) || null;
  const platform = detectPlatform(req);
  const endpoint = sanitizeControlChars(`${req.method} ${(req.originalUrl || req.url || '').split('?')[0]}`).slice(0, 160);

  req.clientMeta = {
    requestId,
    ip,
    platform,
    deviceInfo: [platform, appVersion, ua].filter(Boolean).join(' | ').slice(0, 220) || null,
    endpoint,
  };

  next();
}

module.exports = {
  attachRequestContext,
  detectPlatform,
};
