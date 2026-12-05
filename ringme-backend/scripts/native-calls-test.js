/**
 * Automated Verification Suite for Phase 2 — Native Incoming VoIP Call Backend Foundation
 * Tests: Device registration/refresh/unregister/ownership, minimized FCM & APNs VoIP payloads,
 * Redis-authoritative call state machine, idempotent transitions, expiry, single-use declineRef,
 * multi-device routing & deduplication, Expo receipt polling, invalid-token cleanup,
 * multi-instance Redis coordination, and Socket.IO Redis adapter wiring.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { createCallStateStore, CALL_STATES } = require('../utils/callStateStore');
const {
  createPushDispatchService,
  buildFcmCallPayload,
  buildApnsVoipCallPayload,
  buildExpoCallPayload,
  FORBIDDEN_PAYLOAD_KEYS,
} = require('../utils/pushDispatchService');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err.message}`);
  }
}

// Lightweight in-memory mock Redis supporting get/set(EX,PX,NX)/del/hset/hgetall/hdel/expire
function createMockRedis() {
  const kv = new Map();
  const hashes = new Map();
  return {
    status: 'ready',
    async get(k) {
      return kv.has(k) ? kv.get(k) : null;
    },
    async set(k, v, ...args) {
      const hasNx = args.includes('NX');
      if (hasNx && kv.has(k)) return null;
      kv.set(k, v);
      return 'OK';
    },
    async del(k) {
      const existed = kv.delete(k) || hashes.delete(k);
      return existed ? 1 : 0;
    },
    async expire() { return 1; },
    async hset(k, field, val) {
      if (!hashes.has(k)) hashes.set(k, new Map());
      hashes.get(k).set(field, val);
      return 1;
    },
    async hgetall(k) {
      const m = hashes.get(k);
      if (!m) return {};
      return Object.fromEntries(m.entries());
    },
    async hdel(k, field) {
      const m = hashes.get(k);
      if (!m) return 0;
      return m.delete(field) ? 1 : 0;
    },
  };
}

(async () => {
  console.log('\n=== GetNotifye Native Incoming VoIP Call Backend Suite (Phase 2) ===\n');

  await runTest('1. Device endpoints: strict sanitization, safe formatting (never exposes raw tokens), rate-limited & JWT-scoped', () => {
    const pushRouter = require('../routes/push');
    const { sanitizeDeviceId, sanitizeOptionalToken, formatSafeDevice } = pushRouter._helpers;

    assert.strictEqual(sanitizeDeviceId('pixel-9-pro_01:abc'), 'pixel-9-pro_01:abc');
    assert.strictEqual(sanitizeDeviceId('bad device id!'), null);
    assert.strictEqual(sanitizeDeviceId(''), null);
    assert.strictEqual(sanitizeOptionalToken('   '), null);
    assert.strictEqual(sanitizeOptionalToken('tok_123'), 'tok_123');

    const safe = formatSafeDevice({
      id: 'd1',
      deviceId: 'dev-1',
      platform: 'android',
      fcmToken: 'secret-fcm-token',
      apnsVoipToken: null,
      expoPushToken: 'ExponentPushToken[secret]',
      appVersion: '1.0.10',
      isActive: true,
      isAvailable: true,
      tokenUpdatedAt: new Date(),
      updatedAt: new Date(),
    });
    assert.strictEqual(safe.hasFcmToken, true);
    assert.strictEqual(safe.hasExpoPushToken, true);
    assert.strictEqual(safe.hasApnsVoipToken, false);
    assert.strictEqual('fcmToken' in safe, false, 'Formatted device must never expose raw fcmToken');
    assert.strictEqual('expoPushToken' in safe, false, 'Formatted device must never expose raw expoPushToken');
    assert.strictEqual('apnsVoipToken' in safe, false, 'Formatted device must never expose raw apnsVoipToken');

    const pushSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'push.js'), 'utf8');
    assert.strictEqual(pushSrc.includes("router.post('/devices', verifyToken, pushDeviceLimiter"), true);
    assert.strictEqual(pushSrc.includes("router.patch('/devices/:deviceId/token', verifyToken, pushDeviceLimiter"), true);
    assert.strictEqual(pushSrc.includes("router.patch('/devices/:deviceId/availability', verifyToken, pushDeviceLimiter"), true);
    assert.strictEqual(pushSrc.includes("router.delete('/devices/:deviceId', verifyToken, pushDeviceLimiter"), true);
    assert.strictEqual(pushSrc.includes("router.post(['/subscribe', '/register-device'], verifyToken, pushDeviceLimiter"), true, 'Legacy endpoint preserved & rate-limited');
    assert.strictEqual(pushSrc.includes('detachTokensFromOtherUsers'), true, 'Must detach duplicate token from prior user on shared device');
  });

  await runTest('2. Payload builders (FCM, APNs VoIP, Expo) enforce Rule C minimization (zero callerId/scannerId/SDP/secrets)', () => {
    const fcm = buildFcmCallPayload({
      type: 'CALL',
      callId: '550e8400-e29b-41d4-a716-446655440000',
      tagName: 'Honda Civic',
      sessionRef: 'ref123',
      expiresAt: 1700000000000,
      declineRef: 'decl_abc',
    });
    assert.strictEqual(fcm.android.priority, 'high');
    assert.strictEqual(fcm.data.type, 'CALL');
    assert.strictEqual(fcm.data.callId, '550e8400-e29b-41d4-a716-446655440000');
    assert.strictEqual(fcm.data.tagName, 'Honda Civic');
    assert.strictEqual(fcm.data.sessionRef, 'ref123');
    assert.strictEqual(fcm.data.declineRef, 'decl_abc');
    for (const forbidden of FORBIDDEN_PAYLOAD_KEYS) {
      assert.strictEqual(forbidden in fcm.data, false, `FCM payload must not contain ${forbidden}`);
    }

    const apns = buildApnsVoipCallPayload({
      callId: '550e8400-e29b-41d4-a716-446655440000',
      tagName: 'Honda Civic',
      sessionRef: 'ref123',
      expiresAt: 1700000000000,
    });
    assert.strictEqual(apns.type, 'CALL');
    assert.strictEqual('declineRef' in apns, false);
    for (const forbidden of FORBIDDEN_PAYLOAD_KEYS) {
      assert.strictEqual(forbidden in apns, false, `APNs VoIP payload must not contain ${forbidden}`);
    }

    const expo = buildExpoCallPayload({
      to: 'ExponentPushToken[abc]',
      type: 'CALL',
      callId: '550e8400-e29b-41d4-a716-446655440000',
      tagName: 'Honda Civic',
      sessionRef: 'ref123',
      expiresAt: 1700000000000,
    });
    for (const forbidden of FORBIDDEN_PAYLOAD_KEYS) {
      assert.strictEqual(forbidden in expo.data, false, `Expo payload must not contain ${forbidden}`);
    }
  });

  await runTest('3. Call state machine: UUID v4 callId, legacy callId compat, atomic idempotent answer/decline/cancel/end', async () => {
    const mockRedis = createMockRedis();
    const store = createCallStateStore({ redis: mockRedis });

    const c1 = await store.createCall({
      callerSocketId: 'sock-caller-1',
      scannerId: 'scan-1',
      tagId: 'tag-1',
      ownerId: 'owner-1',
      tagName: 'My Car',
      signalData: { type: 'offer', sdp: 'v=0...' },
    });
    assert.match(c1.callId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'Generated callId must be UUID v4');
    assert.strictEqual(c1.status, CALL_STATES.RINGING);
    assert.strictEqual(await store.isTagBusy('tag-1', 'other-sock'), true);
    assert.strictEqual(await store.isTagBusy('tag-1', 'sock-caller-1'), false);

    // Answer twice -> first transitions, second is idempotent no-op
    const ans1 = await store.transitionCall(c1.callId, CALL_STATES.ANSWERED, { recipientSocketId: 'sock-owner-1' });
    assert.strictEqual(ans1.ok, true);
    assert.strictEqual(ans1.transitioned, true);
    const ans2 = await store.transitionCall(c1.callId, CALL_STATES.ANSWERED, { recipientSocketId: 'sock-owner-1' });
    assert.strictEqual(ans2.ok, true);
    assert.strictEqual(ans2.transitioned, false);
    assert.strictEqual(ans2.idempotent, true);

    // Connect -> End -> second End is idempotent no-op
    const conn = await store.transitionCall(c1.callId, CALL_STATES.CONNECTED, { answerSignal: { type: 'answer' } });
    assert.strictEqual(conn.ok, true);
    assert.strictEqual(conn.transitioned, true);
    const end1 = await store.transitionCall(c1.callId, CALL_STATES.ENDED);
    assert.strictEqual(end1.ok, true);
    assert.strictEqual(end1.transitioned, true);
    const end2 = await store.transitionCall(c1.callId, CALL_STATES.ENDED);
    assert.strictEqual(end2.ok, true);
    assert.strictEqual(end2.transitioned, false);
    assert.strictEqual(end2.reason, 'already_terminal');

    // Declined call rejects subsequent answer
    const c2 = await store.createCall({
      callId: 'call_1700000000000_legacy01', // Condition 6: legacy call_* ID still works
      callerSocketId: 'sock-caller-2',
      tagId: 'tag-2',
      ownerId: 'owner-2',
    });
    const dec1 = await store.transitionCall(c2.callId, CALL_STATES.DECLINED);
    assert.strictEqual(dec1.transitioned, true);
    const dec2 = await store.transitionCall(c2.callId, CALL_STATES.DECLINED);
    assert.strictEqual(dec2.transitioned, false);
    assert.strictEqual(dec2.idempotent, true);
    const lateAns = await store.transitionCall(c2.callId, CALL_STATES.ANSWERED);
    assert.strictEqual(lateAns.transitioned, false);
    assert.strictEqual(lateAns.reason, 'already_terminal');
    assert.strictEqual(await store.isTagBusy('tag-2'), false);
  });

  await runTest('4. Expired calls: ringing call past expiresAt rejects answer and auto-transitions to missed', async () => {
    const mockRedis = createMockRedis();
    let fakeNow = 1000000;
    const store = createCallStateStore({ redis: mockRedis, nowFn: () => fakeNow });

    const call = await store.createCall({
      callerSocketId: 'sock-exp-1',
      tagId: 'tag-exp-1',
      ownerId: 'owner-exp-1',
      ringTimeoutMs: 45000,
    });
    fakeNow += 50000; // Past 45s ring deadline

    const ans = await store.transitionCall(call.callId, CALL_STATES.ANSWERED);
    assert.strictEqual(ans.ok, false);
    assert.strictEqual(ans.reason, 'expired');
    assert.strictEqual(ans.session.status, CALL_STATES.MISSED);
    assert.strictEqual(await store.isTagBusy('tag-exp-1'), false);
  });

  await runTest('5. Condition 5: Single-use per-call declineRef bound to callId+deviceId+userId rejects replay & mismatch', async () => {
    const mockRedis = createMockRedis();
    const store = createCallStateStore({ redis: mockRedis });

    const ref = await store.issueDeclineRef({ callId: 'call-uuid-1', deviceId: 'dev-android-1', userId: 'u-1', ttlSeconds: 90 });
    assert.ok(ref && ref.length >= 32);

    // Wrong callId must fail (and note: consumption only succeeds if valid; wrong callId still invalidates or rejects)
    const ref2 = await store.issueDeclineRef({ callId: 'call-uuid-2', deviceId: 'dev-android-1', userId: 'u-1' });
    const badMatch = await store.consumeDeclineRef(ref2, 'wrong-call-id');
    assert.strictEqual(badMatch.valid, false);
    assert.strictEqual(badMatch.reason, 'call_mismatch');

    // Valid consume works once, replay rejected
    const ok1 = await store.consumeDeclineRef(ref, 'call-uuid-1');
    assert.strictEqual(ok1.valid, true);
    assert.strictEqual(ok1.deviceId, 'dev-android-1');
    assert.strictEqual(ok1.userId, 'u-1');

    const replay = await store.consumeDeclineRef(ref, 'call-uuid-1');
    assert.strictEqual(replay.valid, false);
  });

  await runTest('6. Multi-instance Redis coordination: Instance A creates call, Instance B reads/answers/adds ICE candidate', async () => {
    const sharedRedis = createMockRedis();
    const instanceA = createCallStateStore({ redis: sharedRedis });
    const instanceB = createCallStateStore({ redis: sharedRedis });

    const created = await instanceA.createCall({
      callerSocketId: 'sock-A',
      tagId: 'tag-multi',
      ownerId: 'owner-multi',
      signalData: { sdp: 'offer-from-A' },
    });

    const fetchedByB = await instanceB.getCall(created.callId);
    assert.strictEqual(fetchedByB.signalData.sdp, 'offer-from-A');

    await instanceB.appendCandidate(created.callId, 'recipient', { candidate: 'cand-B-1' });
    const trans = await instanceB.transitionCall(created.callId, CALL_STATES.CONNECTED, {
      recipientSocketId: 'sock-B',
      answerSignal: { sdp: 'answer-from-B' },
    });
    assert.strictEqual(trans.transitioned, true);

    const seenByA = await instanceA.getCall(created.callId);
    assert.strictEqual(seenByA.status, CALL_STATES.CONNECTED);
    assert.strictEqual(seenByA.answerSignal.sdp, 'answer-from-B');
    assert.strictEqual(seenByA.recipientCandidates.length, 1);
  });

  await runTest('7. Multi-device push dispatch: per-device routing, zero duplicate delivery, Condition 4 no VoIP on cancel, dedupe', async () => {
    const mockRedis = createMockRedis();
    const fcmSent = [];
    const apnsSent = [];
    const expoSent = [];

    const fakePrisma = {
      device: {
        async findMany() {
          return [
            {
              id: 'd-android',
              userId: 'u1',
              deviceId: 'dev-android-1',
              platform: 'android',
              fcmToken: 'fcm-tok-1',
              apnsVoipToken: null,
              expoPushToken: 'ExponentPushToken[android-1]',
              isActive: true,
              isAvailable: true,
            },
            {
              id: 'd-ios',
              userId: 'u1',
              deviceId: 'dev-ios-1',
              platform: 'ios',
              fcmToken: null,
              apnsVoipToken: 'apns-voip-tok-1',
              expoPushToken: 'ExponentPushToken[ios-1]',
              isActive: true,
              isAvailable: true,
            },
          ];
        },
        async updateMany() { return { count: 0 }; },
      },
      pushSubscription: {
        async findMany() {
          return [
            // Already covered by d-android -> MUST be skipped
            { userId: 'u1', endpoint: 'ExponentPushToken[android-1]', p256dh: 'android', auth: 'expo' },
            // Legacy v1.0.9 phone NOT in Device table -> MUST receive Expo fallback
            { userId: 'u1', endpoint: 'ExponentPushToken[legacy-v109]', p256dh: 'android', auth: 'expo' },
          ];
        },
        async deleteMany() { return { count: 0 }; },
      },
    };

    const dispatcher = createPushDispatchService({
      prisma: fakePrisma,
      redis: mockRedis,
      fcmSender: {
        isConfigured: () => true,
        async sendDataMessage(token, payload) {
          fcmSent.push({ token, payload });
          return { ok: true };
        },
      },
      apnsVoipSender: async (token, payload) => {
        apnsSent.push({ token, payload });
        return { ok: true, status: 200 };
      },
      httpPost: async (url, body) => {
        if (url.includes('/push/send')) {
          expoSent.push(...body);
          return { data: { data: body.map((_, i) => ({ status: 'ok', id: `tkt-${i}` })) } };
        }
        return { data: { data: {} } };
      },
    });

    // 1. Incoming CALL: 1 FCM (android), 1 APNs VoIP (ios), 1 Expo (legacy v1.0.9) = 3 total, ZERO duplicates
    const res1 = await dispatcher.dispatchCallPush('u1', {
      type: 'CALL',
      callId: 'uuid-call-1',
      tagName: 'Tesla',
      sessionRef: 'sref-1',
      expiresAt: Date.now() + 45000,
    });
    assert.strictEqual(res1.sent, 3);
    assert.strictEqual(fcmSent.length, 1);
    assert.strictEqual(apnsSent.length, 1);
    assert.strictEqual(expoSent.length, 1);
    assert.strictEqual(expoSent[0].to, 'ExponentPushToken[legacy-v109]', 'Covered Android/iOS devices must NOT receive duplicate Expo push');

    // 2. Duplicate dispatch for same callId+type must be deduped completely
    const dupRes = await dispatcher.dispatchCallPush('u1', {
      type: 'CALL',
      callId: 'uuid-call-1',
      tagName: 'Tesla',
      sessionRef: 'sref-1',
    });
    assert.strictEqual(dupRes.sent, 0);
    assert.strictEqual(dupRes.deduped, 3);

    // 3. Condition 4: CALL_CANCELLED must NEVER send APNs VoIP push
    const cancelRes = await dispatcher.dispatchCallPush('u1', {
      type: 'CALL_CANCELLED',
      callId: 'uuid-call-1',
      tagName: 'Tesla',
      sessionRef: 'sref-1',
    });
    assert.strictEqual(apnsSent.length, 1, 'APNs VoIP must NEVER be called for CALL_CANCELLED');
    assert.strictEqual(fcmSent.length, 2, 'Android receives FCM CALL_CANCELLED');
    assert.strictEqual(cancelRes.sent, 3, 'iOS + legacy receive normal Expo cancellation, Android receives FCM');
  });

  await runTest('8. Invalid token cleanup across FCM, APNs VoIP (410/BadDeviceToken), Expo tickets & Expo async receipts', async () => {
    const mockRedis = createMockRedis();
    const clearedTokens = [];
    const deletedSubs = [];

    const fakePrisma = {
      device: {
        async findMany() {
          return [
            { id: 'd1', userId: 'u2', deviceId: 'dev-a', platform: 'android', fcmToken: 'dead-fcm', expoPushToken: null, isActive: true, isAvailable: true },
            { id: 'd2', userId: 'u2', deviceId: 'dev-i', platform: 'ios', apnsVoipToken: 'dead-apns', expoPushToken: null, isActive: true, isAvailable: true },
            { id: 'd3', userId: 'u2', deviceId: 'dev-e', platform: 'android', fcmToken: null, expoPushToken: 'ExponentPushToken[async-dead]', isActive: true, isAvailable: true },
          ];
        },
        async updateMany({ where }) {
          clearedTokens.push(where);
          return { count: 1 };
        },
      },
      pushSubscription: {
        async findMany() { return []; },
        async deleteMany({ where }) {
          deletedSubs.push(where);
          return { count: 1 };
        },
      },
    };

    const dispatcher = createPushDispatchService({
      prisma: fakePrisma,
      redis: mockRedis,
      fcmSender: {
        isConfigured: () => true,
        async sendDataMessage() {
          return { ok: false, errorCode: 'messaging/registration-token-not-registered', invalidToken: true, retryable: false };
        },
      },
      apnsVoipSender: async () => ({ ok: false, status: 410, reason: 'Unregistered', invalidToken: true, retryable: false }),
      httpPost: async (url) => {
        if (url.includes('/push/send')) {
          return { data: { data: [{ status: 'ok', id: 'ticket-async-1' }] } };
        }
        if (url.includes('/push/getReceipts')) {
          return {
            data: {
              data: {
                'ticket-async-1': { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } },
              },
            },
          };
        }
        return { data: { data: {} } };
      },
    });

    const sendRes = await dispatcher.dispatchCallPush('u2', {
      type: 'CALL',
      callId: 'uuid-dead-1',
      tagName: 'Bike',
    });
    assert.strictEqual(sendRes.invalidated, 2, 'Dead FCM + APNs tokens must be invalidated immediately');
    assert.ok(clearedTokens.some((w) => w.fcmToken === 'dead-fcm'));
    assert.ok(clearedTokens.some((w) => w.apnsVoipToken === 'dead-apns'));

    // Now poll Expo receipts -> should invalidate ExponentPushToken[async-dead]
    const receiptRes = await dispatcher.pollExpoPushReceipts();
    assert.strictEqual(receiptRes.checked, 1);
    assert.strictEqual(receiptRes.invalidated, 1);
    assert.ok(clearedTokens.some((w) => w.expoPushToken === 'ExponentPushToken[async-dead]'));
    assert.ok(deletedSubs.some((w) => w.endpoint === 'ExponentPushToken[async-dead]'));
  });

  await runTest('9. Socket.IO Redis adapter (dedicated pub/sub clients) & unauthorized call guards wired in index.js & calls.js', () => {
    const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.strictEqual(indexSrc.includes("require('@socket.io/redis-adapter')"), true, 'Socket.IO Redis adapter must be wired');
    assert.strictEqual(indexSrc.includes('socketPubClient.duplicate()'), true, 'Dedicated pub/sub clients required');
    assert.strictEqual(indexSrc.includes('callStateStore.createCall'), true, 'call-owner must use callStateStore');
    assert.strictEqual(indexSrc.includes("type: 'CALL',\n          callId,\n          tagName: tag.name"), true, 'CALL push payload must be minimized (no callerId/scannerId)');

    const callsSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'calls.js'), 'utf8');
    assert.strictEqual(callsSrc.includes("router.post('/decline-by-ref'"), true, 'Single-use decline-by-ref endpoint required');
    assert.strictEqual(callsSrc.includes('verifyCallParticipant(req, session)'), true, 'Call endpoints must authorize participant');
    assert.strictEqual(callsSrc.includes('res.status(410)'), true, 'Expired/ended calls must reject answer with 410');
  });

  console.log(`\nPhase 2 Native Calls Suite Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
