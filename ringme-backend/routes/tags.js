const express = require('express');
const router = express.Router();
const qrcode = require('qrcode');
const crypto = require('crypto');
const prisma = require('../prismaClient');
const { verifyToken, requireRole, requireVerifiedEmail } = require('../middleware/auth');

const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');

const generateTagId = () => Math.random().toString(36).substring(2, 8).toUpperCase();

// Rate limiter for QR scans (Redis-backed, keyed by scannerId + IP for CGNAT friendliness)
const qrScanLimiter = createRedisLimiter({
    prefix: 'rl:qr:scan:',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 30, // Limit each scanner/IP to 30 requests per window
    keyGenerator: (req) => {
        const sc = (req.query?.scannerId || req.headers['x-scanner-id'] || '').toString().trim();
        const ip = ipKeyGenerator(req.ip || '');
        return sc ? `scan:${sc}:${ip}` : ip;
    },
    message: { error: 'Too many QR scan attempts from this IP, please try again later.' }
});

const getScanUrl = (uuid) => {
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5174';
    return `${frontendUrl}/scan/${uuid}`;
};

// POST /api/tags/create
router.post('/create', verifyToken, async (req, res) => {
  try {
    const ownerId = req.user.id;
    const { name, plateNumber } = req.body;
    
    // Check Subscription Limits
    const user = await prisma.user.findUnique({
        where: { id: ownerId },
        include: { subscription: true }
    });
    
    if (!user) {
        return res.status(404).json({ message: 'User not found' });
    }
    
    const maxQrCodes = user.subscription ? user.subscription.maxQrCodes : 1;
    
    const existingTagsCount = await prisma.tag.count({
        where: { ownerId }
    });
    
    if (existingTagsCount >= maxQrCodes) {
        return res.status(403).json({ 
            message: `Limit reached. Your current subscription only allows ${maxQrCodes} QR code(s). Please upgrade to create more.` 
        });
    }

    const tagId = generateTagId();
    const uuid = crypto.randomUUID();
    const scanUrl = getScanUrl(uuid);
    
    const qrCodeDataUrl = await qrcode.toDataURL(scanUrl, {
        color: { dark: '#171a21', light: '#ffffff' },
        margin: 2
    });

    const newTag = await prisma.tag.create({
      data: {
        id: uuid,
        tagId,
        ownerId,
        name,
        plateNumber,
        qrCodeDataUrl,
        status: 'active'
      }
    });

    await prisma.auditLog.create({
        data: {
            adminId: ownerId,
            action: 'QR_CREATED',
            entityId: ownerId,
            details: JSON.stringify({ tagId: newTag.tagId, name: newTag.name }),
            ipAddress: req.ip || req.socket.remoteAddress
        }
    });
    
    res.status(201).json({ 
        message: 'QR Code created successfully', 
        tag: newTag,
        scanUrl 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/tags/scans
// Get scan history for the current user's tags (MUST be declared before /:uuid)
router.get('/scans', verifyToken, async (req, res) => {
    try {
        const userTags = await prisma.tag.findMany({ where: { ownerId: req.user.id } });
        const tagIds = userTags.map(t => t.id);

        const scans = await prisma.scanHistory.findMany({
            where: { tagId: { in: tagIds } },
            include: { tag: true },
            orderBy: { scannedAt: 'desc' },
            take: 100
        });
        res.json(scans);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/tags/:uuid
router.get('/:uuid', qrScanLimiter, async (req, res) => {
  try {
    const { uuid } = req.params;
    const scannerId = req.headers['x-scanner-id'];

    const tag = await prisma.tag.findUnique({
      where: { id: uuid },
      include: {
        owner: {
          select: { 
            id: true, 
            name: true, 
            phone: true, 
            phoneVerified: true,
            email: true,
            emailVerified: true,
            isBlocked: true, 
            isPremium: true,
            premiumExpiresAt: true,
            hidePhone: true,
            hideEmail: true,
            allowMessages: true,
            allowAudioCalls: true,
            allowVideoCalls: true,
            allowImageSharing: true,
            subscription: true
          }
        }
      }
    });
    
    if (!tag) {
      return res.status(404).json({ message: 'This QR code is invalid or no longer exists.' });
    }
    
    if (tag.status === 'dnd' || tag.status === 'paused' || !tag.isActive) {
      return res.status(403).json({ message: 'The owner of this item is currently unavailable.', placeholderMessage: tag.placeholderMessage });
    }

    if (tag.owner.isBlocked) {
      return res.status(403).json({ message: 'This account is currently unavailable.' });
    }

    if (tag.owner.emailVerified === false) {
      return res.status(403).json({ message: 'The owner of this QR code has not verified their account yet.' });
    }

    if (scannerId) {
        const isScannerBlocked = await prisma.blockedScanner.findFirst({
            where: { ownerId: tag.owner.id, scannerId }
        });
        if (isScannerBlocked) {
            return res.status(403).json({ message: 'You are blocked from communicating with this owner.' });
        }
    }

    // Non-blocking audit log on public QR scans (ScanHistory records scans authoritatively)
    prisma.auditLog.create({
        data: {
            adminId: tag.owner.id,
            action: 'QR_SCANNED',
            entityId: tag.id,
            details: JSON.stringify({ scannerId, userAgent: req.headers['user-agent'] }),
            ipAddress: req.ip || req.socket.remoteAddress
        }
    }).catch((auditErr) => console.warn('[QR Scan] Audit log skipped:', auditErr.message));

    const isOwnerPremium = !!(tag.owner.isPremium && (!tag.owner.premiumExpiresAt || new Date(tag.owner.premiumExpiresAt) >= new Date()));

    res.json({
        id: tag.id,
        name: tag.name,
        status: tag.status,
        ownerId: tag.owner.id,
        ownerName: tag.owner.name,
        isPremium: isOwnerPremium,
        placeholderMessage: tag.placeholderMessage,
        allowMessages: tag.owner.allowMessages !== false,
        allowAudioCalls: tag.owner.allowAudioCalls === false ? false : isOwnerPremium,
        hasCellularCall: Boolean(tag.owner.phoneVerified === true && tag.owner.phone && tag.owner.phone.length >= 10 && tag.owner.allowAudioCalls !== false && isOwnerPremium),
        allowVideoCalls: tag.owner.allowVideoCalls === false ? false : isOwnerPremium,
        allowImageSharing: tag.owner.allowImageSharing !== false,
          allowVoiceNotes: true,
          allowLocationShare: true,
        phone: tag.owner.hidePhone ? null : tag.owner.phone,
        email: tag.owner.hideEmail ? null : tag.owner.email
    });
  } catch (error) {
    res.status(500).json({ message: 'An unexpected error occurred. Please try again.' });
  }
});

// GET /api/tags/user/:ownerId
router.get('/user/:ownerId', verifyToken, async (req, res) => {
  try {
    const isAdmin = req.user.role === 'MASTER_ADMIN' || req.user.role === 'ADMIN' || req.user.role === 'MODERATOR';
    if (req.user.id !== req.params.ownerId && !isAdmin) {
      const { recordSecurityIncident } = require('../services/securityAuditService');
      setImmediate(() => {
        recordSecurityIncident({
          userId: req.user.id,
          threatCategory: 'ACCESS_CONTROL',
          reason: 'IDOR attempt to access another user’s QR tags list.',
          baseScore: 60,
          targetedProtectedResource: true,
          accessDenied: true,
          metadata: { attemptedOwnerId: req.params.ownerId },
          req,
          app: req.app,
        }).catch(() => {});
      });
      return res.status(403).json({ error: 'Forbidden' });
    }
    const tags = await prisma.tag.findMany({
      where: { ownerId: req.params.ownerId }
    });
    // Append scanUrl for testing purposes
    const tagsWithUrl = tags.map(t => ({ ...t, scanUrl: getScanUrl(t.id) }));
    res.json(tagsWithUrl);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/tags/admin/all
router.get('/admin/all', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'MODERATOR'), async (req, res) => {
  try {
    const tags = await prisma.tag.findMany({
      include: { 
          owner: {
              select: {
                  id: true,
                  email: true,
                  name: true,
                  lastName: true,
                  phone: true,
                  role: true,
                  isPremium: true,
                  isBlocked: true,
                  createdAt: true
              }
          },
          _count: {
              select: { scans: true }
          }
      }
    });
    res.json(tags);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/tags/admin/:tagId/status
router.post('/admin/:tagId/status', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
  try {
    const { status, adminReason } = req.body;
    const isActive = status === 'active';
    
    // Automatically clear adminReason if the admin is activating the tag, 
    // otherwise update it if provided.
    const newAdminReason = isActive ? null : (adminReason !== undefined ? adminReason : undefined);

    const tag = await prisma.tag.update({
      where: { tagId: req.params.tagId },
      data: { 
        status, 
        isActive,
        adminReason: newAdminReason
      }
    });

    await prisma.auditLog.create({
        data: {
            adminId: req.user ? req.user.id : 'SYSTEM',
            action: status === 'active' ? 'QR_ACTIVATED' : (status === 'paused' ? 'QR_PAUSED' : 'QR_STATUS_CHANGED'),
            entityId: tag.ownerId,
            details: JSON.stringify({ tagId: tag.tagId, status, adminReason }),
            ipAddress: req.ip || req.socket.remoteAddress
        }
    });

    // Notify user's active sessions (Web/Mobile) to sync state
    const io = req.app.get('io');
    if (io) {
        io.to(`user-room-${tag.ownerId}`).emit('account-updated');
    }

    res.json(tag);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/tags/admin/:tagId/placeholder
router.post('/admin/:tagId/placeholder', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const { placeholderMessage } = req.body;
    const tag = await prisma.tag.update({
      where: { tagId: req.params.tagId },
      data: { placeholderMessage }
    });

    await prisma.auditLog.create({
        data: {
            adminId: req.user ? req.user.id : 'SYSTEM',
            action: 'QR_RENAMED',
            entityId: tag.ownerId,
            details: JSON.stringify({ tagId: tag.tagId, placeholderMessage }),
            ipAddress: req.ip || req.socket.remoteAddress
        }
    });

    res.json({ message: 'Placeholder updated successfully', tag });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/tags/admin/:tagId
router.delete('/admin/:tagId', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
  try {
    const { adminReason } = req.body;
    const tag = await prisma.tag.findUnique({ where: { tagId: req.params.tagId } });
    if (!tag) {
        return res.status(404).json({ message: 'Tag not found' });
    }

    // Soft delete so it shows in user UI
    await prisma.tag.update({
      where: { tagId: req.params.tagId },
      data: { 
        status: 'deleted',
        isActive: false,
        adminReason: adminReason || 'Deleted by admin'
      }
    });

    await prisma.auditLog.create({
        data: {
            adminId: req.user ? req.user.id : 'SYSTEM',
            action: 'QR_DELETED',
            entityId: tag.ownerId,
            details: JSON.stringify({ tagId: tag.tagId, name: tag.name, adminReason }),
            ipAddress: req.ip || req.socket.remoteAddress
        }
    });

    // Notify user's active sessions (Web/Mobile) to sync state
    const io = req.app.get('io');
    if (io) {
        io.to(`user-room-${tag.ownerId}`).emit('account-updated');
    }

    res.json({ message: 'Tag deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/tags/:id
// Owner edits a tag (rename, toggle active)
const ALLOWED_TAG_STATUSES = new Set(['active', 'paused', 'dnd']);
const { safeErrorMessage: safeTagError } = require('../utils/safeError');

router.put('/:id', verifyToken, async (req, res) => {
    try {
        const tag = await prisma.tag.findUnique({ where: { id: req.params.id } });
        if (!tag || tag.ownerId !== req.user.id) {
            return res.status(403).json({ error: 'Unauthorized to edit this tag.' });
        }
        
        const { name, isActive, status } = req.body || {};

        if (status !== undefined) {
            if (typeof status !== 'string' || !ALLOWED_TAG_STATUSES.has(status)) {
                return res.status(400).json({ error: 'Invalid tag status. Allowed values: active, paused, dnd.' });
            }
        }
        if (name !== undefined) {
            if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
                return res.status(400).json({ error: 'Tag name must be a non-empty string up to 100 characters.' });
            }
        }
        if (isActive !== undefined && typeof isActive !== 'boolean') {
            return res.status(400).json({ error: 'isActive must be a boolean.' });
        }
        
        // Prevent user from resuming an admin-paused tag
        const isTryingToResume = (isActive === true || status === 'active');
        if (isTryingToResume && tag.adminReason) {
             return res.status(403).json({ error: 'This QR code has been paused by the Master Admin and cannot be resumed manually. Please contact support.' });
        }

        const updatedTag = await prisma.tag.update({
            where: { id: req.params.id },
            data: {
                name: name !== undefined ? name.trim() : tag.name,
                isActive: isActive !== undefined ? isActive : tag.isActive,
                status: status !== undefined ? status : tag.status
            }
        });
        
        let action = 'QR_RENAMED';
        if (status !== undefined && status !== tag.status) {
            action = status === 'active' ? 'QR_ACTIVATED' : (status === 'paused' ? 'QR_PAUSED' : 'QR_STATUS_CHANGED');
        } else if (isActive !== undefined && isActive !== tag.isActive) {
            action = isActive ? 'QR_ACTIVATED' : 'QR_PAUSED';
        }

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: action,
                entityId: req.user.id,
                details: JSON.stringify({ tagId: updatedTag.tagId, name: updatedTag.name, status: updatedTag.status }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json(updatedTag);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /api/tags/:id
// Owner deletes their own tag
router.delete('/:id', verifyToken, async (req, res) => {
    try {
        const tag = await prisma.tag.findUnique({ where: { id: req.params.id } });
        if (!tag || tag.ownerId !== req.user.id) {
            return res.status(403).json({ error: 'Unauthorized to delete this tag.' });
        }

        // Delete associated messages, logs, and conversations first (FK constraints)
        await prisma.message.deleteMany({ where: { tagId: tag.id } });
        await prisma.scanHistory.deleteMany({ where: { tagId: tag.id } });
        await prisma.callLog.deleteMany({ where: { tagId: tag.id } });
        await prisma.conversation.deleteMany({ where: { tagId: tag.id } });
        
        await prisma.tag.delete({
            where: { id: tag.id }
        });

        await prisma.auditLog.create({
            data: {
                adminId: req.user.id,
                action: 'QR_DELETED',
                entityId: tag.ownerId,
                details: JSON.stringify({ tagId: tag.tagId, name: tag.name }),
                ipAddress: req.ip || req.socket.remoteAddress
            }
        });

        res.json({ message: 'Tag deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/tags/admin/scans
// Master Admin views all scans
router.get('/admin/scans', verifyToken, requireRole('MASTER_ADMIN'), async (req, res) => {
    try {
        const scans = await prisma.scanHistory.findMany({
            include: { tag: true },
            orderBy: { scannedAt: 'desc' },
            take: 100
        });
        res.json(scans);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
