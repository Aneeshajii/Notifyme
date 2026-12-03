const crypto = require('crypto');

const ENC_PREFIX = 'enc:v1:';

function getMfaEncryptionKey() {
  const raw = (process.env.MFA_ENCRYPTION_KEY || '').trim();
  if (raw) {
    // Support 64-char hex (32 bytes), base64 (32 bytes), or passphrase via SHA-256 KDF
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    const b64 = Buffer.from(raw, 'base64');
    if (b64.length === 32) {
      return b64;
    }
    if (raw.length >= 32) {
      return crypto.createHash('sha256').update(raw, 'utf8').digest();
    }
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'FATAL SECURITY ERROR: MFA_ENCRYPTION_KEY environment variable (>= 32 chars) must be set in production.'
    );
  }

  // Non-production fallback derived from a dedicated domain-separated hash
  const devSeed = process.env.JWT_SECRET || 'dev-only-mfa-key-seed';
  return crypto.createHash('sha256').update(`mfa-at-rest-v1:${devSeed}`, 'utf8').digest();
}

/**
 * Encrypts a sensitive string (such as a TOTP MFA secret) at rest using AES-256-GCM.
 */
function encryptSecret(plaintext) {
  if (!plaintext || typeof plaintext !== 'string') return plaintext;
  if (plaintext.startsWith(ENC_PREFIX)) return plaintext;

  const key = getMfaEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${ENC_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts an AES-256-GCM encrypted secret.
 * Supports reading legacy plaintext TOTP secrets transparently during migration.
 */
function decryptSecret(stored) {
  if (!stored || typeof stored !== 'string') return stored;
  if (!stored.startsWith(ENC_PREFIX)) {
    return stored; // Legacy plaintext secret (will be upgraded on next write/verify)
  }

  const parts = stored.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted MFA secret');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = getMfaEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

/**
 * Cryptographically strong numeric OTP generator (never uses Math.random()).
 */
function generateSecureOtp(digits = 6) {
  const min = Math.pow(10, digits - 1);
  const max = Math.pow(10, digits);
  return crypto.randomInt(min, max).toString();
}

/**
 * Computes a domain-separated HMAC-SHA256 hash of an OTP so plaintext OTPs are never stored.
 */
function hashOtp(scope, identifier, otp, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`otp:${scope}:${String(identifier || '').toLowerCase().trim()}:${String(otp || '').trim()}`)
    .digest('hex');
}

function verifyHashedOtp(storedHash, scope, identifier, candidateOtp, secret) {
  if (!storedHash || !candidateOtp) return false;
  const expected = hashOtp(scope, identifier, candidateOtp, secret);
  const a = Buffer.from(String(storedHash), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  encryptSecret,
  decryptSecret,
  isEncryptedSecret,
  generateSecureOtp,
  hashOtp,
  verifyHashedOtp,
};
