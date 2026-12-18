require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const prisma = require('./prismaClient');
const redis = require('./redisClient');
const { createRedisLimiter } = require('./utils/rateLimitHelper');
const helmet = require('helmet');
const http = require('http');
const { Server } = require('socket.io');
const webpush = require('web-push');

// Configure web-push VAPID strictly from environment variables (never hardcode private keys)
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:support@getnotifye.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
} else {
  console.warn('[Security] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not configured; web push disabled.');
}

const LOG_LEVEL = (process.env.LOG_LEVEL || 'info').toLowerCase();
const isDebugLog = LOG_LEVEL === 'debug';
const debugLog = (...args) => {
  if (isDebugLog) console.log(...args);
};

const app = express();

// Trust upstream proxy hops (1 for Render/Heroku; set TRUST_PROXY_HOPS=2 behind Cloudflare + Render)
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS || '1', 10);
app.set('trust proxy', Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1);

// Explicit CORS origin allowlist (no unrestricted wildcard with credentials)
const DEFAULT_ALLOWED_ORIGINS = [
  'https://notifymehh.vercel.app',
  'https://getnotifye-web-portal.vercel.app',
  'https://getnotifye-scanner.vercel.app',
  'https://getnotifye-admin.vercel.app',
  'https://getnotifye.com',
  'https://www.getnotifye.com',
  'https://scan.getnotifye.com',
  'https://admin.getnotifye.com',
  'https://app.getnotifye.com',
  'capacitor://localhost',
  'ionic://localhost',
];
const envAllowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const ALLOWED_ORIGIN_SET = new Set([...DEFAULT_ALLOWED_ORIGINS, ...envAllowedOrigins]);

function isOriginAllowed(origin) {
  // Allow native mobile apps, webhooks, and server-to-server calls without an Origin header
  if (!origin) return true;
  if (ALLOWED_ORIGIN_SET.has(origin)) return true;
  // Allow localhost/127.0.0.1 only in non-production environments
  if (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  return false;
}

const corsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS origin denied: ${origin}`), false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
};

const server = http.createServer(app);
const io = new Server(server, {
  cors: corsOptions,
  transports: ['polling', 'websocket'],
  pingTimeout: 60000,
  pingInterval: 25000
});

// Condition 7: Dedicated Redis pub/sub clients for @socket.io/redis-adapter (graceful fallback when REDIS_URL unset)
let socketPubClient = null;
let socketSubClient = null;
const rawRedisUrl = (process.env.REDIS_URL || '').trim();
if (rawRedisUrl) {
  try {
    const Redis = require('ioredis');
    const { createAdapter } = require('@socket.io/redis-adapter');
    let lastAdapterWarnAt = 0;
    const adapterOpts = {
      connectTimeout: 10000,
      retryStrategy: redis._retryStrategy || ((times) => Math.min(times * 200, 5000)),
      maxRetriesPerRequest: null, // Required for ioredis pub/sub mode
      enableOfflineQueue: true,   // Required so RedisAdapter's initial psubscribe() queues until TCP/TLS connects
    };
    socketPubClient = new Redis(rawRedisUrl, adapterOpts);
    socketSubClient = socketPubClient.duplicate();
    const onAdapterErr = (label) => (err) => {
      const now = Date.now();
      if (now - lastAdapterWarnAt > 30000) {
        lastAdapterWarnAt = now;
        console.warn(`[Socket.IO Redis Adapter] ${label} error (retrying):`, err?.message || err);
      }
    };
    socketPubClient.on('error', onAdapterErr('pub'));
    socketSubClient.on('error', onAdapterErr('sub'));
    io.adapter(createAdapter(socketPubClient, socketSubClient));
    console.log('[Socket.IO] Redis pub/sub adapter enabled (dedicated pub + sub clients)');
  } catch (adapterErr) {
    console.warn('[Socket.IO] Redis adapter setup skipped (falling back to single-instance adapter):', adapterErr.message);
  }
}
app.set('io', io);

const PORT = process.env.PORT || 5000;

// Security Middleware
const { attachRequestContext } = require('./middleware/requestContext');
const { threatMonitorMiddleware } = require('./middleware/threatMonitor');
app.use(helmet()); // Secure HTTP headers
app.use(cors(corsOptions));
app.use(express.json({
  limit: '100kb',
  verify: (req, res, buf) => {
    req.rawBody = buf.toString();
  }
}));
app.use(attachRequestContext);

// In production, never leak raw internal/Prisma error.message strings in 5xx responses
app.use((req, res, next) => {
  if (process.env.NODE_ENV !== 'production') return next();
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && body && typeof body === 'object') {
      const sanitized = { ...body };
      if (typeof sanitized.error === 'string') sanitized.error = 'An unexpected server error occurred.';
      if (typeof sanitized.message === 'string') sanitized.message = 'An unexpected server error occurred.';
      delete sanitized.stack;
      return origJson(sanitized);
    }
    return origJson(body);
  };
  next();
});

const { verifyToken: verifyJwtToken, requireRole: requireAdminRole, invalidateUserAuthCache } = require('./middleware/auth');
const { withLock } = require('./utils/cronLock');

if (process.env.NODE_ENV === 'production' && !(process.env.MASTER_ADMIN_EMAIL || '').trim()) {
  throw new Error('FATAL SECURITY ERROR: MASTER_ADMIN_EMAIL environment variable is required in production.');
}


// Global Rate Limiting (Redis-backed, raised default to 2000/15m for CGNAT safety; sensitive routes have stricter per-user/email limiters)
const globalLimiter = createRedisLimiter({
  prefix: 'rl:global:',
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.GLOBAL_RATE_LIMIT_MAX || 2000),
  message: { error: 'Too many requests from this IP, please try again later.' },
  skip: (req) => req.path === '/health' || req.path === '/calls/exotel-callback',
});
app.use('/api', globalLimiter);
app.use('/api', threatMonitorMiddleware);

// Database Connection is handled automatically by PrismaClient
console.log('Using Prisma ORM for PostgreSQL');

// --- Redis-Authoritative Call State Store + Local Timer/Socket Cache ---
const callStateStore = require('./utils/callStateStore');
app.set('callStateStore', callStateStore);

// Local cache for process-local setTimeout handles (ringingTimer, disconnectTimer) & fast fallback
const activeCalls = new Map();
const localCallTimers = new Map(); // callId -> { ringingTimer, disconnectTimer }
app.set('activeCalls', activeCalls);
app.set('localCallTimers', localCallTimers);

function clearLocalCallTimers(callId) {
  if (!callId) return;
  const t = localCallTimers.get(callId);
  if (t) {
    if (t.ringingTimer) clearTimeout(t.ringingTimer);
    if (t.disconnectTimer) clearTimeout(t.disconnectTimer);
    localCallTimers.delete(callId);
  }
}
app.set('clearLocalCallTimers', clearLocalCallTimers);

// Short-lived call-initiation cache (5s) so call-ringing -> call-owner skips duplicate sequential DB queries
const callTagCache = new Map();
async function resolveCallTagAndBlock({ tagId, userToCall, scannerId }) {
  const key = `${tagId || ''}:${userToCall || ''}`;
  const cached = callTagCache.get(key);
  if (cached && cached.expiresAt > Date.now() && (!scannerId || cached.checkedScanners.has(scannerId))) {
    return { tag: cached.tag, isBlocked: cached.checkedScanners.get(scannerId) || false };
  }

  let tag = cached && cached.expiresAt > Date.now() ? cached.tag : null;

  // 1. Fast Redis cache lookup
  if (!tag && redis && redis.status === 'ready') {
    try {
      const redisCached = await redis.get(`tag:meta:v2:${key}`);
      if (redisCached) {
        const parsed = JSON.parse(redisCached);
        if (parsed && typeof parsed.owner?.isPremium === 'boolean') {
          tag = parsed;
        }
      }
    } catch {}
  }

  const tagInclude = {
    owner: {
      select: {
        id: true,
        allowAudioCalls: true,
        isPremium: true,
        premiumExpiresAt: true,
        isBlocked: true
      }
    }
  };
  if (!tag) {
    if (tagId) {
      tag = await prisma.tag.findUnique({ where: { id: tagId }, include: tagInclude });
      if (!tag) tag = await prisma.tag.findUnique({ where: { tagId: tagId }, include: tagInclude });
    }
    if (!tag && userToCall) {
      tag = await prisma.tag.findFirst({ where: { ownerId: userToCall }, include: tagInclude });
    }
    // Cache to Redis with short 10s TTL if found
    if (tag && redis && redis.status === 'ready') {
      try {
        await redis.setex(`tag:meta:v2:${key}`, 10, JSON.stringify(tag));
      } catch {}
    }
  }
  if (!tag) return { tag: null, isBlocked: false };

  let isBlocked = false;
  if (scannerId) {
    const blockKey = `block:${tag.ownerId}:${scannerId}`;
    if (redis && redis.status === 'ready') {
      try {
        const cachedBlock = await redis.get(blockKey);
        if (cachedBlock !== null) {
          isBlocked = cachedBlock === '1';
        }
      } catch {}
    }
    if (!isBlocked) {
      const blocked = await prisma.blockedScanner.findUnique({
        where: { ownerId_scannerId: { ownerId: tag.ownerId, scannerId } }
      });
      isBlocked = Boolean(blocked);
      if (redis && redis.status === 'ready') {
        try {
          await redis.setex(blockKey, 60, isBlocked ? '1' : '0');
        } catch {}
      }
    }
  }

  const entry = cached && cached.expiresAt > Date.now()
    ? cached
    : { tag, checkedScanners: new Map(), expiresAt: Date.now() + 5000 };
  if (scannerId) entry.checkedScanners.set(scannerId, isBlocked);
  callTagCache.set(key, entry);
  return { tag, isBlocked };
}

function findCallSession({ callId, socketId, userId } = {}) {
  if (callId) {
    for (const session of activeCalls.values()) {
      if (session.callId === callId) return session;
    }
  }
  if (socketId && activeCalls.has(socketId)) {
    return activeCalls.get(socketId);
  }
  for (const session of activeCalls.values()) {
    if (socketId && (session.callerSocketId === socketId || session.recipientSocketId === socketId)) {
      return session;
    }
    if (userId && session.ownerId && session.ownerId.toString() === userId.toString()) {
      return session;
    }
  }
  return null;
}
app.set('findCallSession', findCallSession);
app.set('redis', redis);

async function syncCallToRedis(session, ttlSeconds = 120) {
  if (!session || !redis || redis.status !== 'ready') return;
  try {
    const payload = JSON.stringify({
      callId: session.callId,
      callerToken: session.callerToken,
      callerSocketId: session.callerSocketId,
      recipientSocketId: session.recipientSocketId,
      scannerId: session.scannerId,
      tagId: session.tagId,
      ownerId: session.ownerId,
      tagName: session.tagName,
      status: session.status,
      startedAt: session.startedAt,
      signalData: session.signalData,
      answerSignal: session.answerSignal,
      callerCandidates: session.callerCandidates,
      recipientCandidates: session.recipientCandidates
    });
    await redis.setex(`call:active:${session.callId}`, ttlSeconds, payload);
    if (session.tagId) {
      await redis.setex(`call:tag:${session.tagId}`, ttlSeconds, session.callId);
    }
    if (session.ownerId) {
      await redis.setex(`call:user:${session.ownerId}`, ttlSeconds, session.callId);
    }
  } catch (err) {
    console.warn('[Redis] syncCallToRedis error:', err.message);
  }
}
app.set('syncCallToRedis', syncCallToRedis);

async function removeCallFromRedis(sessionOrCallId, tagId, ownerId) {
  if (!redis || redis.status !== 'ready') return;
  try {
    const callId = typeof sessionOrCallId === 'string' ? sessionOrCallId : sessionOrCallId?.callId;
    const actualTagId = tagId || (typeof sessionOrCallId === 'object' ? sessionOrCallId?.tagId : null);
    const actualOwnerId = ownerId || (typeof sessionOrCallId === 'object' ? sessionOrCallId?.ownerId : null);
    if (callId) {
      await redis.del(`call:active:${callId}`);
    }
    if (actualTagId) {
      const mappedCallId = await redis.get(`call:tag:${actualTagId}`);
      if (mappedCallId === callId) {
        await redis.del(`call:tag:${actualTagId}`);
      }
    }
    if (actualOwnerId) {
      const userMappedCallId = await redis.get(`call:user:${actualOwnerId}`);
      if (userMappedCallId === callId) {
        await redis.del(`call:user:${actualOwnerId}`);
      }
    }
  } catch (err) {
    console.warn('[Redis] removeCallFromRedis error:', err.message);
  }
}
app.set('removeCallFromRedis', removeCallFromRedis);

function appendUniqueCandidate(list, candidate) {
  if (!Array.isArray(list) || !candidate) return;
  const key = typeof candidate === 'string' ? candidate : (candidate.candidate || JSON.stringify(candidate));
  if (!key) return;
  const exists = list.some((item) => {
    const itemKey = typeof item === 'string' ? item : (item?.candidate || JSON.stringify(item));
    return itemKey === key;
  });
  if (!exists && list.length < 100) {
    list.push(candidate);
  }
}
app.set('appendUniqueCandidate', appendUniqueCandidate);

async function deliverPendingCallsToOwner(targetSocket, ownerIdStr) {
  const authoritative = await callStateStore.findCall({ userId: ownerIdStr });
  const ownerCalls = [];
  if (authoritative && !authoritative.logged && (authoritative.status === 'ringing' || authoritative.status === 'answered')) {
    if (authoritative.status === 'ringing' && authoritative.expiresAt && Date.now() > authoritative.expiresAt) {
      await callStateStore.transitionCall(authoritative.callId, 'missed', { endedReason: 'timeout', logged: true });
    } else {
      ownerCalls.push(authoritative);
    }
  }
  for (const c of ownerCalls) {
    const timers = localCallTimers.get(c.callId);
    if (timers?.disconnectTimer) {
      clearTimeout(timers.disconnectTimer);
      timers.disconnectTimer = null;
      debugLog(`Cleared disconnectTimer for call ${c.callId} due to owner reconnection`);
    }
    if (c.status === 'ringing' || (c.status === 'answered' && !c.answerSignal)) {
      console.log(`[VoIP Server] Delivering active call ${c.callId} (${c.status}) + ${c.callerCandidates?.length || 0} buffered candidates to owner socket: ${targetSocket.id}`);
      targetSocket.emit('incoming-call', {
        callId: c.callId,
        signal: c.signalData,
        callerId: c.callerSocketId,
        scannerId: c.scannerId,
        tagId: c.tagId,
        tagName: c.tagName,
        callerCandidates: c.callerCandidates || []
      });
      if (Array.isArray(c.callerCandidates)) {
        for (const cand of c.callerCandidates) {
          targetSocket.emit('ice-candidate', { callId: c.callId, candidate: cand, from: c.callerSocketId });
        }
      }
    }
  }
}

// Scoped Socket.IO delivery for private conversation events (never broadcasts globally via io.emit)
function emitConversationMessage(conv, ownerId, msg, extraScannerSocketId = null) {
  if (!conv || !ownerId) return;
  const ownerStr = String(ownerId);
  const convRoom = `conv-room-${conv.id}`;
  const scannerRoom = `scanner-room-${conv.tagId}-${conv.scannerId}`;
  io.to(convRoom)
    .to(ownerStr)
    .to(`user-room-${ownerStr}`)
    .to('admin-room')
    .emit(`conversation-${conv.id}`, msg);
  io.to(ownerStr)
    .to(`user-room-${ownerStr}`)
    .emit(`user-${ownerStr}-new-message`, msg);
  const scannerTarget = extraScannerSocketId
    ? io.to(scannerRoom).to(extraScannerSocketId)
    : io.to(scannerRoom);
  scannerTarget.emit(`scanner-${conv.scannerId}-new-message`, msg);
}
app.set('emitConversationMessage', emitConversationMessage);

const { blockScannerForOwner, unblockScannerForOwner } = require('./utils/blockScannerHelper');
async function invalidateCallBlockCache(ownerId, scannerId = null) {
  const ownerStr = ownerId ? String(ownerId) : '';
  const scannerStr = scannerId ? String(scannerId) : null;
  for (const [cacheKey, entry] of [...callTagCache.entries()]) {
    if (!ownerStr || String(entry?.tag?.ownerId || '') === ownerStr) {
      if (scannerStr && entry?.checkedScanners) {
        entry.checkedScanners.delete(scannerStr);
      } else {
        callTagCache.delete(cacheKey);
      }
    }
  }
  if (redis && redis.status === 'ready') {
    try {
      if (ownerStr && scannerStr) {
        await redis.del(`block:${ownerStr}:${scannerStr}`);
      } else if (ownerStr) {
        const ownerTags = await prisma.tag.findMany({ where: { ownerId: ownerStr }, select: { id: true, tagId: true } });
        const keys = [`tag:meta:v2::${ownerStr}`];
        for (const t of ownerTags) {
          if (t.id) keys.push(`tag:meta:v2:${t.id}:`, `tag:meta:v2:${t.id}:${ownerStr}`);
          if (t.tagId) keys.push(`tag:meta:v2:${t.tagId}:`, `tag:meta:v2:${t.tagId}:${ownerStr}`);
        }
        if (keys.length > 0) await redis.del(...keys);
      }
    } catch {}
  }
}
app.set('invalidateCallBlockCache', invalidateCallBlockCache);
app.set('blockScannerForOwner', (ownerId, scannerId) =>
  blockScannerForOwner({ prisma, io, activeCalls, removeCallFromRedis, redis, invalidateBlockCache: invalidateCallBlockCache, ownerId, scannerId })
);
app.set('unblockScannerForOwner', (ownerId, scannerId) =>
  unblockScannerForOwner({ prisma, redis, invalidateBlockCache: invalidateCallBlockCache, ownerId, scannerId })
);

// Per-socket and per-tag call rate limiting to prevent VoIP ringing/push abuse
const callRingingCooldown = new Map(); // `${socket.id}:${tagKey}` -> timestamp
const callOwnerSocketTimestamps = new Map(); // socket.id -> number[]
const callOwnerTagTimestamps = new Map(); // tagId -> number[]

function pruneTimestamps(list, windowMs, now) {
  return list.filter((ts) => now - ts < windowMs);
}

function checkCallRateLimit(socketId, tagKey, eventType) {
  const now = Date.now();
  if (eventType === 'call-ringing') {
    const key = `${socketId}:${tagKey || 'unknown'}`;
    const last = callRingingCooldown.get(key) || 0;
    if (now - last < 1500) {
      return { allowed: false, reason: 'Please wait a moment before ringing again.' };
    }
    callRingingCooldown.set(key, now);
    // Keep map bounded
    if (callRingingCooldown.size > 5000) {
      for (const [k, ts] of callRingingCooldown.entries()) {
        if (now - ts > 60000) callRingingCooldown.delete(k);
      }
    }
    return { allowed: true };
  }

  // call-owner: max 8 calls/minute per socket, max 15 calls/5 minutes per tag
  const sockList = pruneTimestamps(callOwnerSocketTimestamps.get(socketId) || [], 60000, now);
  if (sockList.length >= 8) {
    callOwnerSocketTimestamps.set(socketId, sockList);
    return { allowed: false, reason: 'Too many call attempts. Please wait a minute and try again.' };
  }
  if (tagKey) {
    const tagList = pruneTimestamps(callOwnerTagTimestamps.get(tagKey) || [], 5 * 60000, now);
    if (tagList.length >= 15) {
      callOwnerTagTimestamps.set(tagKey, tagList);
      return { allowed: false, reason: 'This tag is receiving too many call attempts. Please try again shortly.' };
    }
    tagList.push(now);
    callOwnerTagTimestamps.set(tagKey, tagList);
  }
  sockList.push(now);
  callOwnerSocketTimestamps.set(socketId, sockList);
  return { allowed: true };
}

async function recordCallEvent({ tagId, ownerId, scannerId, status, duration = 0, callerSocketId = null }) {
  try {
    let tag = null;
    if (tagId) {
      tag = await prisma.tag.findUnique({ where: { id: tagId } });
      if (!tag) tag = await prisma.tag.findUnique({ where: { tagId: tagId } });
    }
    if (!tag && ownerId) {
      tag = await prisma.tag.findFirst({ where: { ownerId } });
    }
    if (!tag) {
      console.log(`Cannot record call event: Tag not found for tagId=${tagId}, ownerId=${ownerId}`);
      return null;
    }

    const finalScannerId = scannerId || 'anonymous';

    // 1. Find or create conversation for this scanner and tag
    let conv = await prisma.conversation.findFirst({
      where: { tagId: tag.id, scannerId: finalScannerId }
    });
    if (!conv) {
      conv = await prisma.conversation.create({
        data: { tagId: tag.id, scannerId: finalScannerId }
      });
    }

    // 2. Create call log in DB
    const callLog = await prisma.callLog.create({
      data: {
        tagId: tag.id,
        status: status || 'completed',
        duration: duration || 0,
        callerId: finalScannerId
      }
    });

    // 3. Create call_event message in chat with tag and conversation included
    const msg = await prisma.message.create({
      data: {
        tagId: tag.id,
        content: JSON.stringify({ type: status, duration: duration || 0 }),
        senderInfo: 'Anonymous Scanner',
        senderRole: 'scanner',
        mediaType: 'call_event',
        conversationId: conv.id
      },
      include: { tag: true, conversation: true }
    });

    // 4. Scoped real-time delivery (only authorized owner, verified scanner, and admin rooms)
    emitConversationMessage(conv, tag.ownerId, msg, callerSocketId);

    console.log(`Recorded call event [${status}, ${duration}s] for tag ${tag.name} (conv: ${conv.id})`);
    return { callLog, msg, conv };
  } catch (err) {
    console.error('Error recording call event:', err);
    return null;
  }
}
app.set('recordCallEvent', recordCallEvent);

// --- Socket.io WebRTC Signaling ---
io.on('connection', (socket) => {
  debugLog('Client connected:', socket.id);

  const jwt = require('jsonwebtoken');
  const { JWT_SECRET, isValidAccessTokenPayload, getCachedUserAuth } = require('./middleware/auth');

  // Car owner securely joins a private room with their userId and valid signed access JWT
  socket.on('join-owner-room', async (payload) => {
    try {
      const userId = typeof payload === 'object' && payload ? payload.userId : null;
      const token = typeof payload === 'object' && payload ? payload.token : null;

      if (!userId || !token || typeof token !== 'string') {
        debugLog('Unauthenticated attempt to join owner room rejected.');
        return;
      }

      const decoded = jwt.verify(token, JWT_SECRET);
      if (!isValidAccessTokenPayload(decoded) || decoded.id.toString() !== userId.toString()) {
        debugLog(`Unauthorized room join attempt for ${userId}`);
        return;
      }

      const userIdStr = decoded.id.toString();
      const dbUser = await getCachedUserAuth(userIdStr);
      const tokenVer = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0;
      const dbVer = typeof dbUser?.tokenVersion === 'number' ? dbUser.tokenVersion : 0;
      if (!dbUser || (dbUser.isBlocked && dbUser.role !== 'MASTER_ADMIN') || tokenVer !== dbVer) {
        debugLog(`Blocked, revoked, or missing user rejected for join-owner-room: ${userIdStr}`);
        return;
      }

      socket.userId = userIdStr;
      socket.userRole = dbUser.role;
      socket.join(userIdStr);
      socket.join(`user-room-${userIdStr}`);
      if (['MASTER_ADMIN', 'ADMIN', 'MODERATOR'].includes(dbUser.role)) {
        socket.join('admin-room');
      }
      if (dbUser.role === 'MASTER_ADMIN') {
        socket.join('master-admin-room');
      }
      debugLog(`User ${userIdStr} securely joined their rooms for incoming calls and updates (socket: ${socket.id}).`);

      // Resume any active calls if owner was temporarily reconnecting or woke up
      deliverPendingCallsToOwner(socket, userIdStr);
    } catch (e) {
      debugLog('Token verification failed for join-owner-room:', e.message);
    }
  });

  // Authenticated admin portal room join (strictly verifies full access token & DB role)
  socket.on('join-admin-room', async (payload) => {
    try {
      const token = typeof payload === 'object' && payload ? payload.token : null;
      if (!token || typeof token !== 'string') return;
      const decoded = jwt.verify(token, JWT_SECRET);
      if (!isValidAccessTokenPayload(decoded)) return;

      const dbUser = await getCachedUserAuth(String(decoded.id));
      const tokenVer = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0;
      const dbVer = typeof dbUser?.tokenVersion === 'number' ? dbUser.tokenVersion : 0;
      if (!dbUser || (dbUser.isBlocked && dbUser.role !== 'MASTER_ADMIN') || tokenVer !== dbVer) return;
      if (!['MASTER_ADMIN', 'ADMIN', 'MODERATOR'].includes(dbUser.role)) {
        const { recordSecurityIncident } = require('./services/securityAuditService');
        setImmediate(() => {
          recordSecurityIncident({
            userId: String(dbUser.id),
            threatCategory: 'ACCESS_CONTROL',
            reason: `Unauthorized Socket.IO join-admin-room attempt by role ${dbUser.role}.`,
            baseScore: 65,
            affectedEndpoint: 'SOCKET join-admin-room',
            targetedProtectedResource: true,
            accessDenied: true,
            io,
          }).catch(() => {});
        });
        return;
      }

      socket.userId = String(dbUser.id);
      socket.userRole = dbUser.role;
      socket.join(String(dbUser.id));
      socket.join(`user-room-${dbUser.id}`);
      socket.join('admin-room');
      if (dbUser.role === 'MASTER_ADMIN') {
        socket.join('master-admin-room');
      }
    } catch (e) {
      debugLog('Token verification failed for join-admin-room:', e.message);
    }
  });

  // Verified conversation room join for owners, admins, and scanners with a signed scannerToken
  socket.on('join-conversation', async (payload) => {
    try {
      if (!payload || typeof payload !== 'object') return;
      const { conversationId, scannerToken, tagId, scannerId } = payload;

      if (conversationId) {
        const conv = await prisma.conversation.findUnique({
          where: { id: String(conversationId) },
          include: { tag: { select: { id: true, ownerId: true } } }
        });
        if (!conv || !conv.tag) return;

        const isAuthorizedOwner = Boolean(socket.userId && String(socket.userId) === String(conv.tag.ownerId));
        const isAuthorizedAdmin = ['MASTER_ADMIN', 'ADMIN', 'MODERATOR'].includes(socket.userRole);
        if (isAuthorizedOwner || isAuthorizedAdmin) {
          socket.join(`conv-room-${conv.id}`);
          return;
        }

        if (scannerToken && typeof scannerToken === 'string') {
          const decoded = jwt.verify(scannerToken.trim(), JWT_SECRET);
          if (
            decoded?.type === 'scanner_session' &&
            String(decoded.tagId) === String(conv.tagId) &&
            String(decoded.scannerId) === String(conv.scannerId)
          ) {
            // Immediately deny room join if this scanner has been blocked by the tag owner
            const isBlocked = await prisma.blockedScanner.findUnique({
              where: { ownerId_scannerId: { ownerId: conv.tag.ownerId, scannerId: conv.scannerId } }
            });
            if (isBlocked) {
              socket.emit('scanner-blocked', { tagId: conv.tagId, scannerId: conv.scannerId });
              return;
            }
            socket.join(`conv-room-${conv.id}`);
            socket.join(`scanner-room-${conv.tagId}-${conv.scannerId}`);
          }
        }
        return;
      }

      if (scannerToken && typeof scannerToken === 'string' && tagId && scannerId) {
        const decoded = jwt.verify(scannerToken.trim(), JWT_SECRET);
        if (
          decoded?.type === 'scanner_session' &&
          String(decoded.tagId) === String(tagId) &&
          String(decoded.scannerId) === String(scannerId)
        ) {
          const tag = await prisma.tag.findUnique({
            where: { id: String(decoded.tagId) },
            select: { id: true, ownerId: true }
          });
          if (!tag) return;
          const isBlocked = await prisma.blockedScanner.findUnique({
            where: { ownerId_scannerId: { ownerId: tag.ownerId, scannerId: String(decoded.scannerId) } }
          });
          if (isBlocked) {
            socket.emit('scanner-blocked', { tagId: tag.id, scannerId: String(decoded.scannerId) });
            return;
          }
          socket.join(`scanner-room-${decoded.tagId}-${decoded.scannerId}`);
        }
      }
    } catch (e) {
      // Reject invalid/expired scanner tokens silently
    }
  });

  socket.on('leave-owner-room', (payload) => {
    const uStr = (socket.userId || payload?.userId || '').toString();
    if (!uStr) return;
    socket.leave(uStr);
    socket.leave(`user-room-${uStr}`);
    socket.leave('admin-room');
    socket.userId = null;
    socket.userRole = null;
  });

  // Dual registration fallback: Mobile app can also send push token via authenticated socket ONLY
  socket.on('register-push-token', async (data) => {
    try {
      // Strictly require an authenticated socket (set after JWT verification in join-owner-room)
      const uId = socket.userId;
      if (!uId) {
        console.warn(`[Security] Rejected unauthenticated register-push-token attempt from socket ${socket.id}`);
        return;
      }
      const pushToken = typeof data?.pushToken === 'string' ? data.pushToken.trim() : '';
      if (pushToken) {
        const isExpo = Boolean(pushToken.includes('PushToken'));
        await prisma.pushSubscription.upsert({
          where: { endpoint: pushToken },
          update: { userId: uId, p256dh: isExpo ? 'expo' : '', auth: isExpo ? 'expo' : '' },
          create: { userId: uId, endpoint: pushToken, p256dh: isExpo ? 'expo' : '', auth: isExpo ? 'expo' : '' }
        });
        debugLog(`[Push Service] Push token registered via authenticated socket for user ${uId}`);
      }
    } catch (err) {
      console.warn('[Push Service] Socket push token registration error:', err.message);
    }
  });

  // Pre-call ringing alert for instant recipient wake-up (eliminates ICE gathering delay)
  socket.on('call-ringing', async (data) => {
    try {
      const rateCheck = checkCallRateLimit(socket.id, String(data?.tagId || data?.userToCall || ''), 'call-ringing');
      if (!rateCheck.allowed) {
        return io.to(socket.id).emit('call-rejected', { reason: rateCheck.reason });
      }
      const callerScannerId = data.scannerId || data.callerId || "anonymous";
      const { tag, isBlocked } = await resolveCallTagAndBlock({
        tagId: data.tagId,
        userToCall: data.userToCall,
        scannerId: callerScannerId
      });
      if (!tag) return;

      // Reject if tag is inactive/paused/dnd/deleted or owner is blocked
      if (tag.status === 'paused' || tag.status === 'dnd' || tag.status === 'deleted' || tag.isActive === false || tag.owner?.isBlocked) {
        return io.to(data.callerId || socket.id).emit('call-rejected', { reason: 'Owner is currently unavailable.' });
      }
      const isRingingOwnerPremium = !!(tag.owner?.isPremium && (!tag.owner.premiumExpiresAt || new Date(tag.owner.premiumExpiresAt) >= new Date()));
      if (!isRingingOwnerPremium) {
        return io.to(data.callerId || socket.id).emit('call-rejected', { reason: 'Calling is unavailable on this tag.' });
      }
      // Reject early if owner disabled audio calls in privacy settings
      if (tag.owner && tag.owner.allowAudioCalls === false) {
        console.log(`call-ringing rejected: Owner ${tag.ownerId} disabled audio calls in privacy settings.`);
        return io.to(data.callerId || socket.id).emit('call-rejected', { reason: 'Calling is currently disabled by the owner.' });
      }
      if (isBlocked) return;

      const ownerIdStr = tag.ownerId.toString();
      io.to(ownerIdStr).to(`user-room-${ownerIdStr}`).emit('incoming-call-alert', {
        callerId: socket.id,
        scannerId: callerScannerId,
        tagId: tag.id,
        tagName: tag.name
      });
    } catch (e) {
      console.error('call-ringing error:', e);
    }
  });

  // Scanner initiates a call
  socket.on('call-owner', async (data) => {
    try {
      const callerScannerId = data.scannerId || data.callerId || "anonymous";
      const { tag, isBlocked } = await resolveCallTagAndBlock({
        tagId: data.tagId,
        userToCall: data.userToCall,
        scannerId: callerScannerId
      });
      if (!tag) {
          console.log(`Call failed: Tag not found for tagId: ${data.tagId}`);
          return io.to(data.callerId || socket.id).emit('owner-offline');
      }

      const callRate = checkCallRateLimit(socket.id, String(tag.id), 'call-owner');
      if (!callRate.allowed) {
          return io.to(socket.id).emit('call-rejected', { reason: callRate.reason });
      }

      // Reject if tag is paused/dnd/deleted/inactive or owner is blocked
      if (tag.status === 'paused' || tag.status === 'dnd' || tag.status === 'deleted' || tag.isActive === false || tag.owner?.isBlocked) {
          return io.to(data.callerId || socket.id).emit('call-rejected', { reason: 'Owner is currently unavailable.' });
      }
      const isOwnerPremium = !!(tag.owner?.isPremium && (!tag.owner.premiumExpiresAt || new Date(tag.owner.premiumExpiresAt) >= new Date()));
      if (!isOwnerPremium) {
          return io.to(data.callerId || socket.id).emit('call-rejected', { reason: 'Calling is unavailable on this tag.' });
      }
      // Reject early if owner disabled audio calls in privacy settings
      if (tag.owner && tag.owner.allowAudioCalls === false) {
          console.log(`call-owner rejected: Owner ${tag.ownerId} disabled audio calls in privacy settings.`);
          return io.to(data.callerId || socket.id).emit('call-rejected', { reason: 'Calling is currently disabled by the owner.' });
      }

      if (isBlocked) {
          console.log(`Call blocked from ${callerScannerId} to owner ${tag.ownerId}`);
          return io.to(data.callerId || socket.id).emit('owner-offline');
      }

      // Prevent concurrent call collisions on the same vehicle tag (Redis-authoritative)
      const tagIsBusy = await callStateStore.isTagBusy(tag.id, socket.id);
      if (tagIsBusy) {
          console.log(`Tag ${tag.id} is already in an active call`);
          return io.to(data.callerId || socket.id).emit('call-rejected', {
              reason: 'Vehicle owner is currently on another call. Please try again shortly.'
          });
      }

      debugLog(`Routing call for tag ${tag.id} (${tag.name}) to owner ${tag.ownerId}`);
      const ownerIdStr = tag.ownerId.toString();
      const directRoom = io.sockets.adapter.rooms.get(ownerIdStr);
      const userRoom = io.sockets.adapter.rooms.get(`user-room-${ownerIdStr}`);

      if ((!directRoom || directRoom.size === 0) && (!userRoom || userRoom.size === 0)) {
        for (const [, s] of io.of("/").sockets) {
          if (s.userId && s.userId.toString() === ownerIdStr) {
            s.join(ownerIdStr);
            s.join(`user-room-${ownerIdStr}`);
            break;
          }
        }
      }

      // Clean up previous call session from this socket if any
      if (activeCalls.has(socket.id)) {
        const prev = activeCalls.get(socket.id);
        clearLocalCallTimers(prev.callId);
        activeCalls.delete(socket.id);
        await callStateStore.removeCall(prev);
      }

      // 1. Create authoritative call session in Redis (UUID v4 callId for iOS CallKit + opaque string compat)
      const session = await callStateStore.createCall({
        callerSocketId: socket.id,
        scannerId: callerScannerId,
        tagId: tag.id,
        ownerId: tag.ownerId,
        tagName: tag.name,
        signalData: data.signalData,
        ringTimeoutMs: 45000
      });
      const { callId, callerToken } = session;
      activeCalls.set(socket.id, session);

      // 2. Immediately fire push notification + socket emit in parallel before any optional DB reads
      try {
        const { sendUserPushNotification } = require('./utils/pushHelper');
        const pushData = {
          type: 'CALL',
          callId,
          tagName: tag.name,
          sessionRef: session.sessionRef,
          expiresAt: session.expiresAt
        };

        sendUserPushNotification(tag.ownerId, {
          title: 'Incoming Vehicle Call',
          body: `Someone scanned "${tag.name}" and is calling you.`,
          data: pushData,
          channelId: 'incoming_calls_v6',
          priority: 'high',
          categoryId: 'call_actions',
          ttl: 45
        }).catch(err => console.error('[Push Service] Call push notification error:', err));
      } catch (pushErr) {
        console.error('[Push Service] Push dispatch error:', pushErr);
      }

      io.to(ownerIdStr).to(`user-room-${ownerIdStr}`).emit('incoming-call', {
        callId,
        sessionRef: session.sessionRef,
        expiresAt: session.expiresAt,
        signal: data.signalData,
        callerId: socket.id,
        scannerId: callerScannerId,
        tagId: tag.id,
        tagName: tag.name,
        callerCandidates: session.callerCandidates
      });

      // 3. Confirm ringing to the caller with per-call callerToken
      let initialScannerToken = null;
      try {
        if (callerScannerId && callerScannerId !== 'anonymous') {
          const existingConv = await prisma.conversation.findFirst({
            where: { tagId: tag.id, scannerId: callerScannerId },
            select: { id: true }
          });
          if (!existingConv) {
            initialScannerToken = jwt.sign(
              { type: 'scanner_session', tagId: String(tag.id), scannerId: String(callerScannerId) },
              JWT_SECRET,
              { expiresIn: '7d' }
            );
          }
        }
      } catch {}
      io.to(socket.id).emit('ringing', {
        callId,
        callerToken,
        sessionRef: session.sessionRef,
        expiresAt: session.expiresAt,
        ...(initialScannerToken ? { scannerToken: initialScannerToken } : {})
      });

      // 5. Create in-app system notification in database
      prisma.notification.create({
        data: {
          userId: tag.ownerId,
          title: 'Incoming Call for Vehicle',
          message: `Someone scanned your tag "${tag.name}" and is calling you.`,
          type: 'call'
        }
      }).catch(() => {});

      // 6. Guaranteed ringing timeout watchdog (45s) — idempotent via callStateStore
      const ringingTimer = setTimeout(async () => {
        clearLocalCallTimers(callId);
        const res = await callStateStore.transitionCall(callId, 'missed', { endedReason: 'timeout', logged: true });
        if (res.transitioned && res.session) {
          const cur = res.session;
          await recordCallEvent({
            tagId: cur.tagId,
            ownerId: cur.ownerId,
            scannerId: cur.scannerId,
            status: 'missed',
            duration: 0,
            callerSocketId: cur.callerSocketId
          });
          if (cur.callerSocketId) io.to(cur.callerSocketId).emit('owner-offline');
          const oStr = cur.ownerId.toString();
          io.to(oStr).to(`user-room-${oStr}`).emit('call-ended', { callId: cur.callId });
          try {
            const { sendUserPushNotification } = require('./utils/pushHelper');
            sendUserPushNotification(cur.ownerId, {
              title: 'Missed Vehicle Call',
              body: `Missed call on "${cur.tagName}"`,
              data: {
                type: 'MISSED_CALL',
                callId: cur.callId,
                tagName: cur.tagName,
                sessionRef: cur.sessionRef
              },
              channelId: 'messages',
              priority: 'high',
              ttl: 300
            }).catch(() => {});
          } catch {}
          if (cur.callerSocketId) activeCalls.delete(cur.callerSocketId);
        }
      }, 45000);
      localCallTimers.set(callId, { ringingTimer, disconnectTimer: null });
    } catch (e) {
      console.error('Call routing error', e);
    }
  });

  // Authorization helpers for Socket.IO call signaling
  const isOwnerForSession = (session) =>
    Boolean(session && socket.userId && String(socket.userId) === String(session.ownerId));

  const isCallerForSession = (session, data) => {
    if (!session) return false;
    if (session.callerSocketId === socket.id) return true;
    if (activeCalls.get(socket.id)?.callId === session.callId) return true;
    if (data?.callerToken && session.callerToken) {
      const a = Buffer.from(String(data.callerToken), 'utf8');
      const b = Buffer.from(String(session.callerToken), 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    }
    return false;
  };

  // Owner answers the call (pre-signaling alert for caller) — Redis-authoritative & idempotent
  socket.on('call-answered', async (data) => {
    const session = await callStateStore.findCall({ callId: data?.callId, socketId: data?.callerId, userId: socket.userId });
    if (!session || !isOwnerForSession(session)) {
      console.warn(`[Security] Rejected unauthorized call-answered from socket ${socket.id}`);
      return;
    }
    const res = await callStateStore.transitionCall(session.callId, 'answered', { recipientSocketId: socket.id });
    if (!res.ok) {
      socket.emit('call-ended', { callId: session.callId, reason: res.reason });
      return;
    }
    clearLocalCallTimers(session.callId);
    const updated = res.session;
    if (updated.callerSocketId && activeCalls.has(updated.callerSocketId)) {
      activeCalls.set(updated.callerSocketId, updated);
    }
    debugLog(`[VoIP Server] Recipient answered call, notifying caller: ${updated.callerSocketId}`);
    if (updated.callerSocketId) {
      io.to(updated.callerSocketId).emit('recipient-answered', {
        callerId: updated.callerSocketId,
        callId: updated.callId,
        recipientSocketId: socket.id
      });
    }
  });

  // Re-bind caller/recipient socket ID on reconnect and replay missed signaling state (authenticated)
  socket.on('rejoin-call', async (data) => {
    const session = await callStateStore.findCall({ callId: data?.callId });
    if (!session || callStateStore.TERMINAL_STATES.has(session.status)) return;
    if (data?.role === 'caller') {
      if (!isCallerForSession(session, data)) {
        console.warn(`[Security] Rejected unauthorized caller rejoin-call for ${data?.callId} from socket ${socket.id}`);
        return;
      }
      const oldCallerId = session.callerSocketId;
      if (oldCallerId && oldCallerId !== socket.id) {
        activeCalls.delete(oldCallerId);
      }
      const updated = await callStateStore.updateCallSockets(session.callId, { callerSocketId: socket.id });
      if (updated) activeCalls.set(socket.id, updated);
      const timers = localCallTimers.get(session.callId);
      if (timers?.disconnectTimer) {
        clearTimeout(timers.disconnectTimer);
        timers.disconnectTimer = null;
      }
      if (updated?.answerSignal) {
        socket.emit('call-accepted', {
          callId: updated.callId,
          signalData: updated.answerSignal,
          recipientSocketId: updated.recipientSocketId,
          ownerId: updated.ownerId
        });
      }
      if (Array.isArray(updated?.recipientCandidates)) {
        for (const cand of updated.recipientCandidates) {
          socket.emit('ice-candidate', { callId: updated.callId, candidate: cand, from: updated.recipientSocketId });
        }
      }
    } else {
      if (!isOwnerForSession(session)) {
        console.warn(`[Security] Rejected unauthorized recipient rejoin-call for ${data?.callId} from socket ${socket.id}`);
        return;
      }
      const updated = await callStateStore.updateCallSockets(session.callId, { recipientSocketId: socket.id });
      if (Array.isArray(updated?.callerCandidates)) {
        for (const cand of updated.callerCandidates) {
          socket.emit('ice-candidate', { callId: updated.callId, candidate: cand, from: updated.callerSocketId });
        }
      }
    }
  });

  // Owner answers the call with WebRTC answer signal — Redis-authoritative & idempotent
  socket.on('answer-call', async (data) => {
    const session = await callStateStore.findCall({ callId: data?.callId, socketId: data?.callerId, userId: socket.userId });
    if (!session || !isOwnerForSession(session)) {
      console.warn(`[Security] Rejected unauthorized answer-call from socket ${socket.id}`);
      return;
    }
    const signalData = data?.signalData || data;
    const res = await callStateStore.transitionCall(session.callId, 'connected', {
      recipientSocketId: socket.id,
      answerSignal: signalData
    });
    if (!res.ok) {
      socket.emit('call-ended', { callId: session.callId, reason: res.reason });
      return;
    }
    clearLocalCallTimers(session.callId);
    const updated = res.session;
    if (updated.callerSocketId && activeCalls.has(updated.callerSocketId)) {
      activeCalls.set(updated.callerSocketId, updated);
    }
    debugLog(`[VoIP Server] Answer SDP received, bridging to caller: ${updated.callerSocketId}`);

    if (Array.isArray(updated.callerCandidates)) {
      for (const cand of updated.callerCandidates) {
        socket.emit('ice-candidate', { callId: updated.callId, candidate: cand, from: updated.callerSocketId });
      }
    }
    if (updated.callerSocketId) {
      io.to(updated.callerSocketId).emit('call-accepted', {
        callId: updated.callId,
        signalData: signalData,
        recipientSocketId: socket.id,
        ownerId: updated.ownerId
      });
    }
  });

  // Forward ICE-restart / track renegotiation offers from caller to active recipient
  socket.on('call-renegotiate', async (data) => {
    const session = await callStateStore.findCall({ callId: data?.callId, socketId: socket.id, userId: socket.userId });
    const signalData = data?.signalData || data?.signal;
    if (!session || !signalData || !isCallerForSession(session, data)) return;
    if (session.recipientSocketId) {
      io.to(session.recipientSocketId).emit('call-renegotiate', {
        callId: session.callId,
        callerId: session.callerSocketId || socket.id,
        signalData
      });
    } else if (session.ownerId) {
      const oStr = session.ownerId.toString();
      io.to(oStr).to(`user-room-${oStr}`).emit('call-renegotiate', {
        callId: session.callId,
        callerId: session.callerSocketId || socket.id,
        signalData
      });
    }
  });

  // Forward renegotiation answer back to caller
  socket.on('answer-renegotiate', async (data) => {
    const session = await callStateStore.findCall({ callId: data?.callId, socketId: data?.callerId, userId: socket.userId });
    const signalData = data?.signalData || data?.signal;
    if (!session || !signalData || !isOwnerForSession(session) || !session.callerSocketId) return;
    io.to(session.callerSocketId).emit('answer-renegotiate', {
      callId: session.callId,
      signalData,
      recipientSocketId: socket.id
    });
  });

  // Owner rejects the call (idempotent via callStateStore)
  socket.on('reject-call', async (data) => {
    const session = await callStateStore.findCall({ callId: data?.callId, socketId: data?.callerId, userId: socket.userId });
    if (!session || !isOwnerForSession(session)) {
      console.warn(`[Security] Rejected unauthorized reject-call from socket ${socket.id}`);
      return;
    }
    debugLog(`Call rejected for caller: ${session.callerSocketId}`);
    const res = await callStateStore.transitionCall(session.callId, 'declined', { endedReason: 'declined', logged: true });
    clearLocalCallTimers(session.callId);
    if (res.transitioned) {
      await recordCallEvent({
        tagId: session.tagId,
        ownerId: session.ownerId,
        scannerId: session.scannerId,
        status: 'rejected',
        duration: 0,
        callerSocketId: session.callerSocketId
      });
      if (session.callerSocketId) activeCalls.delete(session.callerSocketId);
    }
    if (session.callerSocketId) {
      io.to(session.callerSocketId).emit('call-rejected', { callId: session.callId });
    }
    if (session.ownerId) {
      const oStr = session.ownerId.toString();
      io.to(oStr).to(`user-room-${oStr}`).emit('call-ended', { callId: session.callId });
    }
  });

  // End/Cancel call (verified participant only, idempotent via callStateStore)
  const handleTerminateCall = async (data, explicitStatus) => {
    const session = await callStateStore.findCall({ callId: data?.callId, socketId: data?.callerId || socket.id, userId: socket.userId });
    if (!session) return;
    if (!isOwnerForSession(session) && !isCallerForSession(session, data)) {
      console.warn(`[Security] Rejected unauthorized call termination for ${session.callId} from socket ${socket.id}`);
      return;
    }

    const callId = session.callId;
    const endedPayload = { callId };
    const wasRinging = session.status === 'ringing';
    const nextState = explicitStatus === 'cancelled'
      ? 'cancelled'
      : (session.status === 'connected' ? 'ended' : 'cancelled');

    const res = await callStateStore.transitionCall(callId, nextState, {
      endedReason: explicitStatus || nextState,
      logged: true
    });
    clearLocalCallTimers(callId);

    if (res.transitioned) {
      let logStatus = explicitStatus || 'missed';
      let duration = 0;
      if (!explicitStatus && session.status === 'connected' && session.startedAt) {
        logStatus = 'completed';
        duration = Math.max(1, Math.floor((Date.now() - session.startedAt) / 1000));
      }
      await recordCallEvent({
        tagId: session.tagId,
        ownerId: session.ownerId,
        scannerId: session.scannerId,
        status: logStatus,
        duration,
        callerSocketId: session.callerSocketId
      });
      if (session.callerSocketId) activeCalls.delete(session.callerSocketId);
    }

    if (session.callerSocketId && session.callerSocketId !== socket.id) {
      io.to(session.callerSocketId).emit('call-ended', endedPayload);
    }
    if (session.recipientSocketId && session.recipientSocketId !== socket.id) {
      io.to(session.recipientSocketId).emit('call-ended', endedPayload);
    }
    if (session.ownerId) {
      const oStr = session.ownerId.toString();
      io.to(oStr).to(`user-room-${oStr}`).emit('call-ended', endedPayload);
      if (res.transitioned && wasRinging) {
        try {
          const { sendUserPushNotification } = require('./utils/pushHelper');
          sendUserPushNotification(session.ownerId, {
            title: explicitStatus === 'cancelled' ? 'Call Cancelled' : 'Call Ended',
            body: `Caller ${explicitStatus === 'cancelled' ? 'cancelled' : 'ended'} call on "${session.tagName || 'Tag'}"`,
            data: {
              type: 'CALL_CANCELLED',
              callId: session.callId,
              tagName: session.tagName,
              sessionRef: session.sessionRef
            },
            channelId: 'incoming_calls_v6',
            priority: 'high',
            ttl: 15
          }).catch(() => {});
        } catch {}
      }
    }
  };

  socket.on('end-call', async (data) => {
    debugLog(`[VoIP Server] end-call received from socket ${socket.id}:`, data?.callId);
    await handleTerminateCall(data, null);
  });

  socket.on('cancel-call', async (data) => {
    debugLog(`[VoIP Server] cancel-call received from socket ${socket.id}:`, data?.callId);
    await handleTerminateCall(data, 'cancelled');
  });

  // Verified chat typing & read/delivery indicator helpers (prevents cross-user room spoofing)
  const routeChatIndicator = async (eventName, data) => {
    try {
      if (!data || typeof data !== 'object') return;
      const { tagId, conversationId, messageId } = data;

      // Case 1: Authenticated owner emitting typing/read/delivered to their own tag conversation
      if (socket.userId) {
        let conv = null;
        if (conversationId) {
          conv = await prisma.conversation.findUnique({ where: { id: String(conversationId) }, include: { tag: true } });
        } else if (tagId) {
          const tag = await prisma.tag.findFirst({ where: { OR: [{ id: String(tagId) }, { tagId: String(tagId) }] } });
          if (tag && String(tag.ownerId) === String(socket.userId)) {
            io.to(`user-room-${tag.ownerId}`).emit(eventName, { from: socket.userId, tagId: tag.id, messageId });
          }
          return;
        }
        if (!conv || !conv.tag || String(conv.tag.ownerId) !== String(socket.userId)) {
          return;
        }
        const ownerRoom = String(conv.tag.ownerId);
        const indicatorPayload = { type: eventName, from: socket.userId, tagId: conv.tagId, messageId };
        io.to(`conv-room-${conv.id}`)
          .to(`scanner-room-${conv.tagId}-${conv.scannerId}`)
          .to(ownerRoom)
          .to(`user-room-${ownerRoom}`)
          .emit(`conversation-${conv.id}`, indicatorPayload);
        if (eventName === 'typing' || eventName === 'stop-typing') {
          io.to(`conv-room-${conv.id}`)
            .to(`scanner-room-${conv.tagId}-${conv.scannerId}`)
            .emit(eventName, { from: socket.userId, tagId: conv.tagId });
        }
        return;
      }

      // Case 2: Scanner emitting typing/stop-typing for a valid active tag (never trusts client-supplied data.to)
      if ((eventName === 'typing' || eventName === 'stop-typing') && tagId) {
        const tag = await prisma.tag.findFirst({
          where: { OR: [{ id: String(tagId) }, { tagId: String(tagId) }] },
          select: { id: true, ownerId: true, isActive: true, status: true }
        });
        if (!tag || !tag.isActive || tag.status === 'paused' || tag.status === 'dnd') return;
        const ownerRoom = String(tag.ownerId);
        io.to(ownerRoom).to(`user-room-${ownerRoom}`).emit(eventName, { from: socket.id, tagId: tag.id });
      }
    } catch (err) {
      console.warn(`[Socket] ${eventName} routing error:`, err.message);
    }
  };

  socket.on('typing', (data) => { routeChatIndicator('typing', data); });
  socket.on('stop-typing', (data) => { routeChatIndicator('stop-typing', data); });
  socket.on('message-delivered', (data) => { routeChatIndicator('message-delivered', data); });
  socket.on('message-read', (data) => { routeChatIndicator('message-read', data); });

  socket.on('ice-candidate', async (data) => {
    const candidate = data?.candidate;
    if (!candidate) return;

    const session = await callStateStore.findCall({
      callId: data?.callId,
      socketId: data?.to && !activeCalls.has(socket.id) ? data.to : socket.id,
      userId: socket.userId
    });

    if (!session || callStateStore.TERMINAL_STATES.has(session.status)) return;

    const callerAuthed = isCallerForSession(session, data);
    const ownerAuthed = isOwnerForSession(session);
    if (!callerAuthed && !ownerAuthed) {
      console.warn(`[Security] Rejected unauthorized ice-candidate for ${session.callId} from socket ${socket.id}`);
      return;
    }

    if (callerAuthed && !ownerAuthed) {
      await callStateStore.appendCandidate(session.callId, 'caller', candidate);
      const payload = { candidate, callId: session.callId, from: socket.id };
      if (session.recipientSocketId) {
        io.to(session.recipientSocketId).emit('ice-candidate', payload);
      } else if (session.ownerId) {
        const oStr = session.ownerId.toString();
        io.to(oStr).to(`user-room-${oStr}`).emit('ice-candidate', payload);
      }
    } else {
      await callStateStore.appendCandidate(session.callId, 'recipient', candidate);
      if (session.callerSocketId) {
        io.to(session.callerSocketId).emit('ice-candidate', {
          candidate,
          callId: session.callId,
          from: socket.id
        });
      }
    }
  });

  socket.on('disconnect', async () => {
    debugLog('Client disconnected:', socket.id);
    callOwnerSocketTimestamps.delete(socket.id);

    // If disconnected socket was a caller in an active call
    const callerSession = await callStateStore.findCall({ socketId: socket.id });
    if (callerSession && callerSession.callerSocketId === socket.id && !callStateStore.TERMINAL_STATES.has(callerSession.status)) {
      const graceMs = callerSession.status === 'connected' ? 25000 : 15000;
      const existingTimers = localCallTimers.get(callerSession.callId) || { ringingTimer: null, disconnectTimer: null };
      if (!existingTimers.disconnectTimer) {
        existingTimers.disconnectTimer = setTimeout(async () => {
          const check = await callStateStore.getCall(callerSession.callId);
          if (check && check.callerSocketId === socket.id && !callStateStore.TERMINAL_STATES.has(check.status)) {
            const nextState = check.status === 'connected' ? 'ended' : 'cancelled';
            const res = await callStateStore.transitionCall(check.callId, nextState, { endedReason: 'caller_disconnect', logged: true });
            clearLocalCallTimers(check.callId);
            if (res.transitioned) {
              const duration = check.startedAt ? Math.max(1, Math.floor((Date.now() - check.startedAt) / 1000)) : 0;
              await recordCallEvent({
                tagId: check.tagId,
                ownerId: check.ownerId,
                scannerId: check.scannerId,
                status: check.status === 'connected' ? 'completed' : 'missed',
                duration
              });
              const oStr = check.ownerId.toString();
              io.to(oStr).to(`user-room-${oStr}`).emit('call-ended', { callId: check.callId });
              activeCalls.delete(socket.id);
            }
          }
        }, graceMs);
        localCallTimers.set(callerSession.callId, existingTimers);
      }
    }

    // If disconnected socket was an owner
    if (socket.userId) {
      const uStr = socket.userId.toString();
      const userRoom = io.sockets.adapter.rooms.get(`user-room-${uStr}`);
      const directRoom = io.sockets.adapter.rooms.get(uStr);
      const remainingSockets = (userRoom ? userRoom.size : 0) + (directRoom ? directRoom.size : 0);

      if (remainingSockets > 0) {
        debugLog(`Owner socket ${socket.id} disconnected, but user ${uStr} still has ${remainingSockets} active sockets. Keeping call session alive.`);
        return;
      }

      const ownerCall = await callStateStore.findCall({ userId: uStr });
      if (ownerCall && !callStateStore.TERMINAL_STATES.has(ownerCall.status)) {
        const existingTimers = localCallTimers.get(ownerCall.callId) || { ringingTimer: null, disconnectTimer: null };
        if (!existingTimers.disconnectTimer) {
          existingTimers.disconnectTimer = setTimeout(async () => {
            const rRoom = io.sockets.adapter.rooms.get(`user-room-${uStr}`);
            if (rRoom && rRoom.size > 0) {
              debugLog(`Owner ${uStr} reconnected during grace period, preserving call ${ownerCall.callId}`);
              return;
            }
            const cur = await callStateStore.getCall(ownerCall.callId);
            if (cur && !callStateStore.TERMINAL_STATES.has(cur.status)) {
              const nextState = cur.status === 'connected' ? 'ended' : 'missed';
              const res = await callStateStore.transitionCall(cur.callId, nextState, { endedReason: 'owner_disconnect', logged: true });
              clearLocalCallTimers(cur.callId);
              if (res.transitioned) {
                const duration = cur.startedAt ? Math.max(1, Math.floor((Date.now() - cur.startedAt) / 1000)) : 0;
                await recordCallEvent({
                  tagId: cur.tagId,
                  ownerId: cur.ownerId,
                  scannerId: cur.scannerId,
                  status: cur.status === 'connected' ? 'completed' : 'missed',
                  duration
                });
                if (cur.callerSocketId) {
                  io.to(cur.callerSocketId).emit('call-ended', { callId: cur.callId });
                  activeCalls.delete(cur.callerSocketId);
                }
              }
            }
          }, 20000);
          localCallTimers.set(ownerCall.callId, existingTimers);
        }
      }
    }
  });
});

// Basic Route
app.get('/', (req, res) => {
  res.send('RingMe Clone Backend API is running');
});

// Health Check Endpoint (checks Postgres & Redis with bounded timeouts; exposes zero secrets)
async function healthCheckHandler(req, res) {
  const withTimeout = (promise, ms) =>
    Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);

  let dbStatus = 'down';
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, 2500);
    dbStatus = 'ok';
  } catch {
    dbStatus = 'down';
  }

  let redisStatus = 'disabled';
  if (redis && (redis.isEnabled || redis.status !== 'disabled')) {
    try {
      const pong = await withTimeout(redis.ping(), 1500);
      redisStatus = pong === 'PONG' ? 'ok' : 'down';
    } catch {
      redisStatus = 'down';
    }
  }

  const fcmService = require('./utils/fcmService');
  const fcmStatus = fcmService.isConfigured() ? 'configured' : 'disabled';

  const healthy = dbStatus === 'ok' && (redisStatus === 'ok' || redisStatus === 'disabled');
  return res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : (dbStatus === 'ok' ? 'degraded' : 'error'),
    db: dbStatus,
    redis: redisStatus,
    fcm: fcmStatus,
    uptimeSec: Math.floor(process.uptime())
  });
}
app.get('/health', healthCheckHandler);
app.get('/api/health', healthCheckHandler);

// App Download & Latest Version Endpoints (configured via environment variables)
app.get('/api/app/latest', (req, res) => {
  res.json({
    version: process.env.APP_LATEST_VERSION || '1.0.9',
    name: 'GetNotifye',
    apkUrl: process.env.APP_APK_URL || null,
    buildUrl: process.env.APP_BUILD_URL || null
  });
});

app.get('/download-app', (req, res) => {
  const apkUrl = (process.env.APP_APK_URL || '').trim();
  if (!apkUrl || !apkUrl.startsWith('https://')) {
    return res.status(503).json({ error: 'App download URL is not currently configured.' });
  }
  return res.redirect(apkUrl);
});

// API Routes
const authRoutes = require('./routes/auth');
const ticketRoutes = require('./routes/tickets');
const tagsRoutes = require('./routes/tags');
const messagesRoutes = require('./routes/messages');
const subscriptionsRoutes = require('./routes/subscriptions');
const notificationsRoutes = require('./routes/notifications');
const settingsRoutes = require('./routes/settings');
const callsRoutes = require('./routes/calls');
const aiRoutes = require('./routes/ai');
const pushRoutes = require('./routes/push');
const adminRoutes = require('./routes/admin'); // we will create this for admin security alerts
const paymentRoutes = require('./routes/payment');

app.use('/api', paymentRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/tags', tagsRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/subscriptions', subscriptionsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/calls', callsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/announcements', require('./routes/announcements'));

// Serve uploaded files statically with hardened non-executable headers
const path = require('path');
const fs = require('fs');
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
  index: false,
  dotfiles: 'deny',
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'attachment');
    res.setHeader('Cache-Control', 'private, max-age=3600');
  }
}));
app.use(express.static(path.join(__dirname, 'public')));

// --- Automated Subscription Expiration Job (Batched + Redis-locked) ---
const STAFF_ROLES_CRON = ['MASTER_ADMIN', 'ADMIN', 'MODERATOR'];
const shouldRunCron =
  process.env.RUN_CRON === 'true' ||
  (process.env.NODE_ENV !== 'production' && process.env.RUN_CRON !== 'false');

async function deleteInChunks(modelDelegate, where, chunkSize = 5000, maxBatches = 20) {
  let totalDeleted = 0;
  for (let i = 0; i < maxBatches; i++) {
    const rows = await modelDelegate.findMany({ where, select: { id: true }, take: chunkSize });
    if (!rows.length) break;
    const res = await modelDelegate.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    totalDeleted += res.count || 0;
    if (rows.length < chunkSize) break;
  }
  return totalDeleted;
}

async function autoExpireSubscriptions() {
  return withLock('cron:auto-expire', 300, async () => {
    try {
      const now = new Date();
      const BATCH_SIZE = 500;
      let totalProcessed = 0;

      for (let page = 0; page < 40; page++) {
        const expiredUsers = await prisma.user.findMany({
          where: { isPremium: true, premiumExpiresAt: { lt: now } },
          select: { id: true, role: true },
          take: BATCH_SIZE
        });
        if (expiredUsers.length === 0) break;

        const staffIds = [];
        const regularIds = [];
        for (const u of expiredUsers) {
          if (STAFF_ROLES_CRON.includes(u.role)) staffIds.push(u.id);
          else regularIds.push(u.id);
        }

        if (regularIds.length > 0) {
          await prisma.user.updateMany({
            where: { id: { in: regularIds } },
            data: { isPremium: false, role: 'FREE_USER' }
          });
        }
        if (staffIds.length > 0) {
          await prisma.user.updateMany({
            where: { id: { in: staffIds } },
            data: { isPremium: false }
          });
        }

        // Batch-fetch tags for all expired users in this page to pause excess tags beyond Free limit (1) without deleting
        const batchIds = expiredUsers.map((u) => u.id);
        const batchTags = await prisma.tag.findMany({
          where: { ownerId: { in: batchIds }, status: { not: 'deleted' } },
          select: { id: true, ownerId: true, status: true, createdAt: true },
          orderBy: { createdAt: 'asc' }
        });

        const tagsByOwner = new Map();
        for (const t of batchTags) {
          if (!tagsByOwner.has(t.ownerId)) tagsByOwner.set(t.ownerId, []);
          tagsByOwner.get(t.ownerId).push(t);
        }

        const tagIdsToPause = [];
        for (const [, tags] of tagsByOwner.entries()) {
          if (tags.length > 1) {
            for (const extra of tags.slice(1)) {
              if (extra.status !== 'paused') tagIdsToPause.push(extra.id);
            }
          }
        }
        if (tagIdsToPause.length > 0) {
          await prisma.tag.updateMany({
            where: { id: { in: tagIdsToPause } },
            data: { status: 'paused', isActive: false, adminReason: 'Plan tag limit exceeded' }
          });
        }

        for (const uid of batchIds) {
          await invalidateUserAuthCache(uid);
          io.to(`user-room-${uid}`).emit('account-updated');
        }

        totalProcessed += expiredUsers.length;
        if (expiredUsers.length < BATCH_SIZE) break;
      }

      if (totalProcessed > 0) {
        console.log(`[AutoExpire] Successfully processed ${totalProcessed} expired subscription(s).`);
      }
    } catch (err) {
      console.error('[AutoExpire] Error during auto-expiry check:', err.message);
    }
  });
}

async function deleteExpiredMessagesWithMedia(where, chunkSize = 2000, maxBatches = 20) {
  const uploadsRoot = path.resolve(__dirname, 'uploads');
  const hasCloudinary = Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
  let cloudinary = null;
  if (hasCloudinary) {
    try {
      cloudinary = require('cloudinary').v2;
      cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
      });
    } catch {
      cloudinary = null;
    }
  }

  let totalDeleted = 0;
  for (let i = 0; i < maxBatches; i++) {
    const rows = await prisma.message.findMany({
      where,
      select: { id: true, mediaUrl: true, mediaType: true },
      take: chunkSize,
    });
    if (!rows.length) break;

    for (const msg of rows) {
      if (typeof msg.mediaUrl !== 'string' || !msg.mediaUrl) continue;
      if (msg.mediaUrl.startsWith('/uploads/')) {
        const candidatePath = path.resolve(uploadsRoot, msg.mediaUrl.slice('/uploads/'.length));
        if (candidatePath.startsWith(uploadsRoot + path.sep)) {
          await fs.promises.unlink(candidatePath).catch(() => {});
        }
      } else if (cloudinary && msg.mediaUrl.includes('res.cloudinary.com/') && msg.mediaUrl.includes('/notifyme_chat/')) {
        const match = msg.mediaUrl.match(/\/(notifyme_chat\/[^.?#]+)/);
        if (match && match[1]) {
          const resourceType = msg.mediaType === 'audio' || msg.mediaType === 'video' ? 'video' : 'image';
          cloudinary.uploader.destroy(match[1], { resource_type: resourceType }).catch(() => {});
        }
      }
    }

    const res = await prisma.message.deleteMany({
      where: { id: { in: rows.map((r) => r.id) } },
    });
    totalDeleted += res.count || 0;
    if (rows.length < chunkSize) break;
  }
  return totalDeleted;
}

async function cleanupOldMessagesAndMedia() {
  return withLock('cron:media-cleanup', 600, async () => {
    try {
      const now = new Date();
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

      // Keep all QR tags untouched; retain messages & media 7 days on Basic and 30 days on all paid plans.
      const basicDeleted = await deleteExpiredMessagesWithMedia({
        createdAt: { lt: sevenDaysAgo },
        tag: { owner: { isPremium: false, role: 'FREE_USER' } },
      });

      const paidDeleted = await deleteExpiredMessagesWithMedia({
        createdAt: { lt: thirtyDaysAgo },
      });

      if (basicDeleted > 0 || paidDeleted > 0) {
        console.log(
          `[Cleanup] Pruned expired messages (basic>7d=${basicDeleted}, paid>30d=${paidDeleted}).`
        );
      }
    } catch (err) {
      console.error('[Cleanup] Error during media/message cleanup:', err.message);
    }
  });
}

async function cleanupExpiredOperationalData() {
  return withLock('cron:retention-cleanup', 600, async () => {
    try {
      const now = new Date();
      const retentionDays = Math.max(7, Number.parseInt(process.env.AUDIT_RETENTION_DAYS || '180', 10) || 180);
      const auditCutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

      const sessionsDeleted = await deleteInChunks(prisma.session, { expiresAt: { lt: now } }, 5000);
      const otpsDeleted = await deleteInChunks(prisma.otpVerification, { expiresAt: { lt: now } }, 5000);
      const auditsDeleted = await deleteInChunks(prisma.auditLog, { createdAt: { lt: auditCutoff } }, 5000);
      // Archive/prune resolved low/medium alerts past retention window; NEVER auto-delete CRITICAL alerts
      const nonCriticalAlertsDeleted = await deleteInChunks(
        prisma.securityAlert,
        {
          createdAt: { lt: auditCutoff },
          status: { in: ['resolved', 'dismissed'] },
          riskLevel: { not: 'CRITICAL' },
        },
        5000
      );

      if (sessionsDeleted || otpsDeleted || auditsDeleted || nonCriticalAlertsDeleted) {
        console.log(
          `[Retention] Pruned expired rows: sessions=${sessionsDeleted}, otps=${otpsDeleted}, auditLogs=${auditsDeleted}, nonCriticalAlerts=${nonCriticalAlertsDeleted} (>${retentionDays}d).`
        );
      }
    } catch (err) {
      console.error('[Retention] Error during operational retention cleanup:', err.message);
    }
  });
}

async function syncAnnouncementStatuses() {
  return withLock('cron:announcements-sync', 55, async () => {
    try {
      const now = new Date();
      await prisma.announcement.updateMany({
        where: { status: 'ACTIVE', expiresAt: { lt: now } },
        data: { status: 'EXPIRED' }
      });
      await prisma.announcement.updateMany({
        where: { status: 'SCHEDULED', publishAt: { lte: now } },
        data: { status: 'ACTIVE' }
      });
    } catch (err) {
      console.error('[AnnouncementsCron] Error syncing announcement statuses:', err.message);
    }
  });
}

const cronIntervals = [];
if (shouldRunCron) {
  cronIntervals.push(
    setInterval(async () => {
      await autoExpireSubscriptions();
      await cleanupOldMessagesAndMedia();
    }, 1000 * 60 * 30), // every 30 mins
    setInterval(async () => {
      await cleanupExpiredOperationalData();
    }, 1000 * 60 * 60), // every 60 mins
    setInterval(async () => {
      await syncAnnouncementStatuses();
    }, 1000 * 60), // every 1 min
    setInterval(async () => {
      await withLock('cron:expo-receipts', 240, async () => {
        const { getDefaultCallDispatcher } = require('./utils/pushHelper');
        await getDefaultCallDispatcher().pollExpoPushReceipts();
      });
    }, 1000 * 60 * 5) // every 5 mins
  );
} else {
  console.log('[Cron] Background cron jobs disabled on this instance (set RUN_CRON=true to enable).');
}

// Global Express error handler (never leaks stack traces or raw internals in production)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && typeof err.message === 'string' && err.message.startsWith('CORS origin denied')) {
    return res.status(403).json({ error: 'Origin not allowed.' });
  }
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ error: 'Request payload too large.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON request body.' });
  }
  const status = Number.isInteger(err?.statusCode || err?.status) && (err.statusCode || err.status) >= 400 && (err.statusCode || err.status) < 600
    ? (err.statusCode || err.status)
    : 500;
  console.error('[ExpressError]', err?.message || err);
  return res.status(status).json({
    error: process.env.NODE_ENV === 'production' || status >= 500
      ? 'An unexpected server error occurred.'
      : (err?.message || 'Request failed.')
  });
});

let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[Shutdown] Received ${signal}. Closing HTTP, Socket.IO, Prisma, and Redis cleanly...`);

  for (const timer of cronIntervals) {
    clearInterval(timer);
  }

  const forceExitTimer = setTimeout(() => {
    console.error('[Shutdown] Graceful shutdown timed out after 10s; forcing exit.');
    process.exit(1);
  }, 10000);
  if (typeof forceExitTimer.unref === 'function') forceExitTimer.unref();

  try {
    await new Promise((resolve) => io.close(() => resolve()));
  } catch {}
  try {
    await new Promise((resolve) => server.close(() => resolve()));
  } catch {}
  try {
    await prisma.$disconnect();
  } catch {}
  try {
    if (socketPubClient && typeof socketPubClient.quit === 'function') await socketPubClient.quit();
  } catch {}
  try {
    if (socketSubClient && typeof socketSubClient.quit === 'function') await socketSubClient.quit();
  } catch {}
  try {
    if (redis && typeof redis.quit === 'function' && redis.isEnabled) {
      await redis.quit();
    }
  } catch {}

  clearTimeout(forceExitTimer);
  console.log('[Shutdown] Clean shutdown complete.');
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

server.listen(PORT, () => {
  if (shouldRunCron) {
    autoExpireSubscriptions();
    syncAnnouncementStatuses();
  }
  try {
    const fcmService = require('./utils/fcmService');
    const fcmInfo = fcmService.getProjectInfo();
    if (fcmInfo.configured) {
      console.log(`[FCM] Direct FCM HTTP v1 enabled at startup (project=${fcmInfo.projectId}).`);
    } else {
      console.warn(
        '[FCM] WARNING: Direct FCM HTTP v1 is NOT configured at startup (FIREBASE_SERVICE_ACCOUNT_BASE64 / FIREBASE_SERVICE_ACCOUNT_JSON missing or invalid). Android incoming call pushes will fall back to Expo Push when expoPushToken exists, or fail if only fcmToken is registered.'
      );
    }
  } catch (fcmInitErr) {
    console.warn('[FCM] WARNING: Failed to verify FCM HTTP v1 configuration at startup:', fcmInitErr?.message || fcmInitErr);
  }
  console.log(`Server running on port ${PORT} with WebRTC enabled`);
});
