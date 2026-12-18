const express = require('express');
const router = express.Router();
const webpush = require('web-push');
const prisma = require('../prismaClient');
const { verifyToken, requireRole } = require('../middleware/auth');
const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');

const ALLOWED_PLATFORMS = new Set(['android', 'ios', 'web']);
const MAX_DEVICE_ID_LEN = 128;
const MAX_TOKEN_LEN = 512;
const MAX_APP_VERSION_LEN = 32;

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

// Per-user Redis-backed rate limiters for push & device endpoints
const pushDeviceLimiter = createRedisLimiter({
    prefix: 'rl:push:device:',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 60,
    keyGenerator: (req) => (req.user?.id ? `u:${req.user.id}` : ipKeyGenerator(req.ip || '')),
    message: { error: 'Too many device registration requests. Please try again later.' }
});

function sanitizeOptionalToken(val) {
    if (val === undefined) return undefined;
    if (val === null || val === '') return null;
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > MAX_TOKEN_LEN) return null;
    return trimmed;
}

function sanitizeDeviceId(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_DEVICE_ID_LEN) return null;
    if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return null;
    return trimmed;
}

function formatSafeDevice(device) {
    if (!device) return null;
    return {
        id: device.id,
        deviceId: device.deviceId,
        platform: device.platform,
        appVersion: device.appVersion || null,
        isActive: Boolean(device.isActive),
        isAvailable: Boolean(device.isAvailable),
        hasFcmToken: Boolean(device.fcmToken),
        fcmTokenPrefix: device.fcmToken ? `${String(device.fcmToken).slice(0, 8)}...` : null,
        hasApnsVoipToken: Boolean(device.apnsVoipToken),
        hasExpoPushToken: Boolean(device.expoPushToken),
        tokenUpdatedAt: device.tokenUpdatedAt,
        updatedAt: device.updatedAt
    };
}

/**
 * Detaches identical push tokens from other users' device records so a shared/re-logged-in
 * physical phone never receives incoming calls meant for the previous account.
 */
async function detachTokensFromOtherUsers(db, currentUserId, { fcmToken, apnsVoipToken, expoPushToken }) {
    const tasks = [];
    if (fcmToken) {
        tasks.push(
            db.device.updateMany({
                where: { fcmToken, userId: { not: currentUserId } },
                data: { fcmToken: null }
            }).catch(() => {})
        );
    }
    if (apnsVoipToken) {
        tasks.push(
            db.device.updateMany({
                where: { apnsVoipToken, userId: { not: currentUserId } },
                data: { apnsVoipToken: null }
            }).catch(() => {})
        );
    }
    if (expoPushToken) {
        tasks.push(
            db.device.updateMany({
                where: { expoPushToken, userId: { not: currentUserId } },
                data: { expoPushToken: null }
            }).catch(() => {})
        );
    }
    if (tasks.length) await Promise.all(tasks);
}

// ============================================================================
// NEW DEVICE-LEVEL NATIVE PUSH ENDPOINTS (Phase 2 — strict JWT ownership)
// ============================================================================

// GET /api/push/diagnostics — admin-only masked devices, FCM project config, & recent call push traces
router.get('/diagnostics', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), pushDeviceLimiter, async (req, res) => {
    try {
        const fcmService = require('../utils/fcmService');
        const { getDefaultCallDispatcher } = require('../utils/pushHelper');
        const dispatcher = getDefaultCallDispatcher();

        const [devices, recentCallDispatches] = await Promise.all([
            prisma.device.findMany({
                where: { userId: req.user.id },
                orderBy: { updatedAt: 'desc' },
                take: 10
            }),
            typeof dispatcher.getPushTraces === 'function'
                ? dispatcher.getPushTraces(req.user.id)
                : Promise.resolve([])
        ]);

        return res.json({
            fcm: typeof fcmService.getProjectInfo === 'function'
                ? fcmService.getProjectInfo()
                : { configured: fcmService.isConfigured(), projectId: null },
            devices: devices.map(formatSafeDevice),
            recentCallDispatches
        });
    } catch (error) {
        console.error('[Push Diagnostics] Error:', error.message);
        return res.status(500).json({ error: 'Failed to load push diagnostics.' });
    }
});

// GET /api/push/devices — list authenticated user's own devices (never exposes raw tokens)
router.get('/devices', verifyToken, pushDeviceLimiter, async (req, res) => {
    try {
        const devices = await prisma.device.findMany({
            where: { userId: req.user.id, isActive: true },
            orderBy: { updatedAt: 'desc' },
            take: 25
        });
        return res.json({ devices: devices.map(formatSafeDevice) });
    } catch (error) {
        console.error('[Push Devices] List error:', error.message);
        return res.status(500).json({ error: 'Failed to load registered devices.' });
    }
});

// POST /api/push/devices — register or update a device for the authenticated user
router.post('/devices', verifyToken, pushDeviceLimiter, async (req, res) => {
    try {
        const body = req.body || {};
        const deviceId = sanitizeDeviceId(body.deviceId);
        const platform = typeof body.platform === 'string' ? body.platform.toLowerCase().trim() : '';

        if (!deviceId) {
            return res.status(400).json({ error: 'Valid deviceId (1-128 alphanumeric/._:- chars) is required.' });
        }
        if (!ALLOWED_PLATFORMS.has(platform)) {
            return res.status(400).json({ error: 'platform must be one of: android, ios, web.' });
        }

        const fcmToken = sanitizeOptionalToken(body.fcmToken);
        const apnsVoipToken = sanitizeOptionalToken(body.apnsVoipToken);
        const expoPushToken = sanitizeOptionalToken(body.expoPushToken);
        const appVersion = typeof body.appVersion === 'string'
            ? body.appVersion.trim().slice(0, MAX_APP_VERSION_LEN) || null
            : undefined;
        const isAvailable = typeof body.isAvailable === 'boolean' ? body.isAvailable : undefined;

        if (!fcmToken && !apnsVoipToken && !expoPushToken) {
            return res.status(400).json({ error: 'At least one push token (fcmToken, apnsVoipToken, or expoPushToken) is required.' });
        }

        // Security: never allow client-supplied userId override; strictly derive from JWT
        const userId = req.user.id;
        await detachTokensFromOtherUsers(prisma, userId, { fcmToken, apnsVoipToken, expoPushToken });

        // Clean up superseded rows for the same user after reinstall/new deviceId when the OS returns the same FCM/Expo token
        const dupTokenOr = [];
        if (fcmToken) dupTokenOr.push({ fcmToken });
        if (expoPushToken) dupTokenOr.push({ expoPushToken });
        if (dupTokenOr.length > 0) {
            await prisma.device.updateMany({
                where: { userId, deviceId: { not: deviceId }, OR: dupTokenOr },
                data: { isActive: false, fcmToken: null, expoPushToken: null }
            }).catch(() => {});
        }

        const now = new Date();
        const updateData = {
            platform,
            isActive: true,
            tokenUpdatedAt: now
        };
        if (fcmToken !== undefined) updateData.fcmToken = fcmToken;
        if (apnsVoipToken !== undefined) updateData.apnsVoipToken = apnsVoipToken;
        if (expoPushToken !== undefined) updateData.expoPushToken = expoPushToken;
        if (appVersion !== undefined) updateData.appVersion = appVersion;
        if (isAvailable !== undefined) updateData.isAvailable = isAvailable;

        const device = await prisma.device.upsert({
            where: { userId_deviceId: { userId, deviceId } },
            update: updateData,
            create: {
                userId,
                deviceId,
                platform,
                fcmToken: fcmToken || null,
                apnsVoipToken: apnsVoipToken || null,
                expoPushToken: expoPushToken || null,
                appVersion: appVersion || null,
                isActive: true,
                isAvailable: isAvailable !== undefined ? isAvailable : true,
                tokenUpdatedAt: now
            }
        });

        return res.status(201).json({
            message: 'Device registered.',
            device: formatSafeDevice(device)
        });
    } catch (error) {
        console.error('[Push Devices] Register error:', error.message);
        return res.status(500).json({ error: 'Failed to register device.' });
    }
});

// PATCH /api/push/devices/:deviceId/token — rotate/refresh push token(s) for owned device
router.patch('/devices/:deviceId/token', verifyToken, pushDeviceLimiter, async (req, res) => {
    try {
        const deviceId = sanitizeDeviceId(req.params.deviceId);
        if (!deviceId) {
            return res.status(400).json({ error: 'Invalid deviceId.' });
        }

        const existing = await prisma.device.findUnique({
            where: { userId_deviceId: { userId: req.user.id, deviceId } }
        });
        if (!existing) {
            return res.status(404).json({ error: 'Device not found for this account.' });
        }

        const body = req.body || {};
        const fcmToken = sanitizeOptionalToken(body.fcmToken);
        const apnsVoipToken = sanitizeOptionalToken(body.apnsVoipToken);
        const expoPushToken = sanitizeOptionalToken(body.expoPushToken);
        const appVersion = typeof body.appVersion === 'string'
            ? body.appVersion.trim().slice(0, MAX_APP_VERSION_LEN) || null
            : undefined;

        if (fcmToken === undefined && apnsVoipToken === undefined && expoPushToken === undefined) {
            return res.status(400).json({ error: 'Provide at least one token field to update.' });
        }

        await detachTokensFromOtherUsers(prisma, req.user.id, { fcmToken, apnsVoipToken, expoPushToken });

        const updateData = { isActive: true, tokenUpdatedAt: new Date() };
        if (fcmToken !== undefined) updateData.fcmToken = fcmToken;
        if (apnsVoipToken !== undefined) updateData.apnsVoipToken = apnsVoipToken;
        if (expoPushToken !== undefined) updateData.expoPushToken = expoPushToken;
        if (appVersion !== undefined) updateData.appVersion = appVersion;

        const updated = await prisma.device.update({
            where: { id: existing.id },
            data: updateData
        });

        return res.json({
            message: 'Device token refreshed.',
            device: formatSafeDevice(updated)
        });
    } catch (error) {
        console.error('[Push Devices] Token refresh error:', error.message);
        return res.status(500).json({ error: 'Failed to refresh device token.' });
    }
});

// PATCH /api/push/devices/:deviceId/availability — update call availability (e.g. DND) for owned device
router.patch('/devices/:deviceId/availability', verifyToken, pushDeviceLimiter, async (req, res) => {
    try {
        const deviceId = sanitizeDeviceId(req.params.deviceId);
        if (!deviceId) {
            return res.status(400).json({ error: 'Invalid deviceId.' });
        }
        const { isAvailable } = req.body || {};
        if (typeof isAvailable !== 'boolean') {
            return res.status(400).json({ error: 'isAvailable must be a boolean.' });
        }

        const existing = await prisma.device.findUnique({
            where: { userId_deviceId: { userId: req.user.id, deviceId } }
        });
        if (!existing) {
            return res.status(404).json({ error: 'Device not found for this account.' });
        }

        const updated = await prisma.device.update({
            where: { id: existing.id },
            data: { isAvailable }
        });

        return res.json({
            message: 'Device availability updated.',
            device: formatSafeDevice(updated)
        });
    } catch (error) {
        console.error('[Push Devices] Availability error:', error.message);
        return res.status(500).json({ error: 'Failed to update device availability.' });
    }
});

// DELETE /api/push/devices/:deviceId — unregister/deactivate owned device (e.g. on logout)
router.delete('/devices/:deviceId', verifyToken, pushDeviceLimiter, async (req, res) => {
    try {
        const deviceId = sanitizeDeviceId(req.params.deviceId);
        if (!deviceId) {
            return res.status(400).json({ error: 'Invalid deviceId.' });
        }

        const existing = await prisma.device.findUnique({
            where: { userId_deviceId: { userId: req.user.id, deviceId } }
        });
        if (!existing) {
            return res.status(404).json({ error: 'Device not found for this account.' });
        }

        await prisma.device.update({
            where: { id: existing.id },
            data: {
                isActive: false,
                isAvailable: false,
                fcmToken: null,
                apnsVoipToken: null,
                expoPushToken: null,
                tokenUpdatedAt: new Date()
            }
        });

        // Also clear matching legacy PushSubscription rows for this user if present
        const legacyEndpoints = [existing.expoPushToken, existing.apnsVoipToken, existing.fcmToken].filter(Boolean);
        if (legacyEndpoints.length > 0) {
            await prisma.pushSubscription.deleteMany({
                where: { userId: req.user.id, endpoint: { in: legacyEndpoints } }
            }).catch(() => {});
        }

        return res.json({ message: 'Device unregistered.' });
    } catch (error) {
        console.error('[Push Devices] Unregister error:', error.message);
        return res.status(500).json({ error: 'Failed to unregister device.' });
    }
});

// ============================================================================
// LEGACY ENDPOINTS (Preserved 100% for released app v1.0.9 & Web Push)
// ============================================================================

// GET /api/push/vapid-public-key
router.get('/vapid-public-key', (req, res) => {
    if (!process.env.VAPID_PUBLIC_KEY) {
        return res.status(500).json({ error: 'VAPID public key not configured on server.' });
    }
    res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});

// POST /api/push/subscribe or /api/push/register-device
router.post(['/subscribe', '/register-device'], verifyToken, pushDeviceLimiter, async (req, res) => {
    try {
        const { subscription, pushToken, voipToken, platform, deviceId, fcmToken, appVersion } = req.body || {};
        const endpoint = pushToken || subscription?.endpoint;
        const results = [];

        // 1. Register standard push token / web push subscription (legacy table)
        if (endpoint && typeof endpoint === 'string') {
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

        // 2. Register iOS VoIP PushKit token (legacy table)
        if (voipToken && typeof voipToken === 'string') {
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
        }

        // 3. Mirror into additive Device table if caller supplied deviceId or native tokens
        const cleanDeviceId = sanitizeDeviceId(deviceId);
        const normPlatform = typeof platform === 'string' && ALLOWED_PLATFORMS.has(platform.toLowerCase().trim())
            ? platform.toLowerCase().trim()
            : null;
        if (cleanDeviceId && normPlatform && (pushToken || voipToken || fcmToken)) {
            const cleanFcm = sanitizeOptionalToken(fcmToken);
            const cleanVoip = sanitizeOptionalToken(voipToken);
            const cleanExpo = sanitizeOptionalToken(pushToken);
            await detachTokensFromOtherUsers(prisma, req.user.id, {
                fcmToken: cleanFcm,
                apnsVoipToken: cleanVoip,
                expoPushToken: cleanExpo
            });
            await prisma.device.upsert({
                where: { userId_deviceId: { userId: req.user.id, deviceId: cleanDeviceId } },
                update: {
                    platform: normPlatform,
                    isActive: true,
                    tokenUpdatedAt: new Date(),
                    ...(cleanFcm !== undefined ? { fcmToken: cleanFcm } : {}),
                    ...(cleanVoip !== undefined ? { apnsVoipToken: cleanVoip } : {}),
                    ...(cleanExpo !== undefined ? { expoPushToken: cleanExpo } : {}),
                    ...(typeof appVersion === 'string' ? { appVersion: appVersion.trim().slice(0, MAX_APP_VERSION_LEN) } : {})
                },
                create: {
                    userId: req.user.id,
                    deviceId: cleanDeviceId,
                    platform: normPlatform,
                    fcmToken: cleanFcm || null,
                    apnsVoipToken: cleanVoip || null,
                    expoPushToken: cleanExpo || null,
                    appVersion: typeof appVersion === 'string' ? appVersion.trim().slice(0, MAX_APP_VERSION_LEN) : null,
                    isActive: true,
                    isAvailable: true
                }
            }).catch(() => {});
        }

        if (results.length === 0) {
            return res.status(400).json({ error: 'Neither pushToken, subscription, nor voipToken was provided.' });
        }

        res.status(201).json({ message: 'Push subscription(s) saved.', subscriptions: results });
    } catch (error) {
        console.error("Push Subscription Error:", error.message);
        res.status(500).json({ error: 'Failed to save push subscription.' });
    }
});

// POST /api/push/unsubscribe
router.post('/unsubscribe', verifyToken, pushDeviceLimiter, async (req, res) => {
    try {
        const { endpoint, deviceId } = req.body || {};

        if (!endpoint && !deviceId) {
            return res.status(400).json({ error: 'Endpoint or deviceId is required.' });
        }

        if (endpoint && typeof endpoint === 'string') {
            await prisma.pushSubscription.deleteMany({
                where: {
                    userId: req.user.id,
                    endpoint
                }
            });
            // Clear matching token on Device records owned by this user
            await prisma.device.updateMany({
                where: { userId: req.user.id, expoPushToken: endpoint },
                data: { expoPushToken: null }
            }).catch(() => {});
            await prisma.device.updateMany({
                where: { userId: req.user.id, apnsVoipToken: endpoint },
                data: { apnsVoipToken: null }
            }).catch(() => {});
            await prisma.device.updateMany({
                where: { userId: req.user.id, fcmToken: endpoint },
                data: { fcmToken: null }
            }).catch(() => {});
        }

        const cleanDeviceId = sanitizeDeviceId(deviceId);
        if (cleanDeviceId) {
            await prisma.device.updateMany({
                where: { userId: req.user.id, deviceId: cleanDeviceId },
                data: {
                    isActive: false,
                    isAvailable: false,
                    fcmToken: null,
                    apnsVoipToken: null,
                    expoPushToken: null,
                    tokenUpdatedAt: new Date()
                }
            }).catch(() => {});
        }

        res.json({ message: 'Push subscription removed.' });
    } catch (error) {
        console.error("Push Unsubscribe Error:", error.message);
        res.status(500).json({ error: 'Failed to remove push subscription.' });
    }
});

router._helpers = { sanitizeDeviceId, sanitizeOptionalToken, formatSafeDevice };

module.exports = router;
