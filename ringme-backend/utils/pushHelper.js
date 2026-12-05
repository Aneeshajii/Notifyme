const axios = require('axios');
const webpush = require('web-push');
const http2 = require('http2');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const prisma = require('../prismaClient');

// Configure web-push with VAPID keys if present
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || 'mailto:admin@notifyme.com',
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
    );
}

// Cached APNs token for PushKit VoIP delivery
let cachedApnsJwt = null;
let apnsJwtExpiresAt = 0;

function resolveApnsPrivateKey() {
    if (process.env.APNS_KEY_BASE64) {
        try {
            return Buffer.from(process.env.APNS_KEY_BASE64.trim(), 'base64').toString('utf8');
        } catch {}
    }
    let key = process.env.APNS_KEY || '';
    if (!key) return null;
    if (key.includes('\\n')) {
        key = key.replace(/\\n/g, '\n');
    }
    if (!key.includes('BEGIN PRIVATE KEY') && fs.existsSync(key)) {
        key = fs.readFileSync(key, 'utf8');
    }
    return key || null;
}

function getApnsToken() {
    const keyId = process.env.APNS_KEY_ID;
    const teamId = process.env.APNS_TEAM_ID;
    const key = resolveApnsPrivateKey();
    if (!keyId || !teamId || !key) return null;

    const now = Math.floor(Date.now() / 1000);
    if (cachedApnsJwt && now < apnsJwtExpiresAt - 60) {
        return cachedApnsJwt;
    }

    try {
        const token = jwt.sign({}, key, {
            algorithm: 'ES256',
            issuer: teamId,
            header: {
                alg: 'ES256',
                kid: keyId
            },
            expiresIn: '50m'
        });
        cachedApnsJwt = token;
        apnsJwtExpiresAt = now + 50 * 60;
        return token;
    } catch (e) {
        console.warn('[APNs VoIP] Error generating APNs JWT:', e.message);
        return null;
    }
}

/**
 * Sends an Apple PushKit VoIP notification over HTTP/2 with strict 4s timeout,
 * APNs JSON reason parsing, and invalid-token classification.
 */
async function sendAppleVoIPPushDetailed(voipToken, payload, { timeoutMs = 4000 } = {}) {
    const token = getApnsToken();
    if (!token) {
        return { ok: false, status: 0, reason: 'not_configured', invalidToken: false, retryable: false };
    }

    const isProduction = process.env.APNS_ENV === 'production' || (process.env.NODE_ENV === 'production' && process.env.APNS_ENV !== 'sandbox');
    const host = isProduction ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
    const bundleId = process.env.APNS_BUNDLE_ID || 'com.getnotifye.app';

    return new Promise((resolve) => {
        let settled = false;
        let timer = null;
        let client = null;

        const finish = (result) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            try { client?.close(); } catch {}
            resolve(result);
        };

        timer = setTimeout(() => {
            finish({ ok: false, status: 0, reason: 'timeout', invalidToken: false, retryable: true });
        }, timeoutMs);

        try {
            client = http2.connect(host);
            client.on('error', (err) => {
                console.warn('[APNs VoIP] HTTP/2 client error:', err.message);
                finish({ ok: false, status: 0, reason: err.message, invalidToken: false, retryable: true });
            });

            const req = client.request({
                ':method': 'POST',
                ':path': `/3/device/${voipToken}`,
                'authorization': `bearer ${token}`,
                'apns-topic': `${bundleId}.voip`,
                'apns-push-type': 'voip',
                'apns-priority': '10',
                'apns-expiration': '0'
            });

            let status = 0;
            req.on('response', (headers) => {
                status = Number(headers[':status']) || 0;
            });

            req.setEncoding('utf8');
            let data = '';
            req.on('data', (chunk) => { data += chunk; });
            req.on('end', () => {
                if (status === 200) {
                    return finish({ ok: true, status: 200, reason: 'ok', invalidToken: false, retryable: false });
                }
                let reason = 'unknown';
                try {
                    const parsed = JSON.parse(data || '{}');
                    if (parsed.reason) reason = parsed.reason;
                } catch {}
                const invalidToken =
                    status === 410 ||
                    (status === 400 && ['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic'].includes(reason));
                const retryable = status >= 500 || status === 429;
                console.warn(`[APNs VoIP] APNs responded with status ${status} (${reason})`);
                return finish({ ok: false, status, reason, invalidToken, retryable });
            });
            req.on('error', (err) => {
                console.warn('[APNs VoIP] Request error:', err.message);
                finish({ ok: false, status: 0, reason: err.message, invalidToken: false, retryable: true });
            });

            req.write(JSON.stringify(payload));
            req.end();
        } catch (e) {
            console.error('[APNs VoIP] Dispatch exception:', e.message);
            finish({ ok: false, status: 0, reason: e.message, invalidToken: false, retryable: false });
        }
    });
}

async function sendAppleVoIPPush(voipToken, payload) {
    const res = await sendAppleVoIPPushDetailed(voipToken, payload);
    if (res.invalidToken) {
        await prisma.pushSubscription.deleteMany({ where: { endpoint: voipToken } }).catch(() => {});
        if (prisma.device && typeof prisma.device.updateMany === 'function') {
            await prisma.device.updateMany({ where: { apnsVoipToken: voipToken }, data: { apnsVoipToken: null } }).catch(() => {});
        }
    }
    return res.ok;
}

// Lazy singleton for unified call dispatch
let defaultCallDispatcher = null;
function getDefaultCallDispatcher() {
    if (!defaultCallDispatcher) {
        const { createPushDispatchService } = require('./pushDispatchService');
        const callStateStore = require('./callStateStore');
        let fcmSender = null;
        try {
            fcmSender = require('./fcmService');
        } catch {
            fcmSender = null; // Wired in Phase 3
        }
        defaultCallDispatcher = createPushDispatchService({
            prisma,
            fcmSender,
            apnsVoipSender: sendAppleVoIPPushDetailed,
            declineRefIssuer: callStateStore.issueDeclineRef,
            webpushSender: process.env.VAPID_PUBLIC_KEY
                ? (sub, payload) => webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload)
                : null,
        });
    }
    return defaultCallDispatcher;
}

const CALL_PUSH_TYPES = new Set(['CALL', 'CALL_ENDED', 'CALL_CANCELLED', 'MISSED_CALL']);

/**
 * Sends push notifications to all registered devices for a user.
 * Call lifecycle events route through the deduplicated, payload-minimized pushDispatchService.
 * Non-call notifications (messages, announcements) keep their existing Expo + Web Push behavior.
 */
async function sendUserPushNotification(userId, { title, body, data = {}, channelId = 'default', priority = 'high', categoryId, ttl }) {
    try {
        if (data?.type && CALL_PUSH_TYPES.has(String(data.type))) {
            const dispatcher = getDefaultCallDispatcher();
            return await dispatcher.dispatchCallPush(userId, {
                type: String(data.type),
                callId: data.callId,
                tagName: data.tagName || 'Vehicle Tag',
                sessionRef: data.sessionRef || '',
                expiresAt: data.expiresAt || 0,
                title,
                body,
            });
        }

        // Non-call notifications (chat messages, system notices)
        const [devices, subscriptions] = await Promise.all([
            prisma.device && typeof prisma.device.findMany === 'function'
                ? prisma.device.findMany({ where: { userId, isActive: true } }).catch(() => [])
                : [],
            prisma.pushSubscription.findMany({ where: { userId } }),
        ]);

        const expoTokenSet = new Set();
        const webSubs = [];

        for (const dev of devices) {
            if (dev.expoPushToken) expoTokenSet.add(dev.expoPushToken);
        }
        for (const sub of subscriptions) {
            if (sub.auth === 'voip') continue;
            if (sub.auth === 'expo' || sub.endpoint.includes('PushToken') || !sub.p256dh) {
                expoTokenSet.add(sub.endpoint);
            } else if (sub.p256dh && sub.auth) {
                webSubs.push(sub);
            }
        }

        const expoTokens = [...expoTokenSet];
        if (expoTokens.length > 0) {
            const expoMessages = expoTokens.map((to) => {
                const msg = {
                    to,
                    title,
                    body,
                    sound: 'default',
                    priority: priority === 'high' ? 'high' : 'normal',
                    channelId,
                    _displayInForeground: true,
                    data: { ...data, title, body }
                };
                if (categoryId) msg.categoryId = categoryId;
                if (ttl) msg.ttl = ttl;
                return msg;
            });

            try {
                const response = await axios.post('https://exp.host/--/api/v2/push/send', expoMessages, {
                    headers: {
                        'Accept': 'application/json',
                        'Accept-Encoding': 'gzip, deflate',
                        'Content-Type': 'application/json'
                    },
                    timeout: 5000
                });

                const tickets = Array.isArray(response.data?.data) ? response.data.data : [];
                const pendingReceipts = [];
                for (let i = 0; i < tickets.length; i++) {
                    const ticket = tickets[i];
                    const targetToken = expoMessages[i]?.to;
                    if (ticket?.status === 'ok' && ticket.id && targetToken) {
                        pendingReceipts.push({ ticketId: ticket.id, token: targetToken, userId });
                    } else if (ticket?.status === 'error' && ticket.details?.error === 'DeviceNotRegistered' && targetToken) {
                        await prisma.pushSubscription.deleteMany({ where: { endpoint: targetToken } }).catch(() => {});
                        if (prisma.device && typeof prisma.device.updateMany === 'function') {
                            await prisma.device.updateMany({ where: { expoPushToken: targetToken }, data: { expoPushToken: null } }).catch(() => {});
                        }
                    }
                }
                if (pendingReceipts.length > 0) {
                    await getDefaultCallDispatcher().enqueueExpoTickets(pendingReceipts);
                }
            } catch (expoErr) {
                console.error('[Push Service] Expo push notification error:', expoErr.message);
            }
        }

        if (webSubs.length > 0 && process.env.VAPID_PUBLIC_KEY) {
            const payload = JSON.stringify({ title, body, data });
            for (const sub of webSubs) {
                try {
                    await webpush.sendNotification({
                        endpoint: sub.endpoint,
                        keys: { p256dh: sub.p256dh, auth: sub.auth }
                    }, payload);
                } catch (err) {
                    if (err.statusCode === 410 || err.statusCode === 404) {
                        await prisma.pushSubscription.delete({ where: { endpoint: sub.endpoint } }).catch(() => {});
                    }
                }
            }
        }
    } catch (err) {
        console.error('[Push Service] Error sending user push notification:', err.message);
    }
}

module.exports = {
    sendUserPushNotification,
    sendAppleVoIPPush,
    sendAppleVoIPPushDetailed,
    getDefaultCallDispatcher,
};
