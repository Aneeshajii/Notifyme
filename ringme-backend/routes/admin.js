const express = require('express');
const router = express.Router();
const prisma = require('../prismaClient');
const { verifyToken, requireRole, invalidateUserAuthCache } = require('../middleware/auth');
const { isPhysicalStickerPlan, ensurePhysicalStickerOrder } = require('../utils/physicalStickerHelper');
const { redactSensitiveText, sanitizeControlChars } = require('../utils/logSanitizer');
const { recordAuditEvent, getMonitoringStats } = require('../services/securityAuditService');
const { notifyMasterAdminSecurityAlert } = require('../utils/masterAdminNotifier');

// Existing portal admin routes keep ADMIN + MASTER_ADMIN compatibility
const verifyMasterAdmin = [verifyToken, requireRole('MASTER_ADMIN', 'ADMIN')];
// Security alerts, incident management & user security audits are STRICTLY MASTER_ADMIN only
const verifyStrictMasterAdmin = [verifyToken, requireRole('MASTER_ADMIN')];

const ALLOWED_ALERT_STATUSES = new Set(['new', 'investigating', 'resolved', 'dismissed', 'escalated']);
const ALLOWED_RISK_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const ALLOWED_SECURITY_ACTIONS = new Set(['restrict', 'revoke_sessions', 'disable_ai', 'enable_ai', 'restore_access']);
const SENSITIVE_SECURITY_ACTIONS = new Set(['restrict', 'revoke_sessions', 'disable_ai', 'restore_access']);

function parseAlertNotes(rawNotes) {
    if (!rawNotes) return [];
    try {
        const parsed = typeof rawNotes === 'string' ? JSON.parse(rawNotes) : rawNotes;
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

// GET /api/admin/security-alerts/summary (MASTER_ADMIN only)
router.get('/security-alerts/summary', verifyStrictMasterAdmin, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 14, 1), 90);
        const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

        const [byLevel, byStatus, byCategory, recentWindowAlerts, flaggedUsersRaw, recentAiAlerts] = await Promise.all([
            prisma.securityAlert.groupBy({ by: ['riskLevel'], _count: { id: true } }),
            prisma.securityAlert.groupBy({ by: ['status'], _count: { id: true } }),
            prisma.securityAlert.groupBy({
                by: ['threatCategory'],
                _count: { id: true },
                orderBy: { _count: { id: 'desc' } },
                take: 8
            }),
            prisma.securityAlert.findMany({
                where: { createdAt: { gte: sinceDate } },
                select: { createdAt: true, riskLevel: true, status: true },
                orderBy: { createdAt: 'asc' },
                take: 2000
            }),
            prisma.securityAlert.groupBy({
                by: ['userId'],
                where: { userId: { not: null } },
                _count: { id: true },
                _max: { riskScore: true, createdAt: true },
                orderBy: { _count: { id: 'desc' } },
                take: 8
            }),
            prisma.securityAlert.findMany({
                where: { threatCategory: 'AI_SECURITY' },
                orderBy: { createdAt: 'desc' },
                take: 10,
                select: {
                    id: true,
                    userId: true,
                    riskLevel: true,
                    riskScore: true,
                    reason: true,
                    explanation: true,
                    status: true,
                    occurrenceCount: true,
                    createdAt: true,
                    user: { select: { id: true, name: true, email: true } }
                }
            })
        ]);

        const levelCounts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
        for (const r of byLevel) {
            if (r.riskLevel in levelCounts) levelCounts[r.riskLevel] = r._count.id;
        }

        let unresolvedCount = 0;
        let resolvedCount = 0;
        for (const s of byStatus) {
            if (s.status === 'resolved' || s.status === 'dismissed') resolvedCount += s._count.id;
            else unresolvedCount += s._count.id;
        }

        // Build daily trend series
        const trendMap = new Map();
        for (let i = days - 1; i >= 0; i -= 1) {
            const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
            trendMap.set(d, { date: d, CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, total: 0 });
        }
        for (const a of recentWindowAlerts) {
            const d = new Date(a.createdAt).toISOString().slice(0, 10);
            const bucket = trendMap.get(d);
            if (bucket) {
                if (a.riskLevel in bucket) bucket[a.riskLevel] += 1;
                bucket.total += 1;
            }
        }

        const flaggedUserIds = flaggedUsersRaw.map((f) => f.userId).filter(Boolean);
        const flaggedUsersInfo = flaggedUserIds.length
            ? await prisma.user.findMany({
                where: { id: { in: flaggedUserIds } },
                select: { id: true, name: true, email: true, role: true, isBlocked: true, aiDisabled: true, restrictedUntil: true }
            })
            : [];
        const userMap = new Map(flaggedUsersInfo.map((u) => [u.id, u]));

        const topFlaggedAccounts = flaggedUsersRaw.map((f) => ({
            userId: f.userId,
            alertCount: f._count.id,
            maxRiskScore: f._max.riskScore || 0,
            lastAlertAt: f._max.createdAt,
            user: userMap.get(f.userId) || null
        }));

        res.json({
            counts: {
                ...levelCounts,
                unresolved: unresolvedCount,
                resolved: resolvedCount,
                total: unresolvedCount + resolvedCount
            },
            trends: Array.from(trendMap.values()),
            topCategories: byCategory.map((c) => ({
                category: c.threatCategory || 'UNCATEGORIZED',
                count: c._count.id
            })),
            topFlaggedAccounts,
            recentAiActivity: recentAiAlerts,
            monitoringHealth: getMonitoringStats()
        });
    } catch (error) {
        console.error('Error computing security alert summary:', error);
        res.status(500).json({ error: 'Failed to load security summary' });
    }
});

// GET /api/admin/security-alerts (MASTER_ADMIN only, paginated + filtered)
router.get('/security-alerts', verifyStrictMasterAdmin, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
        const skip = (page - 1) * limit;

        const where = {};
        const riskLevel = sanitizeControlChars(req.query.riskLevel || '').toUpperCase();
        if (ALLOWED_RISK_LEVELS.has(riskLevel)) {
            where.riskLevel = riskLevel;
        }

        const threatCategory = sanitizeControlChars(req.query.threatCategory || '').toUpperCase();
        if (threatCategory && threatCategory !== 'ALL') {
            where.threatCategory = threatCategory;
        }

        const statusFilter = sanitizeControlChars(req.query.status || '').toLowerCase();
        if (statusFilter === 'unresolved' || statusFilter === 'open') {
            where.status = { in: ['new', 'investigating', 'escalated'] };
        } else if (statusFilter === 'resolved_all') {
            where.status = { in: ['resolved', 'dismissed'] };
        } else if (ALLOWED_ALERT_STATUSES.has(statusFilter)) {
            where.status = statusFilter;
        }

        const userIdFilter = sanitizeControlChars(req.query.userId || '');
        if (userIdFilter) {
            where.userId = userIdFilter;
        }

        if (req.query.startDate || req.query.endDate) {
            where.createdAt = {};
            if (req.query.startDate) {
                const start = new Date(req.query.startDate);
                if (!Number.isNaN(start.getTime())) where.createdAt.gte = start;
            }
            if (req.query.endDate) {
                const end = new Date(req.query.endDate);
                if (!Number.isNaN(end.getTime())) where.createdAt.lte = end;
            }
            if (Object.keys(where.createdAt).length === 0) delete where.createdAt;
        }

        const search = sanitizeControlChars(req.query.search || '').slice(0, 100);
        if (search) {
            where.OR = [
                { reason: { contains: search, mode: 'insensitive' } },
                { explanation: { contains: search, mode: 'insensitive' } },
                { affectedEndpoint: { contains: search, mode: 'insensitive' } },
                { userId: { contains: search, mode: 'insensitive' } }
            ];
        }

        const [alerts, total, openCount] = await Promise.all([
            prisma.securityAlert.findMany({
                where,
                include: {
                    user: {
                        select: {
                            id: true,
                            name: true,
                            lastName: true,
                            email: true,
                            role: true,
                            isBlocked: true,
                            aiDisabled: true,
                            restrictedUntil: true
                        }
                    }
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit
            }),
            prisma.securityAlert.count({ where }),
            prisma.securityAlert.count({ where: { status: { in: ['new', 'investigating', 'escalated'] } } })
        ]);

        const enrichedAlerts = alerts.map((a) => ({
            ...a,
            notesList: parseAlertNotes(a.notes)
        }));

        res.json({
            alerts: enrichedAlerts,
            openCount,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (error) {
        console.error('Error fetching alerts:', error);
        res.status(500).json({ error: 'Failed to fetch security alerts' });
    }
});

// PUT /api/admin/security-alerts/:id/status (MASTER_ADMIN only)
router.put('/security-alerts/:id/status', verifyStrictMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const nextStatus = sanitizeControlChars(req.body?.status || '').toLowerCase();
        const noteText = req.body?.note ? redactSensitiveText(req.body.note, { maxLength: 500 }) : '';

        if (!ALLOWED_ALERT_STATUSES.has(nextStatus)) {
            return res.status(400).json({ error: 'Invalid status. Allowed: new, investigating, resolved, dismissed, escalated.' });
        }

        const existing = await prisma.securityAlert.findUnique({ where: { id } });
        if (!existing) {
            return res.status(404).json({ error: 'Security alert not found' });
        }

        const notesList = parseAlertNotes(existing.notes);
        if (noteText) {
            notesList.push({
                id: `${Date.now()}`,
                by: req.user.id,
                byEmail: req.user.email || 'master_admin',
                note: noteText,
                statusChangedTo: nextStatus,
                createdAt: new Date().toISOString()
            });
        }

        const isClosing = nextStatus === 'resolved' || nextStatus === 'dismissed';
        const updated = await prisma.securityAlert.update({
            where: { id },
            data: {
                status: nextStatus,
                notes: JSON.stringify(notesList),
                resolvedBy: isClosing ? req.user.id : null,
                resolvedAt: isClosing ? new Date() : null
            },
            include: {
                user: {
                    select: { id: true, name: true, lastName: true, email: true, role: true, isBlocked: true, aiDisabled: true, restrictedUntil: true }
                }
            }
        });

        await recordAuditEvent({
            actorId: req.user.id,
            userId: existing.userId || null,
            action: 'SECURITY_ALERT_STATUS_UPDATED',
            eventType: 'ADMIN_SECURITY_ACTION',
            actionDescription: `Master Admin updated alert ${id} status from ${existing.status} to ${nextStatus}`,
            entityId: id,
            details: { previousStatus: existing.status, newStatus: nextStatus, hasNote: Boolean(noteText) },
            status: 'SUCCESS',
            riskLevel: 'LOW',
            riskScore: 0,
            alertId: id,
            req
        });

        await notifyMasterAdminSecurityAlert({
            io: req.app?.get('io'),
            alert: updated,
            isEscalatedOrNew: false,
            userSummary: updated.user
        });

        res.json({ ...updated, notesList });
    } catch (error) {
        console.error('Error updating alert status:', error);
        res.status(500).json({ error: 'Failed to update status' });
    }
});

// GET /api/admin/security-alerts/:id (MASTER_ADMIN only)
router.get('/security-alerts/:id', verifyStrictMasterAdmin, async (req, res) => {
    try {
        const alert = await prisma.securityAlert.findUnique({
            where: { id: req.params.id },
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        lastName: true,
                        email: true,
                        role: true,
                        isBlocked: true,
                        aiDisabled: true,
                        aiDisabledReason: true,
                        restrictedUntil: true,
                        restrictionReason: true
                    }
                }
            }
        });
        if (!alert) return res.status(404).json({ error: 'Security alert not found' });

        const relatedAudits = await prisma.auditLog.findMany({
            where: {
                OR: [
                    { alertId: alert.id },
                    ...(alert.auditLogId ? [{ id: alert.auditLogId }] : []),
                    ...(alert.userId ? [{ userId: alert.userId, eventType: alert.threatCategory || undefined }] : [])
                ]
            },
            orderBy: { createdAt: 'desc' },
            take: 25
        });

        res.json({
            alert: { ...alert, notesList: parseAlertNotes(alert.notes) },
            relatedAudits
        });
    } catch (error) {
        console.error('Error loading security alert detail:', error);
        res.status(500).json({ error: 'Failed to load alert details' });
    }
});

// POST /api/admin/security-alerts/:id/notes (MASTER_ADMIN only)
router.post('/security-alerts/:id/notes', verifyStrictMasterAdmin, async (req, res) => {
    try {
        const noteText = redactSensitiveText(req.body?.note || '', { maxLength: 500 });
        if (!noteText) {
            return res.status(400).json({ error: 'Investigation note is required.' });
        }

        const existing = await prisma.securityAlert.findUnique({ where: { id: req.params.id } });
        if (!existing) return res.status(404).json({ error: 'Security alert not found' });

        const notesList = parseAlertNotes(existing.notes);
        const entry = {
            id: `${Date.now()}`,
            by: req.user.id,
            byEmail: req.user.email || 'master_admin',
            note: noteText,
            createdAt: new Date().toISOString()
        };
        notesList.push(entry);

        const updated = await prisma.securityAlert.update({
            where: { id: existing.id },
            data: { notes: JSON.stringify(notesList) }
        });

        await recordAuditEvent({
            actorId: req.user.id,
            userId: existing.userId || null,
            action: 'SECURITY_ALERT_NOTE_ADDED',
            eventType: 'ADMIN_SECURITY_ACTION',
            actionDescription: `Master Admin added investigation note on alert ${existing.id}`,
            entityId: existing.id,
            details: { noteLength: noteText.length },
            alertId: existing.id,
            req
        });

        res.json({ ...updated, notesList });
    } catch (error) {
        console.error('Error adding alert note:', error);
        res.status(500).json({ error: 'Failed to add investigation note' });
    }
});

// GET /api/admin/users/:userId/security-audit (MASTER_ADMIN only, paginated)
router.get('/users/:userId/security-audit', verifyStrictMasterAdmin, async (req, res) => {
    try {
        const { userId } = req.params;
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
        const skip = (page - 1) * limit;

        const baseUserFilter = {
            OR: [{ userId }, { entityId: userId }, { adminId: userId }]
        };
        const andClauses = [baseUserFilter];

        const riskFilter = sanitizeControlChars(req.query.riskLevel || '').toUpperCase();
        if (ALLOWED_RISK_LEVELS.has(riskFilter)) {
            andClauses.push({ riskLevel: riskFilter });
        }

        const statusFilter = sanitizeControlChars(req.query.status || '').toUpperCase();
        if (['SUCCESS', 'FAILURE', 'BLOCKED'].includes(statusFilter)) {
            andClauses.push({ status: statusFilter });
        }

        const categoryFilter = sanitizeControlChars(req.query.category || '');
        if (categoryFilter && categoryFilter !== 'ALL') {
            if (categoryFilter === 'AI_SECURITY') {
                andClauses.push({ eventType: { in: ['AI_SECURITY', 'AI_CHAT'] } });
            } else if (categoryFilter === 'AUTH') {
                andClauses.push({
                    OR: [
                        { eventType: { in: ['AUTH_LOGIN', 'AUTH_FAILED', 'AUTH_ATTACK'] } },
                        { action: { contains: 'LOGIN', mode: 'insensitive' } },
                        { action: { contains: 'PASSWORD', mode: 'insensitive' } },
                        { action: { contains: 'MFA', mode: 'insensitive' } }
                    ]
                });
            } else if (categoryFilter === 'ADMIN') {
                andClauses.push({ eventType: { in: ['ADMIN_ACTION', 'ADMIN_SECURITY_ACTION'] } });
            } else {
                andClauses.push({ eventType: categoryFilter });
            }
        }

        const search = sanitizeControlChars(req.query.search || '').slice(0, 100);
        if (search) {
            andClauses.push({
                OR: [
                    { action: { contains: search, mode: 'insensitive' } },
                    { actionDescription: { contains: search, mode: 'insensitive' } },
                    { detectionReason: { contains: search, mode: 'insensitive' } },
                    { details: { contains: search, mode: 'insensitive' } },
                    { requestId: { contains: search, mode: 'insensitive' } }
                ]
            });
        }

        const where = andClauses.length === 1 ? baseUserFilter : { AND: andClauses };

        const [userInfo, logs, total, userAlerts] = await Promise.all([
            prisma.user.findUnique({
                where: { id: userId },
                select: {
                    id: true,
                    name: true,
                    lastName: true,
                    email: true,
                    role: true,
                    isBlocked: true,
                    aiDisabled: true,
                    aiDisabledReason: true,
                    aiDisabledAt: true,
                    restrictedUntil: true,
                    restrictionReason: true
                }
            }),
            prisma.auditLog.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit
            }),
            prisma.auditLog.count({ where }),
            prisma.securityAlert.findMany({
                where: { userId },
                orderBy: { createdAt: 'desc' },
                take: 20
            })
        ]);

        if (!userInfo) return res.status(404).json({ error: 'User not found' });

        const openAlerts = userAlerts.filter((a) => ['new', 'investigating', 'escalated'].includes(a.status));
        const severityOrder = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
        let highestSeverity = null;
        for (const a of openAlerts) {
            if (!highestSeverity || (severityOrder[a.riskLevel] || 0) > (severityOrder[highestSeverity] || 0)) {
                highestSeverity = a.riskLevel;
            }
        }

        res.json({
            user: userInfo,
            securitySummary: {
                openAlertsCount: openAlerts.length,
                totalAlertsCount: userAlerts.length,
                highestOpenSeverity: highestSeverity
            },
            alerts: userAlerts.map((a) => ({ ...a, notesList: parseAlertNotes(a.notes) })),
            logs,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (error) {
        console.error('Error loading user security audit:', error);
        res.status(500).json({ error: 'Failed to load user security audit history' });
    }
});

// POST /api/admin/users/:userId/security-action (MASTER_ADMIN only, audited incident response actions)
router.post('/users/:userId/security-action', verifyStrictMasterAdmin, async (req, res) => {
    try {
        const { userId } = req.params;
        const action = sanitizeControlChars(req.body?.action || '').toLowerCase();
        const reason = redactSensitiveText(req.body?.reason || '', { maxLength: 300 });
        const confirmAction = Boolean(req.body?.confirmAction);
        const durationHours = Math.min(Math.max(parseInt(req.body?.durationHours, 10) || 24, 1), 720);

        if (!ALLOWED_SECURITY_ACTIONS.has(action)) {
            return res.status(400).json({ error: 'Unsupported security action.' });
        }

        if (SENSITIVE_SECURITY_ACTIONS.has(action) && !confirmAction) {
            return res.status(400).json({ error: 'Confirmation (confirmAction: true) is required for this security action.' });
        }

        const targetUser = await prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, role: true, isBlocked: true, aiDisabled: true, restrictedUntil: true }
        });
        if (!targetUser) return res.status(404).json({ error: 'User not found' });

        if (targetUser.role === 'MASTER_ADMIN' && action !== 'revoke_sessions') {
            return res.status(400).json({ error: 'Cannot restrict or disable Master Admin accounts.' });
        }

        let updateData = {};
        let actionLabel = '';
        let auditAction = '';

        if (action === 'restrict') {
            const until = new Date(Date.now() + durationHours * 60 * 60 * 1000);
            updateData = {
                restrictedUntil: until,
                restrictionReason: reason || `Temporarily restricted for ${durationHours}h pending security investigation`,
                tokenVersion: { increment: 1 }
            };
            actionLabel = `Temporarily restricted account until ${until.toISOString()}`;
            auditAction = 'ADMIN_RESTRICT_USER';
        } else if (action === 'revoke_sessions') {
            updateData = { tokenVersion: { increment: 1 } };
            await prisma.session.deleteMany({ where: { userId } }).catch(() => {});
            actionLabel = 'Revoked all active user sessions';
            auditAction = 'ADMIN_REVOKE_USER_SESSIONS';
        } else if (action === 'disable_ai') {
            updateData = {
                aiDisabled: true,
                aiDisabledReason: reason || 'Disabled by Master Admin following security review',
                aiDisabledAt: new Date()
            };
            actionLabel = 'Disabled AI Assistant access for user';
            auditAction = 'ADMIN_DISABLE_USER_AI';
        } else if (action === 'enable_ai') {
            updateData = {
                aiDisabled: false,
                aiDisabledReason: null,
                aiDisabledAt: null
            };
            actionLabel = 'Re-enabled AI Assistant access for user';
            auditAction = 'ADMIN_ENABLE_USER_AI';
        } else if (action === 'restore_access') {
            updateData = {
                isBlocked: false,
                restrictedUntil: null,
                restrictionReason: null,
                aiDisabled: false,
                aiDisabledReason: null,
                aiDisabledAt: null
            };
            actionLabel = 'Restored full account and AI access';
            auditAction = 'ADMIN_RESTORE_USER_ACCESS';
        }

        const updatedUser = await prisma.user.update({
            where: { id: userId },
            data: updateData,
            select: {
                id: true,
                isBlocked: true,
                aiDisabled: true,
                aiDisabledReason: true,
                restrictedUntil: true,
                restrictionReason: true
            }
        });

        await invalidateUserAuthCache(userId);
        if (action === 'restrict') {
            await prisma.session.deleteMany({ where: { userId } }).catch(() => {});
        }

        const io = req.app?.get('io');
        if (io) io.to(`user-room-${userId}`).emit('account-updated');

        await recordAuditEvent({
            actorId: req.user.id,
            userId,
            action: auditAction,
            eventType: 'ADMIN_SECURITY_ACTION',
            actionDescription: actionLabel,
            entityId: userId,
            details: { reason: reason || null, durationHours: action === 'restrict' ? durationHours : undefined },
            status: 'SUCCESS',
            riskLevel: 'MEDIUM',
            riskScore: 30,
            req
        });

        res.json({
            message: actionLabel,
            user: updatedUser
        });
    } catch (error) {
        console.error('Error executing security action:', error);
        res.status(500).json({ error: 'Failed to execute security action' });
    }
});

// GET /api/admin/revenue
router.get('/revenue', verifyMasterAdmin, async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const skip = (page - 1) * limit;

        const [agg, completedPayments] = await Promise.all([
            prisma.payment.aggregate({
                where: { status: 'completed' },
                _sum: { amount: true },
                _count: { id: true }
            }),
            prisma.payment.findMany({
                where: { status: 'completed' },
                include: {
                    user: {
                        select: { id: true, name: true, lastName: true, email: true }
                    }
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit
            })
        ]);

        const totalRevenue = Number(agg._sum?.amount || 0);
        const totalCount = Number(agg._count?.id || 0);

        res.json({
            totalRevenue,
            totalCount,
            currency: 'INR',
            payments: completedPayments
        });
    } catch (error) {
        console.error('Error fetching admin revenue:', error);
        res.status(500).json({ error: 'Failed to calculate revenue' });
    }
});

// ========================================================
// PHYSICAL QR STICKER ORDERS (MASTER ADMIN)
// ========================================================

// Helper to auto-resolve official tracking URLs for standard Indian couriers
function resolveTrackingUrl(courier, trackingNum, customUrl) {
    if (customUrl && typeof customUrl === 'string' && customUrl.trim()) {
        return customUrl.trim();
    }
    if (!trackingNum) return '';
    const num = String(trackingNum).trim();
    const c = (courier || '').toLowerCase();
    if (c.includes('india post') || c.includes('speed post')) {
        return `https://www.indiapost.gov.in/_layouts/15/dptcpc.sharepoint/dynamictracking.aspx`;
    }
    if (c.includes('dtdc')) {
        return `https://www.dtdc.in/tracking/shipment-tracking.asp?trackingNo=${encodeURIComponent(num)}`;
    }
    if (c.includes('blue dart')) {
        return `https://www.bluedart.com/tracking?trackNumber=${encodeURIComponent(num)}`;
    }
    if (c.includes('delhivery')) {
        return `https://www.delhivery.com/track/package/${encodeURIComponent(num)}`;
    }
    if (c.includes('shadowfax')) {
        return `https://tracker.shadowfax.in/#/track?awb=${encodeURIComponent(num)}`;
    }
    return '';
}

// GET /api/admin/physical-sticker-orders
router.get('/physical-sticker-orders', verifyMasterAdmin, async (req, res) => {
    try {
        const { status, search, deliveryStatus } = req.query;

        // 1. Fetch all existing physical sticker orders with relations
        let orders = await prisma.physicalStickerOrder.findMany({
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        lastName: true,
                        email: true,
                        phone: true,
                        isPremium: true,
                        tags: { select: { tagId: true, name: true } }
                    }
                },
                subscriptionPlan: true,
                payment: true
            },
            orderBy: { createdAt: 'desc' }
        });

        // 2. Cross-reference users who purchased an active physical sticker subscription
        const physicalUsers = await prisma.user.findMany({
            where: {
                isPremium: true,
                subscription: {
                    isActive: true
                }
            },
            include: {
                subscription: true,
                tags: { select: { tagId: true, name: true } },
                payments: {
                    where: { status: 'completed' },
                    orderBy: { createdAt: 'desc' },
                    take: 1
                }
            }
        });

        const existingUserOrderMap = new Set(orders.map(o => o.userId));

        for (const u of physicalUsers) {
            if (isPhysicalStickerPlan(u.subscription) && !existingUserOrderMap.has(u.id)) {
                const payment = u.payments && u.payments[0];
                try {
                    const ensured = await ensurePhysicalStickerOrder(prisma, {
                        user: u,
                        plan: u.subscription,
                        paymentId: payment ? payment.id : null,
                        source: 'admin_auto_provision'
                    });
                    if (ensured && ensured.order) {
                        const hydratedOrder = await prisma.physicalStickerOrder.findUnique({
                            where: { id: ensured.order.id },
                            include: {
                                user: {
                                    select: {
                                        id: true,
                                        name: true,
                                        lastName: true,
                                        email: true,
                                        phone: true,
                                        isPremium: true,
                                        tags: { select: { tagId: true, name: true } }
                                    }
                                },
                                subscriptionPlan: true,
                                payment: true
                            }
                        });
                        if (hydratedOrder) {
                            orders.unshift(hydratedOrder);
                            existingUserOrderMap.add(u.id);
                        }
                    }
                } catch (e) {
                    console.warn('Auto-provisioning order error:', e.message);
                }
            }
        }

        // 3. Keep existing sticker orders visible unless payment failed/pending
        orders = orders.filter(o => {
            if (o.payment && o.payment.status !== 'completed') return false;
            return true;
        });

        // Compute chronological subscription/renewal count per user BEFORE applying filters
        const orderSeqById = new Map();
        const ordersByUser = new Map();
        for (const o of orders) {
            const uid = o.userId || o.user?.id;
            if (!uid) continue;
            if (!ordersByUser.has(uid)) ordersByUser.set(uid, []);
            ordersByUser.get(uid).push(o);
        }
        for (const [, userOrders] of ordersByUser.entries()) {
            const chronological = [...userOrders].sort(
                (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
            );
            chronological.forEach((ord, idx) => {
                orderSeqById.set(ord.id, idx + 1);
            });
        }

        // 4. Apply status filter if provided
        if (status === 'sent' || status === 'dispatched') {
            orders = orders.filter(o => o.isSent === true || o.status === 'dispatched' || o.status === 'skipped');
        } else if (status === 'pending' || status === 'not_sent') {
            orders = orders.filter(o => o.isSent === false && o.status !== 'dispatched' && o.status !== 'skipped');
        }

        // Apply specific delivery status filter (Address Pending, Order Processing, Ready for Dispatch, Dispatched, In Transit, Out for Delivery, Delivered)
        if (deliveryStatus && deliveryStatus !== 'all') {
            orders = orders.filter(o => {
                const currentDelivStatus = o.deliveryStatus || (o.isSent || o.status === 'dispatched' ? 'Dispatched' : 'Order Processing');
                return currentDelivStatus.toLowerCase() === deliveryStatus.toLowerCase();
            });
        }

        // 5. Apply search query if provided
        if (search && search.trim()) {
            const q = search.trim().toLowerCase();
            orders = orders.filter(o => {
                const userName = (o.fullName || `${o.user?.name || ''} ${o.user?.lastName || ''}`).toLowerCase();
                const userEmail = (o.user?.email || '').toLowerCase();
                const userPhone = (o.phone || o.user?.phone || '').toLowerCase();
                const city = (o.city || '').toLowerCase();
                const pincode = (o.pincode || '').toLowerCase();
                const orderNum = (o.orderNumber || '').toLowerCase();
                const courier = (o.courierCompany || o.courierPartner || '').toLowerCase();
                const tracking = (o.trackingNumber || '').toLowerCase();
                const delivStatus = (o.deliveryStatus || (o.isSent ? 'Dispatched' : 'Order Processing')).toLowerCase();
                return (
                    userName.includes(q) ||
                    userEmail.includes(q) ||
                    userPhone.includes(q) ||
                    city.includes(q) ||
                    pincode.includes(q) ||
                    orderNum.includes(q) ||
                    courier.includes(q) ||
                    tracking.includes(q) ||
                    delivStatus.includes(q)
                );
            });
        }

        // 6. Format according to required schema
        const formatted = orders.map(o => {
            const customerName = o.fullName || `${o.user?.name || ''} ${o.user?.lastName || ''}`.trim() || 'Customer';
            const fullAddress = [
                o.houseFlatBuilding,
                o.streetLocality,
                o.landmark ? `Landmark: ${o.landmark}` : '',
                o.city,
                o.district,
                o.state,
                o.country || 'India'
            ].filter(Boolean).join(', ');

            const courierName = o.courierCompany || o.courierPartner || '';
            const trackingNum = o.trackingNumber || '';
            const trackingUrl = o.trackingUrl || resolveTrackingUrl(courierName, trackingNum);
            const isSkipped = o.status === 'skipped';
            const isSentFlag = Boolean(o.isSent || o.status === 'dispatched' || isSkipped);
            const actualDeliveryStatus = o.deliveryStatus || (isSkipped ? 'No Sticker Needed' : (isSentFlag ? 'Dispatched' : 'Order Processing'));
            const dispDate = o.dispatchDate || o.dispatchedAt || null;
            const subscriptionCount = orderSeqById.get(o.id) || 1;

            return {
                id: o.id,
                orderNumber: o.orderNumber,
                status: o.status || 'pending',
                subscriptionCount,
                isRenewal: subscriptionCount >= 2,
                isSkipped,
                user: {
                    id: o.user?.id || o.userId,
                    name: customerName,
                    email: o.user?.email || 'N/A',
                    phone: o.phone || o.user?.phone || 'N/A'
                },
                subscription: {
                    id: o.subscriptionPlan?.id || o.subscriptionPlanId,
                    name: o.subscriptionPlan?.name || 'GetNotifye - Premium Plan',
                    price: o.subscriptionPlan?.price || 299,
                    billingPeriod: o.subscriptionPlan?.billingPeriod || 'yearly'
                },
                payment: {
                    status: o.payment?.status || 'completed',
                    amount: o.payment?.amount || o.subscriptionPlan?.price || 299,
                    method: o.payment?.method || 'Razorpay',
                    paymentId: o.payment?.razorpayPaymentId || o.paymentId || 'Verified'
                },
                purchaseDate: o.payment?.createdAt || o.createdAt,
                address: {
                    houseFlatBuilding: o.houseFlatBuilding,
                    streetLocality: o.streetLocality,
                    landmark: o.landmark || '',
                    city: o.city,
                    district: o.district,
                    state: o.state,
                    country: o.country || 'India',
                    pincode: o.pincode,
                    fullAddress
                },
                pincode: o.pincode,
                qrSticker: {
                    orderNumber: o.orderNumber,
                    tagId: o.tagId || o.user?.tags?.[0]?.tagId || 'N/A',
                    tagName: o.tagName || o.user?.tags?.[0]?.name || 'Primary Vehicle Tag'
                },
                courierCompany: courierName || 'N/A',
                courierPartner: courierName || 'N/A',
                trackingNumber: trackingNum || 'N/A',
                trackingUrl: trackingUrl || '',
                dispatchDate: dispDate,
                dispatchedAt: o.dispatchedAt || dispDate,
                deliveredAt: o.deliveredAt || null,
                deliveryStatus: actualDeliveryStatus,
                isSent: isSentFlag,
                isUntracked: Boolean(o.isUntracked),
                dispatchedBy: o.dispatchedBy,
                dispatchedByAdminId: o.dispatchedByAdminId,
                notes: o.notes || '',
                createdAt: o.createdAt,
                updatedAt: o.updatedAt
            };
        });

        res.json({
            orders: formatted,
            totalCount: formatted.length,
            pendingCount: formatted.filter(o => !o.isSent).length,
            sentCount: formatted.filter(o => o.isSent).length
        });
    } catch (error) {
        console.error('Error fetching physical sticker orders:', error);
        res.status(500).json({ error: error.message || 'Failed to fetch physical sticker orders' });
    }
});

// POST /api/admin/physical-sticker-orders/:id/dispatch
// Action to mark physical QR sticker as dispatched with courier details
router.post('/physical-sticker-orders/:id/dispatch', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            courierCompany,
            courierPartner,
            trackingNumber,
            trackingUrl,
            dispatchDate,
            isUntracked = false,
            deliveryStatus = 'Dispatched',
            notes
        } = req.body;

        const effectiveCourier = (courierCompany || courierPartner || '').trim();
        const effectiveTracking = (trackingNumber || '').trim();

        // Validate courier info unless manual/untracked delivery was explicitly chosen
        if (!isUntracked) {
            if (!effectiveCourier) {
                return res.status(400).json({ error: 'Courier Company Name is required (or select Manual / Untracked Delivery).' });
            }
            if (!effectiveTracking) {
                return res.status(400).json({ error: 'Courier Tracking / AWB Number is required (or select Manual / Untracked Delivery).' });
            }
        }

        const order = await prisma.physicalStickerOrder.findUnique({
            where: { id },
            include: { user: true }
        });

        if (!order) {
            return res.status(404).json({ error: 'Physical sticker order not found.' });
        }

        const adminName = req.user.name || req.user.email || 'Master Admin';
        const dispatchedAt = new Date();
        const parsedDispatchDate = dispatchDate ? new Date(dispatchDate) : dispatchedAt;
        const resolvedTrackUrl = resolveTrackingUrl(effectiveCourier, effectiveTracking, trackingUrl);

        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: {
                status: 'dispatched',
                deliveryStatus: deliveryStatus || 'Dispatched',
                isSent: true,
                dispatchedAt,
                dispatchDate: parsedDispatchDate,
                dispatchedBy: adminName,
                dispatchedByAdminId: req.user.id,
                courierCompany: effectiveCourier || (isUntracked ? 'Direct / Manual Delivery' : 'Courier'),
                courierPartner: effectiveCourier || (isUntracked ? 'Direct / Manual Delivery' : 'Courier'),
                trackingNumber: effectiveTracking || (isUntracked ? 'MANUAL-DELIVERY' : null),
                trackingUrl: resolvedTrackUrl || null,
                isUntracked: Boolean(isUntracked),
                notes: notes !== undefined ? notes : order.notes
            }
        });

        // 1. Audit Log record
        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_DISPATCHED',
                entityId: id,
                details: JSON.stringify({
                    orderNumber: order.orderNumber,
                    userId: order.userId,
                    adminName,
                    dispatchedAt,
                    courierCompany: effectiveCourier,
                    trackingNumber: effectiveTracking,
                    trackingUrl: resolvedTrackUrl,
                    deliveryStatus: updated.deliveryStatus
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        // 2. In-app System Notification for Customer
        if (order.userId) {
            const trackInfo = effectiveTracking && !isUntracked
                ? ` via ${effectiveCourier} (Tracking #${effectiveTracking}).`
                : '.';
            await prisma.notification.create({
                data: {
                    userId: order.userId,
                    title: '📦 Physical QR Sticker Dispatched!',
                    message: `Great news! Your physical GetNotifye vehicle sticker (Order #${order.orderNumber}) has been dispatched${trackInfo} You can track the shipment in your account.`,
                    type: 'subscription'
                }
            }).catch(() => {});
        }

        res.json({
            success: true,
            message: `Order #${order.orderNumber} successfully marked as Sent / Dispatched!`,
            order: updated
        });
    } catch (error) {
        console.error('Error dispatching physical sticker order:', error);
        res.status(500).json({ error: error.message || 'Failed to update dispatch status' });
    }
});

// PUT /api/admin/physical-sticker-orders/:id/status
// Manually update delivery status across the 7 lifecycle states
router.put('/physical-sticker-orders/:id/status', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            deliveryStatus,
            courierCompany,
            courierPartner,
            trackingNumber,
            trackingUrl,
            dispatchDate,
            notes
        } = req.body;

        const ALLOWED_STATUSES = [
            'Address Pending',
            'Order Processing',
            'Ready for Dispatch',
            'Dispatched',
            'In Transit',
            'Out for Delivery',
            'Delivered'
        ];

        if (deliveryStatus && !ALLOWED_STATUSES.includes(deliveryStatus)) {
            return res.status(400).json({
                error: `Invalid delivery status. Must be one of: ${ALLOWED_STATUSES.join(', ')}`
            });
        }

        const order = await prisma.physicalStickerOrder.findUnique({
            where: { id },
            include: { user: true }
        });

        if (!order) {
            return res.status(404).json({ error: 'Physical sticker order not found.' });
        }

        const isNowSent = ['Dispatched', 'In Transit', 'Out for Delivery', 'Delivered'].includes(deliveryStatus);
        const resolvedCourier = (courierCompany || courierPartner || order.courierCompany || order.courierPartner || '').trim();
        const resolvedTracking = trackingNumber !== undefined ? (trackingNumber || '').trim() : (order.trackingNumber || '');
        const resolvedTrackUrl = resolveTrackingUrl(resolvedCourier, resolvedTracking, trackingUrl || order.trackingUrl);

        const dataToUpdate = {
            deliveryStatus: deliveryStatus || order.deliveryStatus,
            isSent: isNowSent ? true : order.isSent,
            status: isNowSent ? 'dispatched' : order.status,
            courierCompany: resolvedCourier || order.courierCompany,
            courierPartner: resolvedCourier || order.courierPartner,
            trackingNumber: resolvedTracking || order.trackingNumber,
            trackingUrl: resolvedTrackUrl || order.trackingUrl,
            notes: notes !== undefined ? notes : order.notes
        };

        if (deliveryStatus === 'Delivered') {
            dataToUpdate.deliveredAt = new Date();
        }

        if (dispatchDate) {
            dataToUpdate.dispatchDate = new Date(dispatchDate);
            if (!order.dispatchedAt) dataToUpdate.dispatchedAt = new Date(dispatchDate);
        }

        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: dataToUpdate
        });

        // Audit Log
        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_STATUS_UPDATED',
                entityId: id,
                details: JSON.stringify({
                    orderNumber: order.orderNumber,
                    previousStatus: order.deliveryStatus,
                    newStatus: updated.deliveryStatus,
                    adminName: req.user.name || req.user.email
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        // In-app Notification for Customer
        if (order.userId && deliveryStatus && deliveryStatus !== order.deliveryStatus) {
            const statusEmoji = {
                'Order Processing': '⚙️',
                'Ready for Dispatch': '📦',
                'Dispatched': '🚚',
                'In Transit': '🛣️',
                'Out for Delivery': '🛵',
                'Delivered': '🎉'
            }[deliveryStatus] || '🚚';

            await prisma.notification.create({
                data: {
                    userId: order.userId,
                    title: `${statusEmoji} QR Sticker Order Update: ${deliveryStatus}`,
                    message: `Your physical GetNotifye vehicle sticker (Order #${order.orderNumber}) is now: ${deliveryStatus}.`,
                    type: 'subscription'
                }
            }).catch(() => {});
        }

        res.json({
            success: true,
            message: `Order #${order.orderNumber} status updated to "${updated.deliveryStatus}" successfully!`,
            order: updated
        });
    } catch (error) {
        console.error('Error updating order status:', error);
        res.status(500).json({ error: error.message || 'Failed to update delivery status' });
    }
});

// POST /api/admin/physical-sticker-orders/:id/revert
// Action to revert dispatch status if needed
router.post('/physical-sticker-orders/:id/revert', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const order = await prisma.physicalStickerOrder.findUnique({ where: { id } });
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: {
                status: 'pending',
                deliveryStatus: 'Order Processing',
                isSent: false,
                dispatchedAt: null,
                dispatchDate: null,
                deliveredAt: null,
                dispatchedBy: null,
                dispatchedByAdminId: null
            }
        });

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_DISPATCH_REVERTED',
                entityId: id,
                details: JSON.stringify({ orderNumber: order.orderNumber }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        res.json({
            success: true,
            message: `Order #${order.orderNumber} reverted to Not Sent / Order Processing.`,
            order: updated
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to revert order' });
    }
});

// POST /api/admin/physical-sticker-orders/:id/skip
// Action for renewals when customer confirms they do not need another physical QR sticker
router.post('/physical-sticker-orders/:id/skip', verifyMasterAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { notes } = req.body || {};

        const order = await prisma.physicalStickerOrder.findUnique({ where: { id } });
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        const adminName = req.user.name || req.user.email || 'Master Admin';
        const updated = await prisma.physicalStickerOrder.update({
            where: { id },
            data: {
                status: 'skipped',
                deliveryStatus: 'No Sticker Needed',
                isSent: true,
                dispatchedAt: new Date(),
                dispatchedBy: adminName,
                dispatchedByAdminId: req.user.id,
                notes: (typeof notes === 'string' && notes.trim())
                    ? notes.trim()
                    : (order.notes || 'Customer confirmed no new physical QR sticker needed for renewal')
            }
        });

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'PHYSICAL_QR_STICKER_RENEWAL_SKIPPED',
                entityId: id,
                details: JSON.stringify({
                    orderNumber: order.orderNumber,
                    adminName,
                    notes: updated.notes
                }),
                ipAddress: req.ip || req.socket?.remoteAddress
            }
        });

        res.json({
            success: true,
            message: `Order #${order.orderNumber} marked as No Sticker Needed.`,
            order: updated
        });
    } catch (error) {
        console.error('Error skipping physical sticker order:', error);
        res.status(500).json({ error: error.message || 'Failed to mark order as no sticker needed' });
    }
});

// GET /api/admin/system-health
// Real-time server telemetry: CPU, Memory, Uptime, Database latency
router.get('/system-health', verifyMasterAdmin, async (req, res) => {
    try {
        const os = require('os');
        const startDbPing = Date.now();
        await prisma.$queryRaw`SELECT 1`;
        const dbLatencyMs = Date.now() - startDbPing;

        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const memoryUsagePercent = Math.round((usedMem / totalMem) * 100);

        const cpus = os.cpus();
        let totalIdle = 0, totalTick = 0;
        for (const cpu of cpus) {
            for (const type in cpu.times) {
                totalTick += cpu.times[type];
            }
            totalIdle += cpu.times.idle;
        }
        const cpuUsagePercent = Math.min(100, Math.max(5, Math.round(((totalTick - totalIdle) / (totalTick || 1)) * 100)));

        const activeSessions = await prisma.session.count({ where: { expiresAt: { gt: new Date() } } }).catch(() => 0);
        const totalTags = await prisma.tag.count({ where: { status: 'active' } }).catch(() => 0);

        res.json({
            uptimeSeconds: Math.round(process.uptime()),
            uptimeFormatted: `${Math.floor(process.uptime() / 86400)}d ${Math.floor((process.uptime() % 86400) / 3600)}h ${Math.floor((process.uptime() % 3600) / 60)}m`,
            cpuUsage: cpuUsagePercent,
            memoryUsage: memoryUsagePercent,
            usedMemoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
            databaseLatency: dbLatencyMs,
            activeSessions,
            totalActiveTags: totalTags,
            nodeVersion: process.version,
            platform: os.platform()
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router._securityHelpers = {
    verifyStrictMasterAdmin,
    verifyMasterAdmin,
    ALLOWED_ALERT_STATUSES,
    ALLOWED_RISK_LEVELS,
    ALLOWED_SECURITY_ACTIONS,
    parseAlertNotes
};

module.exports = router;