/**
 * k6 HTTP Load Test for GetNotifye Staging API (1-lakh user peak simulation)
 *
 * Usage:
 *   k6 run -e BASE_URL=https://staging-api.example.com ringme-backend/loadtest/k6-http.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:5000').replace(/\/$/, '');
if (BASE_URL.includes('getnotifye.com') && !BASE_URL.includes('staging')) {
  throw new Error('REFUSED: Do not run k6 against production URL.');
}

const tokens = new SharedArray('tokens', () => {
  try {
    const parsed = JSON.parse(open('./tokens.staging.json'));
    return parsed.entries || [];
  } catch {
    return [];
  }
});

export const options = {
  stages: [
    { duration: '1m', target: 50 },   // warm-up
    { duration: '3m', target: 250 },  // steady peak HTTP RPS
    { duration: '2m', target: 500 },  // burst stress
    { duration: '1m', target: 0 }     // cool-down
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<400', 'p(99)<1000']
  }
};

export default function () {
  const healthRes = http.get(`${BASE_URL}/health`, { tags: { endpoint: 'health' } });
  check(healthRes, { 'health 200': (r) => r.status === 200 });

  if (tokens.length > 0) {
    const entry = tokens[(__VU + __ITER) % tokens.length];
    const authHeaders = { Authorization: `Bearer ${entry.accessToken}` };
    const scannerId = `k6-scanner-vu-${__VU}-${__ITER}`;

    // 1. Public QR tag scan (with unique scannerId so CGNAT/scanner rate limit behaves realistically)
    const scanRes = http.get(`${BASE_URL}/api/tags/${entry.tagId}?scannerId=${scannerId}`, {
      headers: { 'x-scanner-id': scannerId },
      tags: { endpoint: 'qr_scan' }
    });
    check(scanRes, { 'qr scan 200': (r) => r.status === 200 });

    // 2. Authenticated announcements check (verifies read-only hot path & 30s Redis auth cache)
    const annRes = http.get(`${BASE_URL}/api/announcements/active`, {
      headers: authHeaders,
      tags: { endpoint: 'announcements_active' }
    });
    check(annRes, { 'announcements 200': (r) => r.status === 200 });

    // 3. Authenticated paginated notifications
    const notifRes = http.get(`${BASE_URL}/api/notifications?limit=50`, {
      headers: authHeaders,
      tags: { endpoint: 'notifications' }
    });
    check(notifRes, { 'notifications 200': (r) => r.status === 200 });

    // 4. Authenticated capped messages
    const msgRes = http.get(`${BASE_URL}/api/messages/user/${entry.userId}?limit=50`, {
      headers: authHeaders,
      tags: { endpoint: 'user_messages' }
    });
    check(msgRes, { 'messages 200': (r) => r.status === 200 });
  }

  sleep(1);
}
