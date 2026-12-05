/**
 * Real-Redis Integration Test for Phase 3.5 Atomic Lua Scripts
 *
 * Gated strictly on process.env.REDIS_URL (does NOT load .env to prevent touching production).
 * Skips cleanly (exit 0) when REDIS_URL is unset.
 *
 * Run locally with Docker:
 *   docker run --rm -p 6379:6379 redis:7
 *   $env:REDIS_URL="redis://localhost:6379"; npm run test:redis-lua
 */
const assert = require('assert');
const Redis = require('ioredis');
const {
  createCallStateStore,
  CALL_STATES,
  LUA_COMPARE_AND_DELETE,
  LUA_GET_AND_DEL,
} = require('../utils/callStateStore');

const REDIS_URL = (process.env.REDIS_URL || '').trim();

if (!REDIS_URL) {
  console.log('\n=== Real-Redis Lua Integration Suite ===');
  console.log('  SKIP  REDIS_URL is not set. To run against real Redis 7:');
  console.log('        docker run --rm -p 6379:6379 redis:7');
  console.log('        $env:REDIS_URL="redis://localhost:6379"; npm run test:redis-lua\n');
  process.exit(0);
}

// Safety guard: refuse non-local Redis unless explicitly overridden
try {
  const parsed = new URL(REDIS_URL);
  const host = (parsed.hostname || '').toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!isLocal && process.env.ALLOW_REMOTE_TEST_REDIS !== '1') {
    console.error(
      `REFUSED: REDIS_URL host "${host}" is not local. Set ALLOW_REMOTE_TEST_REDIS=1 only if targeting a dedicated staging/test Redis.`
    );
    process.exit(1);
  }
} catch (err) {
  console.error(`Invalid REDIS_URL: ${err.message}`);
  process.exit(1);
}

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

(async () => {
  console.log(`\n=== Real-Redis Lua Integration Suite (${REDIS_URL.replace(/:\/\/[^@]+@/, '://***@')}) ===\n`);

  const redis = new Redis(REDIS_URL, {
    maxRetriesPerRequest: 2,
    connectTimeout: 5000,
    lazyConnect: true,
  });

  const createdCallIds = [];
  const createdKeys = [];

  try {
    await redis.connect();
    const pong = await redis.ping();
    assert.strictEqual(pong, 'PONG', 'Redis PING must return PONG');

    const instanceA = createCallStateStore({ redis });
    const instanceB = createCallStateStore({ redis });

    await runTest('1. Real Redis LUA_TRANSITION_CALL: full lifecycle & cjson array round-trip', async () => {
      const call = await instanceA.createCall({
        callerSocketId: 'itest-sock-caller-1',
        tagId: 'itest-tag-1',
        ownerId: 'itest-owner-1',
        tagName: 'Redis Test Car',
        signalData: { type: 'offer', sdp: 'v=0' },
      });
      createdCallIds.push(call.callId);

      // Transition on instanceB via real Redis Lua cjson
      const ans = await instanceB.transitionCall(call.callId, CALL_STATES.ANSWERED, {
        recipientSocketId: 'itest-sock-rec-1',
      });
      assert.strictEqual(ans.ok, true);
      assert.strictEqual(ans.transitioned, true);
      assert.strictEqual(Array.isArray(ans.session.callerCandidates), true);
      assert.strictEqual(ans.session.callerCandidates.length, 0);

      await instanceA.appendCandidate(call.callId, 'caller', { candidate: 'candidate:1 1 udp 1 1.2.3.4 9999 typ host' });
      const conn = await instanceB.transitionCall(call.callId, CALL_STATES.CONNECTED, {
        answerSignal: { type: 'answer', sdp: 'v=0' },
      });
      assert.strictEqual(conn.transitioned, true);
      assert.strictEqual(conn.session.callerCandidates.length, 1);

      const end1 = await instanceA.transitionCall(call.callId, CALL_STATES.ENDED, { endedReason: 'hangup' });
      assert.strictEqual(end1.transitioned, true);
      const end2 = await instanceB.transitionCall(call.callId, CALL_STATES.ENDED, { endedReason: 'hangup' });
      assert.strictEqual(end2.ok, true);
      assert.strictEqual(end2.transitioned, false);
      assert.strictEqual(end2.reason, 'already_terminal');
    });

    await runTest('2. Real Redis LUA_TRANSITION_CALL: expired ringing call rejects answer and transitions to missed', async () => {
      let fakeNow = Date.now();
      const timedA = createCallStateStore({ redis, nowFn: () => fakeNow });
      const timedB = createCallStateStore({ redis, nowFn: () => fakeNow + 60000 });

      const call = await timedA.createCall({
        callerSocketId: 'itest-sock-exp',
        tagId: 'itest-tag-exp',
        ownerId: 'itest-owner-exp',
        ringTimeoutMs: 45000,
      });
      createdCallIds.push(call.callId);

      const ans = await timedB.transitionCall(call.callId, CALL_STATES.ANSWERED);
      assert.strictEqual(ans.ok, false);
      assert.strictEqual(ans.reason, 'expired');
      assert.strictEqual(ans.session.status, CALL_STATES.MISSED);
      assert.strictEqual(await timedA.isTagBusy('itest-tag-exp'), false);
    });

    await runTest('3. Real Redis LUA_TRANSITION_CALL: 20 parallel answer-vs-cancel races across 2 instances', async () => {
      for (let i = 0; i < 20; i++) {
        const call = await instanceA.createCall({
          callerSocketId: `itest-sock-ac-${i}`,
          tagId: `itest-tag-ac-${i}`,
          ownerId: `itest-owner-ac-${i}`,
        });
        createdCallIds.push(call.callId);

        const [resAns, resCancel] = await Promise.all([
          instanceB.transitionCall(call.callId, CALL_STATES.ANSWERED, { recipientSocketId: `itest-rec-ac-${i}` }),
          instanceA.transitionCall(call.callId, CALL_STATES.CANCELLED, { endedReason: 'caller_cancelled' }),
        ]);

        // Cancel must always win or follow answer to reach terminal CANCELLED
        assert.strictEqual(resCancel.ok, true);
        assert.strictEqual(resCancel.transitioned, true);
        if (!resAns.transitioned) {
          assert.strictEqual(resAns.reason, 'already_terminal');
        }
        const finalState = await instanceA.getCall(call.callId);
        assert.strictEqual(finalState.status, CALL_STATES.CANCELLED);
      }
    });

    await runTest('4. Real Redis LUA_TRANSITION_CALL: 20 parallel answer-vs-decline races strictly yield 1 winner', async () => {
      for (let i = 0; i < 20; i++) {
        const call = await instanceA.createCall({
          callerSocketId: `itest-sock-ad-${i}`,
          tagId: `itest-tag-ad-${i}`,
          ownerId: `itest-owner-ad-${i}`,
        });
        createdCallIds.push(call.callId);

        const [r1, r2] = await Promise.all([
          instanceA.transitionCall(call.callId, CALL_STATES.ANSWERED, { recipientSocketId: `itest-rec-ad-${i}` }),
          instanceB.transitionCall(call.callId, CALL_STATES.DECLINED, { endedReason: 'declined' }),
        ]);

        const winners = [r1, r2].filter((r) => r.transitioned);
        assert.strictEqual(winners.length, 1, `Trial ${i}: strictly 1 of answer/decline must transition (got ${winners.length})`);
        const finalState = await instanceA.getCall(call.callId);
        assert.ok(
          finalState.status === CALL_STATES.ANSWERED || finalState.status === CALL_STATES.DECLINED,
          `Unexpected final status: ${finalState.status}`
        );
      }
    });

    await runTest('5. Real Redis LUA_COMPARE_AND_DELETE: stale token cannot delete newer holder lock', async () => {
      const lockKey = `call:lock:itest-${Date.now()}`;
      createdKeys.push(lockKey);

      await redis.set(lockKey, 'holder-B-unique-token', 'PX', 5000);
      const staleResult = await redis.eval(LUA_COMPARE_AND_DELETE, 1, lockKey, 'holder-A-stale-token');
      assert.strictEqual(staleResult, 0, 'Stale token must return 0');
      assert.strictEqual(await redis.get(lockKey), 'holder-B-unique-token', 'Holder B lock must remain intact');

      const ownerResult = await redis.eval(LUA_COMPARE_AND_DELETE, 1, lockKey, 'holder-B-unique-token');
      assert.strictEqual(ownerResult, 1, 'Matching token must return 1 and delete lock');
      assert.strictEqual(await redis.get(lockKey), null);
    });

    await runTest('6. Real Redis LUA_GET_AND_DEL: 5 concurrent consumeDeclineRef calls strictly yield 1 valid winner', async () => {
      const callId = `itest-dref-${Date.now()}`;
      const rawRef = await instanceA.issueDeclineRef({
        callId,
        deviceId: 'itest-dev-1',
        userId: 'itest-user-1',
        ttlSeconds: 60,
      });
      assert.ok(rawRef && rawRef.length >= 32);

      // Use fresh store instances with empty localDeclineRefs so all 5 hit real Redis LUA_GET_AND_DEL
      const readers = Array.from({ length: 5 }, () => createCallStateStore({ redis }));
      const results = await Promise.all(readers.map((s) => s.consumeDeclineRef(rawRef, callId)));
      const validWinners = results.filter((r) => r.valid);
      assert.strictEqual(validWinners.length, 1, `Expected strictly 1 winner from 5 concurrent consumes, got ${validWinners.length}`);

      // Also verify LUA_GET_AND_DEL returns null directly on empty key
      const emptyVal = await redis.eval(LUA_GET_AND_DEL, 1, `call:declineref:nonexistent-${Date.now()}`);
      assert.strictEqual(emptyVal, null);
    });
  } finally {
    for (const id of createdCallIds) {
      try {
        await createCallStateStore({ redis }).removeCall(id);
      } catch {}
    }
    for (const k of createdKeys) {
      try {
        await redis.del(k);
      } catch {}
    }
    try {
      await redis.quit();
    } catch {
      redis.disconnect();
    }
  }

  console.log(`\nReal-Redis Lua Integration Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
