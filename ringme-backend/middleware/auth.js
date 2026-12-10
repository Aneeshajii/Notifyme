const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const prisma = require('../prismaClient');
const redis = require('../redisClient');

const USER_AUTH_CACHE_TTL_SEC = 30;
const userAuthCacheKey = (userId) => `u:auth:${String(userId)}`;

async function getCachedUserAuth(userId, deps = {}) {
    if (!userId) return null;
    const idStr = String(userId);
    const cacheClient = deps.redis !== undefined ? deps.redis : redis;
    const dbClient = deps.prisma !== undefined ? deps.prisma : prisma;

    if (cacheClient && cacheClient.status === 'ready') {
        try {
            const raw = await cacheClient.get(userAuthCacheKey(idStr));
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.id) return parsed;
            }
        } catch {}
    }

    const dbUser = await dbClient.user.findUnique({
        where: { id: idStr },
        select: {
            id: true,
            role: true,
            isBlocked: true,
            tokenVersion: true,
            aiDisabled: true,
            restrictedUntil: true,
        }
    });

    if (dbUser && cacheClient && cacheClient.status === 'ready') {
        try {
            await cacheClient.set(userAuthCacheKey(idStr), JSON.stringify(dbUser), 'EX', USER_AUTH_CACHE_TTL_SEC);
        } catch {}
    }

    return dbUser;
}

async function invalidateUserAuthCache(userId, deps = {}) {
    if (!userId) return;
    const cacheClient = deps.redis !== undefined ? deps.redis : redis;
    if (cacheClient && cacheClient.status === 'ready') {
        try {
            await cacheClient.del(userAuthCacheKey(userId));
        } catch {}
    }
}

const WEAK_SECRET_HASHES = new Set([
    // SHA-256 of deprecated placeholder secret (never stored verbatim)
    'cb51529569c5f6896eec7981c0dff0d9819bd0fd64706e91ed8af48a95024941',
]);

function isDisallowedJwtSecret(candidate) {
    if (!candidate || candidate.length < 32) return true;
    const digest = crypto.createHash('sha256').update(candidate).digest('hex');
    return WEAK_SECRET_HASHES.has(digest);
}

function resolveJwtSecret() {
    const envSecret = (process.env.JWT_SECRET || '').trim();
    if (envSecret && !isDisallowedJwtSecret(envSecret)) {
        return envSecret;
    }
    if (process.env.NODE_ENV === 'production') {
        throw new Error(
            'FATAL SECURITY ERROR: JWT_SECRET environment variable must be set to a strong random value (>= 32 chars) in production.'
        );
    }
    if (envSecret && !WEAK_SECRET_HASHES.has(crypto.createHash('sha256').update(envSecret).digest('hex'))) {
        console.warn('[Security] JWT_SECRET is shorter than 32 characters; use a stronger secret in production.');
        return envSecret;
    }
    console.warn('[Security] JWT_SECRET is not set. Generated an ephemeral random secret for this dev process.');
    return crypto.randomBytes(48).toString('hex');
}

const JWT_SECRET = resolveJwtSecret();

// Strictly validate that a decoded JWT is a full authenticated access token
// Rejects MFA challenge tokens (mfaPending), web handoff tokens, email verification tokens, and scanner tokens
function isValidAccessTokenPayload(decoded) {
    if (!decoded || typeof decoded !== 'object' || !decoded.id) return false;
    if (decoded.mfaPending === true) return false;
    if (decoded.handoff === true) return false;
    if (decoded.type && decoded.type !== 'access') return false;
    if (decoded.tokenType !== 'access') return false;
    return true;
}

// Lazy-loaded security logging helpers so middleware stays cycle-free and resilient
function logAuthSecurityAsync(fn) {
    setImmediate(() => {
        try {
            const securityAudit = require('../services/securityAuditService');
            Promise.resolve(fn(securityAudit)).catch(() => {});
        } catch {}
    });
}

// Middleware to verify JWT Access Token
const verifyToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ message: 'Access Denied. No token provided.' });
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (!isValidAccessTokenPayload(decoded)) {
            logAuthSecurityAsync((svc) =>
                svc.recordAuditEvent({
                    userId: decoded?.id || null,
                    actorId: decoded?.id || 'ANONYMOUS',
                    action: 'AUTH_INVALID_TOKEN_PURPOSE',
                    eventType: 'AUTH_FAILED',
                    actionDescription: 'Rejected non-access token submitted to protected endpoint',
                    status: 'BLOCKED',
                    riskLevel: 'MEDIUM',
                    riskScore: 40,
                    req,
                })
            );
            return res.status(401).json({ message: 'Invalid token purpose. Full authentication required.' });
        }
        const dbUser = await getCachedUserAuth(decoded.id);
        if (!dbUser) {
            return res.status(401).json({ message: 'User not found' });
        }
        if (dbUser.isBlocked && dbUser.role !== 'MASTER_ADMIN') {
            logAuthSecurityAsync((svc) =>
                svc.recordAuditEvent({
                    userId: dbUser.id,
                    actorId: dbUser.id,
                    action: 'AUTH_BLOCKED_USER_ACCESS',
                    eventType: 'AUTH_FAILED',
                    actionDescription: 'Blocked user attempted to access authenticated endpoint',
                    status: 'BLOCKED',
                    riskLevel: 'MEDIUM',
                    riskScore: 35,
                    req,
                })
            );
            return res.status(403).json({ message: 'Account suspended. Contact support.', code: 'ACCOUNT_BLOCKED' });
        }
        if (dbUser.restrictedUntil && new Date(dbUser.restrictedUntil) > new Date() && dbUser.role !== 'MASTER_ADMIN') {
            logAuthSecurityAsync((svc) =>
                svc.recordAuditEvent({
                    userId: dbUser.id,
                    actorId: dbUser.id,
                    action: 'AUTH_RESTRICTED_USER_ACCESS',
                    eventType: 'AUTH_FAILED',
                    actionDescription: 'Temporarily restricted user attempted API access',
                    status: 'BLOCKED',
                    riskLevel: 'MEDIUM',
                    riskScore: 40,
                    req,
                })
            );
            return res.status(403).json({
                message: 'Account temporarily restricted pending security review.',
                code: 'ACCOUNT_RESTRICTED',
            });
        }
        const tokenVer = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0;
        const dbVer = typeof dbUser.tokenVersion === 'number' ? dbUser.tokenVersion : 0;
        if (tokenVer !== dbVer) {
            logAuthSecurityAsync((svc) =>
                svc.recordAuditEvent({
                    userId: dbUser.id,
                    actorId: dbUser.id,
                    action: 'AUTH_REVOKED_TOKEN_REUSE',
                    eventType: 'AUTH_FAILED',
                    actionDescription: 'Revoked session tokenVersion rejected',
                    status: 'BLOCKED',
                    riskLevel: 'MEDIUM',
                    riskScore: 45,
                    req,
                })
            );
            return res.status(401).json({ message: 'Session has been revoked. Please sign in again.', code: 'TOKEN_REVOKED' });
        }
        req.user = { ...decoded, role: dbUser.role, aiDisabled: Boolean(dbUser.aiDisabled) };
        next();
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ message: 'Token Expired' });
        }
        logAuthSecurityAsync((svc) =>
            svc.recordAuditEvent({
                actorId: 'ANONYMOUS',
                action: 'AUTH_INVALID_SIGNATURE',
                eventType: 'AUTH_FAILED',
                actionDescription: 'Malformed or invalid JWT signature rejected',
                status: 'FAILURE',
                riskLevel: 'MEDIUM',
                riskScore: 35,
                req,
            })
        );
        res.status(403).json({ message: 'Invalid Token' });
    }
};

// Middleware for RBAC
const requireRole = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user || !req.user.role) {
            return res.status(401).json({ message: 'User role not found' });
        }
        if (!allowedRoles.includes(req.user.role)) {
            logAuthSecurityAsync((svc) =>
                svc.recordSecurityIncident({
                    userId: req.user.id || null,
                    threatCategory: 'ACCESS_CONTROL',
                    reason: `Unauthorized privilege-level access attempt by role ${req.user.role}.`,
                    baseScore: 60,
                    targetedProtectedResource: true,
                    accessDenied: true,
                    metadata: {
                        userRole: req.user.role,
                        requiredRoles: allowedRoles,
                    },
                    req,
                    app: req.app,
                })
            );
            return res.status(403).json({ message: 'Forbidden: Insufficient privileges.' });
        }
        next();
    };
};

const requireVerifiedEmail = async (req, res, next) => {
    try {
        if (!req.user || !req.user.id) {
            return res.status(401).json({ message: 'Unauthorized' });
        }
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            select: { emailVerified: true }
        });

        if (!user || !user.emailVerified) {
            return res.status(403).json({ message: 'Email verification required', code: 'EMAIL_UNVERIFIED' });
        }
        next();
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
};

module.exports = {
    verifyToken,
    requireRole,
    JWT_SECRET,
    isValidAccessTokenPayload,
    requireVerifiedEmail,
    getCachedUserAuth,
    invalidateUserAuthCache
};

