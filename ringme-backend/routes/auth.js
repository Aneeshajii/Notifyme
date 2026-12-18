const express = require('express');
const axios = require('axios');
const router = express.Router();
const prisma = require('../prismaClient');
const { calculatePlanExpiry } = require('../utils/subscriptionUtils');
const { isPhysicalStickerPlan, ensurePhysicalStickerOrder } = require('../utils/physicalStickerHelper');
const argon2 = require('argon2');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const otplib = require('otplib');
const qrcode = require('qrcode');
const { JWT_SECRET, verifyToken, requireRole, invalidateUserAuthCache } = require('../middleware/auth');
const {
    recordAuditEventAsync,
    recordSecurityIncident,
    safeCreateRawAuditLog,
    anonymizeUserSecurityAlerts
} = require('../services/securityAuditService');
const {
    encryptSecret,
    decryptSecret,
    isEncryptedSecret,
    generateSecureOtp,
    hashOtp,
    verifyHashedOtp
} = require('../utils/cryptoHelper');

// Strict OTP failed-attempt tracker (max 5 failed attempts per 15-min window; Redis-backed with in-memory fallback)
const redis = require('../redisClient');
const otpFailedAttempts = new Map();
const MAX_OTP_ATTEMPTS = 5;
const OTP_LOCKOUT_MS = 15 * 60 * 1000;
const OTP_LOCKOUT_SEC = Math.ceil(OTP_LOCKOUT_MS / 1000);

async function checkOtpAttempts(scope, key) {
    const mapKey = `${scope}:${String(key || '').toLowerCase().trim()}`;
    if (redis && redis.status === 'ready') {
        try {
            const raw = await redis.get(`auth:otp:fail:${mapKey}`);
            const attempts = raw ? parseInt(raw, 10) || 0 : 0;
            return { locked: attempts >= MAX_OTP_ATTEMPTS, attempts };
        } catch {}
    }
    const entry = otpFailedAttempts.get(mapKey);
    if (!entry) return { locked: false, attempts: 0 };
    if (Date.now() > entry.expiresAt) {
        otpFailedAttempts.delete(mapKey);
        return { locked: false, attempts: 0 };
    }
    return { locked: entry.attempts >= MAX_OTP_ATTEMPTS, attempts: entry.attempts };
}

async function recordOtpFailure(scope, key) {
    const mapKey = `${scope}:${String(key || '').toLowerCase().trim()}`;
    if (redis && redis.status === 'ready') {
        try {
            const redisKey = `auth:otp:fail:${mapKey}`;
            const attempts = await redis.incr(redisKey);
            await redis.expire(redisKey, OTP_LOCKOUT_SEC);
            return attempts;
        } catch {}
    }
    const existing = otpFailedAttempts.get(mapKey);
    const now = Date.now();
    const attempts = existing && now <= existing.expiresAt ? existing.attempts + 1 : 1;
    otpFailedAttempts.set(mapKey, { attempts, expiresAt: now + OTP_LOCKOUT_MS });
    return attempts;
}

async function clearOtpFailures(scope, key) {
    const mapKey = `${scope}:${String(key || '').toLowerCase().trim()}`;
    if (redis && redis.status === 'ready') {
        try {
            await redis.del(`auth:otp:fail:${mapKey}`);
        } catch {}
    }
    otpFailedAttempts.delete(mapKey);
}
const { sendVerificationEmail, sendOTPEmail, sendPasswordResetEmail, sendAccountDeletionEmail, sendEmailChangeOtpEmail, sendEmailChangedNotice } = require('../utils/email');
const { blockScannerForOwner, unblockScannerForOwner } = require('../utils/blockScannerHelper');
const { safeErrorMessage } = require('../utils/safeError');
const { validatePasswordPolicy } = require('../utils/passwordPolicy');
const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');

// Per-email/account OTP rate limiters (3 per hour per target email/account, backed by Redis with safe fallback)
const makePerEmailOtpLimiter = (prefix) => createRedisLimiter({
    prefix,
    windowMs: 60 * 60 * 1000,
    max: 3,
    keyGenerator: (req) => {
        const rawEmail = (req.body?.email || req.body?.newEmail || req.user?.email || '').toString().toLowerCase().trim();
        if (rawEmail) return `email:${rawEmail}`;
        if (req.user?.id) return `user:${req.user.id}`;
        return ipKeyGenerator(req.ip || '');
    },
    message: { message: 'Too many verification requests for this email. Please try again in an hour.' }
});

const registerEmailLimiter = makePerEmailOtpLimiter('rl:otp:register:');
const forgotEmailLimiter = makePerEmailOtpLimiter('rl:otp:forgot:');
const sendPhoneOtpLimiter = createRedisLimiter({
    prefix: 'rl:otp:phone:',
    windowMs: 60 * 60 * 1000,
    max: 3,
    keyGenerator: (req) => {
        const phone = (req.body?.phone || '').toString().replace(/\D/g, '');
        if (req.user?.id) return `u:${req.user.id}:${phone || 'default'}`;
        return ipKeyGenerator(req.ip || '');
    },
    message: { message: 'Too many OTP requests. Please try again in an hour.' }
});
const resendVerifyEmailLimiter = makePerEmailOtpLimiter('rl:otp:resend:');
const emailChangeOtpLimiter = makePerEmailOtpLimiter('rl:otp:emailchange:');

// Optional Cloudflare Turnstile verification (active only when TURNSTILE_SECRET is configured)
async function verifyTurnstileIfConfigured(req, res, next) {
    const secret = (process.env.TURNSTILE_SECRET || '').trim();
    if (!secret) return next();
    const token = req.body?.turnstileToken || req.body?.['cf-turnstile-response'] || req.headers['cf-turnstile-response'];
    if (!token || typeof token !== 'string') {
        return res.status(400).json({ message: 'Security verification (CAPTCHA) is required.' });
    }
    try {
        const params = new URLSearchParams();
        params.append('secret', secret);
        params.append('response', token.trim());
        if (req.ip) params.append('remoteip', req.ip);
        const resp = await axios.post('https://challenges.cloudflare.com/turnstile/v0/siteverify', params);
        if (!resp.data || resp.data.success !== true) {
            return res.status(400).json({ message: 'Security verification failed. Please retry.' });
        }
        return next();
    } catch (err) {
        console.error('[Turnstile] Verification error:', err.message);
        return res.status(503).json({ message: 'Security verification temporarily unavailable. Please retry.' });
    }
}

const MASTER_ADMIN_EMAIL = (process.env.MASTER_ADMIN_EMAIL || '').toLowerCase().trim();
const MASTER_ADMIN_USER_ID = (process.env.MASTER_ADMIN_USER_ID || '').trim();

function isDesignatedMasterAdmin(user, normalizedEmail) {
    if (MASTER_ADMIN_USER_ID && user && String(user.id) === MASTER_ADMIN_USER_ID) return true;
    const emailToCheck = normalizedEmail || (user?.email ? String(user.email).toLowerCase().trim() : '');
    return Boolean(emailToCheck && emailToCheck === MASTER_ADMIN_EMAIL);
}

function getAllowedGoogleClientIds() {
    const fromPrimary = (process.env.GOOGLE_CLIENT_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    if (fromPrimary.length > 0) return fromPrimary;
    // Fail closed in production when GOOGLE_CLIENT_IDS is not configured
    if (process.env.NODE_ENV === 'production') return [];
    // Local dev convenience fallback
    return [
        process.env.GOOGLE_CLIENT_ID,
        ...((process.env.GOOGLE_ALLOWED_AUDIENCES || '').split(','))
    ]
        .map((s) => (s || '').trim())
        .filter(Boolean);
}

async function verifyGoogleToken(token, clientOverride) {
    const allowedIds = getAllowedGoogleClientIds();
    if (allowedIds.length === 0) {
        const err = new Error('Google Sign-In is not configured (GOOGLE_CLIENT_IDS missing).');
        err.statusCode = 401;
        throw err;
    }
    const client = clientOverride || googleOAuthClient;
    if (token.includes('.') && token.split('.').length === 3) {
        const ticket = await client.verifyIdToken({
            idToken: token,
            audience: allowedIds
        });
        const payload = ticket.getPayload();
        if (!payload || payload.email_verified !== true) {
            const err = new Error('Google email is not verified');
            err.statusCode = 401;
            throw err;
        }
        return {
            email: (payload.email || '').toLowerCase().trim(),
            name: payload.name || '',
            googleId: payload.sub
        };
    }

    // OAuth Access Token path
    const tokenInfo = await client.getTokenInfo(token);
    const aud = String(tokenInfo?.aud || '').trim();
    const azp = String(tokenInfo?.azp || '').trim();
    if (!allowedIds.includes(aud) && !allowedIds.includes(azp)) {
        const err = new Error('Google OAuth token audience is not authorized for this application.');
        err.statusCode = 401;
        throw err;
    }
    const googleRes = await axios.get('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${token}` }
    });
    if (googleRes.data?.email_verified !== true && googleRes.data?.email_verified !== 'true') {
        const err = new Error('Google email is not verified');
        err.statusCode = 401;
        throw err;
    }
    return {
        email: (googleRes.data.email || '').toLowerCase().trim(),
        name: googleRes.data.name || '',
        googleId: googleRes.data.sub || tokenInfo.sub
    };
}
const crypto = require('crypto');
const appleSignin = require('apple-signin-auth');
const { OAuth2Client } = require('google-auth-library');
const googleOAuthClient = new OAuth2Client();

const sanitizeUser = (user) => {
    if (!user || typeof user !== 'object') return user;
    const { password, mfaSecret, pendingEmailOtpHash, ...safe } = user;
    return safe;
};

const STAFF_ROLES = new Set(['MASTER_ADMIN', 'ADMIN', 'MODERATOR']);
const MAX_PENDING_EMAIL_ATTEMPTS = 5;
const PENDING_EMAIL_RESEND_COOLDOWN_MS = 60 * 1000;

const loginLimiter = createRedisLimiter({
    prefix: 'rl:login:',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 8, // Max 8 attempts per email+IP per 15 mins
    keyGenerator: (req) => {
        const em = (req.body?.email || '').toString().toLowerCase().trim();
        const ip = ipKeyGenerator(req.ip || '');
        return em ? `login:${em}:${ip}` : `login:ip:${ip}`;
    },
    message: { message: 'Too many login attempts. Your IP has been temporarily locked out for 15 minutes for security.' }
});

// Account-level brute-force tracker (Redis-backed with in-memory Map fallback)
const accountFailedAttempts = new Map();
const ACCOUNT_LOCKOUT_MS = 15 * 60 * 1000;
const ACCOUNT_LOCKOUT_SEC = Math.ceil(ACCOUNT_LOCKOUT_MS / 1000);

async function getAccountLockInfo(emailKey) {
    if (redis && redis.status === 'ready') {
        try {
            const raw = await redis.get(`auth:acct:lock:${emailKey}`);
            if (raw) {
                const lockedUntil = parseInt(raw, 10);
                if (lockedUntil && Date.now() < lockedUntil) return { lockedUntil };
            }
            return null;
        } catch {}
    }
    return accountFailedAttempts.get(emailKey) || null;
}

async function recordAccountFailedAttempt(emailKey, maxAttempts = 5) {
    if (redis && redis.status === 'ready') {
        try {
            const failKey = `auth:acct:fail:${emailKey}`;
            const count = await redis.incr(failKey);
            await redis.expire(failKey, ACCOUNT_LOCKOUT_SEC);
            if (count >= maxAttempts) {
                const lockedUntil = Date.now() + ACCOUNT_LOCKOUT_MS;
                await redis.set(`auth:acct:lock:${emailKey}`, String(lockedUntil), 'EX', ACCOUNT_LOCKOUT_SEC);
                return { count, lockedUntil };
            }
            return { count, lockedUntil: null };
        } catch {}
    }
    const record = accountFailedAttempts.get(emailKey) || { count: 0 };
    record.count += 1;
    record.lastAttempt = Date.now();
    if (record.count >= maxAttempts) {
        record.lockedUntil = Date.now() + ACCOUNT_LOCKOUT_MS;
    }
    accountFailedAttempts.set(emailKey, record);
    return record;
}

async function clearAccountFailedAttempts(emailKey) {
    if (redis && redis.status === 'ready') {
        try {
            await redis.del(`auth:acct:fail:${emailKey}`, `auth:acct:lock:${emailKey}`);
        } catch {}
    }
    accountFailedAttempts.delete(emailKey);
}

const authLimiter = createRedisLimiter({
    prefix: 'rl:auth:',
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 10,
    keyGenerator: (req) => {
        if (req.user?.id) return `auth:u:${req.user.id}`;
        const em = (req.body?.email || '').toString().toLowerCase().trim();
        const ip = ipKeyGenerator(req.ip || '');
        return em ? `auth:${em}:${ip}` : `auth:ip:${ip}`;
    },
    message: { message: 'Too many requests from this IP, please try again after an hour' }
});

// Setup Multer for Profile Picture Uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, path.join(__dirname, '../uploads'));
    },
    filename: (req, file, cb) => {
        cb(null, `${req.user.id}-${Date.now()}${path.extname(file.originalname)}`);
    }
});

const upload = multer({ 
    storage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);
        
        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('Error: Images Only (jpeg, jpg, png, webp)!'));
        }
    }
});

// Gracefully pauses excess tags beyond the allowed plan limit instead of permanently deleting them.
// Also auto-reactivates tags if a user renews or upgrades their subscription plan.
async function cleanupExcessTags(userId) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        include: { 
            subscription: true, 
            tags: { 
                orderBy: { createdAt: 'asc' }, 
                where: { status: { not: 'deleted' } } 
            } 
        }
    });
    if (!user) return;
    
    // Check if the user is in an active subscription or within a 7-day grace period for auto-pay renewals
    const now = new Date();
    const isUnexpired = Boolean(user.isPremium && (!user.premiumExpiresAt || new Date(user.premiumExpiresAt) >= now));
    const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days grace period
    const isInGracePeriod = Boolean(user.premiumExpiresAt && (now.getTime() - new Date(user.premiumExpiresAt).getTime() < GRACE_PERIOD_MS));

    // If user is actively premium or still in their grace period, use their paid plan's maxQrCodes
    let effectiveMax = 1;
    if (isUnexpired || isInGracePeriod) {
        effectiveMax = user.subscription?.maxQrCodes || (user.isPremium ? 999 : 1);
    } else {
        // Expired past grace period: fallback to basic limit (1) or whatever their plan allows
        effectiveMax = user.subscription?.price === 0 ? (user.subscription.maxQrCodes || 1) : 1;
    }
    
    // 1. Auto-unpause allowed tags if user renewed / upgraded / within limit
    const allowedTags = user.tags.slice(0, effectiveMax);
    for (const tag of allowedTags) {
        if (tag.status === 'paused' && tag.adminReason && tag.adminReason.includes('Plan tag limit exceeded')) {
            await prisma.tag.update({
                where: { id: tag.id },
                data: {
                    status: 'active',
                    isActive: true,
                    adminReason: null
                }
            }).catch(() => {});
        }
    }

    // 2. Safely pause excess tags (NEVER DELETE) if tags exceed the effective limit
    if (user.tags.length > effectiveMax) {
        const excessTags = user.tags.slice(effectiveMax);
        for (const tag of excessTags) {
            if (tag.status !== 'paused') {
                await prisma.tag.update({
                    where: { id: tag.id },
                    data: {
                        status: 'paused',
                        isActive: false,
                        adminReason: 'Plan tag limit exceeded. Reactivate by renewing or upgrading your subscription.'
                    }
                }).catch(() => {});
            }
        }
    }
}

// Helper to create tokens
// Safely updates expired user state WITHOUT wiping historical subscription ID or expiry timestamp
async function normalizeExpiredUser(user) {
    if (!user) return user;
    const now = new Date();
    const isExpired = Boolean(user.isPremium && user.premiumExpiresAt && new Date(user.premiumExpiresAt) < now);

    if (isExpired) {
        const isStaff = user.role === 'MASTER_ADMIN' || user.role === 'ADMIN' || user.role === 'MODERATOR';
        const updated = await prisma.user.update({
            where: { id: user.id },
            data: {
                isPremium: false,
                // KEEP premiumExpiresAt so admin & user can see when it expired!
                // KEEP subscriptionId so admin & user know which paid plan they held!
                role: isStaff ? user.role : 'FREE_USER'
            },
            include: { subscription: true, tags: true }
        });
        await invalidateUserAuthCache(user.id);
        await cleanupExcessTags(user.id).catch(() => {});
        return updated;
    }
    return user;
}

const generateTokens = (user) => {
    const payload = {
        id: user.id,
        role: user.role,
        email: user.email,
        tokenType: 'access',
        tokenVersion: typeof user.tokenVersion === 'number' ? user.tokenVersion : 0
    };
    const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: process.env.ACCESS_TOKEN_EXPIRY || '2h' }); // Short-lived access token (rotated via /refresh)
    const refreshToken = crypto.randomBytes(40).toString('hex'); // simple secure random string
    return { accessToken, refreshToken };
};

// Single-use handoff token jti cache (Redis NX when available, in-memory Map fallback)
const consumedHandoffJtis = new Map();
async function consumeHandoffJti(jti) {
    if (!jti || typeof jti !== 'string') return false;
    if (redis && redis.status === 'ready') {
        try {
            const setRes = await redis.set(`auth:handoff:jti:${jti}`, '1', 'EX', 120, 'NX');
            return setRes === 'OK';
        } catch {}
    }
    const now = Date.now();
    for (const [k, exp] of consumedHandoffJtis.entries()) {
        if (exp <= now) consumedHandoffJtis.delete(k);
    }
    if (consumedHandoffJtis.has(jti)) return false;
    consumedHandoffJtis.set(jti, now + 2 * 60 * 1000);
    return true;
}

// Single-use MFA challenge tokens & TOTP replay guard (uses Redis NX when available, in-memory Map fallback)
const consumedMfaJtis = new Map();
const consumedMfaCodes = new Map();

function issueMfaTempToken(user) {
    const jti = typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : crypto.randomBytes(16).toString('hex');
    return jwt.sign(
        { id: user.id, role: user.role, mfaPending: true, tokenType: 'mfa_challenge', jti },
        JWT_SECRET,
        { expiresIn: '5m' }
    );
}

async function consumeMfaChallengeJti(jti) {
    if (!jti || typeof jti !== 'string') return false;
    try {
        const redis = require('../redisClient');
        if (redis && redis.status === 'ready') {
            const setRes = await redis.set(`mfa:jti:${jti}`, '1', 'EX', 360, 'NX');
            return setRes === 'OK';
        }
    } catch {}
    const now = Date.now();
    for (const [k, exp] of consumedMfaJtis.entries()) {
        if (exp <= now) consumedMfaJtis.delete(k);
    }
    if (consumedMfaJtis.has(jti)) return false;
    consumedMfaJtis.set(jti, now + 6 * 60 * 1000);
    return true;
}

async function consumeMfaTotpReplay(userId, totpCode) {
    const key = `${userId}:${String(totpCode).trim()}`;
    try {
        const redis = require('../redisClient');
        if (redis && redis.status === 'ready') {
            const setRes = await redis.set(`mfa:totp:${key}`, '1', 'EX', 60, 'NX');
            return setRes === 'OK';
        }
    } catch {}
    const now = Date.now();
    for (const [k, exp] of consumedMfaCodes.entries()) {
        if (exp <= now) consumedMfaCodes.delete(k);
    }
    if (consumedMfaCodes.has(key)) return false;
    consumedMfaCodes.set(key, now + 60 * 1000);
    return true;
}

// POST /api/auth/web-handoff
router.post('/web-handoff', verifyToken, async (req, res) => {
    try {
        const jti = crypto.randomBytes(16).toString('hex');
        const payload = { id: req.user.id, handoff: true, tokenType: 'web_handoff', jti };
        const handoffToken = jwt.sign(payload, JWT_SECRET, { expiresIn: '1m' });
        res.json({ handoffToken });
    } catch (e) {
        res.status(500).json({ message: 'Failed to generate handoff token' });
    }
});

// POST /api/auth/web-handoff/exchange (Strictly single-use)
router.post('/web-handoff/exchange', loginLimiter, async (req, res) => {
    try {
        const { handoffToken } = req.body;
        if (!handoffToken) return res.status(400).json({ message: 'Missing token' });

        const decoded = jwt.verify(handoffToken, JWT_SECRET);
        if (!decoded.handoff || !decoded.jti) {
            return res.status(400).json({ message: 'Invalid token type' });
        }
        if (!(await consumeHandoffJti(decoded.jti))) {
            return res.status(401).json({ message: 'Handoff token has already been used.' });
        }

        let user = await prisma.user.findUnique({ 
            where: { id: decoded.id },
            include: { subscription: true, tags: true }
        });
        
        if (!user) return res.status(404).json({ message: 'User not found' });
        if (user.isBlocked && user.role !== 'MASTER_ADMIN') {
            return res.status(403).json({ message: 'Account suspended. Contact support.' });
        }

        user = await normalizeExpiredUser(user);
        const tokens = generateTokens(user);
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        await prisma.session.create({
            data: {
                userId: user.id,
                token: tokens.refreshToken,
                deviceInfo: req.headers['user-agent'] || 'Web Handoff',
                ipAddress: req.ip || req.socket.remoteAddress,
                expiresAt
            }
        });
        res.json({ user: sanitizeUser(user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
    } catch (e) {
        res.status(401).json({ message: 'Invalid or expired handoff token' });
    }
});

// POST /api/auth/register
// Registers a new user
router.post('/register', authLimiter, registerEmailLimiter, verifyTurnstileIfConfigured, async (req, res) => {
    try {
      const { email, password, name, lastName, phone } = req.body;
      const normalizedEmail = (email || '').toLowerCase().trim();
      if (!normalizedEmail) {
          return res.status(400).json({ message: 'Email is required' });
      }
      
      // Check if user exists (case-insensitive)
      let user = await prisma.user.findFirst({ 
          where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
          include: { subscription: true, tags: true }
      });
      
      if (user) {
        return res.status(400).json({ message: 'User already exists' });
      }

      // Manual signup (email/password): initiate OTP flow
      const pwCheck = validatePasswordPolicy(password);
      if (!pwCheck.valid) {
          return res.status(400).json({ message: pwCheck.message });
      }

      const hashedPassword = await argon2.hash(password);
      
      // Generate cryptographically secure 6-digit OTP and store only its HMAC hash
      const otp = generateSecureOtp(6);
      const otpHash = hashOtp('signup', normalizedEmail, otp, JWT_SECRET);
      await clearOtpFailures('signup', normalizedEmail);
      
      // Send OTP to email
      const emailSent = await sendOTPEmail(normalizedEmail, otp);
      if (!emailSent) {
          return res.status(500).json({ message: 'Failed to send OTP email. Please try again.' });
      }

      // Create a temporary JWT holding the registration data (hashed OTP only, never plaintext)
      const registrationToken = jwt.sign(
          { email: normalizedEmail, passwordHash: hashedPassword, name, lastName, phone, otpHash },
          JWT_SECRET,
          { expiresIn: '15m' }
      );

      // Return token so frontend can submit it with the OTP
      return res.json({ 
          message: 'OTP sent successfully', 
          requiresOtp: true, 
          registrationToken 
      });

    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message });
    }
});

// POST /api/auth/verify-registration
router.post('/verify-registration', authLimiter, async (req, res) => {
    try {
        const { registrationToken, otp } = req.body;
        if (!registrationToken || !otp) {
            return res.status(400).json({ message: 'Missing token or OTP' });
        }

        let decoded;
        try {
            decoded = jwt.verify(registrationToken, JWT_SECRET);
        } catch (err) {
            return res.status(400).json({ message: 'Registration session expired or invalid. Please sign up again.' });
        }

        const signupEmailKey = (decoded.email || '').toLowerCase().trim();
        if ((await checkOtpAttempts('signup', signupEmailKey)).locked) {
            return res.status(429).json({ message: 'Too many invalid OTP attempts. Please request a new signup code.' });
        }

        const isSignupOtpValid = decoded.otpHash
            ? verifyHashedOtp(decoded.otpHash, 'signup', signupEmailKey, otp, JWT_SECRET)
            : false;

        if (!isSignupOtpValid) {
            await recordOtpFailure('signup', signupEmailKey);
            return res.status(400).json({ message: 'Invalid OTP code. Please check your email and try again.' });
        }
        await clearOtpFailures('signup', signupEmailKey);

        // OTP is valid! Create the user in the database
        const { email, passwordHash, name, lastName, phone } = decoded;
        const normalizedEmail = (email || '').toLowerCase().trim();

        let user = await prisma.user.findFirst({
            where: { email: { equals: normalizedEmail, mode: 'insensitive' } }
        });
        if (user) {
            return res.status(400).json({ message: 'User already exists' });
        }

        let basicPlan = await prisma.subscriptionPlan.findFirst({
            where: { name: { contains: 'Basic' }, isActive: true }
        });
        if (!basicPlan) {
            basicPlan = await prisma.subscriptionPlan.findFirst({
                where: { isActive: true },
                orderBy: { price: 'asc' }
            });
        }

        const newUser = await prisma.user.create({
            data: {
                email: normalizedEmail,
                password: passwordHash,
                name,
                lastName: lastName || undefined,
                phone: phone || undefined,
                emailVerified: true,
                isPremium: false,
                subscriptionId: basicPlan?.id || null
            },
            include: { subscription: true, tags: true }
        });

        const tokens = generateTokens(newUser);
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        await prisma.session.create({
            data: {
                userId: newUser.id,
                token: tokens.refreshToken,
                deviceInfo: req.headers['user-agent'] || 'Unknown Device',
                ipAddress: req.ip || req.socket.remoteAddress,
                expiresAt
            }
        });
        return res.json({ message: 'Registration verified successfully', user: sanitizeUser(newUser), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });

    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message });
    }
});

// POST /api/auth/login
router.post('/login', loginLimiter, async (req, res) => {
    try {
        const { email, password, deviceInfo, role } = req.body;
        const normalizedEmail = (email || '').toLowerCase().trim();
        const clientIp = req.ip || req.socket.remoteAddress;

        // 1. Strict Master Admin Restriction (configurable via MASTER_ADMIN_EMAIL / MASTER_ADMIN_USER_ID)
        if (role === 'MASTER_ADMIN' && !MASTER_ADMIN_USER_ID && normalizedEmail !== MASTER_ADMIN_EMAIL) {
            return res.status(403).json({ message: 'Access denied: Unauthorized master admin credentials.' });
        }

        // 2. Account-Level Brute Force Lockout Guard
        const lockInfo = await getAccountLockInfo(normalizedEmail);
        if (lockInfo && lockInfo.lockedUntil && Date.now() < lockInfo.lockedUntil) {
            const minutesLeft = Math.ceil((lockInfo.lockedUntil - Date.now()) / 60000);
            return res.status(429).json({
                message: `Account temporarily locked due to multiple failed password attempts. Try again in ${minutesLeft} minute(s).`,
                locked: true,
                retryAfterMinutes: minutesLeft
            });
        }
        
        if (!normalizedEmail || !password || typeof password !== 'string') {
            return res.status(400).json({ message: 'Email and password are required' });
        }

        let user = await prisma.user.findFirst({ 
            where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
            include: { subscription: true, tags: true }
        });
        if (!user) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        // If user has role MASTER_ADMIN in database, verify it's the sole authorized master admin
        if (user.role === 'MASTER_ADMIN' && !isDesignatedMasterAdmin(user, normalizedEmail)) {
            return res.status(403).json({ message: 'Access denied: Unauthorized master admin credentials.' });
        }

        if (user.isBlocked && user.role !== 'MASTER_ADMIN') {
            return res.status(403).json({ message: 'Account suspended. Contact support.' });
        }

        if (!user.password) {
            return res.status(401).json({ message: 'Please sign in with Google or reset password.' });
        }
        const isValid = await argon2.verify(user.password, password);
        if (!isValid) {
            // Brute-force tracking per account
            const MAX_FAILED_ATTEMPTS = 5;
            const record = await recordAccountFailedAttempt(normalizedEmail, MAX_FAILED_ATTEMPTS);
            if (record.count >= MAX_FAILED_ATTEMPTS) {

                // Create High/Critical Security Alert in database
                try {
                    await prisma.securityAlert.create({
                        data: {
                            userId: user.id,
                            riskLevel: user.role === 'MASTER_ADMIN' ? 'CRITICAL' : 'HIGH',
                            reason: 'BRUTE_FORCE_PASSWORD_ATTACK',
                            explanation: 'Security Alert: 5 consecutive failed password attempts detected. Account automatically locked for 15 minutes.',
                            threatCategory: 'AUTH_ATTACK',
                            riskScore: user.role === 'MASTER_ADMIN' ? 85 : 65,
                            affectedEndpoint: 'POST /api/auth/login',
                            requestId: req.requestId || null,
                            ipAddress: req.clientMeta?.ip || clientIp || null,
                            deviceInfo: req.clientMeta?.deviceInfo || null,
                            status: 'new'
                        }
                    });
                    await safeCreateRawAuditLog({
                        data: {
                            adminId: user.id,
                            userId: user.id,
                            action: 'BRUTE_FORCE_LOCKOUT',
                            eventType: 'AUTH_FAILED',
                            actionDescription: 'Account locked for 15 minutes after 5 failed password attempts',
                            requestId: req.requestId || null,
                            platform: req.clientMeta?.platform || null,
                            deviceInfo: req.clientMeta?.deviceInfo || null,
                            status: 'BLOCKED',
                            riskLevel: user.role === 'MASTER_ADMIN' ? 'CRITICAL' : 'HIGH',
                            riskScore: user.role === 'MASTER_ADMIN' ? 85 : 65,
                            entityId: user.id,
                            details: JSON.stringify({ ip: clientIp, attempts: record.count, userAgent: req.headers['user-agent'] }),
                            ipAddress: clientIp
                        }
                    });
                } catch (alertErr) {
                    console.error('Failed to record brute force alert:', alertErr);
                }

                return res.status(429).json({
                    message: 'Account locked for 15 minutes due to multiple failed password attempts. A security alert has been registered.',
                    locked: true,
                    retryAfterMinutes: 15
                });
            } else {
                const remaining = MAX_FAILED_ATTEMPTS - record.count;
                recordAuditEventAsync({ userId: user.id, actorId: user.id, action: 'LOGIN_FAILED', eventType: 'AUTH_FAILED', actionDescription: 'Failed password attempt', status: 'FAILURE', riskLevel: 'LOW', riskScore: 20, details: { attemptsInWindow: record.count, remainingAttempts: remaining }, req });
                return res.status(401).json({
                    message: `Invalid credentials. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before account lockout.`
                });
            }
        }

        // Successful password verification: clear failed attempts
        await clearAccountFailedAttempts(normalizedEmail);

        if (user.isBlocked && user.role !== 'MASTER_ADMIN') return res.status(403).json({ message: 'Account is blocked' });
        if (user.restrictedUntil && new Date(user.restrictedUntil) > new Date() && user.role !== 'MASTER_ADMIN') return res.status(403).json({ message: 'Account temporarily restricted pending security review.', code: 'ACCOUNT_RESTRICTED' });

        // Check if MFA is enabled (specifically for Admin Portal login)
        if (user.mfaEnabled) {
            const mfaTempToken = issueMfaTempToken(user);
            return res.status(200).json({
                message: 'MFA required',
                mfaRequired: true,
                mfaTempToken
            });
        }

        const { accessToken, refreshToken } = generateTokens(user);
        
        // Save refresh token as a Session
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days
        await prisma.session.create({
            data: {
                userId: user.id,
                token: refreshToken,
                deviceInfo: deviceInfo || req.headers['user-agent'] || 'Unknown Device',
                ipAddress: req.ip || req.socket.remoteAddress,
                expiresAt
            }
        });
        
        await prisma.notification.create({
            data: {
                userId: user.id,
                title: 'New Login Alert',
                message: `Your account was accessed from a new device (${deviceInfo || req.headers['user-agent']}) on IP ${req.ip || req.socket.remoteAddress}.`,
                type: 'security'
            }
        });

        await safeCreateRawAuditLog({
            data: {
                adminId: user.id,
                userId: user.id,
                action: 'USER_LOGIN',
                eventType: 'AUTH_LOGIN',
                actionDescription: 'Logged in successfully',
                requestId: req.requestId || null,
                platform: req.clientMeta?.platform || null,
                deviceInfo: req.clientMeta?.deviceInfo || null,
                status: 'SUCCESS',
                riskLevel: 'LOW',
                riskScore: 0,
                entityId: user.id,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        // Check for pending unverified payments
        const pendingPayment = await prisma.payment.findFirst({
            where: { userId: user.id, status: 'paid_unverified' }
        });

        const userResponse = { ...user, requiresPhoneVerification: !!pendingPayment };
        delete userResponse.password;
        delete userResponse.mfaSecret;

        res.json({
            message: 'Login successful',
            user: userResponse,
            accessToken,
            refreshToken
        });
    } catch (error) {
        console.error("Login Error:", error);
        res.status(500).json({ error: error.message });
    }
});

// POST /api/auth/onboard
router.post('/onboard', verifyToken, async (req, res) => {
    try {
        const { firstName, lastName, phone } = req.body;
        
        if (!firstName || !lastName) {
            return res.status(400).json({ error: 'First name and last name are required.' });
        }

        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                name: firstName,
                lastName: lastName,
                phone: phone || null,
                isOnboarded: true
            }
        });

        res.json({ message: 'Onboarding completed successfully', user: updatedUser });
    } catch (error) {
        console.error("Onboarding Error:", error);
        res.status(500).json({ error: 'Failed to save onboarding details.' });
    }
});

// POST /api/auth/forgot-password
router.post('/forgot-password', authLimiter, forgotEmailLimiter, verifyTurnstileIfConfigured, async (req, res) => {
    try {
        const { email } = req.body;
        const normalizedEmail = (email || '').toLowerCase().trim();
        if (!normalizedEmail) return res.status(400).json({ error: 'Email is required' });

        let user = await prisma.user.findFirst({
            where: { email: { equals: normalizedEmail, mode: 'insensitive' } }
        });
        if (!user) {
            // Return success even if user not found for security reasons
            return res.json({ message: 'If that email is registered, a reset code has been sent.' });
        }

        // Generate cryptographically secure 6-digit OTP and store only its HMAC hash
        const otp = generateSecureOtp(6);
        const otpHash = hashOtp('password_reset', normalizedEmail, otp, JWT_SECRET);
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
        await clearOtpFailures('password_reset', normalizedEmail);

        // Invalidate old OTPs for this user
        await prisma.otpVerification.deleteMany({
            where: { userId: user.id, phone: normalizedEmail }
        });

        await prisma.otpVerification.create({
            data: {
                userId: user.id,
                phone: normalizedEmail, // Reusing phone field for email reset flow
                otp: otpHash,
                expiresAt
            }
        });

        // Send password reset email via Resend
        let emailResult = { success: false };
        try {
            emailResult = await sendPasswordResetEmail(user.email, otp);
        } catch (e) {
            console.error('[Password Reset] Failed to send email via Resend:', e.message);
            emailResult = { success: false };
        }

        if (!emailResult || !emailResult.success) {
            return res.status(503).json({
                error: 'Unable to deliver reset email right now. Please try again shortly.'
            });
        }

        res.json({ message: 'If that email is registered, a reset code has been sent.' });
    } catch (error) {
        console.error("Forgot Password Error:", error);
        res.status(500).json({ error: 'Failed to process request.' });
    }
});

// POST /api/auth/reset-password
router.post('/reset-password', loginLimiter, async (req, res) => {
    try {
        const { email, otp, newPassword } = req.body;
        const normalizedEmail = (email || '').toLowerCase().trim();
        if (!normalizedEmail || !otp || !newPassword) {
            return res.status(400).json({ message: 'Email, OTP, and new password are required', error: 'Email, OTP, and new password are required' });
        }
        const pwCheck = validatePasswordPolicy(newPassword);
        if (!pwCheck.valid) {
            return res.status(400).json({ message: pwCheck.message, error: pwCheck.message });
        }

        let user = await prisma.user.findFirst({
            where: { email: { equals: normalizedEmail, mode: 'insensitive' } }
        });
        if (!user) return res.status(400).json({ error: 'Invalid request' });

        if ((await checkOtpAttempts('password_reset', normalizedEmail)).locked) {
            await prisma.otpVerification.deleteMany({
                where: { userId: user.id, phone: { equals: normalizedEmail, mode: 'insensitive' } }
            }).catch(() => {});
            return res.status(429).json({ error: 'Too many invalid reset attempts. Please request a new code.' });
        }

        const cleanOtp = otp.toString().trim();
        const otpRecord = await prisma.otpVerification.findFirst({
            where: {
                userId: user.id,
                phone: { equals: normalizedEmail, mode: 'insensitive' },
                expiresAt: { gt: new Date() }
            },
            orderBy: { createdAt: 'desc' }
        });

        const isResetOtpValid = otpRecord && verifyHashedOtp(otpRecord.otp, 'password_reset', normalizedEmail, cleanOtp, JWT_SECRET);
        if (!isResetOtpValid) {
            const failures = await recordOtpFailure('password_reset', normalizedEmail);
            if (failures >= MAX_OTP_ATTEMPTS) {
                await prisma.otpVerification.deleteMany({
                    where: { userId: user.id, phone: { equals: normalizedEmail, mode: 'insensitive' } }
                }).catch(() => {});
            }
            return res.status(400).json({ error: 'Invalid or expired reset code' });
        }
        await clearOtpFailures('password_reset', normalizedEmail);

        // Hash new password
        const hashedPassword = await argon2.hash(newPassword);

        // Update password and bump tokenVersion to immediately revoke all active access JWTs
        await prisma.user.update({
            where: { id: user.id },
            data: { password: hashedPassword, tokenVersion: { increment: 1 } }
        });
        await invalidateUserAuthCache(user.id);

        // Revoke ALL existing sessions/refresh tokens after password reset
        await prisma.session.deleteMany({
            where: { userId: user.id }
        });

        // Delete used OTP
        await prisma.otpVerification.deleteMany({
            where: { userId: user.id, phone: { equals: normalizedEmail, mode: 'insensitive' } }
        });

        // Clear brute-force lockout for this account
        await clearAccountFailedAttempts(normalizedEmail);

        res.json({ message: 'Password has been successfully reset' });
    } catch (error) {
        console.error("Reset Password Error:", error);
        res.status(500).json({ error: 'Failed to reset password.' });
    }
});

// ==========================================
// MFA (Multi-Factor Authentication) Routes
// ==========================================

// POST /api/auth/mfa/setup
router.post('/mfa/setup', verifyToken, async (req, res) => {
    try {
        let user = await prisma.user.findUnique({ where: { id: req.user.id } });
        if (!user) return res.status(404).json({ message: 'User not found' });

        const secret = otplib.generateSecret();
        const email = user.email || req.user.email || 'admin@notifyme.com';
        const otpauthUrl = otplib.generateURI({
            issuer: 'NotifyMe Admin',
            label: email,
            secret
        });
        
        const qrCodeDataUrl = await qrcode.toDataURL(otpauthUrl);
        
        // Encrypt MFA TOTP secret at rest using AES-256-GCM before saving
        const encryptedSecret = encryptSecret(secret);
        await prisma.user.update({
            where: { id: user.id },
            data: { mfaSecret: encryptedSecret }
        });

        res.json({ qrCodeDataUrl, secret });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/auth/mfa/verify-setup
router.post('/mfa/verify-setup', verifyToken, async (req, res) => {
    try {
        const { token } = req.body;
        if (!token) return res.status(400).json({ message: 'Token is required' });

        let user = await prisma.user.findUnique({ where: { id: req.user.id } });
        if (!user || !user.mfaSecret) return res.status(400).json({ message: 'MFA not initiated' });

        const decryptedSecret = decryptSecret(user.mfaSecret);
        const verifyResult = await otplib.verify({ token: String(token).trim(), secret: decryptedSecret });
        if (!verifyResult || !verifyResult.valid) return res.status(401).json({ message: 'Invalid MFA token' });

        await prisma.user.update({
            where: { id: user.id },
            data: { mfaEnabled: true }
        });

        res.json({ message: 'MFA enabled successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/auth/mfa/disable (Strictly requires valid MFA TOTP code — never password alone)
router.post('/mfa/disable', verifyToken, loginLimiter, async (req, res) => {
    try {
        const { token, password } = req.body;
        let user = await prisma.user.findUnique({ where: { id: req.user.id } });
        if (!user) return res.status(404).json({ message: 'User not found' });

        if (!user.mfaSecret || !user.mfaEnabled) {
            return res.status(400).json({ message: 'MFA is not currently enabled on this account.' });
        }

        // Require valid TOTP code to disable MFA
        if (!token || typeof token !== 'string' || !token.trim()) {
            return res.status(400).json({ message: 'A valid MFA verification code is required to disable MFA.' });
        }

        const decryptedSecret = decryptSecret(user.mfaSecret);
        const verifyResult = await otplib.verify({ token: String(token).trim(), secret: decryptedSecret });
        if (!verifyResult || !verifyResult.valid) {
            return res.status(401).json({ message: 'Invalid MFA verification code.' });
        }

        // If password was also supplied on a password-enabled account, verify it as an additional check
        if (password && user.password) {
            const isMatch = await argon2.verify(user.password, password);
            if (!isMatch) {
                return res.status(401).json({ message: 'Invalid account password.' });
            }
        }

        await prisma.user.update({
            where: { id: user.id },
            data: { mfaEnabled: false, mfaSecret: null }
        });

        await safeCreateRawAuditLog({
            data: {
                adminId: user.id,
                action: 'USER_MFA_DISABLED',
                entityId: user.id,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        }).catch(() => {});

        res.json({ message: 'MFA disabled successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/auth/login/verify-mfa
router.post('/login/verify-mfa', loginLimiter, async (req, res) => {
    try {
        const { mfaTempToken, token } = req.body;
        if (!mfaTempToken || !token) return res.status(400).json({ message: 'Missing token or temp token' });

        const decoded = jwt.verify(mfaTempToken, JWT_SECRET);
        if (!decoded.mfaPending || !decoded.jti) return res.status(401).json({ message: 'Invalid temp token' });

        let user = await prisma.user.findUnique({ 
            where: { id: decoded.id },
            include: { subscription: true, tags: true }
        });
        if (!user || !user.mfaSecret) return res.status(400).json({ message: 'User not found or MFA not setup' });

        const trimmedTotp = String(token).trim();
        const decryptedSecret = decryptSecret(user.mfaSecret);
        const verifyResult = await otplib.verify({ token: trimmedTotp, secret: decryptedSecret });
        if (!verifyResult || !verifyResult.valid) return res.status(401).json({ message: 'Invalid MFA token' });

        const jtiConsumed = await consumeMfaChallengeJti(decoded.jti);
        if (!jtiConsumed) {
            return res.status(401).json({ message: 'This MFA challenge has already been used. Please sign in again.' });
        }
        const totpFresh = await consumeMfaTotpReplay(user.id, trimmedTotp);
        if (!totpFresh) {
            return res.status(401).json({ message: 'This MFA code was already used. Wait for the next code and try again.' });
        }

        // Transparently upgrade any legacy plaintext MFA secret to AES-256-GCM at rest
        if (!isEncryptedSecret(user.mfaSecret)) {
            await prisma.user.update({
                where: { id: user.id },
                data: { mfaSecret: encryptSecret(decryptedSecret) }
            }).catch(() => {});
        }

        user = await normalizeExpiredUser(user);
        const tokens = generateTokens(user);
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days
        
        await prisma.session.create({
            data: { 
                userId: user.id, 
                token: tokens.refreshToken, 
                ipAddress: req.ip || req.socket.remoteAddress, 
                deviceInfo: req.headers['user-agent'],
                expiresAt
            }
        });
        
        await prisma.notification.create({
            data: {
                userId: user.id,
                title: 'MFA Login Alert',
                message: `Your account was accessed via MFA from a new device (${req.headers['user-agent']}) on IP ${req.ip || req.socket.remoteAddress}.`,
                type: 'security'
            }
        });

        await safeCreateRawAuditLog({
            data: {
                adminId: user.id,
                action: 'USER_LOGIN_MFA',
                entityId: user.id,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        // Check for pending unverified payments
        const pendingPayment = await prisma.payment.findFirst({
            where: { userId: user.id, status: 'paid_unverified' }
        });

        const userResponse = { ...user, requiresPhoneVerification: !!pendingPayment };
        delete userResponse.password;
        delete userResponse.mfaSecret;

        res.json({
            message: 'MFA verified successfully',
            user: userResponse,
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Social Authentication Scaffolding Routes
// ==========================================

// POST /api/auth/google/verify
router.post('/google/verify', loginLimiter, async (req, res) => {
    try {
        const { token } = req.body;
        if (!token || typeof token !== 'string') return res.status(400).json({ message: 'Missing token' });

        let email, name, googleId;
        try {
            const verified = await verifyGoogleToken(token);
            email = verified.email;
            name = verified.name;
            googleId = verified.googleId;
        } catch (googleErr) {
            return res.status(googleErr.statusCode || 401).json({
                message: googleErr.message || 'Invalid or expired Google token'
            });
        }

        email = (email || '').toLowerCase().trim();
        if (!email) {
            return res.status(400).json({ message: 'Invalid Google token' });
        }

        // Look up by stable googleId FIRST (prevents duplicate empty accounts if the user previously changed their email)
        let user = null;
        if (googleId) {
            user = await prisma.user.findFirst({
                where: { googleId: String(googleId) },
                include: { subscription: true, tags: true }
            });
        }
        if (!user) {
            user = await prisma.user.findFirst({
                where: { email: { equals: email, mode: 'insensitive' } },
                include: { subscription: true, tags: true }
            });
        }

        if (!user) {
            // Find default Basic plan
            let basicPlan = await prisma.subscriptionPlan.findFirst({
                where: { name: { contains: 'Basic' }, isActive: true }
            });
            if (!basicPlan) {
                basicPlan = await prisma.subscriptionPlan.findFirst({
                    where: { isActive: true },
                    orderBy: { price: 'asc' }
                });
            }

            // Register new user with verified Google email
            user = await prisma.user.create({
                data: {
                    email,
                    name,
                    googleId,
                    emailVerified: true,
                    isPremium: false,
                    subscriptionId: basicPlan ? basicPlan.id : null,
                    premiumGrantType: basicPlan ? basicPlan.name : null
                },
                include: { subscription: true, tags: true }
            });
        } else if (!user.googleId || !user.emailVerified) {
            // Link google account and mark verified email on existing user
            user = await prisma.user.update({
                where: { id: user.id },
                data: {
                    ...(user.googleId ? {} : { googleId }),
                    emailVerified: true
                },
                include: { subscription: true, tags: true }
            });
        }

        if (user.role === 'MASTER_ADMIN' && user.isBlocked) {
            await prisma.user.update({ where: { id: user.id }, data: { isBlocked: false } });
            user.isBlocked = false;
        }

        if (user.isBlocked && user.role !== 'MASTER_ADMIN') {
            return res.status(403).json({ message: 'Account suspended. Contact support.' });
        }

        if (user.mfaEnabled) {
            const mfaTempToken = issueMfaTempToken(user);
            return res.status(200).json({
                message: 'MFA required',
                mfaRequired: true,
                mfaTempToken
            });
        }

        user = await normalizeExpiredUser(user);
        const tokens = generateTokens(user);
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

        await prisma.session.create({
            data: {
                userId: user.id,
                token: tokens.refreshToken,
                deviceInfo: req.headers['user-agent'] || 'Unknown Device via Google Auth',
                ipAddress: req.ip || req.socket.remoteAddress,
                expiresAt
            }
        });

        await safeCreateRawAuditLog({
            data: {
                adminId: user.id,
                action: 'USER_LOGIN_GOOGLE',
                entityId: user.id,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'Google login successful', user: sanitizeUser(user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
    } catch (error) {
        console.error("Google Auth Error:", error);
        res.status(500).json({ error: error.message || 'Google authentication failed' });
    }
});

router.post('/google/callback', (req, res) => {
    res.status(410).json({ message: 'Deprecated endpoint. Use /api/auth/google/verify.' });
});

// POST /api/auth/apple/verify
router.post('/apple/verify', loginLimiter, async (req, res) => {
    try {
        const { identityToken, fullName, user: appleUserId } = req.body;
        if (!identityToken) return res.status(400).json({ message: 'Missing Apple identity token' });

        // Cryptographically verify Apple JWT identity token against Apple's official JWKS keys
        let email, appleSub;
        try {
            const extraAppleAudiences = (process.env.APPLE_ALLOWED_AUDIENCES || '')
                .split(',')
                .map((a) => a.trim())
                .filter(Boolean);
            const allowedAudiences = [
                process.env.APPLE_CLIENT_ID,
                'com.getnotifye.app',
                ...extraAppleAudiences,
                ...(process.env.NODE_ENV !== 'production' ? ['host.exp.Exponent'] : [])
            ].filter(Boolean);
            const verifiedPayload = await appleSignin.verifyIdToken(identityToken, {
                audience: allowedAudiences,
                ignoreExpiration: false
            });
            email = verifiedPayload.email ? verifiedPayload.email.toLowerCase().trim() : undefined;
            appleSub = verifiedPayload.sub;
            req._appleEmailVerified = verifiedPayload.email_verified === true || verifiedPayload.email_verified === 'true';
        } catch (verifyErr) {
            console.warn('[Apple Auth] Token verification failed:', verifyErr?.message || verifyErr);
            return res.status(401).json({ message: 'Invalid or expired Apple identity token' });
        }

        const resolvedAppleId = appleSub;
        if (!resolvedAppleId && !email) {
            return res.status(400).json({ message: 'Unable to extract identity from Apple token' });
        }

        const lookupEmail = (email || `${resolvedAppleId}@privaterelay.appleid.com`).toLowerCase().trim();
        const displayName = fullName && (fullName.givenName || fullName.familyName)
            ? `${fullName.givenName || ''} ${fullName.familyName || ''}`.trim()
            : (email ? email.split('@')[0] : 'Apple User');

        const isAppleEmailVerified = Boolean(
            req._appleEmailVerified ||
            lookupEmail.endsWith('@privaterelay.appleid.com')
        );

        // Look up by stable appleId FIRST, then fall back to email
        let user = null;
        let matchedByAppleId = false;
        if (resolvedAppleId) {
            user = await prisma.user.findFirst({
                where: { appleId: String(resolvedAppleId) },
                include: { subscription: true, tags: true }
            });
            if (user) matchedByAppleId = true;
        }
        if (!user) {
            user = await prisma.user.findFirst({
                where: {
                    OR: [
                        { email: { equals: lookupEmail, mode: 'insensitive' } },
                        ...(email ? [{ email: { equals: email, mode: 'insensitive' } }] : [])
                    ]
                },
                include: { subscription: true, tags: true }
            });
        }

        if (!user) {
            let basicPlan = await prisma.subscriptionPlan.findFirst({
                where: { name: { contains: 'Basic' }, isActive: true }
            });
            if (!basicPlan) {
                basicPlan = await prisma.subscriptionPlan.findFirst({
                    where: { isActive: true },
                    orderBy: { price: 'asc' }
                });
            }

            user = await prisma.user.create({
                data: {
                    email: email || lookupEmail,
                    name: displayName,
                    appleId: resolvedAppleId ? String(resolvedAppleId) : null,
                    emailVerified: isAppleEmailVerified,
                    isPremium: false,
                    subscriptionId: basicPlan ? basicPlan.id : null,
                    premiumGrantType: basicPlan ? basicPlan.name : null
                },
                include: { subscription: true, tags: true }
            });
        } else if (!matchedByAppleId) {
            // Require verified Apple email before linking Apple login to an existing email account
            if (!isAppleEmailVerified) {
                return res.status(401).json({
                    message: 'Apple email must be verified before linking to an existing account.'
                });
            }
            user = await prisma.user.update({
                where: { id: user.id },
                data: {
                    ...(resolvedAppleId && !user.appleId ? { appleId: String(resolvedAppleId) } : {}),
                    emailVerified: true
                },
                include: { subscription: true, tags: true }
            });
        }

        if (user.role === 'MASTER_ADMIN' && user.isBlocked) {
            await prisma.user.update({ where: { id: user.id }, data: { isBlocked: false } });
            user.isBlocked = false;
        }

        if (user.isBlocked && user.role !== 'MASTER_ADMIN') {
            return res.status(403).json({ message: 'Account suspended. Contact support.' });
        }

        if (user.mfaEnabled) {
            const mfaTempToken = issueMfaTempToken(user);
            return res.status(200).json({
                message: 'MFA required',
                mfaRequired: true,
                mfaTempToken
            });
        }

        user = await normalizeExpiredUser(user);
        const tokens = generateTokens(user);
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

        await prisma.session.create({
            data: {
                userId: user.id,
                token: tokens.refreshToken,
                deviceInfo: req.headers['user-agent'] || 'Unknown iOS Device via Apple Sign-In',
                ipAddress: req.ip || req.socket.remoteAddress,
                expiresAt
            }
        });

        await safeCreateRawAuditLog({
            data: {
                adminId: user.id,
                action: 'USER_LOGIN_APPLE',
                entityId: user.id,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'Apple login successful', user: sanitizeUser(user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
    } catch (error) {
        console.error('Apple Auth Error:', error);
        res.status(500).json({ error: error.message || 'Apple authentication failed' });
    }
});

router.get('/apple', (req, res) => {
    res.json({ message: 'Apple OAuth flow started' });
});

router.post('/apple/callback', async (req, res) => {
    res.json({ message: 'Apple OAuth callback hit' });
});

router.post('/phone/request-otp', (req, res) => {
    res.status(410).json({ error: 'Deprecated endpoint. Use /api/auth/send-otp.' });
});

router.post('/phone/verify-otp', (req, res) => {
    res.status(410).json({ error: 'Deprecated endpoint. Use /api/auth/verify-otp.' });
});

// POST /api/auth/logout
router.post('/logout', verifyToken, async (req, res) => {
    try {
        const refreshToken = req.body?.refreshToken;
        if (refreshToken) {
            await prisma.session.deleteMany({
                where: { userId: req.user.id, token: refreshToken }
            }).catch(() => {});
        }
        await safeCreateRawAuditLog({
            data: {
                adminId: req.user.id,
                action: 'USER_LOGOUT',
                entityId: req.user.id,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });
        res.json({ message: 'Logged out successfully' });
    } catch (error) {
        console.error("Logout Error:", error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/auth/me
// Returns the currently logged in user profile
router.get('/me', verifyToken, async (req, res) => {
    try {
        let user = await prisma.user.findUnique({
            where: { id: req.user.id },
            include: { subscription: true, tags: true }
        });
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const now = new Date();
        user = await normalizeExpiredUser(user);
        if (false) {
            user = await prisma.user.update({
                where: { id: user.id },
                data: { isPremium: false, premiumGrantType: null, premiumExpiresAt: null },
                include: { subscription: true, tags: true }
            });
        }
        
        await cleanupExcessTags(user.id);

        // Check for pending unverified payments
        const pendingPayment = await prisma.payment.findFirst({
            where: { userId: user.id, status: 'paid_unverified' }
        });

        res.json({
            ...sanitizeUser(user),
            requiresPhoneVerification: !!pendingPayment,
            requiresDeliveryAddress: Boolean(user.isPremium && isPhysicalStickerPlan(user.subscription) && (!user.physicalStickerAddressCompleted || !user.address || !user.pincode || !user.city))
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Advanced Session & Device Management
// ==========================================

// POST /api/auth/refresh
router.post('/refresh', loginLimiter, async (req, res) => {
    try {
        const { refreshToken } = req.body;
        if (!refreshToken) return res.status(401).json({ message: 'Refresh token missing' });

        const session = await prisma.session.findUnique({ where: { token: refreshToken }, include: { user: true } });
        if (!session || session.expiresAt < new Date()) {
            return res.status(401).json({ message: 'Session expired or invalid' });
        }
        if (session.user?.isBlocked && session.user.role !== 'MASTER_ADMIN') {
            await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
            return res.status(403).json({ message: 'Account suspended. Contact support.' });
        }

        // Token Rotation: Issue new tokens and delete the old session
        const tokens = generateTokens(session.user);
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

        await prisma.session.delete({ where: { id: session.id } });
        await prisma.session.create({
            data: {
                userId: session.user.id,
                token: tokens.refreshToken,
                deviceInfo: req.headers['user-agent'],
                ipAddress: req.ip || req.socket.remoteAddress,
                expiresAt
            }
        });

        res.json({ message: 'Token refreshed successfully', ...tokens });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/auth/sessions
router.get('/sessions', verifyToken, async (req, res) => {
    try {
        // Cleanup sessions older than 30 days
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        await prisma.session.deleteMany({
            where: {
                userId: req.user.id,
                createdAt: { lt: thirtyDaysAgo }
            }
        });

        const sessions = await prisma.session.findMany({
            where: { userId: req.user.id },
            select: {
                id: true,
                userId: true,
                deviceInfo: true,
                ipAddress: true,
                createdAt: true,
                expiresAt: true
            },
            orderBy: { createdAt: 'desc' }
        });
        res.json(sessions);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /api/auth/sessions/all
router.delete('/sessions/all', verifyToken, async (req, res) => {
    try {
        await prisma.session.deleteMany({ where: { userId: req.user.id } });
        await prisma.user.update({ where: { id: req.user.id }, data: { tokenVersion: { increment: 1 } } });
        await invalidateUserAuthCache(req.user.id);
        res.json({ message: 'All sessions terminated' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /api/auth/sessions/:sessionId
router.delete('/sessions/:sessionId', verifyToken, async (req, res) => {
    try {
        const { sessionId } = req.params;
        const session = await prisma.session.findUnique({ where: { id: sessionId } });
        if (!session || (session.userId !== req.user.id && req.user.role !== 'MASTER_ADMIN')) {
            return res.status(404).json({ message: 'Session not found' });
        }
        await prisma.session.delete({ where: { id: sessionId } });
        res.json({ message: 'Session terminated' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/auth/users
// (Admin Route) Get all users for the Master Admin Panel
router.get('/users', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;
    const userQueryArgs = {
      include: {
        subscription: true,
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 5
        },
        physicalStickerOrders: {
          orderBy: { createdAt: 'desc' },
          take: 5
        }
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit
    };

    let users = await prisma.user.findMany(userQueryArgs);
    
    // Check for expired subscriptions and gracefully update without destroying expiry date
    const now = new Date();
    let madeChanges = false;
    for (const u of users) {
        if (u.isPremium && u.premiumExpiresAt && new Date(u.premiumExpiresAt) < now) {
            await prisma.user.update({
                where: { id: u.id },
                data: { 
                    isPremium: false,
                    // Preserve premiumExpiresAt and subscriptionId for audit & billing history
                    role: (u.role === 'MASTER_ADMIN' || u.role === 'ADMIN' || u.role === 'MODERATOR') ? u.role : 'FREE_USER'
                }
            });
            await cleanupExcessTags(u.id);
            madeChanges = true;
        }
    }
    
    if (madeChanges) {
        users = await prisma.user.findMany(userQueryArgs);
    }
    
    const allPlans = await prisma.subscriptionPlan.findMany({
      select: { id: true, name: true, hasPhysicalSticker: true, price: true, durationMonths: true, billingPeriod: true, maxQrCodes: true }
    });
    const planById = new Map(allPlans.map((pl) => [pl.id, pl]));
    const enrichedUsers = users.map((u) => ({
      ...sanitizeUser(u),
      payments: Array.isArray(u.payments)
        ? u.payments.map((pay) => ({
            ...pay,
            subscriptionPlan: pay.subscriptionPlanId ? (planById.get(pay.subscriptionPlanId) || null) : null
          }))
        : []
    }));
    
    res.json(enrichedUsers);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Shared helper to start a verified two-step pending email change for the account owner
async function initiatePendingEmailChange(user, newEmail, reauthOpts = {}) {
  const { currentPassword, mfaCode, oldEmailOtp } = reauthOpts;
  const normalizedNewEmail = typeof newEmail === 'string' ? newEmail.toLowerCase().trim() : '';
  if (!normalizedNewEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedNewEmail)) {
    const err = new Error('A valid new email address is required.');
    err.statusCode = 400;
    throw err;
  }

  const oldEmail = String(user.email || '').toLowerCase().trim();
  if (normalizedNewEmail === oldEmail) {
    const err = new Error('New email must be different from your current email.');
    err.statusCode = 400;
    throw err;
  }

  // Prevent Master Admin lockout unless MASTER_ADMIN_USER_ID is configured
  if (user.role === 'MASTER_ADMIN' && !MASTER_ADMIN_USER_ID) {
    const err = new Error('Configure MASTER_ADMIN_USER_ID before changing the Master Admin email address.');
    err.statusCode = 403;
    throw err;
  }

  // Per-user resend cooldown (60 seconds)
  if (user.pendingEmailLastSentAt && (Date.now() - new Date(user.pendingEmailLastSentAt).getTime()) < PENDING_EMAIL_RESEND_COOLDOWN_MS) {
    const waitSecs = Math.ceil((PENDING_EMAIL_RESEND_COOLDOWN_MS - (Date.now() - new Date(user.pendingEmailLastSentAt).getTime())) / 1000);
    const err = new Error(`Please wait ${waitSecs}s before requesting another email-change code.`);
    err.statusCode = 429;
    throw err;
  }

  // 1. Re-authenticate the owner
  if (user.password) {
    if (!currentPassword || typeof currentPassword !== 'string') {
      const err = new Error('Current password is required to change your email address.');
      err.statusCode = 401;
      throw err;
    }
    const validPass = await argon2.verify(user.password, currentPassword);
    if (!validPass) {
      const err = new Error('Current password is incorrect.');
      err.statusCode = 401;
      throw err;
    }
  } else {
    if (!oldEmailOtp) {
      const err = new Error('Verification code sent to your current email is required.');
      err.statusCode = 401;
      throw err;
    }
    if ((await checkOtpAttempts('email_change_reauth', user.id)).locked) {
      const err = new Error('Too many invalid attempts. Please request a new code.');
      err.statusCode = 429;
      throw err;
    }
    const reauthRecord = await prisma.otpVerification.findFirst({
      where: { userId: user.id, phone: 'email_change_reauth', expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' }
    });
    if (!reauthRecord || !verifyHashedOtp(reauthRecord.otp, 'email_change_reauth', user.id, String(oldEmailOtp).trim(), JWT_SECRET)) {
      await recordOtpFailure('email_change_reauth', user.id);
      const err = new Error('Invalid or expired verification code for your current email.');
      err.statusCode = 401;
      throw err;
    }
    await clearOtpFailures('email_change_reauth', user.id);
    await prisma.otpVerification.deleteMany({ where: { userId: user.id, phone: 'email_change_reauth' } });
  }

  // 2. If MFA is enabled, also require a valid TOTP code
  if (user.mfaEnabled && user.mfaSecret) {
    if (!mfaCode) {
      const err = new Error('MFA verification code is required to change your email address.');
      err.statusCode = 401;
      throw err;
    }
    const decryptedSecret = decryptSecret(user.mfaSecret);
    const trimmedCode = String(mfaCode).trim();
    const verifyResult = await otplib.verify({ token: trimmedCode, secret: decryptedSecret });
    if (!verifyResult || !verifyResult.valid) {
      const err = new Error('Invalid MFA verification code.');
      err.statusCode = 401;
      throw err;
    }
    const freshTotp = await consumeMfaTotpReplay(user.id, trimmedCode);
    if (!freshTotp) {
      const err = new Error('This MFA code was already used. Please wait for the next code.');
      err.statusCode = 401;
      throw err;
    }
  }

  // 3. Ensure newEmail is unused (case-insensitive)
  const conflict = await prisma.user.findFirst({
    where: { email: { equals: normalizedNewEmail, mode: 'insensitive' }, id: { not: user.id } },
    select: { id: true }
  });
  if (conflict) {
    const err = new Error('This email address is already registered to another account.');
    err.statusCode = 409;
    throw err;
  }

  // 4. Generate OTP, store pendingEmail* fields on User (do NOT swap email yet), and email OTP to new address
  const newOtp = generateSecureOtp(6);
  const otpHash = hashOtp('email_change_new', `${user.id}:${normalizedNewEmail}`, newOtp, JWT_SECRET);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  const mailRes = await sendEmailChangeOtpEmail(normalizedNewEmail, newOtp);
  if (!mailRes || !mailRes.success) {
    const err = new Error('Unable to deliver verification code to the new email address. Please retry.');
    err.statusCode = 503;
    throw err;
  }

  const updatedUser = await prisma.user.update({
    where: { id: user.id },
    data: {
      pendingEmail: normalizedNewEmail,
      pendingEmailOtpHash: otpHash,
      pendingEmailExpiresAt: expiresAt,
      pendingEmailAttempts: 0,
      pendingEmailLastSentAt: new Date()
    },
    include: { subscription: true, tags: true }
  });

  return { updatedUser, pendingEmail: normalizedNewEmail };
}

// PUT /api/auth/profile/:id
// Update user profile fields (self or authorized admin with strict staff & credential protections)
router.put('/profile/:id', verifyToken, async (req, res) => {
  try {
    const isSelf = String(req.user.id) === String(req.params.id);
    const isAdmin = req.user.role === 'MASTER_ADMIN' || req.user.role === 'ADMIN';
    if (!isSelf && !isAdmin) {
      return res.status(403).json({ message: 'Forbidden: Cannot update another user profile.' });
    }

    const existingUser = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!existingUser) {
      return res.status(404).json({ message: 'User not found.' });
    }

    // ADMIN / MODERATOR can NEVER edit MASTER_ADMIN or any other staff account
    if (!isSelf && req.user.role !== 'MASTER_ADMIN' && STAFF_ROLES.has(existingUser.role)) {
      return res.status(403).json({ message: 'Forbidden: Staff accounts cannot be modified by other administrators.' });
    }

    const {
      name,
      lastName,
      email,
      phone,
      password,
      address,
      pincode,
      city,
      state,
      currentPassword,
      mfaCode,
      oldEmailOtp
    } = req.body || {};

    const currentEmail = String(existingUser.email || '').toLowerCase().trim();
    const requestedEmail = (email !== undefined && email !== null && String(email).trim() !== '')
      ? String(email).toLowerCase().trim()
      : null;
    const isEmailChangeRequested = Boolean(requestedEmail && requestedEmail !== currentEmail);

    // Admins editing other users may NEVER change email, phone, or password
    if (!isSelf) {
      if (isEmailChangeRequested) {
        return res.status(403).json({ message: 'Forbidden: Administrators cannot change another user email address.' });
      }
      if (password !== undefined) {
        return res.status(403).json({ message: 'Forbidden: Administrators cannot modify another user password.' });
      }
      if (phone !== undefined) {
        const normalizedPhone = phone === null ? '' : String(phone).trim();
        const existingPhone = existingUser.phone ? String(existingUser.phone).trim() : '';
        if (normalizedPhone !== existingPhone) {
          return res.status(403).json({ message: 'Forbidden: Administrators cannot change another user phone number.' });
        }
      }
    }

    const updatePayload = {};
    if (name !== undefined) updatePayload.name = name;
    if (lastName !== undefined) updatePayload.lastName = lastName;
    if (isSelf && phone !== undefined) {
      const normalizedPhone = phone === null ? '' : String(phone).trim();
      const existingPhone = existingUser.phone ? String(existingUser.phone).trim() : '';
      updatePayload.phone = normalizedPhone || null;
      if (normalizedPhone !== existingPhone) {
        updatePayload.phoneVerified = false;
      }
    }
    if (address !== undefined) updatePayload.address = address;
    if (pincode !== undefined) updatePayload.pincode = pincode;
    if (city !== undefined) updatePayload.city = city;
    if (state !== undefined) updatePayload.state = state;

    let updatedUser = existingUser;
    if (Object.keys(updatePayload).length > 0) {
      updatedUser = await prisma.user.update({
        where: { id: req.params.id },
        data: updatePayload,
        include: { subscription: true, tags: true }
      });
    }

    // Self email change: keep PUT /profile/:id compatible by initiating pendingEmail OTP without swapping email yet
    let pendingEmailChange = false;
    let pendingEmail = null;
    if (isSelf && isEmailChangeRequested) {
      try {
        const pendingRes = await initiatePendingEmailChange(updatedUser, requestedEmail, {
          currentPassword,
          mfaCode,
          oldEmailOtp
        });
        updatedUser = pendingRes.updatedUser;
        pendingEmailChange = true;
        pendingEmail = pendingRes.pendingEmail;
      } catch (emailErr) {
        return res.status(emailErr.statusCode || 400).json({ message: emailErr.message });
      }
    }

    const io = req.app.get('io');
    if (io) io.to(`user-room-${req.params.id}`).emit('account-updated');

    await safeCreateRawAuditLog({
      data: {
        adminId: req.user.id,
        action: pendingEmailChange ? 'EMAIL_CHANGE_REQUESTED' : 'PROFILE_UPDATED',
        entityId: req.params.id,
        details: pendingEmailChange ? JSON.stringify({ oldEmail: currentEmail, pendingEmail }) : undefined,
        ipAddress: req.ip || req.socket.remoteAddress
      }
    });

    res.json({
      message: pendingEmailChange
        ? 'A 6-digit confirmation code has been sent to your new email address. Enter it to complete the change.'
        : 'Profile updated successfully',
      ...(pendingEmailChange ? { pendingEmailChange: true, pendingEmail } : {}),
      user: sanitizeUser(updatedUser)
    });
  } catch (error) {
    console.error('Profile update error:', error);
    res.status(500).json({ error: safeErrorMessage(error, 'Failed to update profile.') });
  }
});

// POST /api/auth/email-change/request-reauth-otp (For OAuth-only users without a password)
router.post('/email-change/request-reauth-otp', verifyToken, authLimiter, emailChangeOtpLimiter, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const otp = generateSecureOtp(6);
    const otpHash = hashOtp('email_change_reauth', user.id, otp, JWT_SECRET);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await clearOtpFailures('email_change_reauth', user.id);

    await prisma.otpVerification.deleteMany({
      where: { userId: user.id, phone: 'email_change_reauth' }
    });
    await prisma.otpVerification.create({
      data: { userId: user.id, phone: 'email_change_reauth', otp: otpHash, expiresAt }
    });

    const mailRes = await sendEmailChangeOtpEmail(user.email, otp);
    if (!mailRes || !mailRes.success) {
      return res.status(503).json({ message: 'Unable to send verification code right now. Please try again shortly.' });
    }
    res.json({ message: 'A re-authentication code has been sent to your current email address.' });
  } catch (error) {
    console.error('Email change reauth OTP error:', error);
    res.status(500).json({ message: safeErrorMessage(error, 'Failed to send re-authentication code.') });
  }
});

// POST /api/auth/email-change/request (Step 1: owner-only, requires re-auth, stores pendingEmail + hashed OTP)
router.post('/email-change/request', verifyToken, authLimiter, emailChangeOtpLimiter, async (req, res) => {
  try {
    const { newEmail, currentPassword, mfaCode, oldEmailOtp } = req.body || {};
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const { updatedUser, pendingEmail } = await initiatePendingEmailChange(user, newEmail, {
      currentPassword,
      mfaCode,
      oldEmailOtp
    });

    res.json({
      pendingEmailChange: true,
      pendingEmail,
      message: 'A 6-digit confirmation code has been sent to your new email address. Enter it to complete the change.',
      user: sanitizeUser(updatedUser)
    });
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500) console.error('Email change request error:', error);
    res.status(status).json({
      message: status >= 500 ? safeErrorMessage(error, 'Failed to initiate email change.') : error.message
    });
  }
});

// POST /api/auth/email-change/confirm (Step 2: verify { otp } against DB pendingEmail*, swap email, revoke other sessions, notify old email)
router.post('/email-change/confirm', verifyToken, loginLimiter, async (req, res) => {
  try {
    const { otp, currentRefreshToken } = req.body || {};
    if (!otp || typeof otp !== 'string' || !otp.trim()) {
      return res.status(400).json({ message: 'Verification OTP is required.' });
    }

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ message: 'User not found.' });

    if (!user.pendingEmail || !user.pendingEmailOtpHash || !user.pendingEmailExpiresAt) {
      return res.status(400).json({ message: 'No pending email change found. Please request a new email change.' });
    }

    if (new Date(user.pendingEmailExpiresAt) <= new Date()) {
      await prisma.user.update({
        where: { id: user.id },
        data: { pendingEmail: null, pendingEmailOtpHash: null, pendingEmailExpiresAt: null, pendingEmailAttempts: 0 }
      });
      return res.status(400).json({ message: 'Email change verification code has expired. Please start again.' });
    }

    if ((user.pendingEmailAttempts || 0) >= MAX_PENDING_EMAIL_ATTEMPTS) {
      await prisma.user.update({
        where: { id: user.id },
        data: { pendingEmail: null, pendingEmailOtpHash: null, pendingEmailExpiresAt: null, pendingEmailAttempts: 0 }
      });
      return res.status(429).json({ message: 'Too many invalid verification attempts. Please start a new email-change request.' });
    }

    const oldEmail = String(user.email || '').toLowerCase().trim();
    const targetEmail = String(user.pendingEmail).toLowerCase().trim();
    const attemptKey = `${user.id}:${targetEmail}`;

    if (!verifyHashedOtp(user.pendingEmailOtpHash, 'email_change_new', attemptKey, otp.trim(), JWT_SECRET)) {
      const nextAttempts = (user.pendingEmailAttempts || 0) + 1;
      await prisma.user.update({
        where: { id: user.id },
        data: nextAttempts >= MAX_PENDING_EMAIL_ATTEMPTS
          ? { pendingEmail: null, pendingEmailOtpHash: null, pendingEmailExpiresAt: null, pendingEmailAttempts: 0 }
          : { pendingEmailAttempts: nextAttempts }
      });
      return res.status(nextAttempts >= MAX_PENDING_EMAIL_ATTEMPTS ? 429 : 400).json({
        message: nextAttempts >= MAX_PENDING_EMAIL_ATTEMPTS
          ? 'Too many invalid verification attempts. Please start a new email-change request.'
          : 'Invalid verification code.'
      });
    }

    // Verify new email is still unused (case-insensitive)
    const conflict = await prisma.user.findFirst({
      where: { email: { equals: targetEmail, mode: 'insensitive' }, id: { not: user.id } },
      select: { id: true }
    });
    if (conflict) {
      return res.status(409).json({ message: 'This email address is already in use.' });
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        email: targetEmail,
        emailVerified: true,
        tokenVersion: { increment: 1 },
        pendingEmail: null,
        pendingEmailOtpHash: null,
        pendingEmailExpiresAt: null,
        pendingEmailAttempts: 0
      },
      include: { subscription: true, tags: true }
    });
    await invalidateUserAuthCache(user.id);

    // Delete all sessions except the current one (if currentRefreshToken provided)
    await prisma.session.deleteMany({
      where: {
        userId: user.id,
        ...(currentRefreshToken && typeof currentRefreshToken === 'string'
          ? { token: { not: currentRefreshToken } }
          : {})
      }
    });

    // Notify the OLD email address
    sendEmailChangedNotice(oldEmail, targetEmail).catch(() => {});

    // Record both old and new email in AuditLog
    await safeCreateRawAuditLog({
      data: {
        adminId: user.id,
        action: 'USER_EMAIL_CHANGED',
        entityId: user.id,
        details: JSON.stringify({ oldEmail, newEmail: targetEmail }),
        ipAddress: req.ip || req.socket.remoteAddress
      }
    });

    const io = req.app.get('io');
    if (io) io.to(`user-room-${user.id}`).emit('account-updated');

    const freshAccess = generateTokens(updatedUser).accessToken;
    res.json({
      message: 'Your email address has been updated and verified. Other sessions have been signed out.',
      accessToken: freshAccess,
      user: sanitizeUser(updatedUser)
    });
  } catch (error) {
    console.error('Email change confirm error:', error);
    res.status(500).json({ message: safeErrorMessage(error, 'Failed to confirm email change.') });
  }
});

// POST /api/auth/send-otp
router.post('/send-otp', verifyToken, authLimiter, sendPhoneOtpLimiter, async (req, res) => {
  try {
    const { phone } = req.body;
    const userId = req.user.id;
    
    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    
    // Formatting phone: ensure +91 if 10 digits
    let formattedPhone = phone.trim();
    if (formattedPhone.length === 10) formattedPhone = `91${formattedPhone}`; // MSG91 prefers 91XXXXXXXXXX
    else if (formattedPhone.startsWith('+')) formattedPhone = formattedPhone.replace('+', '');
    
    // MSG91 Rate Limiting: Check if requested in last 60 seconds
    const recentOtp = await prisma.otpVerification.findFirst({
        where: { userId, createdAt: { gt: new Date(Date.now() - 60000) } }
    });
    
    if (recentOtp) {
        return res.status(429).json({ error: 'Please wait 60 seconds before requesting another OTP.' });
    }
    
    // Generate cryptographically secure 6-digit OTP and store only its HMAC hash
    const otp = generateSecureOtp(6);
    const otpHash = hashOtp('phone', `${userId}:${formattedPhone}`, otp, JWT_SECRET);
    const expiresAt = new Date(Date.now() + 5 * 60000); // 5 mins
    await clearOtpFailures('phone', `${userId}:${formattedPhone}`);
    
    await prisma.otpVerification.create({
      data: {
        userId,
        phone: formattedPhone,
        otp: otpHash,
        expiresAt
      }
    });

    const msg91AuthKey = process.env.MSG91_AUTH_KEY;
    const templateId = process.env.MSG91_TEMPLATE_ID || "default_otp_template";
    
    if (!msg91AuthKey || msg91AuthKey === 'your_msg91_key_here') {
        if (process.env.NODE_ENV === 'production') {
            return res.status(503).json({ error: 'SMS OTP provider is not configured on the server.' });
        }
        console.warn(`[MOCK SMS - DEV ONLY] OTP generated for ${formattedPhone} (not logged for security)`);
        return res.json({ message: 'OTP sent successfully (Dev Mock Mode)' });
    }

    // Actual MSG91 API call
    const response = await axios.post('https://control.msg91.com/api/v5/otp', null, {
        params: {
            authkey: msg91AuthKey,
            template_id: templateId,
            mobile: formattedPhone,
            otp: otp
        }
    });
    
    if (response.data.type === 'error') {
        throw new Error(response.data.message || 'SMS delivery failed at provider.');
    }

    res.json({ message: 'OTP sent successfully via MSG91' });
  } catch (error) {
    console.error("Send OTP Error:", error.response?.data || error.message);
    res.status(500).json({ error: error.response?.data?.message || error.message || 'Failed to send OTP' });
  }
});

// POST /api/auth/verify-otp
router.post('/verify-otp', verifyToken, loginLimiter, async (req, res) => {
  try {
    const { phone, otp } = req.body;
    
    if (!phone || !otp) return res.status(400).json({ error: 'Phone and OTP are required' });
    
    let formattedPhone = phone.trim();
    if (formattedPhone.length === 10) formattedPhone = `91${formattedPhone}`;
    else if (formattedPhone.startsWith('+')) formattedPhone = formattedPhone.replace('+', '');
    
    const phoneOtpKey = `${req.user.id}:${formattedPhone}`;
    if ((await checkOtpAttempts('phone', phoneOtpKey)).locked) {
      await prisma.otpVerification.deleteMany({ where: { userId: req.user.id, phone: formattedPhone } }).catch(() => {});
      return res.status(429).json({ error: 'Too many invalid OTP attempts. Please request a new OTP.' });
    }

    const verification = await prisma.otpVerification.findFirst({
      where: {
        userId: req.user.id,
        phone: formattedPhone,
        expiresAt: { gt: new Date() }
      },
      orderBy: { createdAt: 'desc' }
    });

    const isPhoneOtpValid = verification && verifyHashedOtp(verification.otp, 'phone', phoneOtpKey, String(otp).trim(), JWT_SECRET);
    if (!isPhoneOtpValid) {
      const failures = await recordOtpFailure('phone', phoneOtpKey);
      if (failures >= MAX_OTP_ATTEMPTS) {
        await prisma.otpVerification.deleteMany({ where: { userId: req.user.id, phone: formattedPhone } }).catch(() => {});
      }
      return res.status(400).json({ error: 'Invalid or expired OTP' });
    }
    await clearOtpFailures('phone', phoneOtpKey);

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    let updateData = { phone, phoneVerified: true };
    
    // If there's a pending subscription, activate it!
    if (user.pendingSubscriptionId) {
        const plan = await prisma.subscriptionPlan.findUnique({ where: { id: user.pendingSubscriptionId } });
        if (plan) {
            updateData.isPremium = true;
            updateData.subscriptionId = plan.id;
            updateData.premiumGrantType = plan.name;
            updateData.premiumExpiresAt = calculatePlanExpiry(plan);
            updateData.pendingSubscriptionId = null;
        }
    }

    // Mark user phone as verified by updating the user record and activate plan
    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: updateData,
      include: { subscription: true, tags: true }
    });

    // Consume verified OTPs so they cannot be replayed
    await prisma.otpVerification.deleteMany({
      where: { userId: req.user.id, phone: formattedPhone }
    }).catch(() => {});

    // Notify user room of update
    const io = req.app.get('io');
    if (io) io.to(`user-room-${req.user.id}`).emit('account-updated');

    res.json({ message: 'Phone verified and subscription activated successfully', user: sanitizeUser(updatedUser) });
  } catch (error) {
    console.error("Verify OTP Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/auth/upgrade
router.post('/upgrade', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const { userId } = req.body;
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { isPremium: true }
    });
    await invalidateUserAuthCache(userId);
    res.json({ message: 'Upgraded to Premium', user: sanitizeUser(updatedUser) });
  } catch (error) {
    console.error("Upgrade Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/auth/users/:id/profile-pic
router.put('/users/:id/profile-pic', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), upload.single('profilePic'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: 'No file uploaded' });
        }
        const profilePicUrl = `/uploads/${req.file.filename}`;
        
        const updatedUser = await prisma.user.update({
            where: { id: req.params.id },
            data: { profilePicUrl }
        });

        const io = req.app.get('io');
        if (io) io.to(`user-room-${req.params.id}`).emit('account-updated');

        await safeCreateRawAuditLog({
            data: {
                adminId: req.user.id,
                action: 'UPDATE_PROFILE_PIC',
                entityId: req.params.id,
                details: profilePicUrl,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'Profile picture updated successfully', user: updatedUser });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /api/auth/users/:id/profile-pic
router.delete('/users/:id/profile-pic', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const updatedUser = await prisma.user.update({
            where: { id: req.params.id },
            data: { profilePicUrl: null }
        });
        
        await safeCreateRawAuditLog({
            data: {
                adminId: req.user.id,
                action: 'REMOVE_PROFILE_PIC',
                entityId: req.params.id,
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'Profile picture removed successfully', user: updatedUser });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/auth/users/:id/block
router.post('/users/:id/block', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'MODERATOR'), async (req, res) => {
  try {
    const { isBlocked, reason } = req.body || {};
    if (typeof isBlocked !== 'boolean') {
      return res.status(400).json({ error: 'isBlocked must be a boolean.' });
    }
    const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    const targetUser = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (targetUser.role === 'MASTER_ADMIN' && isBlocked) {
        return res.status(400).json({ error: 'Cannot block Master Admin accounts.' });
    }
    const updatedUser = await prisma.user.update({
      where: { id: req.params.id },
      data: {
        isBlocked,
        ...(isBlocked ? { tokenVersion: { increment: 1 } } : {})
      },
      select: { id: true, name: true, email: true, role: true, isBlocked: true }
    });
    await invalidateUserAuthCache(req.params.id);
    const invalidateCallBlockCache = req.app.get('invalidateCallBlockCache');
    if (typeof invalidateCallBlockCache === 'function') {
      await invalidateCallBlockCache(req.params.id, null);
    }
    if (isBlocked) {
      await prisma.session.deleteMany({ where: { userId: req.params.id } }).catch(() => {});
    }
    
    if (isBlocked && cleanReason) {
        const userTags = await prisma.tag.findMany({ where: { ownerId: req.params.id } });
        if (userTags.length > 0) {
            await prisma.message.create({
                data: {
                    content: `SYSTEM NOTIFICATION: Your account has been suspended. Reason: ${cleanReason}`,
                    senderInfo: 'NotifyMe Administration',
                    tagId: userTags[0].id
                }
            });
        }
    }
    
    await safeCreateRawAuditLog({
        data: {
            adminId: req.user.id,
            action: isBlocked ? 'BLOCK_USER' : 'UNBLOCK_USER',
            entityId: req.params.id,
            details: JSON.stringify({ reason: cleanReason || null, adminRole: req.user.role, isBlocked }),
            ipAddress: req.ip || req.socket.remoteAddress
        }
    });

    const io = req.app.get('io');
    if (io) {
      const targetIdStr = String(req.params.id);
      io.to(targetIdStr).to(`user-room-${targetIdStr}`).emit('account-updated');
      if (isBlocked) {
        io.in(targetIdStr).disconnectSockets(true);
        io.in(`user-room-${targetIdStr}`).disconnectSockets(true);
      }
    }

    res.json({ message: `User ${isBlocked ? 'blocked' : 'unblocked'} successfully`, user: updatedUser });
  } catch (error) {
    console.error('[Auth] Block/unblock user error:', error.message);
    res.status(500).json({ error: safeErrorMessage(error, 'Failed to update block status.') });
  }
});

// DELETE /api/auth/users/:id/terminate
router.delete('/users/:id/terminate', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
  try {
    const userId = req.params.id;
    // SQLite/PostgreSQL manual cascading
    
    // 1. Delete all non-tag user dependencies
    await prisma.otpVerification.deleteMany({ where: { userId } });
    await prisma.blockedScanner.deleteMany({ where: { ownerId: userId } });
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.physicalStickerOrder.deleteMany({ where: { userId } });
    await prisma.payment.deleteMany({ where: { userId } });
    await prisma.pushSubscription.deleteMany({ where: { userId } });
    await anonymizeUserSecurityAlerts(userId, { prisma });
    await prisma.notification.deleteMany({ where: { userId } });
    await prisma.familyShare.deleteMany({ where: { ownerId: userId } });
    
    // 2. Delete all tags (and their messages/scans/calls/conversations)
    const userTags = await prisma.tag.findMany({ where: { ownerId: userId } });
    for (const tag of userTags) {
        await prisma.message.deleteMany({ where: { tagId: tag.id } });
        await prisma.scanHistory.deleteMany({ where: { tagId: tag.id } });
        await prisma.callLog.deleteMany({ where: { tagId: tag.id } });
        await prisma.conversation.deleteMany({ where: { tagId: tag.id } });
        await prisma.tag.delete({ where: { id: tag.id } });
    }
    
    // Finally delete user
    await prisma.user.delete({
      where: { id: userId }
    });
    await invalidateUserAuthCache(userId);
    
    const io = req.app.get('io');
    if (io) io.to(`user-room-${userId}`).emit('account-updated');
    
    await safeCreateRawAuditLog({
        data: {
            adminId: req.user.id,
            action: 'TERMINATE_USER',
            entityId: userId,
            ipAddress: req.ip || req.socket.remoteAddress
        }
    });

    res.json({ message: 'User permanently terminated.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/auth/delete-account/request-otp - Send OTP to user's registered email before account deletion
router.post('/delete-account/request-otp', verifyToken, authLimiter, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const otp = generateSecureOtp(6);
    const otpHash = hashOtp('delete_account', user.id, otp, JWT_SECRET);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 mins
    await clearOtpFailures('delete_account', user.id);

    await prisma.otpVerification.deleteMany({
      where: { userId: user.id, phone: user.email }
    });

    await prisma.otpVerification.create({
      data: {
        userId: user.id,
        phone: user.email,
        otp: otpHash,
        expiresAt
      }
    });

    const emailResult = await sendAccountDeletionEmail(user.email, otp);
    if (!emailResult || !emailResult.success) {
      return res.status(503).json({
        error: 'Unable to deliver confirmation code right now. Please try again shortly.'
      });
    }

    res.json({
      success: true,
      message: `A 6-digit confirmation code has been sent to ${user.email}.`
    });
  } catch (error) {
    console.error('Account deletion OTP request error:', error);
    res.status(500).json({ error: error.message || 'Failed to send verification code' });
  }
});

// DELETE /api/auth/me - Self-service account deletion (Requires email OTP confirmation)
router.delete('/me', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { otp } = req.body || req.query || {};

    if (!otp) {
      return res.status(400).json({
        error: 'Confirmation code required. Please enter the 6-digit OTP sent to your registered email to confirm account deletion.'
      });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ error: 'User not found' });

    if ((await checkOtpAttempts('delete_account', user.id)).locked) {
      await prisma.otpVerification.deleteMany({ where: { userId: user.id, phone: user.email } }).catch(() => {});
      return res.status(429).json({
        error: 'Too many invalid confirmation attempts. Please request a new deletion code.'
      });
    }

    const cleanOtp = otp.toString().trim();
    const otpRecord = await prisma.otpVerification.findFirst({
      where: {
        userId: user.id,
        phone: user.email,
        expiresAt: { gt: new Date() }
      },
      orderBy: { createdAt: 'desc' }
    });

    const isDeletionOtpValid = otpRecord && verifyHashedOtp(otpRecord.otp, 'delete_account', user.id, cleanOtp, JWT_SECRET);
    if (!isDeletionOtpValid) {
      const failures = await recordOtpFailure('delete_account', user.id);
      if (failures >= MAX_OTP_ATTEMPTS) {
        await prisma.otpVerification.deleteMany({ where: { userId: user.id, phone: user.email } }).catch(() => {});
      }
      return res.status(400).json({
        error: 'Invalid or expired confirmation code. Please check your email and try again.'
      });
    }
    await clearOtpFailures('delete_account', user.id);
    
    // 1. Delete all non-tag user dependencies
    await prisma.otpVerification.deleteMany({ where: { userId } });
    await prisma.blockedScanner.deleteMany({ where: { ownerId: userId } });
    await prisma.session.deleteMany({ where: { userId } });
    await prisma.physicalStickerOrder.deleteMany({ where: { userId } });
    await prisma.payment.deleteMany({ where: { userId } });
    await prisma.pushSubscription.deleteMany({ where: { userId } });
    await anonymizeUserSecurityAlerts(userId, { prisma });
    await prisma.notification.deleteMany({ where: { userId } });
    await prisma.familyShare.deleteMany({ where: { ownerId: userId } });
    
    // 2. Delete all tags (and their messages/scans/calls/conversations)
    const userTags = await prisma.tag.findMany({ where: { ownerId: userId } });
    for (const tag of userTags) {
        await prisma.message.deleteMany({ where: { tagId: tag.id } });
        await prisma.scanHistory.deleteMany({ where: { tagId: tag.id } });
        await prisma.callLog.deleteMany({ where: { tagId: tag.id } });
        await prisma.conversation.deleteMany({ where: { tagId: tag.id } });
        await prisma.tag.delete({ where: { id: tag.id } });
    }
    
    // 3. Delete user record
    await prisma.user.delete({
      where: { id: userId }
    });
    await invalidateUserAuthCache(userId);
    
    const io = req.app.get('io');
    if (io) io.to(`user-room-${userId}`).emit('account-deleted');
    
    res.json({ message: 'Your account and all associated data have been permanently deleted.' });
  } catch (error) {
    console.error('Self-service account deletion error:', error);
    res.status(500).json({ error: error.message || 'Failed to delete account' });
  }
});

// POST /api/auth/users/:id/grant-premium
// Fully supports custom plans, custom start/expiry dates, extending active subscriptions, and detailed audit history
router.post('/users/:id/grant-premium', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
    try {
      const { subscriptionId, premiumExpiresAt, grantType, extendExisting, durationMonths } = req.body;
      
      const existingUser = await prisma.user.findUnique({
          where: { id: req.params.id },
          include: { subscription: true }
      });
      if (!existingUser) return res.status(404).json({ error: "User not found." });

      let plan = null;
      if (subscriptionId) {
          plan = await prisma.subscriptionPlan.findUnique({ where: { id: subscriptionId } });
          if (!plan) return res.status(404).json({ error: "Subscription plan not found." });
      }

      const now = new Date();
      let expiresDate = null;

      if (extendExisting && existingUser.premiumExpiresAt && new Date(existingUser.premiumExpiresAt) > now) {
          // Extend from existing expiration date
          const baseDate = new Date(existingUser.premiumExpiresAt);
          const monthsToAdd = durationMonths || plan?.durationMonths || 1;
          baseDate.setMonth(baseDate.getMonth() + monthsToAdd);
          expiresDate = baseDate;
      } else if (premiumExpiresAt) {
          expiresDate = new Date(premiumExpiresAt);
      } else if (plan) {
          expiresDate = calculatePlanExpiry(plan);
      } else {
          // Default 1 month if nothing provided
          const defaultExp = new Date(now);
          defaultExp.setMonth(defaultExp.getMonth() + 1);
          expiresDate = defaultExp;
      }

      const isPremium = !!plan || existingUser.isPremium || true;
      const effectiveGrantType = grantType || (plan ? plan.name : 'Admin Comp');
      const priorCompletedPayments = await prisma.payment.count({
        where: { userId: req.params.id, status: 'completed' }
      }).catch(() => 0);
      const isRenewalAction = Boolean(
        extendExisting ||
        existingUser.isPremium ||
        existingUser.premiumExpiresAt ||
        (existingUser.subscriptionId && (existingUser.subscription?.price || 0) > 0) ||
        priorCompletedPayments > 0
      );
      
      const effectivePlan = plan || existingUser.subscription;
      const isPhysical = isPhysicalStickerPlan(effectivePlan);
      const hasAddrOnFile = Boolean(
        existingUser.physicalStickerAddressCompleted ||
        (existingUser.address && existingUser.pincode && existingUser.city)
      );

      const updatedUser = await prisma.user.update({
        where: { id: req.params.id },
        data: { 
            isPremium: isPremium, 
            subscriptionId: plan ? plan.id : existingUser.subscriptionId,
            premiumGrantType: effectiveGrantType, 
            premiumExpiresAt: expiresDate,
            ...(isPhysical && !hasAddrOnFile ? { physicalStickerAddressCompleted: false } : {})
        },
        include: { subscription: true, tags: true }
      });

      // Ensure physical QR sticker dispatch queue entry is created (for both 1st-time grants & renewals)
      if (isPhysical) {
        await ensurePhysicalStickerOrder(prisma, {
          user: updatedUser,
          plan: effectivePlan,
          source: 'admin_grant'
        }).catch((err) => console.warn('[GrantPremium] Physical sticker order sync skipped:', err.message));
      }

      await invalidateUserAuthCache(req.params.id);
      // Automatically unpause any tags if the new/extended plan allows more tags
      await cleanupExcessTags(req.params.id).catch(() => {});
      
      // Notify the user client via socket
      const io = req.app.get('io');
      if (io) io.to(`user-room-${req.params.id}`).emit('account-updated');

      await safeCreateRawAuditLog({
          data: {
              adminId: req.user.id,
              action: 'GRANT_PREMIUM',
              entityId: req.params.id,
              details: JSON.stringify({ 
                  planName: plan?.name || existingUser.subscription?.name || 'Custom Plan',
                  subscriptionId: plan?.id || existingUser.subscriptionId, 
                  oldExpiry: existingUser.premiumExpiresAt,
                  newExpiry: expiresDate,
                  grantType: effectiveGrantType,
                  extended: Boolean(extendExisting),
                  isRenewal: isRenewalAction,
                  actedBy: 'ADMIN',
                  adminName: req.user.name || req.user.email || 'Master Admin',
                  adminEmail: req.user.email
              }),
              ipAddress: req.ip || req.socket.remoteAddress
          }
      });
      
      res.json({ message: `Subscription successfully assigned to ${updatedUser.name || updatedUser.email}`, user: updatedUser });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
});

// POST /api/auth/users/:id/revoke-premium
router.post('/users/:id/revoke-premium', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
    try {
      const existingUser = await prisma.user.findUnique({
        where: { id: req.params.id },
        include: { subscription: true }
      });
      const updatedUser = await prisma.user.update({
        where: { id: req.params.id },
        data: { isPremium: false, subscriptionId: null, premiumGrantType: null, premiumExpiresAt: null },
        include: { subscription: true }
      });
      await invalidateUserAuthCache(req.params.id);
      
      await cleanupExcessTags(req.params.id);
      
      // Notify the user client via socket
      const io = req.app.get('io');
      if (io) io.to(`user-room-${req.params.id}`).emit('account-updated');

      await safeCreateRawAuditLog({
          data: {
              adminId: req.user.id,
              action: 'REVOKE_PREMIUM',
              entityId: req.params.id,
              details: JSON.stringify({
                  planName: existingUser?.subscription?.name || existingUser?.premiumGrantType || null,
                  actedBy: 'ADMIN',
                  adminName: req.user.name || req.user.email || 'Master Admin',
                  adminEmail: req.user.email
              }),
              ipAddress: req.ip || req.socket.remoteAddress
          }
      });
  
      res.json({ message: `Subscription revoked for user`, user: updatedUser });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
});

// Helper to enrich audit logs with actor user details (name, email, role)
async function enrichAuditLogsWithActors(logs) {
    if (!Array.isArray(logs) || logs.length === 0) return [];
    const actorIds = [...new Set(logs.map(l => l.adminId).filter(id => id && id !== 'SYSTEM'))];
    const actorUsers = actorIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, name: true, lastName: true, email: true, role: true }
          })
        : [];
    const actorById = new Map(actorUsers.map(u => [u.id, u]));
    return logs.map(log => {
        const actor = log.adminId ? actorById.get(log.adminId) : null;
        return {
            ...log,
            actorUser: actor
                ? {
                    id: actor.id,
                    name: `${actor.name || ''} ${actor.lastName || ''}`.trim() || actor.email,
                    email: actor.email,
                    role: actor.role
                  }
                : null
        };
    });
}

// GET /api/auth/users/:id/audit-logs
router.get('/users/:id/audit-logs', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
    try {
        const targetId = req.params.id;
        const userTags = await prisma.tag.findMany({
            where: { ownerId: targetId },
            select: { id: true, tagId: true }
        });
        const tagEntityIds = [...new Set(userTags.flatMap(t => [t.id, t.tagId]).filter(Boolean))];

        const adminTargetOnlyActions = [
            'GRANT_PREMIUM',
            'REVOKE_PREMIUM',
            'BLOCK_USER',
            'UNBLOCK_USER',
            'DELETE_USER',
            'ANNOUNCEMENT_CREATED',
            'ANNOUNCEMENT_DELETED',
            'PHYSICAL_QR_STICKER_DISPATCHED',
            'PHYSICAL_QR_STICKER_STATUS_UPDATED',
            'PHYSICAL_QR_STICKER_DISPATCH_REVERTED',
            'PHYSICAL_QR_STICKER_RENEWAL_SKIPPED'
        ];

        const logs = await prisma.auditLog.findMany({
            where: {
                OR: [
                    { entityId: targetId },
                    ...(tagEntityIds.length > 0 ? [{ entityId: { in: tagEntityIds } }] : []),
                    {
                        AND: [
                            { adminId: targetId },
                            { action: { notIn: adminTargetOnlyActions } }
                        ]
                    }
                ]
            },
            orderBy: { createdAt: 'desc' },
            take: 250
        });
        const enriched = await enrichAuditLogsWithActors(logs);
        res.json(enriched);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/auth/users/:id/sessions
router.get('/users/:id/sessions', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
    try {
        const sessions = await prisma.session.findMany({
            where: { userId: req.params.id },
            select: {
                id: true,
                userId: true,
                deviceInfo: true,
                ipAddress: true,
                createdAt: true,
                expiresAt: true
            },
            orderBy: { createdAt: 'desc' }
        });
        res.json(sessions);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/auth/audit-logs
router.get('/audit-logs', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
    try {
        const logs = await prisma.auditLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: 100 // Limit to last 100 logs
        });
        const enriched = await enrichAuditLogsWithActors(logs);
        res.json(enriched);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Privacy & Blocking Routes
// ==========================================

// GET /api/auth/privacy
router.get('/privacy', verifyToken, async (req, res) => {
    try {
        let user = await prisma.user.findUnique({
            where: { id: req.user.id },
            select: {
                hideEmail: true,
                hidePhone: true,
                allowMessages: true,
                allowAudioCalls: true,
                allowVideoCalls: true,
                allowImageSharing: true
            }
        });
        res.json({
            ...user,
            allowAnonymousMsg: user ? user.allowMessages : true
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// PUT /api/auth/privacy
router.put('/privacy', verifyToken, async (req, res) => {
    try {
        const { hideEmail, hidePhone, allowMessages, allowAnonymousMsg, allowAudioCalls, allowVideoCalls, allowImageSharing } = req.body;
        const finalAllowMessages = allowMessages !== undefined ? allowMessages : (allowAnonymousMsg !== undefined ? allowAnonymousMsg : undefined);
        const updatedUser = await prisma.user.update({
            where: { id: req.user.id },
            data: {
                hideEmail: hideEmail !== undefined ? hideEmail : undefined,
                hidePhone: hidePhone !== undefined ? hidePhone : undefined,
                allowMessages: finalAllowMessages !== undefined ? finalAllowMessages : undefined,
                allowAudioCalls: allowAudioCalls !== undefined ? allowAudioCalls : undefined,
                allowVideoCalls: allowVideoCalls !== undefined ? allowVideoCalls : undefined,
                allowImageSharing: allowImageSharing !== undefined ? allowImageSharing : undefined
            },
            select: {
                hideEmail: true,
                hidePhone: true,
                allowMessages: true,
                allowAudioCalls: true,
                allowVideoCalls: true,
                allowImageSharing: true
            }
        });

        await safeCreateRawAuditLog({
            data: {
                adminId: req.user.id,
                action: 'PRIVACY_UPDATED',
                entityId: req.user.id,
                details: JSON.stringify(req.body),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'Privacy settings updated', settings: { ...updatedUser, allowAnonymousMsg: updatedUser.allowMessages } });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/auth/blocked — Admin-only
router.get('/blocked', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const targetOwnerId = typeof req.query?.ownerId === 'string' && req.query.ownerId.trim()
            ? req.query.ownerId.trim()
            : req.user.id;
        const blocked = await prisma.blockedScanner.findMany({
            where: { ownerId: targetOwnerId },
            orderBy: { createdAt: 'desc' }
        });
        res.json(blocked);
    } catch (error) {
        console.error('[Auth] List blocked scanners error:', error.message);
        res.status(500).json({ error: safeErrorMessage(error, 'Failed to load blocked list.') });
    }
});

// DELETE /api/auth/blocked/:scannerId — Admin-only unblock with cache invalidation & audit log
router.delete('/blocked/:scannerId', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const scannerId = String(req.params.scannerId || '').trim();
        if (!scannerId) return res.status(400).json({ error: 'Valid scannerId is required.' });
        const targetOwnerId = typeof req.query?.ownerId === 'string' && req.query.ownerId.trim()
            ? req.query.ownerId.trim()
            : (typeof req.body?.ownerId === 'string' && req.body.ownerId.trim() ? req.body.ownerId.trim() : req.user.id);
        const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';

        const sharedUnblock = req.app.get('unblockScannerForOwner');
        if (sharedUnblock) {
            await sharedUnblock(targetOwnerId, scannerId);
        } else {
            await unblockScannerForOwner({
                prisma,
                redis,
                invalidateBlockCache: req.app.get('invalidateCallBlockCache'),
                ownerId: targetOwnerId,
                scannerId
            });
        }

        await safeCreateRawAuditLog({
            data: {
                adminId: req.user.id,
                action: 'UNBLOCK_SCANNER',
                entityId: scannerId,
                details: JSON.stringify({ ownerId: targetOwnerId, scannerId, reason: reason || null, adminRole: req.user.role }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'User unblocked' });
    } catch (error) {
        console.error('[Auth] Unblock scanner error:', error.message);
        res.status(error.statusCode || 500).json({ error: error.statusCode && error.statusCode < 500 ? error.message : safeErrorMessage(error, 'Failed to unblock user.') });
    }
});

// POST /api/auth/blocked — Admin-only scanner block (unified with /api/messages/block: evicts sockets, clears cache & terminates active calls)
router.post('/blocked', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const { scannerId, ownerId, conversationId, reason } = req.body || {};
        if (!scannerId || typeof scannerId !== 'string' || !scannerId.trim()) {
            return res.status(400).json({ error: 'Valid scannerId is required.' });
        }
        let targetOwnerId = typeof ownerId === 'string' && ownerId.trim() ? ownerId.trim() : req.user.id;
        if (!ownerId && conversationId) {
            const conv = await prisma.conversation.findUnique({
                where: { id: String(conversationId) },
                include: { tag: { select: { ownerId: true } } }
            });
            if (conv?.tag?.ownerId) targetOwnerId = conv.tag.ownerId;
        }
        const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';

        const sharedBlock = req.app.get('blockScannerForOwner');
        if (sharedBlock) {
            await sharedBlock(targetOwnerId, scannerId.trim());
        } else {
            await blockScannerForOwner({
                prisma,
                io: req.app.get('io'),
                activeCalls: req.app.get('activeCalls'),
                redis,
                invalidateBlockCache: req.app.get('invalidateCallBlockCache'),
                ownerId: targetOwnerId,
                scannerId: scannerId.trim()
            });
        }

        await safeCreateRawAuditLog({
            data: {
                adminId: req.user.id,
                action: 'BLOCK_SCANNER',
                entityId: scannerId.trim(),
                details: JSON.stringify({ ownerId: targetOwnerId, scannerId: scannerId.trim(), reason: cleanReason || null, adminRole: req.user.role }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'User blocked successfully' });
    } catch (error) {
        console.error('[Auth] Block scanner error:', error.message);
        res.status(error.statusCode || 500).json({ error: error.statusCode && error.statusCode < 500 ? error.message : safeErrorMessage(error, 'Failed to block user.') });
    }
});

// POST /api/auth/report-abuse - Report abusive content/user (Store UGC compliance)
router.post('/report-abuse', verifyToken, authLimiter, async (req, res) => {
    try {
        const { messageId, senderId, reason, details } = req.body;
        await safeCreateRawAuditLog({
            data: {
                adminId: req.user.id,
                action: 'REPORT_ABUSE_UGC',
                entityId: messageId || senderId || 'UNKNOWN',
                details: JSON.stringify({ senderId, reason, details, reportedBy: req.user.email })
            }
        });
        res.json({ message: 'Report received. Our moderation team reviews all flagged content within 24 hours.' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});



// POST /api/auth/verify-email
router.post('/verify-email', loginLimiter, async (req, res) => {
    try {
        const { token } = req.body;
        if (!token) return res.status(400).json({ message: 'Missing token' });

        const jwt = require('jsonwebtoken');
        // Uses centralized JWT_SECRET imported from ../middleware/auth
        
        let decoded;
        try {
            decoded = jwt.verify(token, JWT_SECRET);
        } catch (err) {
            return res.status(400).json({ message: 'Invalid or expired token' });
        }

        if (decoded.type !== 'email_verification') {
            return res.status(400).json({ message: 'Invalid token type' });
        }

        let user = await prisma.user.findUnique({ where: { id: decoded.userId } });
        if (!user) return res.status(404).json({ message: 'User not found' });
        
        if (user.email !== decoded.email) {
            return res.status(400).json({ message: 'Email mismatch. Have you changed your email?' });
        }

        if (user.emailVerified) {
            return res.status(400).json({ message: 'Email already verified' });
        }

        await prisma.user.update({
            where: { id: user.id },
            data: { emailVerified: true }
        });

        res.json({ message: 'Email verified successfully' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});

// POST /api/auth/resend-verification
router.post('/resend-verification', verifyToken, authLimiter, resendVerifyEmailLimiter, async (req, res) => {
    try {
        let user = await prisma.user.findUnique({ where: { id: req.user.id } });
        if (!user) return res.status(404).json({ message: 'User not found' });
        
        if (user.emailVerified) {
            return res.status(400).json({ message: 'Email already verified' });
        }

        const sent = await sendVerificationEmail(user);
        if (!sent) throw new Error('Failed to send verification email. Please try again.');
        res.json({ message: 'Verification email sent' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
});


router._securityHelpers = { generateTokens, issueMfaTempToken, consumeMfaChallengeJti, consumeMfaTotpReplay, verifyGoogleToken, getAllowedGoogleClientIds, verifyTurnstileIfConfigured };
module.exports = router;