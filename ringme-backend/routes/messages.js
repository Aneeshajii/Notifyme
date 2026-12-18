const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const prisma = require('../prismaClient');
const { verifyToken, requireRole, JWT_SECRET, isValidAccessTokenPayload, getCachedUserAuth } = require('../middleware/auth');
const { blockScannerForOwner, unblockScannerForOwner } = require('../utils/blockScannerHelper');
const { safeCreateRawAuditLog } = require('../services/securityAuditService');
const { safeErrorMessage } = require('../utils/safeError');
const redis = require('../redisClient');
const { createRedisLimiter, ipKeyGenerator } = require('../utils/rateLimitHelper');
const { createConcurrencyQueue } = require('../utils/concurrencyQueue');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
ffmpeg.setFfmpegPath(ffmpegPath);

// Limit simultaneous CPU-intensive audio transcoding jobs to 2 (max 20 queued)
const ffmpegQueue = createConcurrencyQueue(2, 20);
const FFMPEG_TIMEOUT_MS = 30 * 1000;

function transcodeToMp3(inputPath, outputPath) {
    return ffmpegQueue.run(() => new Promise((resolve, reject) => {
        let settled = false;
        const cmd = ffmpeg(inputPath)
            .toFormat('mp3')
            .audioBitrate('128k')
            .on('end', () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve();
            })
            .on('error', (err) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(err);
            });

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try { cmd.kill('SIGKILL'); } catch {}
            reject(new Error('FFmpeg transcoding timed out'));
        }, FFMPEG_TIMEOUT_MS);

        cmd.save(outputPath);
    }));
}

const os = require('os');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// Use OS temp directory for serverless compatibility (Vercel)
const uploadsDir = os.tmpdir();

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadsDir);
    },
    filename: (req, file, cb) => {
        cb(null, `chat-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`);
    }
});

const upload = multer({ 
    storage,
    limits: { fileSize: 20 * 1024 * 1024 }, // 20MB limit for media
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('audio/') || file.mimetype.startsWith('video/')) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file type. Only media files are allowed.'));
        }
    }
});

const messageRateLimiter = createRedisLimiter({
    prefix: 'rl:msg:send:',
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 10, // Max 10 messages per minute per sender
    keyGenerator: (req) => {
        if (req.user?.id) return `u:${req.user.id}`;
        const sc = (req.body?.scannerId || req.headers['x-scanner-id'] || '').toString().trim();
        const ip = ipKeyGenerator(req.ip || '');
        return sc ? `sc:${sc}:${ip}` : ip;
    },
    message: { error: 'You are sending messages too quickly. Please wait a moment.' }
});

const uploadRateLimiter = createRedisLimiter({
    prefix: 'rl:upload:ip:',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 15, // Max 15 media uploads per 15 min per IP
    message: { error: 'Upload rate limit exceeded. Please wait before uploading more media.' }
});

const uploadTagLimiter = createRedisLimiter({
    prefix: 'rl:upload:tag:',
    windowMs: 15 * 60 * 1000,
    max: 25,
    keyGenerator: (req) => {
        const tagKey = (req.headers['x-tag-id'] || req.query?.tagId || '').toString().trim();
        return tagKey ? `tag:${tagKey}` : ipKeyGenerator(req.ip || '');
    },
    message: { error: 'Upload rate limit exceeded for this QR tag. Please wait a few minutes.' }
});

const uploadScannerLimiter = createRedisLimiter({
    prefix: 'rl:upload:scanner:',
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => {
        const sc = (req.headers['x-scanner-id'] || req.query?.scannerId || '').toString().trim();
        const ip = ipKeyGenerator(req.ip || '');
        return sc ? `scanner:${sc}:${ip}` : ip;
    },
    message: { error: 'You have uploaded too many files recently. Please wait before uploading more.' }
});

const scannerHistoryRateLimiter = createRedisLimiter({
    prefix: 'rl:msg:hist:',
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 60,
    keyGenerator: (req) => {
        const sc = (req.query?.scannerId || req.headers['x-scanner-id'] || '').toString().trim();
        const ip = ipKeyGenerator(req.ip || '');
        return sc ? `sc:${sc}:${ip}` : ip;
    },
    message: { error: 'Too many requests. Please slow down.' }
});

function createScannerToken(tagDbId, scannerId) {
    return jwt.sign(
        { type: 'scanner_session', tagId: String(tagDbId), scannerId: String(scannerId) },
        JWT_SECRET,
        { expiresIn: '7d' }
    );
}

function verifyScannerToken(token, tagDbId, scannerId) {
    if (!token || typeof token !== 'string') return false;
    try {
        const decoded = jwt.verify(token.trim(), JWT_SECRET);
        return (
            decoded?.type === 'scanner_session' &&
            String(decoded.tagId) === String(tagDbId) &&
            String(decoded.scannerId) === String(scannerId)
        );
    } catch {
        return false;
    }
}

// Authorize media uploads BEFORE Multer buffers 20MB to disk or uploads to Cloudinary
const authorizeUpload = async (req, res, next) => {
    try {
        // 1. Authenticated user (owner/admin) via Bearer JWT
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            try {
                const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
                if (decoded?.id) {
                    const dbUser = await prisma.user.findUnique({
                        where: { id: decoded.id },
                        select: { id: true, role: true, isBlocked: true }
                    });
                    if (!dbUser || (dbUser.isBlocked && dbUser.role !== 'MASTER_ADMIN')) {
                        return res.status(403).json({ error: 'Account not authorized to upload media.' });
                    }
                    req.user = { ...decoded, role: dbUser.role };
                    return next();
                }
            } catch {
                return res.status(401).json({ error: 'Invalid or expired authentication token.' });
            }
        }

        // 2. Signed scanner session token (x-scanner-token)
        const scannerToken = req.headers['x-scanner-token'] || req.query?.scannerToken;
        if (scannerToken && typeof scannerToken === 'string') {
            try {
                const decoded = jwt.verify(scannerToken.trim(), JWT_SECRET);
                if (decoded?.type === 'scanner_session' && decoded.tagId && decoded.scannerId) {
                    const tag = await prisma.tag.findUnique({
                        where: { id: decoded.tagId },
                        include: { owner: { select: { id: true, allowImageSharing: true, isBlocked: true } } }
                    });
                    if (tag && tag.isActive && tag.status !== 'paused' && tag.status !== 'dnd' && !tag.owner?.isBlocked && tag.owner?.allowImageSharing !== false) {
                        const blocked = await prisma.blockedScanner.findUnique({
                            where: { ownerId_scannerId: { ownerId: tag.ownerId, scannerId: String(decoded.scannerId) } }
                        });
                        if (!blocked) return next();
                    }
                }
            } catch {}
        }

        // 3. First-message QR scanner upload (requires active tagId + scannerId and owner media sharing enabled)
        const rawTagId = req.headers['x-tag-id'] || req.query?.tagId;
        const rawScannerId = req.headers['x-scanner-id'] || req.query?.scannerId;
        if (rawTagId && rawScannerId && String(rawScannerId).trim().length >= 8) {
            let tag = await prisma.tag.findUnique({
                where: { tagId: String(rawTagId) },
                include: { owner: { select: { id: true, allowImageSharing: true, isBlocked: true } } }
            });
            if (!tag) {
                tag = await prisma.tag.findUnique({
                    where: { id: String(rawTagId) },
                    include: { owner: { select: { id: true, allowImageSharing: true, isBlocked: true } } }
                });
            }
            if (tag && tag.isActive && tag.status !== 'paused' && tag.status !== 'dnd' && !tag.owner?.isBlocked && tag.owner?.allowImageSharing !== false) {
                const blocked = await prisma.blockedScanner.findUnique({
                    where: { ownerId_scannerId: { ownerId: tag.ownerId, scannerId: String(rawScannerId) } }
                });
                if (!blocked) return next();
            }
        }

        return res.status(401).json({ error: 'Authentication or active QR tag session is required to upload media.' });
    } catch (err) {
        return res.status(500).json({ error: 'Upload authorization failed.' });
    }
};

// Inspect file header magic bytes to reject spoofed/renamed non-media payloads
function hasValidMediaSignature(filePath) {
    try {
        const fd = fs.openSync(filePath, 'r');
        const buf = Buffer.alloc(16);
        const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
        fs.closeSync(fd);
        if (bytesRead < 4) return false;

        // JPEG: FF D8 FF
        if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
        // GIF: GIF87a / GIF89a
        if (buf.slice(0, 4).toString('ascii') === 'GIF8') return true;
        // RIFF (WEBP / WAV)
        if (buf.slice(0, 4).toString('ascii') === 'RIFF') return true;
        // MP3 (ID3 tag or MPEG sync frame FF FB / FF F3 / FF F2)
        if (buf.slice(0, 3).toString('ascii') === 'ID3') return true;
        if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
        // OGG (OggS)
        if (buf.slice(0, 4).toString('ascii') === 'OggS') return true;
        // WebM / Matroska (1A 45 DF A3)
        if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
        // MP4 / M4A / HEIC / QuickTime ('ftyp' at offset 4)
        if (bytesRead >= 8 && buf.slice(4, 8).toString('ascii') === 'ftyp') return true;
        // FLAC (fLaC) / AMR (#!AMR)
        if (buf.slice(0, 4).toString('ascii') === 'fLaC') return true;
        if (bytesRead >= 5 && buf.slice(0, 5).toString('ascii') === '#!AMR') return true;

        return false;
    } catch {
        return false;
    }
}

// POST /api/messages/upload
router.post('/upload', uploadRateLimiter, uploadTagLimiter, uploadScannerLimiter, authorizeUpload, upload.single('media'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const { detectSuspiciousUpload } = require('../services/threatDetectionService');
        const { recordSecurityIncident } = require('../services/securityAuditService');
        const uploadCheck = detectSuspiciousUpload(req.file);
        if (uploadCheck.isSuspicious) {
            fs.unlink(req.file.path, () => {});
            setImmediate(() => {
                recordSecurityIncident({
                    userId: req.user?.id || null,
                    threatCategory: uploadCheck.category || 'API_ABUSE',
                    reason: uploadCheck.reason,
                    baseScore: uploadCheck.baseScore || 65,
                    affectedEndpoint: 'POST /api/messages/upload',
                    accessDenied: true,
                    metadata: { scannerId: req.scannerAuth?.scannerId || null },
                    req,
                    app: req.app,
                }).catch(() => {});
            });
            return res.status(400).json({ error: 'Rejected suspicious upload filename or payload.' });
        }

        if (!hasValidMediaSignature(req.file.path)) {
            fs.unlink(req.file.path, () => {});
            setImmediate(() => {
                recordSecurityIncident({
                    userId: req.user?.id || null,
                    threatCategory: 'API_ABUSE',
                    reason: 'Uploaded file magic bytes failed media signature verification.',
                    baseScore: 45,
                    affectedEndpoint: 'POST /api/messages/upload',
                    accessDenied: true,
                    metadata: { scannerId: req.scannerAuth?.scannerId || null },
                    req,
                    app: req.app,
                }).catch(() => {});
            });
            return res.status(400).json({ error: 'Invalid file signature. Uploaded file is not a supported image or audio format.' });
        }
        
        // Helper to upload to Cloudinary and delete local file
        const uploadToCloudinary = async (filePath, isAudioFile) => {
            return new Promise((resolve, reject) => {
                cloudinary.uploader.upload(filePath, { 
                    resource_type: isAudioFile ? 'video' : 'image',
                    folder: 'notifyme_chat'
                }, (error, result) => {
                    fs.unlink(filePath, () => {}); // Cleanup temp file
                    if (error) {
                        console.error('Cloudinary upload error:', error);
                        reject(error);
                    } else {
                        resolve(result.secure_url);
                    }
                });
            });
        };
        
        const isAudio = req.file.mimetype.startsWith('audio/') || req.file.originalname.match(/\.(webm|mp4|m4a|ogg|weba)$/i);
        
        if (isAudio && !req.file.originalname.match(/\.mp3$/i)) {
            const inputPath = req.file.path;
            const outputPath = inputPath + '.mp3';
            try {
                await transcodeToMp3(inputPath, outputPath);
                const cloudUrl = await uploadToCloudinary(outputPath, true);
                return res.status(200).json({ url: cloudUrl });
            } catch (transcodeErr) {
                if (transcodeErr && transcodeErr.statusCode === 503) {
                    return res.status(503).json({ error: transcodeErr.message });
                }
                console.error('FFmpeg transcoding error:', transcodeErr?.message || transcodeErr);
                // Fallback to uploading original audio file
                try {
                    const cloudUrl = await uploadToCloudinary(inputPath, true);
                    return res.status(200).json({ url: cloudUrl });
                } catch (cloudErr) {
                    return res.status(500).json({ error: 'Cloud upload failed.' });
                }
            } finally {
                fs.unlink(inputPath, () => {});
                fs.unlink(outputPath, () => {});
            }
        } else {
            // Direct upload (Image or already mp3)
            try {
                const cloudUrl = await uploadToCloudinary(req.file.path, isAudio);
                return res.status(200).json({ url: cloudUrl });
            } catch (cloudErr) {
                return res.status(500).json({ error: 'Cloud upload failed. Please check Cloudinary credentials.' });
            } finally {
                fs.unlink(req.file.path, () => {});
            }
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/messages/send
const sendMessageHandler = async (req, res) => {
    try {
        const { tagId, content, senderInfo, scannerId, senderRole } = req.body;
        let conversationId = req.body.conversationId;
        
        if (senderRole === 'owner') {
            const authHeader = req.headers.authorization;
            if (!authHeader || !authHeader.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized to send as owner' });
            try {
                const token = authHeader.split(' ')[1];
                const decoded = jwt.verify(token, JWT_SECRET);
                if (!isValidAccessTokenPayload(decoded)) {
                    return res.status(401).json({ error: 'Invalid token purpose. Full authentication required.' });
                }
                const dbUser = await getCachedUserAuth(decoded.id);
                if (!dbUser || (dbUser.isBlocked && dbUser.role !== 'MASTER_ADMIN')) {
                    return res.status(403).json({ error: 'Your account has been restricted and cannot send messages.' });
                }
                const tokenVer = typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0;
                const dbVer = typeof dbUser.tokenVersion === 'number' ? dbUser.tokenVersion : 0;
                if (tokenVer !== dbVer) {
                    return res.status(401).json({ error: 'Session has been revoked. Please sign in again.' });
                }
                req.user = { ...decoded, role: dbUser.role };
            } catch (err) {
                return res.status(401).json({ error: 'Invalid or expired token' });
            }
        }

        let tag = null;
        if (tagId) {
            tag = await prisma.tag.findUnique({ 
                where: { tagId: tagId },
                include: { owner: true }
            });
            if (!tag) {
                tag = await prisma.tag.findUnique({ 
                    where: { id: tagId },
                    include: { owner: true }
                });
            }
        }
        if (!tag && conversationId) {
            const existingConv = await prisma.conversation.findUnique({
                where: { id: conversationId },
                include: { tag: { include: { owner: true } } }
            });
            if (existingConv && existingConv.tag) {
                tag = existingConv.tag;
            }
        }
        if (!tag) return res.status(404).json({ message: 'Tag not found' });
        
        if (senderRole === 'owner' && req.user && req.user.id !== tag.ownerId) {
            return res.status(403).json({ error: 'Forbidden. You do not own this tag.' });
        }

        if (tag.status === 'dnd' || tag.status === 'paused' || !tag.isActive) {
            return res.status(403).json({ error: 'This QR code is currently paused and cannot receive messages.' });
        }
        
        if (tag.owner?.isBlocked && tag.owner?.role !== 'MASTER_ADMIN') {
            return res.status(403).json({ error: 'This account is currently unavailable.' });
        }

        if (senderRole !== 'owner' && !tag.owner.allowMessages) {
            return res.status(403).json({ error: 'The owner has disabled messaging.' });
        }
        
        if (req.body.mediaUrl && !tag.owner.allowImageSharing) {
             return res.status(403).json({ error: 'The owner has disabled image/media sharing.' });
        }
        
        let conv = null;
        
        if (senderRole !== 'owner') {
            const isBlocked = await prisma.blockedScanner.findUnique({
                where: { ownerId_scannerId: { ownerId: tag.ownerId, scannerId: scannerId || "anonymous" } }
            });
            if (isBlocked) {
                return res.status(403).json({ error: 'You have been blocked by the owner and cannot send messages.' });
            }
        }

        if (senderRole !== 'owner' && String(scannerId || '').toUpperCase() === 'ADMIN') {
            return res.status(403).json({ error: 'Forbidden scanner identifier.' });
        }

        const providedScannerToken = req.headers['x-scanner-token'] || req.body?.scannerToken;

        if (conversationId) {
            conv = await prisma.conversation.findUnique({ where: { id: conversationId } });
            if (!conv) {
                return res.status(404).json({ error: 'Conversation not found.' });
            }
            if (String(conv.tagId) !== String(tag.id)) {
                return res.status(403).json({ error: 'Forbidden. Conversation does not belong to this tag.' });
            }
            if (senderRole !== 'owner') {
                if (!scannerId || String(conv.scannerId) !== String(scannerId)) {
                    return res.status(403).json({ error: 'Forbidden. Conversation does not belong to this scanner.' });
                }
                if (!verifyScannerToken(providedScannerToken, tag.id, conv.scannerId)) {
                    return res.status(401).json({ error: 'Unauthorized. Valid scanner session token required for this conversation.' });
                }
            }
        }
        if (!conv) {
            const effectiveScannerId = scannerId || "anonymous";
            conv = await prisma.conversation.findFirst({
                where: { tagId: tag.id, scannerId: effectiveScannerId }
            });
            if (conv) {
                if (senderRole !== 'owner' && !verifyScannerToken(providedScannerToken, tag.id, conv.scannerId)) {
                    return res.status(401).json({
                        error: 'Unauthorized. Valid scanner session token required to continue an existing conversation.'
                    });
                }
            } else {
                conv = await prisma.conversation.create({
                    data: { tagId: tag.id, scannerId: effectiveScannerId }
                });
            }
            conversationId = conv.id;
        }

        if (senderRole === 'owner' && conv?.scannerId) {
            const isTargetBlocked = await prisma.blockedScanner.findUnique({
                where: { ownerId_scannerId: { ownerId: tag.ownerId, scannerId: String(conv.scannerId) } }
            });
            if (isTargetBlocked) {
                return res.status(403).json({ error: 'This conversation is blocked by administration.' });
            }
        }

        if (conv && conv.status === 'closed') {
            if (senderRole === 'owner') {
                // Auto-open if owner/admin replies
                await prisma.conversation.update({ where: { id: conv.id }, data: { status: 'open' } });
                const io = req.app.get('io');
                if (io) {
                    const ownerStr = String(tag.ownerId);
                    io.to(`conv-room-${conv.id}`)
                      .to(`scanner-room-${conv.tagId}-${conv.scannerId}`)
                      .to(ownerStr)
                      .to(`user-room-${ownerStr}`)
                      .to('admin-room')
                      .emit(`conversation-${conv.id}`, { action: 'status_changed', status: 'open' });
                }
            } else {
                return res.status(400).json({ error: 'This conversation has been closed and cannot accept new messages.' });
            }
        }

        // Validate mediaUrl to prevent path traversal or arbitrary file deletion on server
        let safeMediaUrl = null;
        if (req.body.mediaUrl && typeof req.body.mediaUrl === 'string') {
            const trimmedUrl = req.body.mediaUrl.trim();
            if (trimmedUrl.startsWith('https://') || trimmedUrl.startsWith('http://')) {
                safeMediaUrl = trimmedUrl;
            } else if (/^\/uploads\/[A-Za-z0-9._-]+$/.test(trimmedUrl)) {
                safeMediaUrl = trimmedUrl;
            } else {
                return res.status(400).json({ error: 'Invalid mediaUrl format.' });
            }
        }

        const effectiveRole = senderRole === 'owner' ? 'owner' : 'scanner';

        const msg = await prisma.message.create({
            data: {
                tagId: tag.id,
                content: req.body.content || "",
                senderInfo: senderInfo || "Anonymous",
                senderRole: effectiveRole,
                conversationId: conv.id,
                mediaUrl: safeMediaUrl,
                mediaType: req.body.mediaType || null,
                latitude: req.body.latitude || null,
                longitude: req.body.longitude || null
            },
            include: { tag: true, conversation: true }
        });

        const emitConversationMessage = req.app.get('emitConversationMessage');
        if (emitConversationMessage) {
            emitConversationMessage(conv, tag.ownerId, msg);
        } else {
            const io = req.app.get('io');
            if (io) {
                const ownerStr = String(tag.ownerId);
                io.to(`conv-room-${conv.id}`).to(ownerStr).to(`user-room-${ownerStr}`).to('admin-room').emit(`conversation-${conv.id}`, msg);
                io.to(ownerStr).to(`user-room-${ownerStr}`).emit(`user-${ownerStr}-new-message`, msg);
                io.to(`scanner-room-${conv.tagId}-${conv.scannerId}`).emit(`scanner-${conv.scannerId}-new-message`, msg);
            }
        }

        // Push Notification & In-App Alert
        try {
            const { sendUserPushNotification } = require('../utils/pushHelper');
            const recipientId = effectiveRole === 'scanner' ? tag.ownerId : null;
            if (recipientId) {
                const notifTitle = `💬 New Message for ${tag.name}`;
                const notifBody = msg.mediaType ? 'Sent an attachment' : (msg.content || 'New message from scanner');

                sendUserPushNotification(recipientId, {
                    title: notifTitle,
                    body: notifBody,
                    data: {
                        type: 'MESSAGE',
                        conversationId: msg.conversationId,
                        tagId: msg.tagId
                    },
                    channelId: 'messages',
                    priority: 'high'
                }).catch(() => {});

                // In-App Notification in DB
                prisma.notification.create({
                    data: {
                        userId: recipientId,
                        title: notifTitle,
                        message: notifBody,
                        type: 'message'
                    }
                }).catch(() => {});
            }
        } catch (pushErr) {
            console.error("Failed to send push notification for message:", pushErr);
        }

        const scannerToken = effectiveRole === 'scanner' ? createScannerToken(tag.id, conv.scannerId) : undefined;
        res.status(201).json({
            message: 'Message sent successfully!',
            messageData: msg,
            ...msg,
            conversationId: conv.id,
            ...(scannerToken ? { scannerToken } : {})
        });
    } catch (error) {
        console.error("Send message error:", error);
        res.status(500).json({ error: error.message });
    }
};

router.post('/send', messageRateLimiter, sendMessageHandler);
router.post('/reply', messageRateLimiter, sendMessageHandler);

// GET /api/messages/admin/all-conversations
// Master Admin fast bulk endpoint to load conversations with sensible pagination
router.get('/admin/all-conversations', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const skip = (page - 1) * limit;

        const conversations = await prisma.conversation.findMany({
            include: { 
                tag: {
                    include: {
                        owner: {
                            select: { id: true, name: true, lastName: true, email: true, phone: true }
                        }
                    }
                },
                messages: {
                    orderBy: { createdAt: 'desc' },
                    take: 1
                }
            },
            orderBy: { startedAt: 'desc' },
            skip,
            take: limit
        });

        const formatted = conversations.map(c => ({
            ...c,
            ownerName: c.tag?.owner ? `${c.tag.owner.name || ''} ${c.tag.owner.lastName || ''}`.trim() : 'Unknown Owner'
        }));

        res.json(formatted);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/messages/conversations/user/:userId
router.get('/conversations/user/:userId', verifyToken, async (req, res) => {
    try {
        const isAdmin = req.user.role === 'MASTER_ADMIN' || req.user.role === 'ADMIN' || req.user.role === 'MODERATOR';
        if (req.user.id !== req.params.userId && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const tags = await prisma.tag.findMany({ where: { ownerId: req.params.userId } });
        const tagIds = tags.map(t => t.id);

        const conversations = await prisma.conversation.findMany({
            where: { tagId: { in: tagIds } },
            include: { 
                tag: true,
                messages: {
                    orderBy: { createdAt: 'desc' },
                    take: 1
                }
            },
            orderBy: { startedAt: 'desc' }
        });
        res.json(conversations);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/messages/conversation/:conversationId
router.get('/conversation/:conversationId', verifyToken, async (req, res) => {
    try {
        const conv = await prisma.conversation.findUnique({
            where: { id: req.params.conversationId },
            include: { tag: true }
        });
        if (!conv) return res.status(404).json({ error: 'Conversation not found' });
        const isAdmin = req.user.role === 'MASTER_ADMIN' || req.user.role === 'ADMIN' || req.user.role === 'MODERATOR';
        if (conv.tag?.ownerId !== req.user.id && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const messages = await prisma.message.findMany({
            where: { conversationId: req.params.conversationId },
            orderBy: { createdAt: 'asc' }
        });
        res.json(messages);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/messages/scanner/:tagId/:scannerId (requires signed scannerToken or owner/admin JWT once conversation exists)
router.get('/scanner/:tagId/:scannerId', scannerHistoryRateLimiter, async (req, res) => {
    try {
        let tag = await prisma.tag.findUnique({ where: { tagId: req.params.tagId } });
        if (!tag) {
            tag = await prisma.tag.findUnique({ where: { id: req.params.tagId } });
        }
        if (!tag) return res.status(404).json({ message: 'Tag not found' });

        const conv = await prisma.conversation.findFirst({
            where: { tagId: tag.id, scannerId: req.params.scannerId }
        });

        if (!conv) return res.json([]);

        // Verify authorization: owner/admin Bearer JWT OR non-blocked signed scannerToken for (tag.id, scannerId)
        let authorizedAsOwnerOrAdmin = false;
        let authorizedAsScanner = false;

        if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
            try {
                const decoded = jwt.verify(req.headers.authorization.split(' ')[1], JWT_SECRET);
                if (isValidAccessTokenPayload(decoded)) {
                    const dbUser = await prisma.user.findUnique({ where: { id: decoded.id }, select: { id: true, role: true } });
                    const isAdmin = dbUser && ['MASTER_ADMIN', 'ADMIN', 'MODERATOR'].includes(dbUser.role);
                    if (dbUser && (String(dbUser.id) === String(tag.ownerId) || isAdmin)) {
                        authorizedAsOwnerOrAdmin = true;
                    }
                }
            } catch {}
        }

        if (!authorizedAsOwnerOrAdmin) {
            const suppliedScannerToken = req.headers['x-scanner-token'] || req.query?.scannerToken;
            if (verifyScannerToken(suppliedScannerToken, tag.id, req.params.scannerId)) {
                // Immediately revoke history access if the owner has blocked this scanner
                const isBlocked = await prisma.blockedScanner.findUnique({
                    where: { ownerId_scannerId: { ownerId: tag.ownerId, scannerId: req.params.scannerId } }
                });
                if (isBlocked) {
                    return res.status(403).json({ error: 'You have been blocked by the owner and cannot access this conversation.' });
                }
                authorizedAsScanner = true;
            }
        }

        if (!authorizedAsOwnerOrAdmin && !authorizedAsScanner) {
            return res.status(401).json({ error: 'Unauthorized: Valid scanner session token required to access conversation history.' });
        }

        const messages = await prisma.message.findMany({
            where: { conversationId: conv.id },
            orderBy: { createdAt: 'asc' }
        });
        res.json(messages);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/messages/admin/direct
router.post('/admin/direct', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN', 'MODERATOR'), async (req, res) => {
  try {
    const { userId, content } = req.body;
    
    const userTags = await prisma.tag.findMany({ where: { ownerId: userId } });
    if (userTags.length === 0) {
      return res.status(400).json({ message: 'User has no active tags to receive messages.' });
    }
    
    let conv = await prisma.conversation.findFirst({
        where: { tagId: userTags[0].id, scannerId: "ADMIN" }
    });
    if (!conv) {
        conv = await prisma.conversation.create({
            data: { tagId: userTags[0].id, scannerId: "ADMIN" }
        });
    }

    const msg = await prisma.message.create({
      data: {
        tagId: userTags[0].id,
        content,
        senderInfo: 'System Admin',
        senderRole: 'owner',
        conversationId: conv.id
      },
      include: { tag: true, conversation: true }
    });
    
    const emitConversationMessage = req.app.get('emitConversationMessage');
    if (emitConversationMessage) {
        emitConversationMessage(conv, userId, msg);
    } else {
        const io = req.app.get('io');
        if (io) {
            const uStr = String(userId);
            io.to(`conv-room-${conv.id}`).to(uStr).to(`user-room-${uStr}`).to('admin-room').emit(`conversation-${conv.id}`, msg);
            io.to(uStr).to(`user-room-${uStr}`).emit(`user-${uStr}-new-message`, msg);
        }
    }

    res.status(201).json({ message: 'Direct message sent to user inbox' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/messages/user/:userId
router.get('/user/:userId', verifyToken, async (req, res) => {
    try {
        const isAdmin = req.user.role === 'MASTER_ADMIN' || req.user.role === 'ADMIN' || req.user.role === 'MODERATOR';
        if (req.user.id !== req.params.userId && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const [owner, tags] = await Promise.all([
            prisma.user.findUnique({ where: { id: req.params.userId }, select: { isPremium: true, role: true } }),
            prisma.tag.findMany({ where: { ownerId: req.params.userId } }),
        ]);
        const tagIds = tags.map(t => t.id);
        const isPaidOrStaff = Boolean(owner?.isPremium || (owner?.role && owner.role !== 'FREE_USER'));
        const retentionDays = isPaidOrStaff ? 30 : 7;
        const retentionCutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 150, 1), 300);
        const messages = await prisma.message.findMany({
            where: {
                tagId: { in: tagIds },
                createdAt: { gte: retentionCutoff },
            },
            include: { tag: true, conversation: true },
            orderBy: { createdAt: 'desc' },
            take: limit
        });
        res.json(messages);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /api/messages/:id
router.delete('/:id', verifyToken, async (req, res) => {
  try {
    const msg = await prisma.message.findUnique({
      where: { id: req.params.id },
      include: { tag: true }
    });
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    const isAdmin = req.user.role === 'MASTER_ADMIN' || req.user.role === 'ADMIN';
    if (msg.tag?.ownerId !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    await prisma.message.delete({
      where: { id: req.params.id }
    });
    res.json({ message: 'Message deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/messages/conversation/:id
router.delete('/conversation/:id', verifyToken, async (req, res) => {
  try {
    const conv = await prisma.conversation.findUnique({ where: { id: req.params.id }, include: { tag: true } });
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (conv.tag.ownerId !== req.user.id) return res.status(403).json({ error: 'Unauthorized' });

    await prisma.conversation.delete({ where: { id: req.params.id } });
    res.json({ message: 'Conversation deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/messages/block — Admin-only scanner block
router.post('/block', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const { scannerId, ownerId, conversationId, reason } = req.body || {};
    if (!scannerId || typeof scannerId !== 'string' || !scannerId.trim()) {
      return res.status(400).json({ error: 'Valid scannerId is required.' });
    }
    let targetOwnerId = typeof ownerId === 'string' && ownerId.trim() ? ownerId.trim() : req.user.id;
    if (!ownerId && conversationId) {
      const conv = await prisma.conversation.findUnique({
        where: { id: String(conversationId) },
        include: { tag: { select: { ownerId: true } } }
      });
      if (conv?.tag?.ownerId) targetOwnerId = conv.tag.ownerId;
    }
    const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    const sharedBlock = req.app.get('blockScannerForOwner');
    if (sharedBlock) {
      await sharedBlock(targetOwnerId, scannerId.trim());
    } else {
      await blockScannerForOwner({
        prisma,
        io: req.app.get('io'),
        activeCalls: req.app.get('activeCalls'),
        redis,
        invalidateBlockCache: req.app.get('invalidateCallBlockCache'),
        ownerId: targetOwnerId,
        scannerId: scannerId.trim()
      });
    }
    await safeCreateRawAuditLog({
      data: {
        adminId: req.user.id,
        action: 'BLOCK_SCANNER',
        entityId: scannerId.trim(),
        details: JSON.stringify({ ownerId: targetOwnerId, scannerId: scannerId.trim(), reason: cleanReason || null, adminRole: req.user.role }),
        ipAddress: req.ip || req.socket.remoteAddress
      }
    });
    res.json({ message: 'User blocked' });
  } catch (error) {
    console.error('[Messages] Block scanner error:', error.message);
    res.status(error.statusCode || 500).json({ error: error.statusCode && error.statusCode < 500 ? error.message : safeErrorMessage(error, 'Failed to block user.') });
  }
});

// POST /api/messages/unblock — Admin-only scanner unblock
router.post('/unblock', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const { scannerId, ownerId, reason } = req.body || {};
    if (!scannerId || typeof scannerId !== 'string' || !scannerId.trim()) {
      return res.status(400).json({ error: 'Valid scannerId is required.' });
    }
    const targetOwnerId = typeof ownerId === 'string' && ownerId.trim() ? ownerId.trim() : req.user.id;
    const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    const sharedUnblock = req.app.get('unblockScannerForOwner');
    if (sharedUnblock) {
      await sharedUnblock(targetOwnerId, scannerId.trim());
    } else {
      await unblockScannerForOwner({
        prisma,
        redis,
        invalidateBlockCache: req.app.get('invalidateCallBlockCache'),
        ownerId: targetOwnerId,
        scannerId: scannerId.trim()
      });
    }
    await safeCreateRawAuditLog({
      data: {
        adminId: req.user.id,
        action: 'UNBLOCK_SCANNER',
        entityId: scannerId.trim(),
        details: JSON.stringify({ ownerId: targetOwnerId, scannerId: scannerId.trim(), reason: cleanReason || null, adminRole: req.user.role }),
        ipAddress: req.ip || req.socket.remoteAddress
      }
    });
    res.json({ message: 'User unblocked' });
  } catch (error) {
    console.error('[Messages] Unblock scanner error:', error.message);
    res.status(error.statusCode || 500).json({ error: error.statusCode && error.statusCode < 500 ? error.message : safeErrorMessage(error, 'Failed to unblock user.') });
  }
});

// GET /api/messages/blocked — Admin-only list
router.get('/blocked', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const targetOwnerId = typeof req.query?.ownerId === 'string' && req.query.ownerId.trim()
      ? req.query.ownerId.trim()
      : req.user.id;
    const blocked = await prisma.blockedScanner.findMany({ where: { ownerId: targetOwnerId }, orderBy: { createdAt: 'desc' } });
    res.json(blocked);
  } catch (error) {
    console.error('[Messages] List blocked scanners error:', error.message);
    res.status(500).json({ error: safeErrorMessage(error, 'Failed to load blocked list.') });
  }
});

// POST /api/messages/conversation/:id/status
router.post('/conversation/:id/status', verifyToken, requireRole('MASTER_ADMIN', 'ADMIN'), async (req, res) => {
  try {
    const { status } = req.body;
    const conv = await prisma.conversation.update({
      where: { id: req.params.id },
      data: { status },
      include: { tag: { select: { ownerId: true } } }
    });
    
    const io = req.app.get('io');
    if (io) {
      const ownerStr = conv.tag?.ownerId ? String(conv.tag.ownerId) : null;
      let target = io.to(`conv-room-${conv.id}`)
        .to(`scanner-room-${conv.tagId}-${conv.scannerId}`)
        .to('admin-room');
      if (ownerStr) {
        target = target.to(ownerStr).to(`user-room-${ownerStr}`);
      }
      target.emit(`conversation-${conv.id}`, { action: 'status_changed', status });
    }
    
    res.json({ message: `Conversation ${status}`, conversation: conv });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
