const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const redis = require('../redisClient');

/**
 * Creates an express-rate-limit middleware backed by Redis when connected,
 * with graceful fallback to in-memory store when Redis is unavailable so
 * requests never crash during local dev or Redis outages.
 */
function createSafeRedisStore(prefix) {
  let redisStore = null;
  const fallbackStore = new Map(); // key -> { totalHits, resetTime }

  const getRedisStore = () => {
    if (redis && redis.status === 'ready') {
      if (!redisStore) {
        redisStore = new RedisStore({
          prefix,
          sendCommand: (...args) => redis.call(...args)
        });
      }
      return redisStore;
    }
    return null;
  };

  let windowMs = 60 * 60 * 1000;

  return {
    init(options) {
      windowMs = options.windowMs;
    },
    async increment(key) {
      const active = getRedisStore();
      if (active) {
        try {
          if (typeof active.init === 'function' && !active._inited) {
            active.init({ windowMs });
            active._inited = true;
          }
          return await active.increment(key);
        } catch {
          // Fall back cleanly to memory
        }
      }
      const now = Date.now();
      const existing = fallbackStore.get(key);
      if (!existing || existing.resetTime.getTime() <= now) {
        const entry = { totalHits: 1, resetTime: new Date(now + windowMs) };
        fallbackStore.set(key, entry);
        if (fallbackStore.size > 10000) {
          for (const [k, v] of fallbackStore.entries()) {
            if (v.resetTime.getTime() <= now) fallbackStore.delete(k);
          }
        }
        return entry;
      }
      existing.totalHits += 1;
      return existing;
    },
    async decrement(key) {
      const active = getRedisStore();
      if (active) {
        try {
          return await active.decrement(key);
        } catch {}
      }
      const existing = fallbackStore.get(key);
      if (existing && existing.totalHits > 0) existing.totalHits -= 1;
    },
    async resetKey(key) {
      const active = getRedisStore();
      if (active) {
        try {
          return await active.resetKey(key);
        } catch {}
      }
      fallbackStore.delete(key);
    }
  };
}

function createRedisLimiter({ prefix, windowMs, max, keyGenerator, message, skip }) {
  const opts = {
    windowMs,
    max,
    store: createSafeRedisStore(prefix),
    keyGenerator: keyGenerator || ((req) => ipKeyGenerator(req.ip || '')),
    standardHeaders: true,
    legacyHeaders: false,
    message: message || { message: 'Too many requests. Please try again later.' }
  };
  if (typeof skip === 'function') opts.skip = skip;
  return rateLimit(opts);
}

module.exports = { createRedisLimiter, createSafeRedisStore, ipKeyGenerator };
