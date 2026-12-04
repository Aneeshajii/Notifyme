/**
 * Manual Redis reconnect verification script.
 * Usage:
 *   REDIS_URL=redis://localhost:6379 node scripts/verify-redis-reconnect.js
 * Stop Redis while running, observe degraded status, restart Redis, and confirm automatic recovery.
 */
const redis = require('../redisClient');

if (redis.status === 'disabled') {
  console.error('Set REDIS_URL before running this script.');
  process.exit(1);
}

console.log('Watching Redis status every 2s. Stop & restart Redis to verify automatic reconnect (Ctrl+C to exit)...');
setInterval(async () => {
  try {
    const pong = await redis.ping();
    console.log(`[${new Date().toISOString()}] status=${redis.status} ping=${pong}`);
  } catch (err) {
    console.log(`[${new Date().toISOString()}] status=${redis.status} degraded (${err.message})`);
  }
}, 2000);
