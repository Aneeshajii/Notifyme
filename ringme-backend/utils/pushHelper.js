const axios = require('axios');
const webpush = require('web-push');
const prisma = require('../prismaClient');

// Configure web-push with VAPID keys if present
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || 'mailto:admin@notifyme.com',
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
    );
}

/**
 * Sends push notifications to all registered devices for a user (both Expo Mobile & Web Push)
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
        const webSubs = [];

        for (const sub of subscriptions) {
            if (sub.auth === 'expo' || sub.endpoint.includes('PushToken') || !sub.p256dh) {
                expoTokens.push(sub);
            } else if (sub.p256dh && sub.auth) {
                webSubs.push(sub);
            }
        }

        // 1. Send to Expo Mobile Devices (High Priority with Sound & Heads-Up Alert)
        if (expoTokens.length > 0) {
            const expoMessages = expoTokens.map(sub => {
                const msg = {
                    to: sub.endpoint,
                    title,
                    body,
                    sound: 'default',
                    priority: priority === 'high' ? 'high' : 'normal',
                    channelId: channelId,
                    _displayInForeground: true,
                    data: {
                        ...data,
                        title,
                        body
                    }
                };
                const assignedCategory = categoryId || (channelId === 'calls' ? 'call_actions' : undefined);
                if (assignedCategory) {
                    msg.categoryId = assignedCategory;
                }
                const assignedTtl = ttl || (channelId === 'calls' ? 45 : undefined);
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

        // 2. Send to Web Push Browsers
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

module.exports = { sendUserPushNotification };
