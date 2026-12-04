const express = require('express');
const router = express.Router();
const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');
const prisma = require('../prismaClient');
const { verifyToken, requireRole } = require('../middleware/auth');
const { safeErrorMessage } = require('../utils/safeError');

const ALLOWED_PRIORITIES = new Set(['low', 'medium', 'high']);
const MAX_SUBJECT_LENGTH = 150;
const MAX_DESCRIPTION_LENGTH = 4000;
const MAX_REPLY_LENGTH = 4000;

const ticketCreateLimiter = createRedisLimiter({
    prefix: 'rl:ticket:create:',
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => (req.user?.id ? `ticket:user:${req.user.id}` : ipKeyGenerator(req.ip || '')),
    message: { error: 'Too many support tickets submitted recently. Please wait before submitting another.' }
});

// GET /api/tickets (Admin)
router.get('/', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const skip = (page - 1) * limit;

        const tickets = await prisma.supportTicket.findMany({
            orderBy: { createdAt: 'desc' },
            skip,
            take: limit
        });
        const userIds = [...new Set(tickets.map((t) => t.userId).filter(Boolean))];
        const users = userIds.length > 0
            ? await prisma.user.findMany({
                where: { id: { in: userIds } },
                select: { id: true, name: true, email: true }
            })
            : [];
        const userMap = new Map(users.map((u) => [u.id, u]));
        const ticketsWithUsers = tickets.map((t) => {
            const user = userMap.get(t.userId);
            return { ...t, user: user ? user.name || user.email : 'Unknown' };
        });
        res.json(ticketsWithUsers);
    } catch (error) {
        console.error('Tickets list error:', error);
        res.status(500).json({ error: safeErrorMessage(error, 'Failed to fetch support tickets.') });
    }
});

// GET /api/tickets/my (User)
router.get('/my', verifyToken, async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
        const tickets = await prisma.supportTicket.findMany({
            where: { userId: req.user.id },
            orderBy: { createdAt: 'desc' },
            take: limit
        });
        res.json(tickets);
    } catch (error) {
        console.error('User tickets fetch error:', error);
        res.status(500).json({ error: safeErrorMessage(error, 'Failed to fetch your support tickets.') });
    }
});

// POST /api/tickets
router.post('/', verifyToken, ticketCreateLimiter, async (req, res) => {
    try {
        const { subject, description, priority } = req.body || {};

        if (typeof subject !== 'string' || !subject.trim()) {
            return res.status(400).json({ error: 'Ticket subject is required.' });
        }
        const cleanSubject = subject.trim();
        if (cleanSubject.length > MAX_SUBJECT_LENGTH) {
            return res.status(400).json({ error: `Ticket subject must be at most ${MAX_SUBJECT_LENGTH} characters.` });
        }

        if (typeof description !== 'string' || !description.trim()) {
            return res.status(400).json({ error: 'Ticket description is required.' });
        }
        const cleanDescription = description.trim();
        if (cleanDescription.length > MAX_DESCRIPTION_LENGTH) {
            return res.status(400).json({ error: `Ticket description must be at most ${MAX_DESCRIPTION_LENGTH} characters.` });
        }

        let cleanPriority = 'medium';
        if (priority !== undefined && priority !== null && String(priority).trim() !== '') {
            const normPriority = String(priority).trim().toLowerCase();
            if (!ALLOWED_PRIORITIES.has(normPriority)) {
                return res.status(400).json({ error: 'Invalid ticket priority. Allowed values: low, medium, high.' });
            }
            cleanPriority = normPriority;
        }

        const ticket = await prisma.supportTicket.create({
            data: {
                userId: req.user.id,
                subject: cleanSubject,
                description: cleanDescription,
                priority: cleanPriority
            }
        });

        const io = req.app.get('io');
        if (io) {
            io.to('admin-room').emit('admin_notification', { type: 'new_ticket', ticket });
        }

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'TICKET_CREATED',
                entityId: req.user.id,
                details: JSON.stringify({ ticketId: ticket.id, subject: cleanSubject }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.status(201).json(ticket);
    } catch (error) {
        console.error('Create ticket error:', error);
        res.status(500).json({ error: safeErrorMessage(error, 'Failed to create support ticket.') });
    }
});

// POST /api/tickets/:id/reply (Admin)
router.post('/:id/reply', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const { adminReply } = req.body || {};
        if (typeof adminReply !== 'string' || !adminReply.trim()) {
            return res.status(400).json({ error: 'Admin reply text is required.' });
        }
        const cleanReply = adminReply.trim();
        if (cleanReply.length > MAX_REPLY_LENGTH) {
            return res.status(400).json({ error: `Admin reply must be at most ${MAX_REPLY_LENGTH} characters.` });
        }

        const ticket = await prisma.supportTicket.update({
            where: { id: req.params.id },
            data: {
                adminReply: cleanReply,
                status: 'responded'
            }
        });

        const io = req.app.get('io');
        if (io) {
            io.to(String(ticket.userId)).to(`user-room-${ticket.userId}`).emit(`user-${ticket.userId}-notification`, { type: 'ticket_reply', ticket });
        }

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'TICKET_REPLIED',
                entityId: ticket.userId,
                details: JSON.stringify({ ticketId: ticket.id }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json(ticket);
    } catch (error) {
        console.error('Reply ticket error:', error);
        res.status(500).json({ error: safeErrorMessage(error, 'Failed to reply to support ticket.') });
    }
});

// POST /api/tickets/:id/close
router.post('/:id/close', verifyToken, async (req, res) => {
    try {
        const ticket = await prisma.supportTicket.findUnique({ where: { id: req.params.id } });
        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

        if (ticket.userId !== req.user.id && req.user.role !== 'MASTER_ADMIN' && req.user.role !== 'ADMIN') {
            return res.status(403).json({ error: 'Unauthorized' });
        }

        const updated = await prisma.supportTicket.update({
            where: { id: req.params.id },
            data: {
                status: 'closed',
                resolvedAt: new Date()
            }
        });

        const io = req.app.get('io');
        if (io) {
            io.to(String(ticket.userId)).to(`user-room-${ticket.userId}`).emit(`user-${ticket.userId}-notification`, { type: 'ticket_closed', ticket: updated });
            io.to('admin-room').emit('admin_notification', { type: 'ticket_closed', ticket: updated });
        }

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'TICKET_CLOSED',
                entityId: ticket.userId,
                details: JSON.stringify({ ticketId: ticket.id }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json(updated);
    } catch (error) {
        console.error('Close ticket error:', error);
        res.status(500).json({ error: safeErrorMessage(error, 'Failed to close support ticket.') });
    }
});

module.exports = router;
