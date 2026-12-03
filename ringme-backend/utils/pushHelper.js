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

function getApnsToken() {
    const keyId = process.env.APNS_KEY_ID;
    const teamId = process.env.APNS_TEAM_ID;
    let key = process.env.APNS_KEY;
    if (!keyId || !teamId || !key) return null;

    const now = Math.floor(Date.now() / 1000);
    if (cachedApnsJwt && now < apnsJwtExpiresAt - 60) {
        return cachedApnsJwt;
    }

    try {
        if (!key.includes('BEGIN PRIVATE KEY')) {
            if (fs.existsSync(key)) {
                key = fs.readFileSync(key, 'utf8');
            }
        }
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
 * Sends an Apple PushKit VoIP notification over HTTP/2 to an iOS device
 */
async function sendAppleVoIPPush(voipToken, payload) {
    const token = getApnsToken();
    if (!token) {
        console.log('[APNs VoIP] APNS credentials not configured. Please set APNS_KEY_ID, APNS_TEAM_ID, APNS_KEY in .env for direct PushKit VoIP.');
        return false;
    }

    const isProduction = process.env.NODE_ENV === 'production' || process.env.APNS_ENV === 'production';
    const host = isProduction ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
    const bundleId = process.env.APNS_BUNDLE_ID || 'com.getnotifye.app';

    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok, client) => {
            if (settled) return;
            settled = true;
            try { client?.close(); } catch {}
            resolve(ok);
        };

        try {
            const client = http2.connect(host);
            client.on('error', (err) => {
                console.warn('[APNs VoIP] HTTP/2 client error:', err.message);
                finish(false, client);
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
            req.on('end', async () => {
                try {
                    if (status === 200) {
                        console.log(`[APNs VoIP] VoIP push delivered successfully to token ${voipToken.substring(0, 10)}...`);
                        finish(true, client);
                    } else {
                        console.warn(`[APNs VoIP] APNs responded with status ${status}:`, data);
                        if (status === 410 || status === 400) {
                            await prisma.pushSubscription.deleteMany({ where: { endpoint: voipToken } }).catch(() => {});
                        }
                        finish(false, client);
                    }
                } catch (e) {
                    console.warn('[APNs VoIP] Response handling error:', e.message);
                    finish(false, client);
                }
            });
            req.on('error', (err) => {
                console.warn('[APNs VoIP] Request error:', err.message);
                finish(false, client);
            });

            req.write(JSON.stringify(payload));
            req.end();
        } catch (e) {
            console.error('[APNs VoIP] Dispatch exception:', e.message);
            finish(false, null);
        }
    });
}

/**
 * Sends push notifications to all registered devices for a user (Expo Mobile, iOS PushKit VoIP, & Web Push)
 */
async function sendUserPushNotification(userId, { title, body, data = {}, channelId = 'default', priority = 'high', categoryId, ttl }) {
    try {
        const subscriptions = await prisma.pushSubscription.findMany({
            where: { userId }
        });

        if (!subscriptions || subscriptions.length === 0) {
            console.log(`[Push Service] No push subscriptions found in DB for user ${userId}`);
            return;
        }

        const expoTokens = [];
        const voipTokens = [];
        const webSubs = [];

        for (const sub of subscriptions) {
            if (sub.auth === 'voip') {
                voipTokens.push(sub.endpoint);
            } else if (sub.auth === 'expo' || sub.endpoint.includes('PushToken') || !sub.p256dh) {
                expoTokens.push(sub);
            } else if (sub.p256dh && sub.auth) {
                webSubs.push(sub);
            }
        }

        // 1. Send Apple PushKit VoIP notifications to iOS devices if this is a call event
        if (voipTokens.length > 0 && (data?.type === 'CALL' || data?.type === 'CALL_ENDED' || data?.type === 'CALL_CANCELLED')) {
            const voipPayload = {
                callId: data.callId,
                callerId: data.callerId,
                callerName: data.tagName || title || 'Incoming Vehicle Call',
                tagId: data.tagId,
                tagName: data.tagName,
                scannerId: data.scannerId,
                type: data.type,
                handle: data.tagName || 'GetNotifye Call'
            };
            for (const voipToken of voipTokens) {
                sendAppleVoIPPush(voipToken, voipPayload).catch(err => {
                    console.warn('[Push Service] Error sending VoIP push:', err.message);
                });
            }
        }

        // 2. Send to Expo Mobile Devices (High Priority with Sound & Heads-Up Alert)
        if (expoTokens.length > 0) {
            const isCallCancellation = data?.type === 'CALL_ENDED' || data?.type === 'CALL_CANCELLED';
            const isIncomingCall = data?.type === 'CALL';
            const expoMessages = expoTokens.map(sub => {
                const msg = {
                    to: sub.endpoint,
                    title,
                    body,
                    sound: isIncomingCall ? 'ringtone.wav' : (isCallCancellation ? null : 'default'),
                    priority: (priority === 'high' || isIncomingCall || isCallCancellation) ? 'high' : 'normal',
                    channelId: isIncomingCall ? 'incoming_calls_v2' : (isCallCancellation ? 'incoming_calls_v2' : channelId),
                    _displayInForeground: !isCallCancellation,
                    data: {
                        ...data,
                        title,
                        body
                    }
                };
                const assignedCategory = isCallCancellation ? undefined : (categoryId || (isIncomingCall ? 'call_actions' : undefined));
                if (assignedCategory) {
                    msg.categoryId = assignedCategory;
                }
                const assignedTtl = isCallCancellation ? 10 : (ttl || (isIncomingCall ? 45 : undefined));
                if (assignedTtl) {
                    msg.ttl = assignedTtl;
                }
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
                console.log(`[Push Service] Sent Expo push notification to ${expoTokens.length} device(s) for user ${userId}:`, JSON.stringify(response.data));

                // Invalidate tokens that are no longer registered (DeviceNotRegistered)
                if (response.data && Array.isArray(response.data.data)) {
                    for (let i = 0; i < response.data.data.length; i++) {
                        const ticket = response.data.data[i];
                        if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
                            const staleToken = expoMessages[i]?.to;
                            if (staleToken) {
                                console.log(`[Push Service] Deleting stale push token: ${staleToken}`);
                                await prisma.pushSubscription.deleteMany({ where: { endpoint: staleToken } }).catch(() => {});
                            }
                        }
                    }
                }
            } catch (expoErr) {
                console.error('[Push Service] Expo push notification error:', expoErr.message);
            }
        }

        // 3. Send to Web Push Browsers
        if (webSubs.length > 0 && process.env.VAPID_PUBLIC_KEY) {
            const payload = JSON.stringify({
                title,
                body,
                data
            });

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

module.exports = { sendUserPushNotification, sendAppleVoIPPush };
