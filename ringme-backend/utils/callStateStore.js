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

// Atomic Redis Lua compare-and-delete: only deletes KEYS[1] if its value matches ARGV[1].
// Prevents a stale lock holder or ended call from deleting a newer owner's lock or index key.
const LUA_COMPARE_AND_DELETE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

// Atomic single-use GET + DEL for one-time declineRef tokens.
const LUA_GET_AND_DEL = `
local val = redis.call('GET', KEYS[1])
if not val then
  return nil
end
redis.call('DEL', KEYS[1])
return val
`;

// Atomic Redis Lua compare-and-set state machine transition for call sessions.
// Eliminates read-modify-write races (e.g. answer vs cancel) even across instances and GC pauses.
const LUA_TRANSITION_CALL = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return cjson.encode({ ok = false, transitioned = false, idempotent = false, reason = 'not_found' })
end

local cur = cjson.decode(raw)
local nextState = ARGV[1]
local nowMs = tonumber(ARGV[2])
local patch = cjson.decode(ARGV[3])
local ringingTtl = tonumber(ARGV[4])
local connectedTtl = tonumber(ARGV[5])
local terminalTtl = tonumber(ARGV[6])

local terminal = { declined = true, cancelled = true, missed = true, ended = true }
local allowed = {
  ringing = { answered = true, connected = true, declined = true, cancelled = true, missed = true, ended = true },
  answered = { connected = true, ended = true, cancelled = true, missed = true },
  connected = { ended = true }
}

if cur.status == 'ringing' and cur.expiresAt and cur.expiresAt ~= cjson.null and nowMs > tonumber(cur.expiresAt) then
  if nextState == 'answered' or nextState == 'connected' then
    cur.status = 'missed'
    cur.endedAt = nowMs
    cur.endedReason = 'expired'
    redis.call('SET', KEYS[1], cjson.encode(cur), 'EX', terminalTtl)
    return cjson.encode({ ok = false, transitioned = false, idempotent = false, reason = 'expired', session = cur })
  end
end

if terminal[cur.status] then
  return cjson.encode({ ok = true, transitioned = false, idempotent = true, reason = 'already_terminal', session = cur })
end

if cur.status == nextState then
  if type(patch) == 'table' then
    for k, v in pairs(patch) do
      if k ~= 'callId' and k ~= 'status' and k ~= 'sessionRef' and k ~= 'callerToken' then
        cur[k] = v
      end
    end
  end
  local ttl = (cur.status == 'connected') and connectedTtl or ringingTtl
  redis.call('SET', KEYS[1], cjson.encode(cur), 'EX', ttl)
  return cjson.encode({ ok = true, transitioned = false, idempotent = true, reason = 'already_in_state', session = cur })
end

if not allowed[cur.status] or not allowed[cur.status][nextState] then
  return cjson.encode({
    ok = false,
    transitioned = false,
    idempotent = false,
    reason = 'invalid_transition:' .. tostring(cur.status) .. '->' .. tostring(nextState),
    session = cur
  })
end

if type(patch) == 'table' then
  for k, v in pairs(patch) do
    if k ~= 'callId' and k ~= 'status' and k ~= 'sessionRef' and k ~= 'callerToken' then
      cur[k] = v
    end
  end
end
cur.status = nextState
if nextState == 'answered' and (cur.answeredAt == nil or cur.answeredAt == cjson.null) then
  cur.answeredAt = nowMs
end
if nextState == 'connected' and (cur.startedAt == nil or cur.startedAt == cjson.null) then
  cur.startedAt = nowMs
end
if terminal[nextState] and (cur.endedAt == nil or cur.endedAt == cjson.null) then
  cur.endedAt = nowMs
end

local ttl = ringingTtl
if terminal[nextState] then
  ttl = terminalTtl
elseif nextState == 'connected' then
  ttl = connectedTtl
end

redis.call('SET', KEYS[1], cjson.encode(cur), 'EX', ttl)
return cjson.encode({ ok = true, transitioned = true, idempotent = false, reason = 'transitioned', session = cur })
`;

function normalizeSession(session) {
  if (!session || typeof session !== 'object') return null;
  return {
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
}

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

  async function compareAndDeleteRedis(key, expectedVal) {
    if (!isRedisReady(redis)) return 0;
    try {
      if (typeof redis.eval === 'function') {
        return await redis.eval(LUA_COMPARE_AND_DELETE, 1, key, String(expectedVal));
      }
      const cur = await redis.get(key);
      if (cur === String(expectedVal)) return await redis.del(key);
    } catch {}
    return 0;
  }

  function syncLocalIndexes(clean, ttl) {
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
  }

  async function syncRedisIndexes(clean, ttl) {
    if (!isRedisReady(redis)) return;
    try {
      if (ACTIVE_STATES.has(clean.status)) {
        if (clean.tagId) await redis.set(keyTag(clean.tagId), clean.callId, 'EX', ttl);
        if (clean.ownerId) await redis.set(keyUser(clean.ownerId), clean.callId, 'EX', ttl);
        if (clean.callerSocketId) await redis.set(keySocket(clean.callerSocketId), clean.callId, 'EX', ttl);
        if (clean.recipientSocketId) await redis.set(keySocket(clean.recipientSocketId), clean.callId, 'EX', ttl);
      } else {
        if (clean.tagId) await compareAndDeleteRedis(keyTag(clean.tagId), clean.callId);
        if (clean.ownerId) await compareAndDeleteRedis(keyUser(clean.ownerId), clean.callId);
        if (clean.callerSocketId) await compareAndDeleteRedis(keySocket(clean.callerSocketId), clean.callId);
        if (clean.recipientSocketId) await compareAndDeleteRedis(keySocket(clean.recipientSocketId), clean.callId);
      }
    } catch (err) {
      console.warn('[CallStateStore] Redis index sync error (fallback active):', err.message);
    }
  }

  // Short-lived mutual exclusion ONLY for non-state-machine array/socket updates (appendCandidate, updateCallSockets).
  // Lock release strictly uses atomic Lua compare-and-delete with a unique 128-bit token so one request can NEVER delete another's lock.
  async function withCallLock(callId, fn) {
    if (!isRedisReady(redis)) {
      return fn();
    }
    const lockKey = keyLock(callId);
    const lockToken = crypto.randomBytes(16).toString('hex');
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
        await compareAndDeleteRedis(lockKey, lockToken);
      }
    }
  }

  async function persistSession(session, ttlSeconds) {
    const clean = normalizeSession(session);
    const ttl = Math.max(10, ttlSeconds || RINGING_REDIS_TTL_SEC);
    syncLocalIndexes(clean, ttl);

    if (isRedisReady(redis)) {
      try {
        await redis.set(keyCall(clean.callId), JSON.stringify(clean), 'EX', ttl);
        await syncRedisIndexes(clean, ttl);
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
          const parsed = normalizeSession(JSON.parse(raw));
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
   * Atomic, idempotent state transition.
   * When Redis is ready, executes a single atomic Redis Lua compare-and-set (LUA_TRANSITION_CALL)
   * with zero spin-lock race window (protects concurrent answer-vs-cancel / decline-vs-answer).
   * Falls back to synchronous in-memory CAS when Redis is unavailable.
   * Returns { ok, transitioned, idempotent, reason, session }.
   */
  async function transitionCall(callId, nextState, patch = {}) {
    if (!callId) return { ok: false, transitioned: false, reason: 'missing_call_id', session: null };
    const now = nowFn();

    // 1. Primary path: atomic Redis Lua compare-and-set
    if (isRedisReady(redis) && typeof redis.eval === 'function') {
      try {
        const rawRes = await redis.eval(
          LUA_TRANSITION_CALL,
          1,
          keyCall(callId),
          String(nextState),
          String(now),
          JSON.stringify(patch && typeof patch === 'object' ? patch : {}),
          String(RINGING_REDIS_TTL_SEC),
          String(CONNECTED_REDIS_TTL_SEC),
          String(TERMINAL_TOMBSTONE_TTL_SEC)
        );
        if (rawRes) {
          const parsed = typeof rawRes === 'string' ? JSON.parse(rawRes) : rawRes;
          const session = parsed.session ? normalizeSession(parsed.session) : null;
          if (session) {
            const ttl = TERMINAL_STATES.has(session.status)
              ? TERMINAL_TOMBSTONE_TTL_SEC
              : session.status === CALL_STATES.CONNECTED
                ? CONNECTED_REDIS_TTL_SEC
                : RINGING_REDIS_TTL_SEC;
            syncLocalIndexes(session, ttl);
            if (parsed.transitioned || parsed.reason === 'expired' || parsed.reason === 'already_in_state') {
              await syncRedisIndexes(session, ttl);
            }
          }
          return {
            ok: Boolean(parsed.ok),
            transitioned: Boolean(parsed.transitioned),
            idempotent: Boolean(parsed.idempotent),
            reason: parsed.reason,
            session,
          };
        }
      } catch (err) {
        console.warn('[CallStateStore] Redis Lua CAS transition error (fallback active):', err.message);
      }
    }

    // 2. Degraded fallback: synchronous single-threaded in-memory CAS (when Redis is down/disabled)
    pruneLocal();
    const localEntry = localCalls.get(callId);
    const current = localEntry ? { ...localEntry.session } : null;
    if (!current) {
      return { ok: false, transitioned: false, reason: 'not_found', session: null };
    }

    if (current.status === CALL_STATES.RINGING && now > current.expiresAt) {
      if (nextState === CALL_STATES.ANSWERED || nextState === CALL_STATES.CONNECTED) {
        const expired = await persistSession(
          { ...current, status: CALL_STATES.MISSED, endedAt: now, endedReason: 'expired' },
          TERMINAL_TOMBSTONE_TTL_SEC
        );
        return { ok: false, transitioned: false, idempotent: false, reason: 'expired', session: expired };
      }
    }

    if (TERMINAL_STATES.has(current.status)) {
      return {
        ok: true,
        transitioned: false,
        idempotent: true,
        reason: 'already_terminal',
        session: current,
      };
    }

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
        if (existing?.tagId) await compareAndDeleteRedis(keyTag(existing.tagId), callId);
        if (existing?.ownerId) await compareAndDeleteRedis(keyUser(existing.ownerId), callId);
        if (existing?.callerSocketId) await compareAndDeleteRedis(keySocket(existing.callerSocketId), callId);
        if (existing?.recipientSocketId) await compareAndDeleteRedis(keySocket(existing.recipientSocketId), callId);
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
        let raw = null;
        if (typeof redis.eval === 'function') {
          raw = await redis.eval(LUA_GET_AND_DEL, 1, k);
        } else {
          raw = await redis.get(k);
          if (raw) {
            const deleted = await redis.del(k);
            if (!deleted) raw = null;
          }
        }
        if (raw) {
          record = JSON.parse(raw);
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
    _internal: {
      compareAndDeleteRedis,
      withCallLock,
    },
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
  LUA_TRANSITION_CALL,
  LUA_COMPARE_AND_DELETE,
  LUA_GET_AND_DEL,
};
