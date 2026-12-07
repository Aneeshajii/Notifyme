const Redis = require('ioredis');

const redisUrl = (process.env.REDIS_URL || '').trim();
const isProd = process.env.NODE_ENV === 'production';

// Retry backoff that NEVER gives up (200ms, 400ms, ... capped at 5000ms)
function redisRetryStrategy(times) {
  return Math.min(times * 200, 5000);
}

let redis;

if (!redisUrl) {
  // Never default to localhost in production; degrade gracefully when REDIS_URL is absent
  if (isProd) {
    console.warn('[Redis] REDIS_URL is not set in production; running in degraded single-instance mode.');
  }
  // Lightweight safe stub compatible with existing `redis.status === 'ready'` checks
  redis = {
    isEnabled: false,
    status: 'disabled',
    options: { retryStrategy: redisRetryStrategy, maxRetriesPerRequest: 2, enableOfflineQueue: false },
    async get() { return null; },
    async set() { return null; },
    async del() { return 0; },
    async incr() { return 1; },
    async expire() { return 0; },
    async ping() { throw new Error('Redis disabled (REDIS_URL not configured)'); },
    async call() { throw new Error('Redis disabled (REDIS_URL not configured)'); },
    async quit() { return 'OK'; },
    disconnect() {},
    on() {}
  };
} else {
  let lastWarnAt = 0;
  redis = new Redis(redisUrl, {
    connectTimeout: 5000,
    retryStrategy: redisRetryStrategy,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    reconnectOnError(err) {
      const msg = String(err?.message || '');
      return msg.includes('READONLY') || msg.includes('ECONNRESET');
    }
  });
  redis.isEnabled = true;

  redis.on('ready', () => {
    console.log('[Redis] Connected and ready');
  });

  redis.on('reconnecting', (delay) => {
    const now = Date.now();
    if (now - lastWarnAt > 30000) {
      lastWarnAt = now;
      console.warn(`[Redis] Reconnecting in ${delay}ms (running in degraded mode until recovered)...`);
    }
  });

  redis.on('error', (err) => {
    const now = Date.now();
    if (now - lastWarnAt > 30000) {
      lastWarnAt = now;
      console.warn('[Redis] Unavailable (degraded fallback active):', err?.message || err);
    }
  });
}

redis._retryStrategy = redisRetryStrategy;
module.exports = redis;
