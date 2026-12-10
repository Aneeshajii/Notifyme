const fallbackCounters = new Map();

/**
 * Maps numeric 0-100 risk scores to canonical threat classification labels.
 * 0-29: LOW, 30-59: MEDIUM, 60-79: HIGH, 80-100: CRITICAL
 */
function classifyRiskScore(score) {
  const num = Number.isFinite(Number(score)) ? Number(score) : 0;
  if (num >= 80) return 'CRITICAL';
  if (num >= 60) return 'HIGH';
  if (num >= 30) return 'MEDIUM';
  return 'LOW';
}

/**
 * Computes a deterministic 0-100 risk score incorporating behavior, repetition, target sensitivity, and access denials.
 */
function computeRiskScore({
  baseScore = 10,
  repeatedAttempts = 1,
  targetedProtectedResource = false,
  accessDenied = false,
  multipleCategories = false,
} = {}) {
  let score = Math.max(0, Number(baseScore) || 0);
  const repeats = Math.max(1, Number(repeatedAttempts) || 1);

  if (repeats >= 2) {
    // +10 per additional attempt in window, up to +30; 3+ attempts guarantee significant escalation
    score += Math.min(30, (repeats - 1) * 10);
  }
  if (targetedProtectedResource) score += 15;
  if (accessDenied) score += 10;
  if (multipleCategories) score += 10;

  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Increments a Redis sliding/window counter (with bounded in-memory fallback when Redis is unavailable).
 */
async function incrementAttemptCounter({ redis, key, windowSeconds = 600 }) {
  if (!key) return 1;
  const ttl = Math.max(10, Number(windowSeconds) || 600);

  if (redis && redis.status === 'ready' && typeof redis.incr === 'function') {
    try {
      const count = await redis.incr(key);
      if (count === 1 && typeof redis.expire === 'function') {
        await redis.expire(key, ttl);
      }
      return Number(count) || 1;
    } catch {
      // Fall through cleanly to local fallback counter
    }
  }

  const now = Date.now();
  const entry = fallbackCounters.get(key);
  if (!entry || entry.expiresAt <= now) {
    if (fallbackCounters.size >= 5000) {
      const firstKey = fallbackCounters.keys().next().value;
      if (firstKey) fallbackCounters.delete(firstKey);
    }
    fallbackCounters.set(key, { count: 1, expiresAt: now + ttl * 1000 });
    return 1;
  }

  entry.count += 1;
  return entry.count;
}

function isAutoSuspendEnabled() {
  return String(process.env.AUTO_SUSPEND_ON_ABUSE || 'false').toLowerCase() === 'true';
}

module.exports = {
  classifyRiskScore,
  computeRiskScore,
  incrementAttemptCounter,
  isAutoSuspendEnabled,
};
