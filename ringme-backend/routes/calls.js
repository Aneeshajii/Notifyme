const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { verifyToken, JWT_SECRET, isValidAccessTokenPayload } = require('../middleware/auth');

function safeTokenEqual(a, b) {
    if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies that an HTTP requester is an authorized participant of an active call session:
 *  - Owner/recipient: valid Bearer JWT whose decoded id === session.ownerId
 *  - Caller/scanner: valid per-call callerToken (via x-caller-token header, query, or body)
 */
function verifyCallParticipant(req, session) {
    if (!session) return { authorized: false, role: null };

    // 1. Check Bearer JWT (owner / recipient)
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
            const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
            if (isValidAccessTokenPayload(decoded) && String(decoded.id) === String(session.ownerId)) {
                return { authorized: true, role: 'recipient', userId: decoded.id };
            }
        } catch {}
    }

    // 2. Check per-call callerToken (anonymous QR scanner)
    const suppliedCallerToken =
        req.headers['x-caller-token'] ||
        req.query?.callerToken ||
        req.body?.callerToken;

    if (session.callerToken && safeTokenEqual(String(suppliedCallerToken || ''), String(session.callerToken))) {
        return { authorized: true, role: 'caller' };
    }

    return { authorized: false, role: null };
}
const https = require('https');
const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');
const exotelService = require('../services/exotelService');

const callStateStore = require('../utils/callStateStore');

// Dual rate limiters for unauthenticated headless /decline-by-ref:
// 1) Strict per-callId cap prevents brute-forcing a call's single-use declineRef
// 2) Generous per-IP cap accommodates Indian mobile carrier CGNAT (many users sharing one IP)
const declineByRefCallLimiter = createRedisLimiter({
    prefix: 'rl:call:declineref:call:',
    windowMs: 5 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => {
        const rawId = typeof req.body?.callId === 'string' ? req.body.callId.trim().slice(0, 80) : '';
        return rawId ? `call:${rawId}` : `ip:${ipKeyGenerator(req.ip || '')}`;
    },
    message: { error: 'Too many decline attempts for this call.' }
});

const declineByRefIpLimiter = createRedisLimiter({
    prefix: 'rl:call:declineref:ip:',
    windowMs: 5 * 60 * 1000,
    max: 300,
    keyGenerator: (req) => ipKeyGenerator(req.ip || ''),
    message: { error: 'Too many call decline requests from this network.' }
});

const cellularCallLimiter = createRedisLimiter({
    prefix: 'rl:call:cellular:',
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => {
        const sc = (req.body?.scannerId || req.headers['x-scanner-id'] || '').toString().trim();
        const ip = ipKeyGenerator(req.ip || '');
        return sc ? `cell:${sc}:${ip}` : ip;
    },
    message: { error: 'Too many cellular call attempts. Please wait a few minutes before trying again.' }
});

const recentCellularCalls = new Map();

const iceServersLimiter = createRedisLimiter({
    prefix: 'rl:call:ice:',
    windowMs: 5 * 60 * 1000,
    max: 60,
    message: { iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
    ]}
});

const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.relay.metered.ca:80' }
];

let cachedIceServers = null;
let cachedIceExpiresAt = 0;

async function resolveIceServers() {
    const now = Date.now();
    if (cachedIceServers && now < cachedIceExpiresAt) {
        return cachedIceServers;
    }

    const redis = require('../redisClient');
    if (redis && redis.status === 'ready') {
        try {
            const redisCached = await redis.get('ice:servers:cached');
            if (redisCached) {
                const parsed = JSON.parse(redisCached);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    cachedIceServers = parsed;
                    cachedIceExpiresAt = now + 4 * 60 * 1000;
                    return parsed;
                }
            }
        } catch {}
    }

    let servers = [...DEFAULT_ICE_SERVERS];
    let fetchSucceeded = false;

    if (process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) {
        try {
            const cfUrl = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(process.env.CF_TURN_KEY_ID)}/credentials/generate-ice-servers`;
            const configuredTtl = parseInt(process.env.CF_TURN_TTL_SECONDS || '3600', 10);
            const safeTurnTtl = Number.isFinite(configuredTtl) ? Math.min(Math.max(configuredTtl, 300), 3600) : 3600;
            const cfResp = await postJson(
                cfUrl,
                { ttl: safeTurnTtl },
                { Authorization: `Bearer ${process.env.CF_TURN_API_TOKEN}` },
                3500
            );
            const cfServers = Array.isArray(cfResp?.iceServers)
                ? cfResp.iceServers
                : (cfResp?.iceServers ? [cfResp.iceServers] : []);
            if (cfServers.length > 0) {
                servers = [...cfServers, ...DEFAULT_ICE_SERVERS];
                fetchSucceeded = true;
            }
        } catch (err) {
            console.warn('[ICE] Cloudflare TURN fetch failed, trying fallback servers:', err.message);
        }
    }

    if (!fetchSucceeded && process.env.METERED_DOMAIN && process.env.METERED_API_KEY) {
        try {
            const domain = process.env.METERED_DOMAIN.replace(/^https?:\/\//, '').replace(/\/+$/, '');
            const url = `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`;
            const meteredServers = await fetchJson(url, 3000);
            if (Array.isArray(meteredServers) && meteredServers.length > 0) {
                servers = [...meteredServers, ...DEFAULT_ICE_SERVERS];
                fetchSucceeded = true;
            }
        } catch (err) {
            console.warn('[ICE] Metered TURN fetch failed, using fallback servers:', err.message);
        }
    }

    if (!fetchSucceeded && process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
        const turnList = process.env.TURN_URLS.split(',').map(u => u.trim()).filter(Boolean).map(urls => ({
            urls,
            username: process.env.TURN_USERNAME,
            credential: process.env.TURN_CREDENTIAL
        }));
        if (turnList.length > 0) {
            servers = [...turnList, ...DEFAULT_ICE_SERVERS];
            fetchSucceeded = true;
        }
    }

    cachedIceServers = servers;
    cachedIceExpiresAt = now + (fetchSucceeded ? 5 * 60 * 1000 : 20 * 1000);

    if (fetchSucceeded && redis && redis.status === 'ready') {
        try {
            await redis.setex('ice:servers:cached', 300, JSON.stringify(servers));
        } catch {}
    }

    return servers;
}

// Pre-warm ICE cache immediately when backend boots so first call lookup has 0ms external wait
resolveIceServers().catch(() => {});

function fetchJson(url, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, (res) => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode}`));
            }
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                } catch (e) {
                    reject(e);
                }
            });
        });
        req.on('error', reject);
        req.setTimeout(timeoutMs, () => {
            req.destroy(new Error('timeout'));
        });
    });
}

function postJson(url, payload, headers = {}, timeoutMs = 3500) {
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        const bodyStr = JSON.stringify(payload || {});
        const req = https.request(
            {
                hostname: parsed.hostname,
                port: parsed.port || 443,
                path: parsed.pathname + parsed.search,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(bodyStr),
                    ...headers
                }
            },
            (res) => {
                if (res.statusCode < 200 || res.statusCode >= 300) {
                    res.resume();
                    return reject(new Error(`HTTP ${res.statusCode}`));
                }
                let body = '';
                res.on('data', (chunk) => { body += chunk; });
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(body));
                    } catch (e) {
                        reject(e);
                    }
                });
            }
        );
        req.on('error', reject);
        req.setTimeout(timeoutMs, () => {
            req.destroy(new Error('timeout'));
        });
        req.write(bodyStr);
        req.end();
    });
}

// GET /api/calls/ice-servers - Provide live STUN/TURN servers dynamically without app rebuilds (rate-limited)
router.get('/ice-servers', iceServersLimiter, async (req, res) => {
    try {
        const servers = await resolveIceServers();
        return res.json({ iceServers: servers });
    } catch (error) {
        return res.json({ iceServers: DEFAULT_ICE_SERVERS });
    }
});

// GET /api/calls/session/:callId - Authoritative call session lookup (Redis-backed, strict participant auth)
router.get('/session/:callId', async (req, res) => {
    try {
        const store = req.app.get('callStateStore') || callStateStore;
        let session = await store.getCall(req.params.callId);
        if (!session) {
            return res.json({ active: false, status: 'ended' });
        }
        const participant = verifyCallParticipant(req, session);
        if (!participant.authorized) {
            return res.status(401).json({ error: 'Unauthorized: Call participant authentication required.' });
        }
        if (session.status === 'ringing' && session.expiresAt && Date.now() > session.expiresAt) {
            const expired = await store.transitionCall(session.callId, 'missed', { endedReason: 'expired', logged: true });
            session = expired.session || session;
        }
        if (store.TERMINAL_STATES.has(session.status)) {
            return res.json({ active: false, callId: session.callId, status: session.status });
        }
        return res.json({
            active: true,
            callId: session.callId,
            sessionRef: session.sessionRef || null,
            expiresAt: session.expiresAt || null,
            callerId: session.callerSocketId,
            ownerId: session.ownerId,
            tagId: session.tagId,
            tagName: session.tagName,
            status: session.status,
            signal: session.signalData || null,
            answerSignal: session.answerSignal || null,
            callerCandidates: session.callerCandidates || [],
            recipientCandidates: session.recipientCandidates || []
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/log
router.post('/log', verifyToken, async (req, res) => {
    try {
        const { tagId, status, duration, callerId } = req.body;
        // tagId is likely the 6-char public ID, find the real ID
        let tag = await prisma.tag.findUnique({ where: { tagId: tagId } });
        if (!tag) {
            tag = await prisma.tag.findUnique({ where: { id: tagId } });
        }
        if (!tag) return res.status(404).json({ message: 'Tag not found' });
        if (String(tag.ownerId) !== String(req.user.id)) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        const finalCallerId = callerId || 'anonymous';

        // Check if recent call_event for this conversation was logged in the last 5 seconds to avoid duplicate
        let conv = await prisma.conversation.findFirst({
            where: { tagId: tag.id, scannerId: finalCallerId }
        });
        if (!conv) {
            conv = await prisma.conversation.create({
                data: { tagId: tag.id, scannerId: finalCallerId }
            });
        }

        const recentCall = await prisma.message.findFirst({
            where: {
                conversationId: conv.id,
                mediaType: 'call_event',
                createdAt: { gte: new Date(Date.now() - 5000) }
            }
        });
        if (recentCall) {
            return res.status(200).json({ message: 'Call already recorded recently', log: recentCall });
        }

        const log = await prisma.callLog.create({
            data: {
                tagId: tag.id,
                status: status || 'completed',
                duration: duration || null,
                callerId: finalCallerId
            }
        });

        const msg = await prisma.message.create({
            data: {
                tagId: tag.id,
                content: JSON.stringify({ type: status, duration: duration || 0 }),
                senderInfo: 'Anonymous Scanner',
                senderRole: 'scanner',
                mediaType: 'call_event',
                conversationId: conv.id
            },
            include: { tag: true, conversation: true }
        });
        
        const emitConversationMessage = req.app.get('emitConversationMessage');
        if (emitConversationMessage) {
            emitConversationMessage(conv, tag.ownerId, msg);
        } else {
            const io = req.app.get('io');
            if (io) {
                const ownerStr = String(tag.ownerId);
                io.to(`conv-room-${conv.id}`).to(ownerStr).to(`user-room-${ownerStr}`).to('admin-room').emit(`conversation-${conv.id}`, msg);
                io.to(ownerStr).to(`user-room-${ownerStr}`).emit(`user-${ownerStr}-new-message`, msg);
                io.to(`scanner-room-${conv.tagId}-${finalCallerId}`).emit(`scanner-${finalCallerId}-new-message`, msg);
            }
        }

        res.status(201).json({ message: 'Call logged successfully', log });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/calls/user
router.get('/user', verifyToken, async (req, res) => {
    try {
        const tags = await prisma.tag.findMany({ where: { ownerId: req.user.id } });
        const tagIds = tags.map(t => t.id);

        const logs = await prisma.callLog.findMany({
            where: { tagId: { in: tagIds } },
            include: { tag: true },
            orderBy: { createdAt: 'desc' }
        });
        res.json(logs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/decline-by-ref - Condition 5: Single-use per-call declineRef for headless/killed Android Decline (no long-lived JWT needed)
router.post('/decline-by-ref', declineByRefIpLimiter, declineByRefCallLimiter, async (req, res) => {
    try {
        const { callId, declineRef } = req.body || {};
        if (!callId || !declineRef) {
            return res.status(400).json({ error: 'callId and declineRef are required.' });
        }
        const store = req.app.get('callStateStore') || callStateStore;
        const consumed = await store.consumeDeclineRef(declineRef, callId);
        if (!consumed.valid) {
            return res.status(401).json({ error: 'Invalid, expired, or already used decline reference.' });
        }

        const session = await store.getCall(consumed.callId);
        if (!session || String(session.ownerId) !== String(consumed.userId)) {
            return res.status(404).json({ error: 'Call session not found.' });
        }

        const trans = await store.transitionCall(session.callId, 'declined', { endedReason: 'declined_native', logged: true });
        const clearLocalCallTimers = req.app.get('clearLocalCallTimers');
        if (clearLocalCallTimers) clearLocalCallTimers(session.callId);

        const recordCallEvent = req.app.get('recordCallEvent');
        const activeCalls = req.app.get('activeCalls');
        const io = req.app.get('io');

        if (trans.transitioned) {
            if (recordCallEvent) {
                await recordCallEvent({
                    tagId: session.tagId,
                    ownerId: session.ownerId,
                    scannerId: session.scannerId,
                    status: 'rejected',
                    duration: 0
                });
            }
            if (activeCalls && session.callerSocketId) activeCalls.delete(session.callerSocketId);
        }
        if (session.callerSocketId && io) {
            io.to(session.callerSocketId).emit('call-rejected', { callId: session.callId });
        }
        if (session.ownerId && io) {
            const oStr = session.ownerId.toString();
            io.to(oStr).to(`user-room-${oStr}`).emit('call-ended', { callId: session.callId });
        }
        return res.json({ success: true, status: trans.session?.status || 'declined' });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/reject - Reject an incoming call via REST API (idempotent, Redis-authoritative)
router.post('/reject', verifyToken, async (req, res) => {
    try {
        const { callId, callerId } = req.body;
        const store = req.app.get('callStateStore') || callStateStore;
        const recordCallEvent = req.app.get('recordCallEvent');
        const activeCalls = req.app.get('activeCalls');
        const clearLocalCallTimers = req.app.get('clearLocalCallTimers');
        const io = req.app.get('io');

        const session = await store.findCall({ callId, socketId: callerId, userId: req.user.id });
        if (session && session.ownerId && String(session.ownerId) !== String(req.user.id)) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (session) {
            const trans = await store.transitionCall(session.callId, 'declined', { endedReason: 'declined', logged: true });
            if (clearLocalCallTimers) clearLocalCallTimers(session.callId);
            if (trans.transitioned) {
                if (recordCallEvent) {
                    await recordCallEvent({
                        tagId: session.tagId,
                        ownerId: session.ownerId,
                        scannerId: session.scannerId,
                        status: 'rejected',
                        duration: 0
                    });
                }
                if (activeCalls && session.callerSocketId) activeCalls.delete(session.callerSocketId);
            }
            if (session.ownerId && io) {
                const oStr = session.ownerId.toString();
                io.to(oStr).to(`user-room-${oStr}`).emit('call-ended', { callId: session.callId });
            }
        }
        const target = session?.callerSocketId || callerId;
        if (target && io) {
            io.to(target).emit('call-rejected', { callId: session?.callId || callId });
        }
        res.json({ success: true, message: 'Call rejected successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/answer - Acknowledge call answer via REST API (idempotent, rejects expired/terminal)
router.post('/answer', verifyToken, async (req, res) => {
    try {
        const { callId, callerId } = req.body;
        const store = req.app.get('callStateStore') || callStateStore;
        const clearLocalCallTimers = req.app.get('clearLocalCallTimers');
        const io = req.app.get('io');

        const session = await store.findCall({ callId, socketId: callerId, userId: req.user.id });
        if (session && session.ownerId && String(session.ownerId) !== String(req.user.id)) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        let updated = session;
        if (session) {
            const trans = await store.transitionCall(session.callId, 'answered');
            if (!trans.ok || (trans.reason === 'already_terminal')) {
                return res.status(410).json({
                    error: 'Call has expired or already ended.',
                    status: trans.session?.status || 'ended'
                });
            }
            if (clearLocalCallTimers) clearLocalCallTimers(session.callId);
            updated = trans.session;
        }
        const target = updated?.callerSocketId || callerId;
        if (target && io) {
            io.to(target).emit('recipient-answered', {
                callerId: target,
                callId: updated?.callId || callId
            });
        }
        res.json({
            success: true,
            message: 'Call answered acknowledged',
            callerCandidates: updated?.callerCandidates || []
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/answer-sdp - REST fallback to deliver WebRTC answer SDP reliably
router.post('/answer-sdp', verifyToken, async (req, res) => {
    try {
        const { callId, callerId, signalData } = req.body;
        if (!signalData) {
            return res.status(400).json({ error: 'signalData required' });
        }
        const store = req.app.get('callStateStore') || callStateStore;
        const clearLocalCallTimers = req.app.get('clearLocalCallTimers');
        const io = req.app.get('io');

        const session = await store.findCall({ callId, socketId: callerId, userId: req.user.id });
        if (session && session.ownerId && String(session.ownerId) !== String(req.user.id)) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        let updated = session;
        if (session) {
            const trans = await store.transitionCall(session.callId, 'connected', { answerSignal: signalData });
            if (!trans.ok || trans.reason === 'already_terminal') {
                return res.status(410).json({
                    error: 'Call has expired or already ended.',
                    status: trans.session?.status || 'ended'
                });
            }
            if (clearLocalCallTimers) clearLocalCallTimers(session.callId);
            updated = trans.session;
        }
        const target = updated?.callerSocketId || callerId;
        if (target && io) {
            io.to(target).emit('call-accepted', {
                callId: updated?.callId || callId,
                signalData,
                ownerId: updated?.ownerId
            });
        }
        return res.json({
            success: true,
            callerCandidates: updated?.callerCandidates || []
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/ice-candidate - REST fallback & server buffer for ICE candidates (authenticated participant only)
router.post('/ice-candidate', async (req, res) => {
    try {
        const { callId, to, candidate } = req.body;
        if (!candidate || !callId) {
            return res.status(400).json({ error: 'callId and candidate are required' });
        }
        const store = req.app.get('callStateStore') || callStateStore;
        const io = req.app.get('io');
        const session = await store.findCall({ callId, socketId: to });
        if (!session || store.TERMINAL_STATES.has(session.status)) {
            return res.status(404).json({ error: 'Active call session not found' });
        }
        const participant = verifyCallParticipant(req, session);
        if (!participant.authorized) {
            return res.status(401).json({ error: 'Unauthorized: Call participant authentication required.' });
        }

        if (participant.role === 'caller') {
            await store.appendCandidate(session.callId, 'caller', candidate);
            if (io) {
                const payload = { candidate, callId: session.callId };
                if (session.recipientSocketId) {
                    io.to(session.recipientSocketId).emit('ice-candidate', payload);
                } else if (session.ownerId) {
                    const oStr = session.ownerId.toString();
                    io.to(oStr).to(`user-room-${oStr}`).emit('ice-candidate', payload);
                }
            }
        } else {
            await store.appendCandidate(session.callId, 'recipient', candidate);
            const target = session.callerSocketId || to;
            if (target && io) {
                io.to(target).emit('ice-candidate', { candidate, callId: session.callId });
            }
        }
        return res.json({ success: true });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/end - Terminate an active or pending call (authenticated participant only, idempotent)
router.post('/end', async (req, res) => {
    try {
        const { callId, callerId } = req.body;
        if (!callId && !callerId) {
            return res.status(400).json({ error: 'callId is required' });
        }
        const store = req.app.get('callStateStore') || callStateStore;
        const recordCallEvent = req.app.get('recordCallEvent');
        const activeCalls = req.app.get('activeCalls');
        const clearLocalCallTimers = req.app.get('clearLocalCallTimers');
        const io = req.app.get('io');

        const session = await store.findCall({ callId, socketId: callerId });
        if (!session) {
            return res.status(404).json({ error: 'Active call session not found' });
        }
        const participant = verifyCallParticipant(req, session);
        if (!participant.authorized) {
            return res.status(401).json({ error: 'Unauthorized: Call participant authentication required.' });
        }
        const endedPayload = { callId: session.callId };
        const wasConnected = session.status === 'connected';
        const nextState = wasConnected ? 'ended' : 'cancelled';

        const trans = await store.transitionCall(session.callId, nextState, { endedReason: nextState, logged: true });
        if (clearLocalCallTimers) clearLocalCallTimers(session.callId);

        if (trans.transitioned) {
            let status = 'missed';
            let duration = 0;
            if (wasConnected && session.startedAt) {
                status = 'completed';
                duration = Math.max(1, Math.floor((Date.now() - session.startedAt) / 1000));
            }
            if (recordCallEvent) {
                await recordCallEvent({
                    tagId: session.tagId,
                    ownerId: session.ownerId,
                    scannerId: session.scannerId,
                    status,
                    duration
                });
            }
            if (!wasConnected && session.ownerId) {
                try {
                    const { sendUserPushNotification } = require('../utils/pushHelper');
                    sendUserPushNotification(session.ownerId, {
                        title: 'Call Cancelled',
                        body: `Caller cancelled call on "${session.tagName || 'Tag'}"`,
                        data: {
                            type: 'CALL_CANCELLED',
                            callId: session.callId,
                            tagName: session.tagName,
                            sessionRef: session.sessionRef
                        }
                    });
                } catch (e) {
                    console.warn('[VoIP REST] Push notify call-ended error:', e.message);
                }
            }
            if (activeCalls && session.callerSocketId) activeCalls.delete(session.callerSocketId);
        }

        if (session.callerSocketId && io) io.to(session.callerSocketId).emit('call-ended', endedPayload);
        if (session.recipientSocketId && io) io.to(session.recipientSocketId).emit('call-ended', endedPayload);
        if (session.ownerId && io) {
            const oStr = session.ownerId.toString();
            io.to(oStr).to(`user-room-${oStr}`).emit('call-ended', endedPayload);
        }
        res.json({ success: true, message: 'Call ended' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/calls/cellular-call - Direct cellular call via Exotel number masking
router.post('/cellular-call', cellularCallLimiter, async (req, res) => {
    try {
        const { tagId, callerPhone, scannerId } = req.body;
        if (!tagId || !callerPhone) {
            return res.status(400).json({ error: 'tagId and callerPhone are required' });
        }

        const normCaller = exotelService.normalizeIndianPhone(callerPhone);
        if (!normCaller) {
            return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
        }

        // Resolve Tag & Owner
        let tag = await prisma.tag.findUnique({
            where: { id: tagId },
            include: { owner: true }
        });
        if (!tag) {
            tag = await prisma.tag.findUnique({
                where: { tagId: tagId },
                include: { owner: true }
            });
        }
        if (!tag) {
            return res.status(404).json({ error: 'Tag not found' });
        }

        if (tag.status === 'dnd' || tag.status === 'paused' || !tag.isActive) {
            return res.status(403).json({ error: 'The owner of this item is currently unavailable.' });
        }

        if (tag.owner.isBlocked) {
            return res.status(403).json({ error: 'This account is currently unavailable.' });
        }

        if (tag.owner.allowAudioCalls === false) {
            return res.status(403).json({ error: 'The owner has disabled audio calls.' });
        }

        const isOwnerPremium = !!(tag.owner.isPremium && (!tag.owner.premiumExpiresAt || new Date(tag.owner.premiumExpiresAt) >= new Date()));
        if (!isOwnerPremium) {
            return res.status(403).json({ error: 'Cellular calling is a premium feature.' });
        }

        if (tag.owner.phoneVerified !== true) {
            return res.status(403).json({ error: 'The owner has not verified their phone number for cellular calling.' });
        }

        const normOwner = exotelService.normalizeIndianPhone(tag.owner.phone);
        if (!normOwner) {
            return res.status(400).json({ error: 'The owner has not registered a valid mobile number for cellular calling.' });
        }

        // Check if scanner is blocked (normalize missing scannerId to 'anonymous' so omitting it cannot bypass)
        const effectiveScannerId = String(scannerId || 'anonymous').trim() || 'anonymous';
        const isBlocked = await prisma.blockedScanner.findFirst({
            where: { ownerId: tag.owner.id, scannerId: effectiveScannerId }
        });
        if (isBlocked) {
            return res.status(403).json({ error: 'You are blocked from contacting this owner.' });
        }

        // Prevent spam duplicate dialing within 45s for the same tag
        const now = Date.now();
        const lastCallTime = recentCellularCalls.get(tag.id) || 0;
        if (now - lastCallTime < 45000) {
            return res.status(429).json({ error: 'A cellular call was recently placed for this owner. Please wait for your phone to ring.' });
        }

        // Initiate call via Exotel service (only throttle after successful initiation)
        const timeLimit = parseInt(process.env.EXOTEL_TIME_LIMIT || '300', 10);
        const result = await exotelService.initiateMaskedCall({
            callerPhone: normCaller,
            ownerPhone: normOwner,
            timeLimit
        });
        recentCellularCalls.set(tag.id, now);

        // Log to CallLog
        const maskedCaller = exotelService.maskPhoneNumber(normCaller);
        await prisma.callLog.create({
            data: {
                tagId: tag.id,
                status: 'cellular_initiated',
                duration: 0,
                callerId: `cellular:${result.callSid}`
            }
        });

        // Log in Conversation & Message
        const finalScannerId = scannerId || `anon_${Math.random().toString(36).substr(2, 9)}`;
        let conv = await prisma.conversation.findFirst({
            where: { tagId: tag.id, scannerId: finalScannerId }
        });
        if (!conv) {
            conv = await prisma.conversation.create({
                data: { tagId: tag.id, scannerId: finalScannerId }
            });
        }

        const msg = await prisma.message.create({
            data: {
                tagId: tag.id,
                content: JSON.stringify({
                    type: 'cellular',
                    status: 'initiated',
                    callSid: result.callSid,
                    maskedCaller,
                    isMock: result.isMock || false
                }),
                senderInfo: `Anonymous Caller (${maskedCaller})`,
                senderRole: 'scanner',
                mediaType: 'call_event',
                conversationId: conv.id
            },
            include: { tag: true, conversation: true }
        });

        const emitConversationMessage = req.app.get('emitConversationMessage');
        if (emitConversationMessage) {
            emitConversationMessage(conv, tag.ownerId, msg);
        } else {
            const io = req.app.get('io');
            if (io) {
                const ownerStr = String(tag.ownerId);
                io.to(`conv-room-${conv.id}`).to(ownerStr).to(`user-room-${ownerStr}`).to('admin-room').emit(`conversation-${conv.id}`, msg);
                io.to(ownerStr).to(`user-room-${ownerStr}`).emit(`user-${ownerStr}-new-message`, msg);
                io.to(`scanner-room-${conv.tagId}-${finalScannerId}`).emit(`scanner-${finalScannerId}-new-message`, msg);
            }
        }

        // Send push notification to Owner
        try {
            const { sendUserPushNotification } = require('../utils/pushHelper');
            sendUserPushNotification(tag.ownerId, {
                title: 'Incoming Cellular Call',
                body: `Direct masked call connecting on "${tag.name || 'Tag'}". Please answer the incoming call from our private number.`,
                data: {
                    type: 'CELLULAR_CALL',
                    callSid: result.callSid,
                    tagId: tag.id
                }
            });
        } catch (e) {
            console.warn('[Exotel REST] Push notification error:', e.message);
        }

        return res.status(200).json({
            success: true,
            isMock: result.isMock || false,
            callSid: result.callSid,
            maskedCaller,
            message: result.isMock
                ? 'Exotel Cloud Telephony is ready. Add your EXOTEL credentials in ringme-backend/.env to place live carrier calls.'
                : 'Connecting your call! Your phone will ring shortly from our private number. Answer it to speak with the owner.'
        });
    } catch (error) {
        console.error('[Exotel Cellular Call Error]', error);
        return res.status(500).json({ error: error.message || 'Failed to place cellular call' });
    }
});

// POST & GET /api/calls/exotel-callback - Exotel terminal webhook for duration and status tracking
const handleExotelCallback = async (req, res) => {
    try {
        const payload = { ...req.query, ...req.body };
        const { CallSid, Status, CallDuration, Duration } = payload;
        const durSeconds = parseInt(CallDuration || Duration || 0, 10);

        if (CallSid) {
            const statusMapping = (Status === 'completed') ? 'completed' : 'missed';
            await prisma.callLog.updateMany({
                where: { callerId: `cellular:${CallSid}` },
                data: {
                    status: statusMapping,
                    duration: durSeconds,
                    endedAt: new Date()
                }
            });
        }
        return res.status(200).send('OK');
    } catch (err) {
        console.warn('[Exotel Webhook Error]', err.message);
        return res.status(200).send('OK');
    }
};

router.post('/exotel-callback', handleExotelCallback);
router.get('/exotel-callback', handleExotelCallback);

module.exports = router;
