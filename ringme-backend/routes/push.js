const express = require('express');
const router = express.Router();
const webpush = require('web-push');
const prisma = require('../prismaClient');
const { verifyToken } = require('../middleware/auth');

// Configure web-push with VAPID keys
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || 'mailto:admin@notifyme.com',
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
    );
} else {
    console.warn("WARNING: VAPID keys are not set. Web Push notifications will not work.");
}

// GET /api/push/vapid-public-key
// Expose the public key so the frontend can subscribe
router.get('/vapid-public-key', (req, res) => {
    if (!process.env.VAPID_PUBLIC_KEY) {
        return res.status(500).json({ error: 'VAPID public key not configured on server.' });
    }
    res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});

// POST /api/push/subscribe or /api/push/register-device
// Save a push subscription (Web Push, Expo Mobile Push, or iOS VoIP PushKit) for the logged-in user
router.post(['/subscribe', '/register-device'], verifyToken, async (req, res) => {
    try {
        const { subscription, pushToken, voipToken, platform } = req.body;
        const endpoint = pushToken || subscription?.endpoint;
        
        const results = [];

        // 1. Register standard push token / web push subscription
        if (endpoint) {
            const isExpo = Boolean(pushToken || subscription?.auth === 'expo' || endpoint.startsWith('ExponentPushToken'));
            const p256dh = isExpo ? (platform || 'expo') : (subscription?.keys?.p256dh || '');
            const auth = isExpo ? 'expo' : (subscription?.keys?.auth || '');

            const savedSubscription = await prisma.pushSubscription.upsert({
                where: { endpoint },
                update: {
                    userId: req.user.id,
                    p256dh,
                    auth
                },
                create: {
                    userId: req.user.id,
                    endpoint,
                    p256dh,
                    auth
                }
            });
            results.push(savedSubscription);
        }

        // 2. Register iOS VoIP PushKit token (if provided)
        if (voipToken) {
            const savedVoipSub = await prisma.pushSubscription.upsert({
                where: { endpoint: voipToken },
                update: {
                    userId: req.user.id,
                    p256dh: 'ios',
                    auth: 'voip'
                },
                create: {
                    userId: req.user.id,
                    endpoint: voipToken,
                    p256dh: 'ios',
                    auth: 'voip'
                }
            });
            results.push(savedVoipSub);
            console.log(`[Push Service] Registered iOS VoIP PushKit token for user ${req.user.id}: ${voipToken.substring(0, 10)}...`);
        }

        if (results.length === 0) {
            return res.status(400).json({ error: 'Neither pushToken, subscription, nor voipToken was provided.' });
        }

        res.status(201).json({ message: 'Push subscription(s) saved.', subscriptions: results });
    } catch (error) {
        console.error("Push Subscription Error:", error);
        res.status(500).json({ error: 'Failed to save push subscription.' });
    }
});

// POST /api/push/unsubscribe
router.post('/unsubscribe', verifyToken, async (req, res) => {
    try {
        const { endpoint } = req.body;
        
        if (!endpoint) {
            return res.status(400).json({ error: 'Endpoint is required.' });
        }

        await prisma.pushSubscription.deleteMany({
            where: { 
                userId: req.user.id,
                endpoint: endpoint 
            }
        });

        res.json({ message: 'Push subscription removed.' });
    } catch (error) {
        console.error("Push Unsubscribe Error:", error);
        res.status(500).json({ error: 'Failed to remove push subscription.' });
    }
});

module.exports = router;
