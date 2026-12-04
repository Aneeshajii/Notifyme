const crypto = require('crypto');
const redis = require('../redisClient');

/**
 * Distributed Redis cron lock using SET NX EX.
 * - Ensures only one instance runs a scheduled job across multi-replica deployments.
 * - When Redis is disabled/unavailable (single-instance dev), executes directly.
 */
async function withLock(name, ttlSeconds, fn, deps = {}) {
  const cacheClient = deps.redis !== undefined ? deps.redis : redis;
  const lockKey = `lock:${name}`;
  const lockToken = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.randomBytes(16).toString('hex');

  const redisReady = Boolean(cacheClient && cacheClient.status === 'ready');
  if (redisReady) {
    try {
      const acquired = await cacheClient.set(lockKey, lockToken, 'EX', Math.max(1, ttlSeconds), 'NX');
      if (acquired !== 'OK') {
        return { ran: false, skipped: true };
      }
    } catch {
      // Redis errored while acquiring lock; fail open only on single-instance fallback?
      // Better to skip this tick rather than stampede DB during a transient Redis blip.
      return { ran: false, skipped: true, error: 'lock_error' };
    }
  }

  try {
    const result = await fn();
    return { ran: true, skipped: false, degraded: !redisReady, result };
  } finally {
    if (redisReady) {
      try {
        const current = await cacheClient.get(lockKey);
        if (current === lockToken) {
          await cacheClient.del(lockKey);
        }
      } catch {}
    }
  }
}

module.exports = { withLock };
