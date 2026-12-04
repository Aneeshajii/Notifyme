const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');
const { verifyToken, requireRole } = require('../middleware/auth');
const webpush = require('web-push');

// Use generated VAPID keys or environment variables
const publicVapidKey = process.env.VAPID_PUBLIC_KEY || '';
const privateVapidKey = process.env.VAPID_PRIVATE_KEY || '';

if (publicVapidKey && privateVapidKey) {
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:support@getnotifye.com', publicVapidKey, privateVapidKey);
}

// POST /api/notifications
// Create a new notification (e.g. Security Event, New Login)
router.post('/', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const { userId, title, message, type } = req.body;
    if (!userId || !title || !message || !type) {
        return res.status(400).json({ error: 'Missing required fields' });
    }

    const notification = await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type
      }
    });
    
    // Emit scoped to recipient user rooms
    const io = req.app.get('io');
    if (io) {
        const uStr = String(userId);
        io.to(uStr).to(`user-room-${uStr}`).emit(`user-${uStr}-notification`, notification);
    }
    
    res.status(201).json({ message: 'Notification created successfully', notification });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/notifications
// Get paginated notifications for the authenticated user (default 50, max 200, optional cursor)
router.get('/', verifyToken, async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
        const cursorId = typeof req.query.cursor === 'string' && req.query.cursor.trim()
            ? req.query.cursor.trim()
            : null;
        const notifications = await prisma.notification.findMany({
            where: { userId: req.user.id },
            orderBy: { createdAt: 'desc' },
            take: limit,
            ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {})
        });
        res.json(notifications);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// PUT /api/notifications/:id/read
router.put('/:id/read', verifyToken, async (req, res) => {
    try {
        const existing = await prisma.notification.findFirst({
            where: { id: req.params.id, userId: req.user.id }
        });
        if (!existing) {
            return res.status(404).json({ error: 'Notification not found' });
        }
        const notification = await prisma.notification.update({
            where: { id: req.params.id },
            data: { isRead: true }
        });
        res.json(notification);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/notifications/subscribe
router.post('/subscribe', verifyToken, async (req, res) => {
    try {
        const subscription = req.body;
        
        await prisma.pushSubscription.upsert({
            where: { endpoint: subscription.endpoint },
            update: {
                p256dh: subscription.keys.p256dh,
                auth: subscription.keys.auth
            },
            create: {
                userId: req.user.id,
                endpoint: subscription.endpoint,
                p256dh: subscription.keys.p256dh,
                auth: subscription.keys.auth
            }
        });
        
        res.status(201).json({});
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to save subscription' });
    }
});

module.exports = router;
