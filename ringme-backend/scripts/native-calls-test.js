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

const {
  createCallStateStore,
  CALL_STATES,
  LUA_TRANSITION_CALL,
  LUA_COMPARE_AND_DELETE,
  LUA_GET_AND_DEL,
} = require('../utils/callStateStore');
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

// Lightweight in-memory mock Redis supporting get/set(EX,PX,NX)/del/hset/hgetall/hdel/expire/eval
function createMockRedis() {
  const kv = new Map();
  const hashes = new Map();
  const stats = { evalCalls: 0, casCalls: 0, cadCalls: 0, getDelCalls: 0, lockSets: 0 };
  const terminal = new Set(['declined', 'cancelled', 'missed', 'ended']);
  const allowed = {
    ringing: new Set(['answered', 'connected', 'declined', 'cancelled', 'missed', 'ended']),
    answered: new Set(['connected', 'ended', 'cancelled', 'missed']),
    connected: new Set(['ended']),
  };

  return {
    status: 'ready',
    _kv: kv,
    _stats: stats,
    async get(k) {
      return kv.has(k) ? kv.get(k) : null;
    },
    async set(k, v, ...args) {
      if (String(k).startsWith('call:lock:')) stats.lockSets += 1;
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
    async eval(script, numKeys, ...rest) {
      stats.evalCalls += 1;
      const keys = rest.slice(0, numKeys);
      const argv = rest.slice(numKeys);

      // Emulate LUA_COMPARE_AND_DELETE atomically
      if (script === LUA_COMPARE_AND_DELETE) {
        stats.cadCalls += 1;
        const [k] = keys;
        const [expected] = argv;
        if (kv.has(k) && String(kv.get(k)) === String(expected)) {
          kv.delete(k);
          return 1;
        }
        return 0;
      }

      // Emulate LUA_GET_AND_DEL atomically
      if (script === LUA_GET_AND_DEL) {
        stats.getDelCalls += 1;
        const [k] = keys;
        if (!kv.has(k)) return null;
        const val = kv.get(k);
        kv.delete(k);
        return val;
      }

      // Emulate LUA_TRANSITION_CALL atomically (single synchronous turn = atomic CAS)
      if (script === LUA_TRANSITION_CALL) {
        stats.casCalls += 1;
        const [k] = keys;
        const [nextState, nowStr, patchJson] = argv;
        const raw = kv.has(k) ? kv.get(k) : null;
        if (!raw) {
          return JSON.stringify({ ok: false, transitioned: false, idempotent: false, reason: 'not_found' });
        }
        const cur = JSON.parse(raw);
        const nowMs = Number(nowStr);
        const patch = JSON.parse(patchJson || '{}');

        if (cur.status === 'ringing' && cur.expiresAt && nowMs > Number(cur.expiresAt)) {
          if (nextState === 'answered' || nextState === 'connected') {
            cur.status = 'missed';
            cur.endedAt = nowMs;
            cur.endedReason = 'expired';
            kv.set(k, JSON.stringify(cur));
            return JSON.stringify({ ok: false, transitioned: false, idempotent: false, reason: 'expired', session: cur });
          }
        }
        if (terminal.has(cur.status)) {
          return JSON.stringify({ ok: true, transitioned: false, idempotent: true, reason: 'already_terminal', session: cur });
        }
        if (cur.status === nextState) {
          for (const [pk, pv] of Object.entries(patch)) {
            if (!['callId', 'status', 'sessionRef', 'callerToken'].includes(pk)) cur[pk] = pv;
          }
          kv.set(k, JSON.stringify(cur));
          return JSON.stringify({ ok: true, transitioned: false, idempotent: true, reason: 'already_in_state', session: cur });
        }
        if (!allowed[cur.status] || !allowed[cur.status].has(nextState)) {
          return JSON.stringify({
            ok: false,
            transitioned: false,
            idempotent: false,
            reason: `invalid_transition:${cur.status}->${nextState}`,
            session: cur,
          });
        }
        for (const [pk, pv] of Object.entries(patch)) {
          if (!['callId', 'status', 'sessionRef', 'callerToken'].includes(pk)) cur[pk] = pv;
        }
        cur.status = nextState;
        if (nextState === 'answered' && !cur.answeredAt) cur.answeredAt = nowMs;
        if (nextState === 'connected' && !cur.startedAt) cur.startedAt = nowMs;
        if (terminal.has(nextState) && !cur.endedAt) cur.endedAt = nowMs;
        kv.set(k, JSON.stringify(cur));
        return JSON.stringify({ ok: true, transitioned: true, idempotent: false, reason: 'transitioned', session: cur });
      }

      throw new Error('Unsupported Lua script in mock Redis');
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

  await runTest('10. Phase 3: fcmService builds high-priority data-only HTTP v1 messages (TTL <= 45s, zero notification key) and classifies errors', async () => {
    const fcmService = require('../utils/fcmService');

    const msg = fcmService.buildAdminMessage('fcm-device-token-1', {
      android: { priority: 'high', ttl: 999999 }, // must clamp to 45000
      data: {
        type: 'CALL',
        callId: '550e8400-e29b-41d4-a716-446655440000',
        tagName: 'Sedan',
        sessionRef: 'ref-xyz',
        expiresAt: 1700000045000,
        declineRef: 'decl-999',
      },
    });
    assert.strictEqual(msg.token, 'fcm-device-token-1');
    assert.strictEqual(msg.android.priority, 'high');
    assert.strictEqual(msg.android.ttl, 45000, 'FCM call TTL must be clamped <= 45000ms');
    assert.strictEqual('notification' in msg, false, 'FCM call message MUST be data-only (no notification block)');
    assert.strictEqual(typeof msg.data.expiresAt, 'string', 'All FCM data values must be strings');
    assert.strictEqual(msg.data.declineRef, 'decl-999');

    const permErr = fcmService.classifyFcmError({ code: 'messaging/registration-token-not-registered', message: 'not found' });
    assert.strictEqual(permErr.invalidToken, true);
    assert.strictEqual(permErr.retryable, false);

    const tempErr = fcmService.classifyFcmError({ code: 'messaging/server-unavailable', message: 'unavailable' });
    assert.strictEqual(tempErr.invalidToken, false);
    assert.strictEqual(tempErr.retryable, true);

    // Behavioral sendDataMessage with mocked Admin messaging
    let sentArg = null;
    const okRes = await fcmService.sendDataMessage(
      'tok-ok',
      buildFcmCallPayload({ type: 'CALL', callId: 'uuid-1', tagName: 'SUV', sessionRef: 's1', expiresAt: 1700000000000 }),
      {
        messaging: {
          async send(m) {
            sentArg = m;
            return 'projects/demo/messages/123';
          },
        },
      }
    );
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.messageId, 'projects/demo/messages/123');
    assert.strictEqual('notification' in sentArg, false);

    // Timeout classification
    const timeoutRes = await fcmService.sendDataMessage(
      'tok-slow',
      buildFcmCallPayload({ type: 'CALL', callId: 'uuid-2', tagName: 'SUV' }),
      {
        timeoutMs: 25,
        messaging: {
          send() { return new Promise(() => {}); },
        },
      }
    );
    assert.strictEqual(timeoutRes.ok, false);
    assert.strictEqual(timeoutRes.retryable, true);

    // Behavioral firebase-admin v13 modular init check using ephemeral generated RSA key (no real secrets)
    const crypto = require('crypto');
    const { getApps, deleteApp } = require('firebase-admin/app');
    const prevB64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
    const prevJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    try {
      const { privateKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      });
      const dummySa = {
        type: 'service_account',
        project_id: 'unit-test-dummy',
        private_key_id: 'dummy-kid',
        private_key: privateKey,
        client_email: 'dummy@unit-test-dummy.iam.gserviceaccount.com',
      };
      process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 = Buffer.from(JSON.stringify(dummySa)).toString('base64');
      delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      delete require.cache[require.resolve('../utils/fcmService')];
      const freshFcm = require('../utils/fcmService');
      assert.strictEqual(freshFcm.isConfigured(), true, 'fcmService must initialize cleanly on firebase-admin v13');
    } finally {
      if (prevB64 === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
      else process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 = prevB64;
      if (prevJson === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevJson;
      for (const a of getApps()) {
        await deleteApp(a).catch(() => {});
      }
      delete require.cache[require.resolve('../utils/fcmService')];
    }
  });

  await runTest('11. Phase 3: Android payload parsing logic (legacy Expo data.body + new flat FCM data-only, expiry & duplicate guards)', () => {
    // Mirrors IncomingCallMessagingService.extractCallPayload + guards
    function extractAndroidCallPayload(data) {
      if (!data || typeof data !== 'object' || Object.keys(data).length === 0) return null;
      const bodyStr = data.body;
      if (typeof bodyStr === 'string' && bodyStr.trim().startsWith('{')) {
        try {
          const obj = JSON.parse(bodyStr);
          if (obj && Object.prototype.hasOwnProperty.call(obj, 'type')) return obj;
        } catch {}
      }
      if (Object.prototype.hasOwnProperty.call(data, 'type')) {
        return { ...data };
      }
      return null;
    }

    function evaluateAndroidCallPush(data, { nowMs, activeRingingCallId }) {
      const payload = extractAndroidCallPayload(data);
      if (!payload) return { action: 'delegate_expo' };
      const type = String(payload.type || '');
      if (type === 'CALL') {
        const callId = String(payload.callId || '');
        const expiresAt = Number(payload.expiresAt || 0) || 0;
        if (expiresAt > 0 && nowMs > expiresAt) return { action: 'ignore_expired' };
        if (callId && activeRingingCallId === callId) return { action: 'ignore_duplicate' };
        return {
          action: 'ring',
          callId,
          tagName: payload.tagName || 'Vehicle Tag',
          sessionRef: payload.sessionRef || '',
          declineRef: payload.declineRef || '',
        };
      }
      if (type === 'CALL_ENDED' || type === 'CALL_CANCELLED') return { action: 'stop_ringing', callId: String(payload.callId || '') };
      if (type === 'MISSED_CALL') return { action: 'missed_call', callId: String(payload.callId || '') };
      return { action: 'delegate_expo' };
    }

    // 1. Legacy Expo format (nested JSON inside data.body)
    const legacy = evaluateAndroidCallPush(
      { body: JSON.stringify({ type: 'CALL', callId: 'call_legacy_1', tagName: 'Old Car' }) },
      { nowMs: 1000, activeRingingCallId: null }
    );
    assert.strictEqual(legacy.action, 'ring');
    assert.strictEqual(legacy.callId, 'call_legacy_1');

    // 2. Direct FCM flat data-only format
    const directFcm = evaluateAndroidCallPush(
      { type: 'CALL', callId: 'uuid-99', tagName: 'New Car', sessionRef: 'ref1', declineRef: 'dref1', expiresAt: '5000' },
      { nowMs: 2000, activeRingingCallId: null }
    );
    assert.strictEqual(directFcm.action, 'ring');
    assert.strictEqual(directFcm.declineRef, 'dref1');

    // 3. Expired call ignored
    const expired = evaluateAndroidCallPush(
      { type: 'CALL', callId: 'uuid-exp', tagName: 'Car', expiresAt: '1500' },
      { nowMs: 2000, activeRingingCallId: null }
    );
    assert.strictEqual(expired.action, 'ignore_expired');

    // 4. Duplicate push for activeRingingCallId ignored
    const dup = evaluateAndroidCallPush(
      { type: 'CALL', callId: 'uuid-99', tagName: 'New Car', expiresAt: '5000' },
      { nowMs: 2500, activeRingingCallId: 'uuid-99' }
    );
    assert.strictEqual(dup.action, 'ignore_duplicate');

    // 5. Cancel & Missed Call
    assert.strictEqual(
      evaluateAndroidCallPush({ type: 'CALL_CANCELLED', callId: 'uuid-99' }, { nowMs: 2500, activeRingingCallId: 'uuid-99' }).action,
      'stop_ringing'
    );
    assert.strictEqual(
      evaluateAndroidCallPush({ type: 'MISSED_CALL', callId: 'uuid-99', tagName: 'New Car' }, { nowMs: 2500, activeRingingCallId: 'uuid-99' }).action,
      'missed_call'
    );
  });

  await runTest('12. Phase 3: Android plugin, channels, Play Console manifest alignment, headless decline-by-ref & onboarding contracts', () => {
    const appRoot = path.resolve(__dirname, '..', '..', 'getnotifye-app');
    const pluginSrc = fs.readFileSync(path.join(appRoot, 'plugins', 'withCallAudioRouter.js'), 'utf8');
    const notifSrc = fs.readFileSync(path.join(appRoot, 'services', 'notifications.ts'), 'utf8');
    const appJsonSrc = fs.readFileSync(path.join(appRoot, 'app.json'), 'utf8');
    const appLayoutSrc = fs.readFileSync(path.join(appRoot, 'app', '(app)', '_layout.tsx'), 'utf8');
    const profilePath = fs.existsSync(path.join(appRoot, 'app', '(app)', '(tabs)', 'profile.tsx'))
      ? path.join(appRoot, 'app', '(app)', '(tabs)', 'profile.tsx')
      : path.join(appRoot, 'app', '(app)', 'profile.tsx');
    const profileSrc = fs.readFileSync(profilePath, 'utf8');
    const modalPath = path.join(appRoot, 'components', 'CallReliabilityModal.tsx');

    // Rule B: exactly one MESSAGING_EVENT service
    const messagingServiceMatches = pluginSrc.match(/com\.google\.firebase\.MESSAGING_EVENT/g) || [];
    assert.strictEqual(messagingServiceMatches.length, 1, 'Must declare exactly one MESSAGING_EVENT service');

    // Item 1: Single canonical incoming_calls_v6 channel created ONLY in native; duplicate 'calls' removed from JS
    assert.strictEqual(pluginSrc.includes('const val CHANNEL_ID = "incoming_calls_v6"'), true);
    assert.strictEqual(notifSrc.includes("setNotificationChannelAsync('calls'"), false, 'Duplicate calls channel must be removed from JS');
    assert.strictEqual(notifSrc.includes("setNotificationChannelAsync('incoming_calls_v2'"), false, 'JS must not create/modify call channel');
    assert.strictEqual(notifSrc.includes("setNotificationChannelAsync('incoming_calls_v3'"), false, 'incoming_calls_v3 must not be created in JS');
    assert.strictEqual(notifSrc.includes("setNotificationChannelAsync('incoming_calls_v4'"), false, 'incoming_calls_v4 must not be created in JS');
    assert.strictEqual(notifSrc.includes("setNotificationChannelAsync('incoming_calls_v5'"), false, 'incoming_calls_v5 must not be created in JS');
    assert.strictEqual(notifSrc.includes("setNotificationChannelAsync('incoming_calls_v6'"), false, 'incoming_calls_v6 must be created only in native');

    // Item 2: Single ringtone source of truth on Android + Option A shortService ringing FGS + separate notification-posted guard
    assert.strictEqual(pluginSrc.includes('fun isRingingForCall(callId: String?)'), true);
    assert.strictEqual(pluginSrc.includes('hasPostedNotificationForCall(callId)'), true);
    assert.strictEqual(pluginSrc.includes('IncomingCallRingingService'), true);
    assert.strictEqual(pluginSrc.includes("'android:foregroundServiceType': 'shortService'"), true);
    assert.strictEqual(pluginSrc.includes('expiresAt > 0L && System.currentTimeMillis() > expiresAt'), true);
    assert.strictEqual(pluginSrc.includes('.setSilent(true)'), false, 'Must NOT call setSilent(true) on call notification or Android/Samsung suppresses FSI & lock-screen UI');
    assert.strictEqual(pluginSrc.includes('NotificationCompat.CallStyle.forIncomingCall'), true, 'Must use Android CallStyle.forIncomingCall for native lock-screen call UI');
    assert.strictEqual(pluginSrc.includes('fun setMicrophoneMute('), true, 'Must expose native Android hardware microphone mute');
    assert.strictEqual(appLayoutSrc.includes('startNativeIncomingRingtone(incomingCall.callId'), true, 'Android foreground calls must use single native ringtone');

    // Item 3: Headless decline uses decline-by-ref with ZERO Authorization header / JWT
    assert.strictEqual(pluginSrc.includes('/calls/decline-by-ref'), true);
    assert.strictEqual(pluginSrc.includes('queuePendingDecline'), true);
    assert.strictEqual(pluginSrc.includes('Authorization'), false, 'Native Android code must never handle or store user JWT');

    // Item 5: Native FCM token registration & rotation
    assert.strictEqual(notifSrc.includes('getDevicePushTokenAsync'), true);
    assert.strictEqual(notifSrc.includes('addPushTokenListener'), true);
    assert.strictEqual(notifSrc.includes("api.post('/push/devices'"), true);

    // Item 6: Play Console foreground service alignment (MICROPHONE declared, unused PHONE_CALL & MEDIA_PLAYBACK removed)
    const reqPermsBlock = pluginSrc.slice(
      pluginSrc.indexOf('const REQUIRED_PERMISSIONS = ['),
      pluginSrc.indexOf('];', pluginSrc.indexOf('const REQUIRED_PERMISSIONS = ['))
    );
    assert.strictEqual(reqPermsBlock.includes('FOREGROUND_SERVICE_MICROPHONE'), true);
    assert.strictEqual(pluginSrc.includes("'android:foregroundServiceType': 'microphone'"), true);
    assert.strictEqual(reqPermsBlock.includes('FOREGROUND_SERVICE_PHONE_CALL'), false, 'Unused FOREGROUND_SERVICE_PHONE_CALL must not be in REQUIRED_PERMISSIONS');
    assert.strictEqual(reqPermsBlock.includes('FOREGROUND_SERVICE_MEDIA_PLAYBACK'), false, 'Unused FOREGROUND_SERVICE_MEDIA_PLAYBACK must not be in REQUIRED_PERMISSIONS');
    assert.strictEqual(reqPermsBlock.includes('REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'), false, 'Restricted REQUEST_IGNORE_BATTERY_OPTIMIZATIONS must not be in REQUIRED_PERMISSIONS');
    assert.strictEqual(appJsonSrc.includes('FOREGROUND_SERVICE_PHONE_CALL'), false, 'Unused FOREGROUND_SERVICE_PHONE_CALL must be removed from app.json');
    assert.strictEqual(appJsonSrc.includes('FOREGROUND_SERVICE_MEDIA_PLAYBACK'), false, 'Unused FOREGROUND_SERVICE_MEDIA_PLAYBACK must be removed from app.json');
    assert.strictEqual(appJsonSrc.includes('REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'), false, 'Restricted REQUEST_IGNORE_BATTERY_OPTIMIZATIONS must not be in app.json');
    assert.strictEqual(appJsonSrc.includes('FOREGROUND_SERVICE_MICROPHONE'), true);

    // Item 7: Android 14+ FSI graceful fallback + CallReliabilityModal wired & triggered
    assert.strictEqual(pluginSrc.includes('val canUseFsi = Build.VERSION.SDK_INT < 34 || (nm?.canUseFullScreenIntent() == true)'), true);
    assert.strictEqual(fs.existsSync(modalPath), true, 'CallReliabilityModal.tsx must exist');
    assert.strictEqual(appLayoutSrc.includes('setShowCallReliabilityModal(true)'), true, 'CallReliabilityModal must be triggered automatically when settings missing');
    assert.strictEqual(profileSrc.includes('<CallReliabilityModal'), true, 'Profile must open CallReliabilityModal');
  });

  await runTest('13. Phase 3.5: Atomic Redis Lua CAS (answer-vs-cancel / decline-vs-answer races) & unique-token compare-and-delete lock release', async () => {
    const sharedRedis = createMockRedis();
    const instanceA = createCallStateStore({ redis: sharedRedis });
    const instanceB = createCallStateStore({ redis: sharedRedis });

    // A. Answer-vs-Cancel race: cancel first -> answer sees already_terminal (never corrupts state)
    const call1 = await instanceA.createCall({
      callerSocketId: 'sock-race-1',
      tagId: 'tag-race-1',
      ownerId: 'owner-race-1',
    });
    const locksBefore = sharedRedis._stats.lockSets;
    const casBefore = sharedRedis._stats.casCalls;
    const [cancelWin, answerLose] = await Promise.all([
      instanceA.transitionCall(call1.callId, CALL_STATES.CANCELLED, { endedReason: 'caller_cancelled' }),
      instanceB.transitionCall(call1.callId, CALL_STATES.ANSWERED, { recipientSocketId: 'sock-rec-1' }),
    ]);
    assert.strictEqual(sharedRedis._stats.lockSets, locksBefore, 'transitionCall must use atomic Lua CAS, NOT spin-lock');
    assert.strictEqual(sharedRedis._stats.casCalls, casBefore + 2, 'Both transitions must run through LUA_TRANSITION_CALL');
    assert.strictEqual(cancelWin.transitioned, true);
    assert.strictEqual(answerLose.transitioned, false);
    assert.strictEqual(answerLose.reason, 'already_terminal');
    assert.strictEqual((await instanceA.getCall(call1.callId)).status, CALL_STATES.CANCELLED);

    // B. Answer-vs-Cancel race: answer first -> cancel cleanly transitions answered -> cancelled
    const call2 = await instanceA.createCall({
      callerSocketId: 'sock-race-2',
      tagId: 'tag-race-2',
      ownerId: 'owner-race-2',
    });
    const [answerFirst, cancelSecond] = await Promise.all([
      instanceB.transitionCall(call2.callId, CALL_STATES.ANSWERED, { recipientSocketId: 'sock-rec-2' }),
      instanceA.transitionCall(call2.callId, CALL_STATES.CANCELLED, { endedReason: 'caller_cancelled' }),
    ]);
    assert.strictEqual(answerFirst.transitioned, true);
    assert.strictEqual(cancelSecond.transitioned, true);
    assert.strictEqual((await instanceB.getCall(call2.callId)).status, CALL_STATES.CANCELLED);

    // C. Answer-vs-Decline race (both orderings): strictly ONE winner transitions
    const call3 = await instanceA.createCall({ callerSocketId: 's3', tagId: 't3', ownerId: 'o3' });
    const [r3a, r3b] = await Promise.all([
      instanceA.transitionCall(call3.callId, CALL_STATES.ANSWERED),
      instanceB.transitionCall(call3.callId, CALL_STATES.DECLINED),
    ]);
    assert.strictEqual([r3a.transitioned, r3b.transitioned].filter(Boolean).length, 1, 'Exactly one of answer/decline must win');
    assert.strictEqual(r3a.transitioned, true);
    assert.strictEqual(r3b.ok, false);
    assert.strictEqual(r3b.reason, 'invalid_transition:answered->declined');

    const call4 = await instanceA.createCall({ callerSocketId: 's4', tagId: 't4', ownerId: 'o4' });
    const [r4a, r4b] = await Promise.all([
      instanceB.transitionCall(call4.callId, CALL_STATES.DECLINED),
      instanceA.transitionCall(call4.callId, CALL_STATES.ANSWERED),
    ]);
    assert.strictEqual([r4a.transitioned, r4b.transitioned].filter(Boolean).length, 1, 'Exactly one of decline/answer must win');
    assert.strictEqual(r4a.transitioned, true);
    assert.strictEqual(r4b.reason, 'already_terminal');

    // D. Unique-token compare-and-delete lock release: stale holder CANNOT delete newer holder's lock
    const lockKey = 'call:lock:stale-test';
    await sharedRedis.set(lockKey, 'token-holder-B', 'PX', 2000);
    const delWrong = await instanceA._internal.compareAndDeleteRedis(lockKey, 'stale-token-holder-A');
    assert.strictEqual(delWrong, 0, 'Stale token must NOT delete another holder lock');
    assert.strictEqual(await sharedRedis.get(lockKey), 'token-holder-B', 'Holder B lock must remain intact');
    const delRight = await instanceA._internal.compareAndDeleteRedis(lockKey, 'token-holder-B');
    assert.strictEqual(delRight, 1, 'Matching token deletes own lock');
    assert.strictEqual(await sharedRedis.get(lockKey), null);

    // E. Atomic single-use declineRef concurrent race: strictly 1 valid consumer
    const ref = await instanceA.issueDeclineRef({ callId: call1.callId, deviceId: 'dev-1', userId: 'owner-race-1' });
    const [cA, cB] = await Promise.all([
      instanceA.consumeDeclineRef(ref, call1.callId),
      instanceB.consumeDeclineRef(ref, call1.callId),
    ]);
    assert.strictEqual([cA.valid, cB.valid].filter(Boolean).length, 1, 'Atomic LUA_GET_AND_DEL must grant exactly one declineRef use');
  });

  await runTest('14. Phase 3.5: decline-by-ref dual rate limits (callId + CGNAT IP), fixed HTTPS native URL, Play-safe battery settings & versionCode bump', () => {
    const callsSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'calls.js'), 'utf8');
    assert.strictEqual(callsSrc.includes('declineByRefIpLimiter'), true, 'Must enforce generous per-IP CGNAT limiter');
    assert.strictEqual(callsSrc.includes('declineByRefCallLimiter'), true, 'Must enforce strict per-callId limiter');
    assert.strictEqual(callsSrc.includes("router.post('/decline-by-ref', declineByRefIpLimiter, declineByRefCallLimiter"), true);
    assert.strictEqual(callsSrc.includes("prefix: 'rl:call:declineref:call:'"), true);
    assert.strictEqual(callsSrc.includes("prefix: 'rl:call:declineref:ip:'"), true);

    const appRoot = path.resolve(__dirname, '..', '..', 'getnotifye-app');
    const pluginPath = path.join(appRoot, 'plugins', 'withCallAudioRouter.js');
    const pluginSrc = fs.readFileSync(pluginPath, 'utf8');
    const appJson = JSON.parse(fs.readFileSync(path.join(appRoot, 'app.json'), 'utf8'));
    const easJson = JSON.parse(fs.readFileSync(path.join(appRoot, 'eas.json'), 'utf8'));
    const configTsSrc = fs.readFileSync(path.join(appRoot, 'constants', 'config.ts'), 'utf8');

    // Native decline endpoint must come from EAS profile env, validated as HTTPS at build time, using HttpsURLConnection
    assert.strictEqual(pluginSrc.includes('function resolveBuildApiBaseUrl('), true, 'Plugin must resolve API base URL from EAS profile env');
    assert.strictEqual(pluginSrc.includes('private const val DECLINE_ENDPOINT = "${apiBaseUrl}/calls/decline-by-ref"'), true);
    assert.strictEqual(pluginSrc.includes('HttpsURLConnection'), true, 'Native decline must use HttpsURLConnection');
    assert.strictEqual(pluginSrc.includes('url.protocol.equals("https", ignoreCase = true)'), true, 'Must enforce HTTPS protocol at runtime too');
    assert.strictEqual(/['"`]http:\/\//i.test(pluginSrc), false, 'Plugin must never contain plain http:// URL literals');
    assert.strictEqual(configTsSrc.includes('process.env.EXPO_PUBLIC_API_BASE_URL'), true, 'JS config.ts must share EXPO_PUBLIC_API_BASE_URL');

    // EAS profiles must set EXPO_PUBLIC_API_BASE_URL (preview/development -> staging HTTPS, production -> prod HTTPS)
    assert.ok(String(easJson.build.preview.env?.EXPO_PUBLIC_API_BASE_URL || '').startsWith('https://'), 'eas.json preview must set HTTPS EXPO_PUBLIC_API_BASE_URL');
    assert.ok(String(easJson.build.development.env?.EXPO_PUBLIC_API_BASE_URL || '').startsWith('https://'), 'eas.json development must set HTTPS EXPO_PUBLIC_API_BASE_URL');
    assert.ok(String(easJson.build.production.env?.EXPO_PUBLIC_API_BASE_URL || '').startsWith('https://'), 'eas.json production must set HTTPS EXPO_PUBLIC_API_BASE_URL');
    assert.notStrictEqual(
      easJson.build.preview.env.EXPO_PUBLIC_API_BASE_URL,
      easJson.build.production.env.EXPO_PUBLIC_API_BASE_URL,
      'preview profile must NOT default to production API URL'
    );

    // Play-safe battery settings: ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS only, never ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
    assert.strictEqual(pluginSrc.includes('ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS'), true);
    assert.strictEqual(pluginSrc.includes('ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'), false, 'Must not invoke Play-restricted direct battery exemption prompt');
    assert.strictEqual(pluginSrc.includes('DISALLOWED_PERMISSIONS'), true, 'Manifest transform must actively strip disallowed permissions');

    // versionCode bumped to Build 15
    assert.ok(Number(appJson.expo.android.versionCode) >= 15, `android.versionCode must be >= 15 (got ${appJson.expo.android.versionCode})`);

    // Docs exist with EAS env instructions & backward-compat 1.0.9 test item
    const docsRoot = path.resolve(__dirname, '..', '..', 'docs');
    const setupDoc = fs.readFileSync(path.join(docsRoot, 'CALLS_SETUP.md'), 'utf8');
    const testPlanDoc = fs.readFileSync(path.join(docsRoot, 'CALLS_TEST_PLAN.md'), 'utf8');
    assert.strictEqual(setupDoc.includes('EXPO_PUBLIC_API_BASE_URL'), true);
    assert.strictEqual(setupDoc.includes('docker run --rm -p 6379:6379 redis:7'), true);
    assert.strictEqual(testPlanDoc.includes('1.0.9'), true, 'Test plan must include v1.0.9 backward-compat item');
  });

  await runTest('15. Killed + locked-screen reliability: v5 audible channel, top-level index.js, missed-call fallback, autostart wizard, diagnostics & stale device cleanup', async () => {
    const appRoot = path.resolve(__dirname, '..', '..', 'getnotifye-app');
    const pkgJson = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
    const entrySrc = fs.readFileSync(path.join(appRoot, 'index.js'), 'utf8');
    const notifSrc = fs.readFileSync(path.join(appRoot, 'services', 'notifications.ts'), 'utf8');
    const pluginSrc = fs.readFileSync(path.join(appRoot, 'plugins', 'withCallAudioRouter.js'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(appRoot, 'components', 'CallReliabilityModal.tsx'), 'utf8');
    const pushRouteSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'push.js'), 'utf8');
    const fcmSvc = require('../utils/fcmService');

    assert.strictEqual(pkgJson.main, './index.js', 'package.json main must point to top-level index.js');
    assert.strictEqual(entrySrc.includes("import './services/notifications'"), true);
    assert.strictEqual(notifSrc.includes('ensureNativeCallChannels()'), true);
    assert.ok(entrySrc.indexOf("import './services/notifications'") < entrySrc.indexOf("import 'expo-router/entry'"), 'Top-level handlers must wire before expo-router/entry');

    assert.strictEqual(pluginSrc.includes('deleteNotificationChannel("incoming_calls_v5")'), true, 'Previous channel must be cleaned up cleanly');
    assert.strictEqual(pluginSrc.includes('deleteNotificationChannel("incoming_calls_v4")'), true, 'Legacy silent channel must be deleted cleanly');
    assert.strictEqual(pluginSrc.includes('showMissedCallNotification('), true, 'Missed call notification fallback required');
    assert.strictEqual(pluginSrc.includes('requestDismissKeyguard'), true, 'MainActivity Answer must request keyguard dismiss cleanly');
    assert.strictEqual(pluginSrc.includes('fun getCallDiagnostics('), true);
    assert.strictEqual(pluginSrc.includes('PUSH_RECEIVED'), true);
    assert.strictEqual(pluginSrc.includes('HANDLER_FIRED'), true);
    assert.strictEqual(pluginSrc.includes('NOTIFICATION_SHOWN'), true);
    assert.strictEqual(pluginSrc.includes('FULLSCREEN_ACTIVITY_LAUNCHED'), true);

    assert.strictEqual(modalSrc.includes("'autostart'"), true, 'Guided setup must include OEM autostart step');
    assert.strictEqual(modalSrc.includes('getNativeCallDiagnostics'), true);
    assert.strictEqual(modalSrc.includes('fetchBackendPushDiagnostics'), true);
    assert.strictEqual(pushRouteSrc.includes("router.get('/diagnostics', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), pushDeviceLimiter"), true);
    assert.strictEqual(typeof fcmSvc.getProjectInfo, 'function');

    // Behavioral check: Expo payload targets incoming_calls_v6, UNREGISTERED deactivates device, & trace records dispatch
    const expoPayload = buildExpoCallPayload({ to: 'ExponentPushToken[abc]', type: 'CALL', callId: 'c-v6-1', tagName: 'Sedan' });
    assert.strictEqual(expoPayload.channelId, 'incoming_calls_v6');

    const deactivated = [];
    const dispatcher = createPushDispatchService({
      prisma: {
        device: {
          async findMany() {
            return [{ userId: 'u-diag', deviceId: 'dev-dead-1', platform: 'android', fcmToken: 'dead-fcm-xyz-123456', isActive: true, isAvailable: true }];
          },
          async updateMany(args) {
            deactivated.push(args);
            return { count: 1 };
          },
        },
        pushSubscription: { async findMany() { return []; }, async deleteMany() { return { count: 0 }; } },
      },
      redis: createMockRedis(),
      fcmSender: {
        isConfigured: () => true,
        async sendDataMessage() {
          return { ok: false, errorCode: 'messaging/registration-token-not-registered', invalidToken: true, retryable: false };
        },
      },
    });
    const res = await dispatcher.dispatchCallPush('u-diag', { type: 'CALL', callId: 'c-diag-1', tagName: 'Sedan' });
    assert.strictEqual(res.invalidated, 1);
    assert.strictEqual(deactivated.some((a) => a.data?.isActive === false && a.data?.fcmToken === null), true, 'UNREGISTERED FCM token must deactivate dead device row');
    const traces = await dispatcher.getPushTraces('u-diag');
    assert.strictEqual(traces.length, 1);
    assert.strictEqual(traces[0].callId, 'c-diag-1');
    assert.strictEqual(traces[0].results[0].errorCode, 'messaging/registration-token-not-registered');
  });

  await runTest('16. Phone system ringtone default, fallback order, Silent/Vibrate/DND/Samsung dual-SIM handling, SecurityException fallback & Profile preference', () => {
    const appRoot = path.resolve(__dirname, '..', '..', 'getnotifye-app');
    const pluginPath = path.join(appRoot, 'plugins', 'withCallAudioRouter.js');
    const loadedPlugin = require(pluginPath);
    assert.strictEqual(typeof loadedPlugin, 'function', 'withCallAudioRouter.js must load cleanly without JS template syntax errors');
    const pluginSrc = fs.readFileSync(pluginPath, 'utf8');
    const notifSrc = fs.readFileSync(path.join(appRoot, 'services', 'notifications.ts'), 'utf8');
    const profileSrc = fs.readFileSync(path.join(appRoot, 'app', '(app)', '(tabs)', 'profile.tsx'), 'utf8');
    const appJson = JSON.parse(fs.readFileSync(path.join(appRoot, 'app.json'), 'utf8'));

    assert.ok(Number(appJson.expo.android.versionCode) >= 20, `android.versionCode must be >= 20 (got ${appJson.expo.android.versionCode})`);

    // Resolution order: actual default -> system default -> samsung dual-SIM -> bundled res/raw/ringtone
    assert.strictEqual(pluginSrc.includes('RingtoneManager.getActualDefaultRingtoneUri(appCtx, RingtoneManager.TYPE_RINGTONE)'), true);
    assert.strictEqual(pluginSrc.includes('RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)'), true);
    assert.strictEqual(pluginSrc.includes('"ringtone_2"'), true, 'Samsung dual-SIM ringtone_2 fallback required');
    assert.ok(
      pluginSrc.indexOf('actualDefault?.let { "phone_actual_default" to it }') <
      pluginSrc.indexOf('systemDefault?.let { "system_default" to it }'),
      'actualDefault must precede systemDefault in phone mode'
    );
    assert.ok(
      pluginSrc.indexOf('systemDefault?.let { "system_default" to it }') <
      pluginSrc.indexOf('bundled?.let { "bundled_res_raw" to it }', pluginSrc.indexOf('systemDefault?.let { "system_default" to it }')),
      'systemDefault must precede bundled ringtone in phone mode'
    );

    // Silent, Vibrate, Ring Volume, Do Not Disturb & SecurityException handling
    assert.strictEqual(pluginSrc.includes('AudioManager.RINGER_MODE_SILENT'), true);
    assert.strictEqual(pluginSrc.includes('AudioManager.RINGER_MODE_VIBRATE'), true);
    assert.strictEqual(pluginSrc.includes('AudioManager.STREAM_RING'), true);
    assert.strictEqual(pluginSrc.includes('INTERRUPTION_FILTER_NONE'), true);
    assert.strictEqual(pluginSrc.includes('INTERRUPTION_FILTER_PRIORITY'), true);
    assert.strictEqual(pluginSrc.includes('setBypassDnd(true)'), false, 'Call channel must NOT bypass Do Not Disturb');
    assert.strictEqual(pluginSrc.includes('catch (se: SecurityException)'), true, 'Must catch SecurityException on content:// ringtone URIs and fall back');
    assert.strictEqual(pluginSrc.includes('Log.i("IncomingCall", "Ringing via'), true, 'Must log chosen ringtone source via Log.i');

    // Profile "Call ringtone" SharedPreferences setting
    assert.strictEqual(pluginSrc.includes('KEY_CALL_RINGTONE_MODE = "call_ringtone_mode"'), true);
    assert.strictEqual(pluginSrc.includes('fun getCallRingtonePreference('), true);
    assert.strictEqual(pluginSrc.includes('fun setCallRingtonePreference('), true);
    assert.strictEqual(notifSrc.includes('getCallRingtonePreference'), true);
    assert.strictEqual(notifSrc.includes('setCallRingtonePreference'), true);
    assert.strictEqual(profileSrc.includes('Call ringtone'), true);
    assert.strictEqual(profileSrc.includes('Phone ringtone'), true);
    assert.strictEqual(profileSrc.includes('GetNotifye tone'), true);
  });

  await runTest('17. Delivery visibility & diagnostics: per-call masked path/FCM/fallback logs, startup warning & device registration log', async () => {
    const capturedLogs = [];
    const origLog = console.log;
    const origWarn = console.warn;
    console.log = (...args) => capturedLogs.push(args.join(' '));
    console.warn = (...args) => capturedLogs.push(args.join(' '));

    try {
      const mockRedis = createMockRedis();
      const secretFcmTok = 'SUPER_SECRET_RAW_FCM_TOKEN_DO_NOT_LOG_123456';
      const secretExpoTok = 'ExponentPushToken[SUPER_SECRET_EXPO_TOKEN_987654]';

      // Case A: Direct FCM ok + Expo fallback (no_fcm_token) + Stale FCM token
      const dispatcherA = createPushDispatchService({
        prisma: {
          device: {
            async findMany() {
              return [
                { id: 'da1', userId: 'u-vis-1', deviceId: 'dev-direct-1234567890', platform: 'android', fcmToken: secretFcmTok, expoPushToken: null, isActive: true, isAvailable: true },
                { id: 'da2', userId: 'u-vis-1', deviceId: 'dev-nofcm-1234567890', platform: 'android', fcmToken: null, expoPushToken: secretExpoTok, isActive: true, isAvailable: true },
                { id: 'da3', userId: 'u-vis-1', deviceId: 'dev-stale-1234567890', platform: 'android', fcmToken: 'stale-fcm-secret-xyz', expoPushToken: null, isActive: true, isAvailable: true },
              ];
            },
            async updateMany() { return { count: 1 }; },
          },
          pushSubscription: { async findMany() { return []; }, async deleteMany() { return { count: 0 }; } },
        },
        redis: mockRedis,
        fcmSender: {
          isConfigured: () => true,
          async sendDataMessage(token) {
            if (token === 'stale-fcm-secret-xyz') {
              return { ok: false, errorCode: 'messaging/registration-token-not-registered', invalidToken: true, retryable: false };
            }
            return { ok: true, messageId: 'projects/getnotifye/messages/msg-abc-999' };
          },
        },
        httpPost: async () => ({ data: { data: [{ status: 'ok', id: 'expo-tkt-123' }] } }),
      });

      await dispatcherA.dispatchCallPush('u-vis-1', { type: 'CALL', callId: 'c-vis-1', tagName: 'Car' });
      const tracesA = await dispatcherA.getPushTraces('u-vis-1');
      assert.strictEqual(tracesA.length, 1);
      assert.strictEqual(tracesA[0].results.some((r) => r.path === 'direct_fcm' && r.ok === true), true);
      assert.strictEqual(tracesA[0].results.some((r) => r.path === 'expo_fallback' && r.fallbackReason === 'no_fcm_token'), true);
      assert.strictEqual(tracesA[0].results.some((r) => r.path === 'direct_fcm' && r.fallbackReason === 'token_stale'), true);

      // Case B: fcmService not configured -> Expo fallback must record fallbackReason=fcm_service_not_configured
      const dispatcherB = createPushDispatchService({
        prisma: {
          device: {
            async findMany() {
              return [
                { id: 'db1', userId: 'u-vis-2', deviceId: 'dev-notconf-123456', platform: 'android', fcmToken: secretFcmTok, expoPushToken: secretExpoTok, isActive: true, isAvailable: true },
                { id: 'db2', userId: 'u-vis-2', deviceId: 'dev-fcmonly-123456', platform: 'android', fcmToken: secretFcmTok, expoPushToken: null, isActive: true, isAvailable: true },
              ];
            },
            async updateMany() { return { count: 0 }; },
          },
          pushSubscription: { async findMany() { return []; }, async deleteMany() { return { count: 0 }; } },
        },
        redis: mockRedis,
        fcmSender: { isConfigured: () => false },
        httpPost: async () => ({ data: { data: [{ status: 'ok', id: 'expo-tkt-456' }] } }),
      });

      const resB = await dispatcherB.dispatchCallPush('u-vis-2', { type: 'CALL', callId: 'c-vis-2', tagName: 'Bike' });
      assert.strictEqual(resB.sent, 1);
      assert.strictEqual(resB.failed, 1);

      const joined = capturedLogs.join('\n');
      assert.strictEqual(joined.includes(secretFcmTok), false, 'Logs must never print raw FCM tokens');
      assert.strictEqual(joined.includes(secretExpoTok), false, 'Logs must never print raw Expo tokens');
      assert.strictEqual(joined.includes('path=direct_fcm fcmOk=true'), true);
      assert.strictEqual(joined.includes('fallbackReason=token_stale'), true);
      assert.strictEqual(joined.includes('path=expo_fallback fcmOk=false'), true);
      assert.strictEqual(joined.includes('fallbackReason=no_fcm_token'), true);
      assert.strictEqual(joined.includes('fallbackReason=fcm_service_not_configured'), true);
      assert.strictEqual(joined.includes('fallbackReason=fcm_service_not_configured_no_expo_token'), true);
    } finally {
      console.log = origLog;
      console.warn = origWarn;
    }

    const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.strictEqual(indexSrc.includes('Direct FCM HTTP v1 is NOT configured at startup'), true, 'Startup warning required when fcmService is unconfigured');

    const appRoot = path.resolve(__dirname, '..', '..', 'getnotifye-app');
    const notifSrc = fs.readFileSync(path.join(appRoot, 'services', 'notifications.ts'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(appRoot, 'components', 'CallReliabilityModal.tsx'), 'utf8');
    assert.strictEqual(notifSrc.includes('logDevicePushRegistration'), true);
    assert.strictEqual(notifSrc.includes('fcmRegistered='), true);
    assert.strictEqual(modalSrc.includes('first.fallbackReason'), true);
  });

  console.log(`\nPhase 2/3/3.5 Native Calls Suite Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
