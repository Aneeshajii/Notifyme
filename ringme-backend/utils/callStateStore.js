const crypto = require('crypto');
const defaultRedis = require('../redisClient');

const CALL_STATES = Object.freeze({
  RINGING: 'ringing',
  ANSWERED: 'answered',
  CONNECTED: 'connected',
  DECLINED: 'declined',
  CANCELLED: 'cancelled',
  MISSED: 'missed',
  ENDED: 'ended',
});

const TERMINAL_STATES = new Set([
  CALL_STATES.DECLINED,
  CALL_STATES.CANCELLED,
  CALL_STATES.MISSED,
  CALL_STATES.ENDED,
]);

const ACTIVE_STATES = new Set([
  CALL_STATES.RINGING,
  CALL_STATES.ANSWERED,
  CALL_STATES.CONNECTED,
]);

const ALLOWED_TRANSITIONS = {
  [CALL_STATES.RINGING]: new Set([
    CALL_STATES.ANSWERED,
    CALL_STATES.CONNECTED,
    CALL_STATES.DECLINED,
    CALL_STATES.CANCELLED,
    CALL_STATES.MISSED,
    CALL_STATES.ENDED,
  ]),
  [CALL_STATES.ANSWERED]: new Set([
    CALL_STATES.CONNECTED,
    CALL_STATES.ENDED,
    CALL_STATES.CANCELLED,
    CALL_STATES.MISSED,
  ]),
  [CALL_STATES.CONNECTED]: new Set([
    CALL_STATES.ENDED,
  ]),
};

const DEFAULT_RING_TIMEOUT_MS = 45 * 1000;
const RINGING_REDIS_TTL_SEC = 120;
const CONNECTED_REDIS_TTL_SEC = 7200;
const TERMINAL_TOMBSTONE_TTL_SEC = 90;

function generateCallId() {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC 4122 v4 fallback
  const buf = crypto.randomBytes(16);
  buf[6] = (buf[6] & 0x0f) | 0x40;
  buf[8] = (buf[8] & 0x3f) | 0x80;
  const hex = buf.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function safeEqual(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function isRedisReady(r) {
  return Boolean(r && r.status === 'ready');
}

function createCallStateStore({ redis = defaultRedis, nowFn = () => Date.now() } = {}) {
  // Fallback storage when Redis is disabled or momentarily unreachable
  const localCalls = new Map();       // callId -> { session, expiresAtMs }
  const localTagIndex = new Map();    // tagId -> callId
  const localUserIndex = new Map();   // ownerId -> callId
  const localSocketIndex = new Map(); // socketId -> callId
  const localDeclineRefs = new Map(); // sha256 -> { callId, deviceId, userId, expiresAtMs }

  const keyCall = (id) => `call:active:${id}`;
  const keyTag = (tagId) => `call:tag:${tagId}`;
  const keyUser = (ownerId) => `call:user:${ownerId}`;
  const keySocket = (socketId) => `call:sock:${socketId}`;
  const keyLock = (id) => `call:lock:${id}`;
  const keyDeclineRef = (digest) => `call:declineref:${digest}`;

  function pruneLocal() {
    const now = nowFn();
    for (const [k, entry] of localCalls.entries()) {
      if (entry.expiresAtMs <= now) localCalls.delete(k);
    }
    for (const [k, entry] of localDeclineRefs.entries()) {
      if (entry.expiresAtMs <= now) localDeclineRefs.delete(k);
    }
  }

  async function withCallLock(callId, fn) {
    if (!isRedisReady(redis)) {
      return fn();
    }
    const lockKey = keyLock(callId);
    const lockToken = crypto.randomBytes(8).toString('hex');
    let acquired = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const res = await redis.set(lockKey, lockToken, 'PX', 2000, 'NX');
        if (res === 'OK') {
          acquired = true;
          break;
        }
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 15 + attempt * 10));
    }
    try {
      return await fn();
    } finally {
      if (acquired) {
        try {
          const cur = await redis.get(lockKey);
          if (cur === lockToken) await redis.del(lockKey);
        } catch {}
      }
    }
  }

  async function persistSession(session, ttlSeconds) {
    const clean = {
      callId: session.callId,
      sessionRef: session.sessionRef,
      callerToken: session.callerToken,
      callerSocketId: session.callerSocketId || null,
      recipientSocketId: session.recipientSocketId || null,
      scannerId: session.scannerId || 'anonymous',
      tagId: session.tagId,
      ownerId: String(session.ownerId),
      tagName: session.tagName || 'Vehicle Tag',
      status: session.status,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      answeredAt: session.answeredAt || null,
      startedAt: session.startedAt || null,
      endedAt: session.endedAt || null,
      endedReason: session.endedReason || null,
      logged: Boolean(session.logged),
      signalData: session.signalData || null,
      answerSignal: session.answerSignal || null,
      callerCandidates: Array.isArray(session.callerCandidates) ? session.callerCandidates : [],
      recipientCandidates: Array.isArray(session.recipientCandidates) ? session.recipientCandidates : [],
    };

    const ttl = Math.max(10, ttlSeconds || RINGING_REDIS_TTL_SEC);
    localCalls.set(clean.callId, { session: clean, expiresAtMs: nowFn() + ttl * 1000 });
    if (ACTIVE_STATES.has(clean.status)) {
      if (clean.tagId) localTagIndex.set(String(clean.tagId), clean.callId);
      if (clean.ownerId) localUserIndex.set(String(clean.ownerId), clean.callId);
      if (clean.callerSocketId) localSocketIndex.set(clean.callerSocketId, clean.callId);
      if (clean.recipientSocketId) localSocketIndex.set(clean.recipientSocketId, clean.callId);
    } else {
      if (clean.tagId && localTagIndex.get(String(clean.tagId)) === clean.callId) {
        localTagIndex.delete(String(clean.tagId));
      }
      if (clean.ownerId && localUserIndex.get(String(clean.ownerId)) === clean.callId) {
        localUserIndex.delete(String(clean.ownerId));
      }
      if (clean.callerSocketId && localSocketIndex.get(clean.callerSocketId) === clean.callId) {
        localSocketIndex.delete(clean.callerSocketId);
      }
      if (clean.recipientSocketId && localSocketIndex.get(clean.recipientSocketId) === clean.callId) {
        localSocketIndex.delete(clean.recipientSocketId);
      }
    }

    if (isRedisReady(redis)) {
      try {
        await redis.set(keyCall(clean.callId), JSON.stringify(clean), 'EX', ttl);
        if (ACTIVE_STATES.has(clean.status)) {
          if (clean.tagId) await redis.set(keyTag(clean.tagId), clean.callId, 'EX', ttl);
          if (clean.ownerId) await redis.set(keyUser(clean.ownerId), clean.callId, 'EX', ttl);
          if (clean.callerSocketId) await redis.set(keySocket(clean.callerSocketId), clean.callId, 'EX', ttl);
          if (clean.recipientSocketId) await redis.set(keySocket(clean.recipientSocketId), clean.callId, 'EX', ttl);
        } else {
          if (clean.tagId) {
            const cur = await redis.get(keyTag(clean.tagId));
            if (cur === clean.callId) await redis.del(keyTag(clean.tagId));
          }
          if (clean.ownerId) {
            const cur = await redis.get(keyUser(clean.ownerId));
            if (cur === clean.callId) await redis.del(keyUser(clean.ownerId));
          }
          if (clean.callerSocketId) {
            const cur = await redis.get(keySocket(clean.callerSocketId));
            if (cur === clean.callId) await redis.del(keySocket(clean.callerSocketId));
          }
          if (clean.recipientSocketId) {
            const cur = await redis.get(keySocket(clean.recipientSocketId));
            if (cur === clean.callId) await redis.del(keySocket(clean.recipientSocketId));
          }
        }
      } catch (err) {
        console.warn('[CallStateStore] Redis persist error (fallback active):', err.message);
      }
    }

    return clean;
  }

  async function getCall(callId) {
    if (!callId || typeof callId !== 'string') return null;
    if (isRedisReady(redis)) {
      try {
        const raw = await redis.get(keyCall(callId));
        if (raw) {
          const parsed = JSON.parse(raw);
          localCalls.set(callId, { session: parsed, expiresAtMs: nowFn() + 60000 });
          return parsed;
        }
      } catch {}
    }
    pruneLocal();
    const entry = localCalls.get(callId);
    return entry ? { ...entry.session } : null;
  }

  async function findCall({ callId, socketId, userId, tagId } = {}) {
    if (callId) {
      const direct = await getCall(callId);
      if (direct) return direct;
    }

    if (socketId) {
      let mappedId = null;
      if (isRedisReady(redis)) {
        try { mappedId = await redis.get(keySocket(socketId)); } catch {}
      }
      if (!mappedId) mappedId = localSocketIndex.get(socketId) || null;
      if (mappedId) {
        const s = await getCall(mappedId);
        if (s) return s;
      }
    }

    if (tagId) {
      let mappedId = null;
      if (isRedisReady(redis)) {
        try { mappedId = await redis.get(keyTag(tagId)); } catch {}
      }
      if (!mappedId) mappedId = localTagIndex.get(String(tagId)) || null;
      if (mappedId) {
        const s = await getCall(mappedId);
        if (s) return s;
      }
    }

    if (userId) {
      let mappedId = null;
      if (isRedisReady(redis)) {
        try { mappedId = await redis.get(keyUser(userId)); } catch {}
      }
      if (!mappedId) mappedId = localUserIndex.get(String(userId)) || null;
      if (mappedId) {
        const s = await getCall(mappedId);
        if (s) return s;
      }
    }

    return null;
  }

  async function isTagBusy(tagId, excludeSocketId = null) {
    if (!tagId) return false;
    const existing = await findCall({ tagId });
    if (!existing) return false;
    if (!ACTIVE_STATES.has(existing.status)) return false;
    if (existing.status === CALL_STATES.RINGING && nowFn() > existing.expiresAt) {
      // Auto-expire stale ringing call so tag is never stuck busy
      await transitionCall(existing.callId, CALL_STATES.MISSED, { endedReason: 'timeout' });
      return false;
    }
    if (excludeSocketId && existing.callerSocketId === excludeSocketId) return false;
    return true;
  }

  async function createCall({
    callId = generateCallId(),
    callerSocketId,
    scannerId = 'anonymous',
    tagId,
    ownerId,
    tagName = 'Vehicle Tag',
    signalData = null,
    ringTimeoutMs = DEFAULT_RING_TIMEOUT_MS,
  }) {
    const now = nowFn();
    const session = {
      callId,
      sessionRef: crypto.randomBytes(16).toString('hex'),
      callerToken: crypto.randomBytes(16).toString('hex'),
      callerSocketId: callerSocketId || null,
      recipientSocketId: null,
      scannerId,
      tagId: String(tagId),
      ownerId: String(ownerId),
      tagName,
      status: CALL_STATES.RINGING,
      createdAt: now,
      expiresAt: now + ringTimeoutMs,
      answeredAt: null,
      startedAt: null,
      endedAt: null,
      endedReason: null,
      logged: false,
      signalData,
      answerSignal: null,
      callerCandidates: [],
      recipientCandidates: [],
    };
    const ttlSec = Math.max(RINGING_REDIS_TTL_SEC, Math.ceil(ringTimeoutMs / 1000) + 60);
    return persistSession(session, ttlSec);
  }

  /**
   * Idempotent, concurrency-safe state transition.
   * Returns { ok, transitioned, idempotent, reason, session }.
   */
  async function transitionCall(callId, nextState, patch = {}) {
    if (!callId) return { ok: false, transitioned: false, reason: 'missing_call_id', session: null };
    return withCallLock(callId, async () => {
      const current = await getCall(callId);
      if (!current) {
        return { ok: false, transitioned: false, reason: 'not_found', session: null };
      }

      const now = nowFn();

      // Enforce hard ringing expiration even if timer missed or Redis was degraded
      if (current.status === CALL_STATES.RINGING && now > current.expiresAt) {
        if (nextState === CALL_STATES.ANSWERED || nextState === CALL_STATES.CONNECTED) {
          const expired = await persistSession(
            { ...current, status: CALL_STATES.MISSED, endedAt: now, endedReason: 'expired' },
            TERMINAL_TOMBSTONE_TTL_SEC
          );
          return { ok: false, transitioned: false, reason: 'expired', session: expired };
        }
      }

      // Already terminal: strictly idempotent no-op
      if (TERMINAL_STATES.has(current.status)) {
        return {
          ok: true,
          transitioned: false,
          idempotent: true,
          reason: 'already_terminal',
          session: current,
        };
      }

      // Same state re-requested (e.g., duplicate answer or duplicate connect): idempotent
      if (current.status === nextState) {
        const merged = { ...current, ...patch, status: current.status };
        const ttl = merged.status === CALL_STATES.CONNECTED ? CONNECTED_REDIS_TTL_SEC : RINGING_REDIS_TTL_SEC;
        const saved = await persistSession(merged, ttl);
        return {
          ok: true,
          transitioned: false,
          idempotent: true,
          reason: 'already_in_state',
          session: saved,
        };
      }

      const allowed = ALLOWED_TRANSITIONS[current.status];
      if (!allowed || !allowed.has(nextState)) {
        return {
          ok: false,
          transitioned: false,
          idempotent: false,
          reason: `invalid_transition:${current.status}->${nextState}`,
          session: current,
        };
      }

      const updated = {
        ...current,
        ...patch,
        status: nextState,
      };
      if (nextState === CALL_STATES.ANSWERED && !updated.answeredAt) {
        updated.answeredAt = now;
      }
      if (nextState === CALL_STATES.CONNECTED && !updated.startedAt) {
        updated.startedAt = now;
      }
      if (TERMINAL_STATES.has(nextState) && !updated.endedAt) {
        updated.endedAt = now;
      }

      const ttl = TERMINAL_STATES.has(nextState)
        ? TERMINAL_TOMBSTONE_TTL_SEC
        : nextState === CALL_STATES.CONNECTED
          ? CONNECTED_REDIS_TTL_SEC
          : RINGING_REDIS_TTL_SEC;

      const saved = await persistSession(updated, ttl);
      return {
        ok: true,
        transitioned: true,
        idempotent: false,
        reason: 'transitioned',
        session: saved,
      };
    });
  }

  async function appendCandidate(callId, side, candidate) {
    if (!callId || !candidate) return null;
    return withCallLock(callId, async () => {
      const current = await getCall(callId);
      if (!current || TERMINAL_STATES.has(current.status)) return current;
      const field = side === 'caller' ? 'callerCandidates' : 'recipientCandidates';
      const list = Array.isArray(current[field]) ? [...current[field]] : [];
      const candKey = typeof candidate === 'string' ? candidate : (candidate.candidate || JSON.stringify(candidate));
      if (candKey && list.length < 100) {
        const exists = list.some((item) => {
          const k = typeof item === 'string' ? item : (item?.candidate || JSON.stringify(item));
          return k === candKey;
        });
        if (!exists) list.push(candidate);
      }
      current[field] = list;
      const ttl = current.status === CALL_STATES.CONNECTED ? CONNECTED_REDIS_TTL_SEC : RINGING_REDIS_TTL_SEC;
      return persistSession(current, ttl);
    });
  }

  async function updateCallSockets(callId, patch) {
    if (!callId) return null;
    return withCallLock(callId, async () => {
      const current = await getCall(callId);
      if (!current) return null;
      const updated = { ...current, ...patch };
      const ttl = TERMINAL_STATES.has(updated.status)
        ? TERMINAL_TOMBSTONE_TTL_SEC
        : updated.status === CALL_STATES.CONNECTED
          ? CONNECTED_REDIS_TTL_SEC
          : RINGING_REDIS_TTL_SEC;
      return persistSession(updated, ttl);
    });
  }

  async function markLogged(callId) {
    return updateCallSockets(callId, { logged: true });
  }

  async function removeCall(sessionOrCallId) {
    const callId = typeof sessionOrCallId === 'string' ? sessionOrCallId : sessionOrCallId?.callId;
    if (!callId) return;
    const existing = typeof sessionOrCallId === 'object' ? sessionOrCallId : await getCall(callId);
    localCalls.delete(callId);
    if (existing?.tagId && localTagIndex.get(String(existing.tagId)) === callId) localTagIndex.delete(String(existing.tagId));
    if (existing?.ownerId && localUserIndex.get(String(existing.ownerId)) === callId) localUserIndex.delete(String(existing.ownerId));
    if (existing?.callerSocketId && localSocketIndex.get(existing.callerSocketId) === callId) localSocketIndex.delete(existing.callerSocketId);
    if (existing?.recipientSocketId && localSocketIndex.get(existing.recipientSocketId) === callId) localSocketIndex.delete(existing.recipientSocketId);

    if (isRedisReady(redis)) {
      try {
        await redis.del(keyCall(callId));
        if (existing?.tagId) {
          const v = await redis.get(keyTag(existing.tagId));
          if (v === callId) await redis.del(keyTag(existing.tagId));
        }
        if (existing?.ownerId) {
          const v = await redis.get(keyUser(existing.ownerId));
          if (v === callId) await redis.del(keyUser(existing.ownerId));
        }
        if (existing?.callerSocketId) {
          const v = await redis.get(keySocket(existing.callerSocketId));
          if (v === callId) await redis.del(keySocket(existing.callerSocketId));
        }
        if (existing?.recipientSocketId) {
          const v = await redis.get(keySocket(existing.recipientSocketId));
          if (v === callId) await redis.del(keySocket(existing.recipientSocketId));
        }
      } catch {}
    }
  }

  /**
   * Condition 5: Issue a single-use, short-TTL (90s) opaque declineRef bound strictly to (callId, deviceId, userId).
   * Used so Android lock-screen Decline works when the app is killed without storing any long-lived JWT natively.
   */
  async function issueDeclineRef({ callId, deviceId, userId, ttlSeconds = 90 }) {
    if (!callId || !deviceId || !userId) return null;
    const raw = crypto.randomBytes(24).toString('hex');
    const digest = hashToken(raw);
    const payload = { callId: String(callId), deviceId: String(deviceId), userId: String(userId) };
    const ttl = Math.max(15, Math.min(ttlSeconds, 120));

    localDeclineRefs.set(digest, { ...payload, expiresAtMs: nowFn() + ttl * 1000 });
    if (isRedisReady(redis)) {
      try {
        await redis.set(keyDeclineRef(digest), JSON.stringify(payload), 'EX', ttl);
      } catch {}
    }
    return raw;
  }

  async function consumeDeclineRef(rawDeclineRef, expectedCallId = null) {
    if (!rawDeclineRef || typeof rawDeclineRef !== 'string' || rawDeclineRef.length < 32) {
      return { valid: false, reason: 'invalid_format' };
    }
    const digest = hashToken(rawDeclineRef.trim());
    let record = null;

    if (isRedisReady(redis)) {
      try {
        const k = keyDeclineRef(digest);
        const raw = await redis.get(k);
        if (raw) {
          const deleted = await redis.del(k);
          if (deleted > 0) {
            record = JSON.parse(raw);
          }
        }
      } catch {}
    }

    if (!record) {
      pruneLocal();
      const local = localDeclineRefs.get(digest);
      if (local && local.expiresAtMs > nowFn()) {
        localDeclineRefs.delete(digest);
        record = { callId: local.callId, deviceId: local.deviceId, userId: local.userId };
      }
    } else {
      localDeclineRefs.delete(digest);
    }

    if (!record) return { valid: false, reason: 'not_found_or_used' };
    if (expectedCallId && String(record.callId) !== String(expectedCallId)) {
      return { valid: false, reason: 'call_mismatch' };
    }
    return { valid: true, ...record };
  }

  return {
    CALL_STATES,
    TERMINAL_STATES,
    ACTIVE_STATES,
    generateCallId,
    safeEqual,
    createCall,
    getCall,
    findCall,
    isTagBusy,
    transitionCall,
    appendCandidate,
    updateCallSockets,
    markLogged,
    removeCall,
    issueDeclineRef,
    consumeDeclineRef,
  };
}

const defaultCallStateStore = createCallStateStore();

module.exports = {
  ...defaultCallStateStore,
  createCallStateStore,
  CALL_STATES,
  TERMINAL_STATES,
  ACTIVE_STATES,
  generateCallId,
  DEFAULT_RING_TIMEOUT_MS,
};
