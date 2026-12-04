/**
 * Socket.IO Concurrent Connection Harness (5,000–10,000 online owner simulation)
 *
 * Requires `socket.io-client` installed in a dev/staging test environment:
 *   npm install --no-save socket.io-client
 *
 * Usage:
 *   STAGING_ONLY=true BASE_URL=https://staging-api.example.com TARGET_SOCKETS=5000 node loadtest/socket-test.js
 */
const fs = require('fs');
const path = require('path');

if (process.env.STAGING_ONLY !== 'true') {
  console.error('REFUSED: Set STAGING_ONLY=true and point BASE_URL to an isolated staging server.');
  process.exit(1);
}

const BASE_URL = (process.env.BASE_URL || 'http://localhost:5000').replace(/\/$/, '');
if (BASE_URL.includes('getnotifye.com') && !BASE_URL.includes('staging')) {
  console.error('REFUSED: Do not run socket load test against production.');
  process.exit(1);
}

let io;
try {
  ({ io } = require('socket.io-client'));
} catch {
  console.error('Install socket.io-client first (in staging runner): npm install --no-save socket.io-client');
  process.exit(1);
}

const tokensPath = path.join(__dirname, 'tokens.staging.json');
const tokensData = fs.existsSync(tokensPath) ? JSON.parse(fs.readFileSync(tokensPath, 'utf8')) : { entries: [] };
const entries = tokensData.entries || [];
if (!entries.length) {
  console.error('No tokens found. Run loadtest/seed-and-tokens.js against staging first.');
  process.exit(1);
}

const TARGET = Math.max(1, parseInt(process.env.TARGET_SOCKETS || '1000', 10));
const RAMP_PER_SEC = Math.max(10, parseInt(process.env.RAMP_PER_SEC || '100', 10));
const HOLD_SECONDS = Math.max(10, parseInt(process.env.HOLD_SECONDS || '60', 10));

const sockets = [];
let connected = 0;
let errors = 0;

console.log(`[SocketLoad] Connecting ${TARGET} WebSocket clients to ${BASE_URL} at ${RAMP_PER_SEC}/sec...`);
const startTs = Date.now();

let launched = 0;
const rampTimer = setInterval(() => {
  const batch = Math.min(RAMP_PER_SEC, TARGET - launched);
  for (let i = 0; i < batch; i++) {
    const idx = launched++;
    const entry = entries[idx % entries.length];
    const s = io(BASE_URL, {
      transports: ['websocket'],
      reconnection: false,
      timeout: 15000
    });
    s.on('connect', () => {
      connected += 1;
      s.emit('join-owner-room', { userId: entry.userId, token: entry.accessToken });
    });
    s.on('connect_error', () => {
      errors += 1;
    });
    sockets.push(s);
  }

  console.log(`[SocketLoad] launched=${launched}/${TARGET} connected=${connected} errors=${errors}`);

  if (launched >= TARGET) {
    clearInterval(rampTimer);
    console.log(`[SocketLoad] Ramp finished in ${((Date.now() - startTs) / 1000).toFixed(1)}s. Holding for ${HOLD_SECONDS}s...`);
    setTimeout(() => {
      const successRate = ((connected / TARGET) * 100).toFixed(2);
      const passed = connected >= TARGET * 0.99 && errors <= TARGET * 0.01;
      console.log(`[SocketLoad] SUMMARY: target=${TARGET} connected=${connected} (${successRate}%) errors=${errors} result=${passed ? 'PASS' : 'FAIL'}`);
      for (const s of sockets) s.disconnect();
      process.exit(passed ? 0 : 1);
    }, HOLD_SECONDS * 1000);
  }
}, 1000);
