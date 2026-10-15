const express = require('express');
const router = express.Router();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { verifyToken } = require('../middleware/auth');

// POST /api/calls/log
router.post('/log', async (req, res) => {
    try {
        const { tagId, status, duration, callerId } = req.body;
        // tagId is likely the 6-char public ID, find the real ID
        let tag = await prisma.tag.findUnique({ where: { tagId: tagId } });
        if (!tag) {
            tag = await prisma.tag.findUnique({ where: { id: tagId } });
        }
        if (!tag) return res.status(404).json({ message: 'Tag not found' });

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
        
        const io = req.app.get('io');
        if (io) {
            io.emit(`conversation-${conv.id}`, msg);
            io.emit(`user-${tag.ownerId}-new-message`, msg);
            io.emit(`scanner-${finalCallerId}-new-message`, msg);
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

module.exports = router;
