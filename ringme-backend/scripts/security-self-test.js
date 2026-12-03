const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.message}`);
    failed++;
  }
}

(async () => {
  console.log('\n=== GetNotifye Backend Security Regression Suite ===\n');

  await runTest('1. Public SQLite database (prisma/dev.db) is removed', () => {
    assert.strictEqual(fs.existsSync(path.join(root, 'prisma', 'dev.db')), false, 'prisma/dev.db must not exist');
  });

  await runTest('2. No hardcoded production secrets or default admin passwords in backend source', () => {
    const forbidden = [
      'bnaQKx8K7a0O6PYbZoZ3vpQN',
      'tRwgv6ZwHM-OwA2v39x7rtEX2UQbw_zUTydP_HJueIQ',
      'npg_E2FwprRN7ldY',
      "'admin123'",
      "'password123'",
    ];
    const checkFiles = [
      'index.js',
      'middleware/auth.js',
      'routes/auth.js',
      'routes/payment.js',
      'routes/subscriptions.js',
      'routes/notifications.js',
      'utils/email.js',
      'seedAdmin.js',
      'create-admin.js',
      'seed_neon.js',
    ];
    for (const rel of checkFiles) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      for (const secret of forbidden) {
        assert.strictEqual(content.includes(secret), false, `Found leaked credential ${secret} in ${rel}`);
      }
    }
  });

  await runTest('3. JWT middleware fails closed in production when JWT_SECRET is missing or leaked', () => {
    const resMissing = spawnSync(
      process.execPath,
      ['-e', "require('./middleware/auth')"],
      { cwd: root, env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: '' }, encoding: 'utf8' }
    );
    assert.notStrictEqual(resMissing.status, 0, 'Should throw when JWT_SECRET is empty in production');

    const resLeaked = spawnSync(
      process.execPath,
      ['-e', "require('./middleware/auth')"],
      {
        cwd: root,
        env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: 'super-secure-production-secret-replace-me' },
        encoding: 'utf8',
      }
    );
    assert.notStrictEqual(resLeaked.status, 0, 'Should reject leaked fallback JWT_SECRET in production');
  });

  await runTest('4. Crypto OTP generation, HMAC hashing, and timing-safe verification', () => {
    const { generateSecureOtp, hashOtp, verifyHashedOtp } = require('../utils/cryptoHelper');
    const otp = generateSecureOtp(6);
    assert.match(otp, /^\d{6}$/, 'OTP must be 6 digits');
    const secret = 'test-secret-key-at-least-32-characters-long';
    const hashed = hashOtp('password_reset', 'user@example.com', otp, secret);
    assert.notStrictEqual(hashed, otp, 'Stored OTP must be hashed, not plaintext');
    assert.strictEqual(verifyHashedOtp(hashed, 'password_reset', 'user@example.com', otp, secret), true);
    assert.strictEqual(verifyHashedOtp(hashed, 'password_reset', 'user@example.com', '000000', secret), false);
    assert.strictEqual(verifyHashedOtp(hashed, 'delete_account', 'user@example.com', otp, secret), false);
    assert.strictEqual(verifyHashedOtp(hashed, 'password_reset', 'other@example.com', otp, secret), false);
  });

  await runTest('5. MFA TOTP secret AES-256-GCM encryption/decryption and tamper detection', () => {
    const { encryptSecret, decryptSecret, isEncryptedSecret } = require('../utils/cryptoHelper');
    const rawTotp = 'JBSWY3DPEHPK3PXP';
    const enc1 = encryptSecret(rawTotp);
    const enc2 = encryptSecret(rawTotp);
    assert.strictEqual(isEncryptedSecret(enc1), true);
    assert.notStrictEqual(enc1, rawTotp);
    assert.notStrictEqual(enc1, enc2, 'Each encryption must use a fresh random IV');
    assert.strictEqual(decryptSecret(enc1), rawTotp);
    assert.strictEqual(decryptSecret(enc2), rawTotp);

    // Tampered ciphertext must throw
    const tampered = enc1.slice(0, -2) + (enc1.endsWith('00') ? 'ff' : '00');
    assert.throws(() => decryptSecret(tampered), 'Tampered MFA ciphertext must fail authentication');
  });

  await runTest('6. IAP verifier fails closed when store credentials are not configured', async () => {
    const { verifyInAppPurchase } = require('../utils/iapVerifier');
    const origGoogle = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    const origApple = process.env.APPLE_SHARED_SECRET;
    delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    delete process.env.APPLE_SHARED_SECRET;

    try {
      await assert.rejects(
        () =>
          verifyInAppPurchase({
            storePlatform: 'GOOGLE_PLAY',
            purchaseToken: 'fabricated-token',
            productId: 'getnotifye_golden_plan_monthly',
          }),
        (err) => err.statusCode === 503
      );

      await assert.rejects(
        () =>
          verifyInAppPurchase({
            storePlatform: 'APPLE',
            receiptData: 'fabricated-receipt',
            productId: 'getnotifye_golden_plan_monthly',
          }),
        (err) => err.statusCode === 503
      );

      await assert.rejects(
        () => verifyInAppPurchase({ storePlatform: 'FAKE_STORE' }),
        (err) => err.statusCode === 400
      );
    } finally {
      if (origGoogle !== undefined) process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = origGoogle;
      if (origApple !== undefined) process.env.APPLE_SHARED_SECRET = origApple;
    }
  });

  await runTest('7. Auth routes: no Math.random OTPs, no deletion OTP logging, MFA disable enforces TOTP', () => {
    const authSrc = fs.readFileSync(path.join(root, 'routes', 'auth.js'), 'utf8');
    assert.strictEqual(/Math\.random\(\)\s*\*\s*900000/.test(authSrc), false, 'Must not use Math.random for 6-digit OTP');
    assert.strictEqual(/Math\.random\(\)\s*\*\s*9000/.test(authSrc), false, 'Must not use Math.random for 4-digit OTP');
    assert.strictEqual(authSrc.includes('Confirmation OTP sent to ${user.email}: ${otp}'), false, 'Must not log deletion OTP');
    assert.strictEqual(authSrc.includes('A valid MFA verification code is required to disable MFA'), true);
  });

  await runTest('8. Public settings route uses explicit allowlist projection', () => {
    const settingsSrc = fs.readFileSync(path.join(root, 'routes', 'settings.js'), 'utf8');
    assert.strictEqual(settingsSrc.includes('PUBLIC_SETTING_SELECT'), true);
  });

  await runTest('9. Server hardening: global rate limit enabled, CORS restricted, push-token authenticated', () => {
    const idxSrc = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
    assert.strictEqual(idxSrc.includes("app.use('/api', globalLimiter);"), true, 'Global limiter must be active');
    assert.strictEqual(idxSrc.includes('origin: true, credentials: true'), false, 'Reflected wildcard CORS must be removed');
    assert.strictEqual(idxSrc.includes('socket.userId || data?.userId'), false, 'Unauthenticated push-token fallback must be removed');
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
