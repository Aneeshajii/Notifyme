const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');

const { verifyToken, requireRole } = require('../middleware/auth');

const verifyMasterAdmin = [verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'admin')];

function validateApprovedActionUrl(rawUrl) {
    if (rawUrl === undefined || rawUrl === null || String(rawUrl).trim() === '') return { valid: true, value: null };
    const trimmed = String(rawUrl).trim();
    // Allow internal app-relative paths
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return { valid: true, value: trimmed };
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:') return { valid: false, error: 'Announcement actionUrl must use HTTPS.' };
        const host = parsed.hostname.toLowerCase();
        const isApproved =
            host === 'getnotifye.com' ||
            host.endsWith('.getnotifye.com') ||
            host === 'notifymehh.vercel.app' ||
            host === 'getnotifye-web-portal.vercel.app' ||
            host === 'getnotifye-scanner.vercel.app' ||
            host === 'getnotifye-admin.vercel.app' ||
            host === 'play.google.com' ||
            host === 'apps.apple.com';
        if (!isApproved) {
            return { valid: false, error: 'Announcement actionUrl host is not in the approved HTTPS domain list.' };
        }
        return { valid: true, value: parsed.toString() };
    } catch {
        return { valid: false, error: 'Invalid announcement actionUrl format.' };
    }
}

// === ADMIN ROUTES ===

// Create Announcement
router.post('/admin', verifyMasterAdmin, async (req, res) => {
    const {
        title, description, imageUrl, actionButtonText, actionUrl,
        deliveryTypes, targetAudience, selectedUsers, publishAt, expiresAt
    } = req.body;

    const urlCheck = validateApprovedActionUrl(actionUrl);
    if (!urlCheck.valid) {
        return res.status(400).json({ error: urlCheck.error });
    }

    try {
        const announcement = await prisma.announcement.create({
            data: {
                title,
                description,
                imageUrl,
                actionButtonText,
                actionUrl: urlCheck.value,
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

        const io = req.app.get('io');
        if (io) {
            io.emit('announcement-published', announcement);
            io.emit('announcement-updated');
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
        const existing = await prisma.announcement.findUnique({ where: { id } });
        if (!existing) return res.status(404).json({ error: 'Announcement not found' });

        const updateData = {};
        if (title !== undefined) updateData.title = title;
        if (description !== undefined) updateData.description = description;
        if (imageUrl !== undefined) updateData.imageUrl = imageUrl;
        if (actionButtonText !== undefined) updateData.actionButtonText = actionButtonText;
        if (actionUrl !== undefined) updateData.actionUrl = actionUrl;
        if (deliveryTypes !== undefined) updateData.deliveryTypes = JSON.stringify(deliveryTypes || []);
        if (targetAudience !== undefined) updateData.targetAudience = targetAudience;
        if (selectedUsers !== undefined) updateData.selectedUsers = selectedUsers ? JSON.stringify(selectedUsers) : null;
        if (publishAt !== undefined) updateData.publishAt = publishAt ? new Date(publishAt) : new Date();
        if (expiresAt !== undefined) updateData.expiresAt = expiresAt ? new Date(expiresAt) : null;
        if (status !== undefined) updateData.status = status;

        const announcement = await prisma.announcement.update({
            where: { id },
            data: updateData
        });

        const io = req.app.get('io');
        if (io) {
            io.emit('announcement-updated', announcement);
        }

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

        const io = req.app.get('io');
        if (io) {
            io.emit('announcement-deleted', { id: req.params.id });
            io.emit('announcement-updated');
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
            where: { status: 'ACTIVE' },
            orderBy: { createdAt: 'desc' }
        });

        const isUserPremium = Boolean(user.isPremium && (!user.premiumExpiresAt || new Date(user.premiumExpiresAt) >= new Date()));

        // Filter by audience
        let validAnnouncements = [];
        for (let ann of activeAnnouncements) {
            let include = false;
            if (ann.targetAudience === 'ALL') {
                include = true;
            } else if (ann.targetAudience === 'BASIC' && !isUserPremium) {
                include = true;
            } else if (ann.targetAudience === 'PREMIUM' && isUserPremium) {
                include = true;
            } else if (ann.targetAudience === 'SPECIFIC' && ann.selectedUsers) {
                try {
                    const users = JSON.parse(ann.selectedUsers);
                    if (Array.isArray(users) && (users.includes(user.id) || users.includes(user.email))) {
                        include = true;
                    }
                } catch {
                    include = false;
                }
            }

            if (include) {
                // Fetch user interaction state
                const state = await prisma.userAnnouncementState.findUnique({
                    where: {
                        userId_announcementId: {
                            userId: user.id,
                            announcementId: ann.id
                        }
                    }
                });

                // Show announcement properly until admin pauses or deletes it
                let parsedDelivery = [];
                try {
                    parsedDelivery = JSON.parse(ann.deliveryTypes || '[]');
                } catch {
                    parsedDelivery = ['IN_APP'];
                }

                validAnnouncements.push({
                    ...ann,
                    deliveryTypes: parsedDelivery,
                    dismissed: state?.dismissed || false,
                    seen: state?.seen || false
                });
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
