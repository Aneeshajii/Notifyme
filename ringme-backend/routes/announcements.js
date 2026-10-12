const express = require('express');
const router = express.Router();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { verifyToken, requireRole } = require('../middleware/auth');

const verifyMasterAdmin = [verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'admin')];

// === ADMIN ROUTES ===

// Create Announcement
router.post('/admin', verifyMasterAdmin, async (req, res) => {
    const {
        title, description, imageUrl, actionButtonText, actionUrl,
        deliveryTypes, targetAudience, selectedUsers, publishAt, expiresAt
    } = req.body;

    try {
        const announcement = await prisma.announcement.create({
            data: {
                title,
                description,
                imageUrl,
                actionButtonText,
                actionUrl,
                deliveryTypes: JSON.stringify(deliveryTypes || []),
                targetAudience: targetAudience || 'ALL',
                selectedUsers: selectedUsers ? JSON.stringify(selectedUsers) : null,
                publishAt: publishAt ? new Date(publishAt) : new Date(),
                expiresAt: expiresAt ? new Date(expiresAt) : null,
                status: (publishAt && new Date(publishAt) > new Date()) ? 'SCHEDULED' : 'ACTIVE',
                createdBy: req.user.id
            }
        });

        // Record in Admin Audit Log / Activity History
        try {
            await prisma.auditLog.create({
                data: {
                    adminId: req.user.id,
                    action: 'ANNOUNCEMENT_CREATED',
                    details: JSON.stringify({ id: announcement.id, title: announcement.title, targetAudience }),
                    ipAddress: req.ip || req.socket.remoteAddress
                }
            });
        } catch (auditErr) {
            console.error('Audit log creation error:', auditErr);
        }

        // Fan out announcement into user notifications table for permanent history
        try {
            let targetUserIds = [];
            if (targetAudience === 'ALL') {
                const allUsers = await prisma.user.findMany({ select: { id: true } });
                targetUserIds = allUsers.map(u => u.id);
            } else if (targetAudience === 'PREMIUM') {
                const premUsers = await prisma.user.findMany({ where: { isPremium: true }, select: { id: true } });
                targetUserIds = premUsers.map(u => u.id);
            } else if (targetAudience === 'BASIC') {
                const basicUsers = await prisma.user.findMany({ where: { isPremium: false }, select: { id: true } });
                targetUserIds = basicUsers.map(u => u.id);
            } else if (targetAudience === 'SPECIFIC' && selectedUsers) {
                targetUserIds = Array.isArray(selectedUsers) ? selectedUsers : JSON.parse(selectedUsers);
            }

            if (targetUserIds.length > 0) {
                const notifData = targetUserIds.map(uid => ({
                    userId: uid,
                    title: `Announcement: ${title}`,
                    message: description,
                    type: 'system'
                }));
                await prisma.notification.createMany({ data: notifData });
            }
        } catch (fanoutErr) {
            console.error('Fanout announcement notification error:', fanoutErr);
        }

        res.status(201).json(announcement);
    } catch (err) {
        console.error('Create announcement error:', err);
        res.status(500).json({ error: 'Failed to create announcement' });
    }
});

// Get all announcements (Admin)
router.get('/admin', verifyMasterAdmin, async (req, res) => {
    try {
        // Automatically mark expired announcements
        await prisma.announcement.updateMany({
            where: {
                status: 'ACTIVE',
                expiresAt: { lt: new Date() }
            },
            data: { status: 'EXPIRED' }
        });

        // Automatically mark active announcements
        await prisma.announcement.updateMany({
            where: {
                status: 'SCHEDULED',
                publishAt: { lte: new Date() }
            },
            data: { status: 'ACTIVE' }
        });

        const announcements = await prisma.announcement.findMany({
            orderBy: { createdAt: 'desc' },
            include: {
                _count: {
                    select: { userStates: true }
                }
            }
        });
        res.json(announcements);
    } catch (err) {
        console.error('Get announcements error:', err);
        res.status(500).json({ error: 'Failed to fetch announcements' });
    }
});

// Update Announcement
router.put('/admin/:id', verifyMasterAdmin, async (req, res) => {
    const { id } = req.params;
    const {
        title, description, imageUrl, actionButtonText, actionUrl,
        deliveryTypes, targetAudience, selectedUsers, publishAt, expiresAt, status
    } = req.body;

    try {
        let currentStatus = status;
        if (!currentStatus) {
            currentStatus = (publishAt && new Date(publishAt) > new Date()) ? 'SCHEDULED' : 'ACTIVE';
        }

        const announcement = await prisma.announcement.update({
            where: { id },
            data: {
                title,
                description,
                imageUrl,
                actionButtonText,
                actionUrl,
                deliveryTypes: JSON.stringify(deliveryTypes || []),
                targetAudience,
                selectedUsers: selectedUsers ? JSON.stringify(selectedUsers) : null,
                publishAt: publishAt ? new Date(publishAt) : undefined,
                expiresAt: expiresAt ? new Date(expiresAt) : null,
                status: currentStatus
            }
        });
        res.json(announcement);
    } catch (err) {
        console.error('Update announcement error:', err);
        res.status(500).json({ error: 'Failed to update announcement' });
    }
});

// Delete Announcement
router.delete('/admin/:id', verifyMasterAdmin, async (req, res) => {
    try {
        const ann = await prisma.announcement.findUnique({ where: { id: req.params.id } });
        await prisma.announcement.delete({ where: { id: req.params.id } });
        try {
            await prisma.auditLog.create({
                data: {
                    adminId: req.user.id,
                    action: 'ANNOUNCEMENT_DELETED',
                    details: JSON.stringify({ id: req.params.id, title: ann?.title || '' }),
                    ipAddress: req.ip || req.socket.remoteAddress
                }
            });
        } catch (auditErr) {
            console.error('Audit log creation error:', auditErr);
        }
        res.json({ success: true });
    } catch (err) {
        console.error('Delete announcement error:', err);
        res.status(500).json({ error: 'Failed to delete announcement' });
    }
});


// === USER ROUTES ===

// Get active announcements for current user
router.get('/active', verifyToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const user = await prisma.user.findUnique({
            where: { id: userId },
            include: { subscription: true }
        });

        if (!user) return res.status(404).json({ error: 'User not found' });

        // Update scheduled -> active and active -> expired
        await prisma.announcement.updateMany({
            where: { status: 'ACTIVE', expiresAt: { lt: new Date() } },
            data: { status: 'EXPIRED' }
        });
        await prisma.announcement.updateMany({
            where: { status: 'SCHEDULED', publishAt: { lte: new Date() } },
            data: { status: 'ACTIVE' }
        });

        // Find active announcements
        const activeAnnouncements = await prisma.announcement.findMany({
            where: { status: 'ACTIVE' }
        });

        // Filter by audience
        let validAnnouncements = [];
        for (let ann of activeAnnouncements) {
            let include = false;
            if (ann.targetAudience === 'ALL') {
                include = true;
            } else if (ann.targetAudience === 'BASIC' && (!user.subscriptionId || user.subscriptionId === '')) {
                include = true;
            } else if (ann.targetAudience === 'PREMIUM' && user.subscriptionId) {
                include = true;
            } else if (ann.targetAudience === 'SPECIFIC' && ann.selectedUsers) {
                const users = JSON.parse(ann.selectedUsers);
                if (users.includes(user.id) || users.includes(user.email)) {
                    include = true;
                }
            }

            if (include) {
                // Check if user has already dismissed it
                const state = await prisma.userAnnouncementState.findUnique({
                    where: {
                        userId_announcementId: {
                            userId: user.id,
                            announcementId: ann.id
                        }
                    }
                });

                if (!state || !state.dismissed) {
                    validAnnouncements.push({
                        ...ann,
                        deliveryTypes: JSON.parse(ann.deliveryTypes || '[]')
                    });
                }
            }
        }

        res.json(validAnnouncements);
    } catch (err) {
        console.error('Fetch active announcements error:', err);
        res.status(500).json({ error: 'Failed to fetch active announcements' });
    }
});

// Dismiss announcement
router.post('/:id/dismiss', verifyToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const announcementId = req.params.id;

        await prisma.userAnnouncementState.upsert({
            where: {
                userId_announcementId: { userId, announcementId }
            },
            update: { dismissed: true },
            create: {
                userId,
                announcementId,
                dismissed: true,
                seen: true
            }
        });

        res.json({ success: true });
    } catch (err) {
        console.error('Dismiss announcement error:', err);
        res.status(500).json({ error: 'Failed to dismiss announcement' });
    }
});

module.exports = router;
