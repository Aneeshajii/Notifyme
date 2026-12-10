const defaultPrisma = require('../prismaClient');
const defaultRedis = require('../redisClient');
const { sanitizeControlChars, redactSensitiveText, redactMetadata } = require('../utils/logSanitizer');
const {
  classifyRiskScore,
  computeRiskScore,
  incrementAttemptCounter,
  isAutoSuspendEnabled,
} = require('./riskScoringService');
const { notifyMasterAdminSecurityAlert } = require('../utils/masterAdminNotifier');

let monitoringFailureCount = 0;

function getMonitoringStats() {
  return { monitoringFailureCount };
}

function getDedupeWindowSeconds() {
  const val = Number.parseInt(process.env.SECURITY_ALERT_DEDUPE_WINDOW_SECONDS || '600', 10);
  return Number.isFinite(val) && val > 0 ? val : 600;
}

function extractRequestContext(req) {
  if (!req || typeof req !== 'object') {
    return {
      ipAddress: null,
      deviceInfo: null,
      platform: null,
      requestId: null,
      endpoint: null,
    };
  }
  const meta = req.clientMeta || {};
  return {
    ipAddress: meta.ip || sanitizeControlChars(req.ip || req.socket?.remoteAddress || '').slice(0, 64) || null,
    deviceInfo: meta.deviceInfo || sanitizeControlChars(req.headers?.['user-agent'] || '').slice(0, 180) || null,
    platform: meta.platform || sanitizeControlChars(req.headers?.['x-platform'] || '').slice(0, 32) || null,
    requestId: req.requestId || meta.requestId || null,
    endpoint: meta.endpoint || sanitizeControlChars(`${req.method || ''} ${(req.originalUrl || req.url || '').split('?')[0]}`).slice(0, 160) || null,
  };
}

/**
 * Records an append-only AuditLog entry safely and asynchronously without blocking or crashing the caller.
 */
async function recordAuditEvent(params, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  try {
    const reqMeta = extractRequestContext(params.req);
    const sanitizedDetails = params.details !== undefined
      ? (typeof params.details === 'string'
        ? redactSensitiveText(params.details, { maxLength: 600 })
        : JSON.stringify(redactMetadata(params.details)))
      : null;

    const riskScore = Number.isFinite(Number(params.riskScore)) ? Math.max(0, Math.min(100, Math.round(Number(params.riskScore)))) : 0;
    const riskLevel = params.riskLevel || classifyRiskScore(riskScore);

    const record = await prisma.auditLog.create({
      data: {
        adminId: sanitizeControlChars(params.actorId || params.adminId || params.userId || 'SYSTEM').slice(0, 100),
        userId: params.userId ? String(params.userId) : null,
        action: sanitizeControlChars(params.action || 'UNKNOWN_ACTION').slice(0, 100),
        eventType: params.eventType ? sanitizeControlChars(params.eventType).slice(0, 64) : null,
        actionDescription: params.actionDescription ? redactSensitiveText(params.actionDescription, { maxLength: 250 }) : null,
        entityId: params.entityId ? String(params.entityId) : (params.userId ? String(params.userId) : null),
        details: sanitizedDetails,
        ipAddress: params.ipAddress || reqMeta.ipAddress,
        deviceInfo: params.deviceInfo || reqMeta.deviceInfo,
        platform: params.platform || reqMeta.platform,
        requestId: params.requestId || reqMeta.requestId,
        status: params.status || 'SUCCESS',
        riskLevel,
        riskScore,
        detectionReason: params.detectionReason ? redactSensitiveText(params.detectionReason, { maxLength: 240 }) : null,
        alertId: params.alertId ? String(params.alertId) : null,
      },
    });
    return record;
  } catch (err) {
    monitoringFailureCount += 1;
    console.error(`[SecurityAuditFailure] Failed to persist audit log (#${monitoringFailureCount}):`, err?.message || err);
    return null;
  }
}

/**
 * Fire-and-forget wrapper for non-critical audit logging on latency-sensitive routes.
 */
function recordAuditEventAsync(params, deps = {}) {
  setImmediate(() => {
    recordAuditEvent(params, deps).catch(() => {});
  });
}

/**
 * Evaluates risk score with Redis frequency counters, deduplicates into active incidents when appropriate,
 * always records an append-only AuditLog linked to the alert, and notifies Master Admin in real time.
 * Never throws or disrupts the calling request on monitoring failure.
 */
async function recordSecurityIncident(params, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const redis = deps.redis || defaultRedis;
  const notifier = deps.notifyMasterAdminSecurityAlert || notifyMasterAdminSecurityAlert;

  try {
    const reqMeta = extractRequestContext(params.req);
    const actorKey = params.userId ? `u:${params.userId}` : `ip:${params.ipAddress || reqMeta.ipAddress || 'unknown'}`;
    const dedupeWindowSec = getDedupeWindowSeconds();
    const category = sanitizeControlChars(params.threatCategory || 'SUSPICIOUS_USER').slice(0, 50);

    const freqCount = await incrementAttemptCounter({
      redis,
      key: `sec:freq:${actorKey}:${category}`,
      windowSeconds: dedupeWindowSec,
    });

    const multiFreqCount = await incrementAttemptCounter({
      redis,
      key: `sec:freq:${actorKey}:all`,
      windowSeconds: dedupeWindowSec,
    });

    const riskScore = computeRiskScore({
      baseScore: params.baseScore ?? 45,
      repeatedAttempts: Math.max(freqCount, Number(params.repeatedAttempts) || 1),
      targetedProtectedResource: Boolean(params.targetedProtectedResource),
      accessDenied: Boolean(params.accessDenied),
      multipleCategories: multiFreqCount > freqCount && freqCount >= 2,
    });

    const riskLevel = params.forceRiskLevel || classifyRiskScore(riskScore);
    const affectedEndpoint = sanitizeControlChars(params.affectedEndpoint || reqMeta.endpoint || '').slice(0, 160) || null;
    const incidentGroupKey = sanitizeControlChars(
      params.dedupeKey || `${actorKey}:${category}:${affectedEndpoint || 'general'}`
    ).slice(0, 160);

    const safeReason = redactSensitiveText(params.reason || 'Suspicious security activity detected.', { maxLength: 240 });
    const safeSnippet = params.snippet ? redactSensitiveText(params.snippet, { maxLength: 200 }) : null;
    const safeExplanation = params.explanation
      ? redactSensitiveText(params.explanation, { maxLength: 320 })
      : (safeSnippet ? `Redacted snippet: "${safeSnippet}"` : safeReason);

    const cutoff = new Date(Date.now() - dedupeWindowSec * 1000);
    const existingOpenAlert = await prisma.securityAlert.findFirst({
      where: {
        incidentGroupKey,
        status: { in: ['new', 'investigating'] },
        updatedAt: { gte: cutoff },
      },
      orderBy: { createdAt: 'desc' },
    });

    let alert;
    let isNewOrEscalated = false;

    if (existingOpenAlert) {
      const mergedScore = Math.max(existingOpenAlert.riskScore || 0, riskScore);
      const mergedLevel = classifyRiskScore(mergedScore);
      const escalatedToCritical = existingOpenAlert.riskLevel !== 'CRITICAL' && mergedLevel === 'CRITICAL';
      const escalatedToHigh = existingOpenAlert.riskLevel === 'MEDIUM' && mergedLevel === 'HIGH';

      alert = await prisma.securityAlert.update({
        where: { id: existingOpenAlert.id },
        data: {
          occurrenceCount: { increment: 1 },
          lastOccurredAt: new Date(),
          riskScore: mergedScore,
          riskLevel: mergedLevel,
          requestId: reqMeta.requestId || existingOpenAlert.requestId,
          ipAddress: params.ipAddress || reqMeta.ipAddress || existingOpenAlert.ipAddress,
          deviceInfo: reqMeta.deviceInfo || existingOpenAlert.deviceInfo,
        },
      });
      isNewOrEscalated = escalatedToCritical || escalatedToHigh;
    } else {
      alert = await prisma.securityAlert.create({
        data: {
          userId: params.userId ? String(params.userId) : null,
          riskLevel,
          riskScore,
          threatCategory: category,
          reason: safeReason,
          explanation: safeExplanation,
          ipAddress: params.ipAddress || reqMeta.ipAddress,
          deviceInfo: reqMeta.deviceInfo,
          affectedEndpoint,
          requestId: reqMeta.requestId,
          incidentGroupKey,
          occurrenceCount: 1,
          lastOccurredAt: new Date(),
          status: 'new',
        },
      });
      isNewOrEscalated = true;
    }

    // Always append a distinct immutable audit entry linked to this alert
    const auditLog = await recordAuditEvent(
      {
        actorId: params.actorId || 'SYSTEM_SECURITY',
        userId: params.userId ? String(params.userId) : null,
        action: params.auditAction || `SECURITY_${category}`,
        eventType: category,
        actionDescription: safeReason,
        entityId: params.userId ? String(params.userId) : null,
        details: {
          ...(params.metadata || {}),
          ...(safeSnippet ? { snippet: safeSnippet } : {}),
          alertId: alert.id,
          occurrenceCount: alert.occurrenceCount,
          endpoint: affectedEndpoint,
          autoSuspendActive: isAutoSuspendEnabled(),
        },
        ipAddress: params.ipAddress || reqMeta.ipAddress,
        deviceInfo: reqMeta.deviceInfo,
        platform: reqMeta.platform,
        requestId: reqMeta.requestId,
        status: params.status || (params.accessDenied ? 'BLOCKED' : 'FAILURE'),
        riskLevel: alert.riskLevel,
        riskScore: alert.riskScore,
        detectionReason: safeReason,
        alertId: alert.id,
      },
      { prisma }
    );

    if (auditLog && !alert.auditLogId) {
      await prisma.securityAlert
        .update({ where: { id: alert.id }, data: { auditLogId: auditLog.id } })
        .catch(() => {});
    }

    // Real-time alert to Master Admin ONLY for HIGH/CRITICAL or newly grouped high-risk alerts
    if (alert.riskLevel === 'HIGH' || alert.riskLevel === 'CRITICAL') {
      const io = params.io || (params.app && typeof params.app.get === 'function' ? params.app.get('io') : null);
      let userSummary = null;
      if (alert.userId) {
        userSummary = await prisma.user
          .findUnique({ where: { id: alert.userId }, select: { id: true, name: true } })
          .catch(() => null);
      }
      await notifier(
        { io, alert, isEscalatedOrNew: isNewOrEscalated, userSummary },
        { prisma, redis }
      );
    }

    // Note: Auto-suspension is strictly OFF by default (AUTO_SUSPEND_ON_ABUSE=false)
    if (isAutoSuspendEnabled() && alert.riskLevel === 'CRITICAL' && alert.userId && params.allowAutoSuspend !== false) {
      const target = await prisma.user
        .findUnique({ where: { id: alert.userId }, select: { id: true, role: true, restrictedUntil: true } })
        .catch(() => null);
      if (target && target.role !== 'MASTER_ADMIN') {
        await prisma.user
          .update({
            where: { id: target.id },
            data: {
              restrictedUntil: new Date(Date.now() + 60 * 60 * 1000),
              restrictionReason: `Auto-restricted due to critical alert ${alert.id}`,
            },
          })
          .catch(() => {});
      }
    }

    return { alert, auditLog, deduplicated: Boolean(existingOpenAlert), riskScore: alert.riskScore, riskLevel: alert.riskLevel };
  } catch (err) {
    monitoringFailureCount += 1;
    console.error(`[SecurityAuditFailure] Failed to process security incident (#${monitoringFailureCount}):`, err?.message || err);
    return null;
  }
}

async function anonymizeUserSecurityAlerts(userId, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  if (!userId) return { anonymizedHighCritical: 0, deletedLowMedium: 0 };
  const targetId = String(userId);
  const now = new Date();

  const updated = await prisma.securityAlert.updateMany({
    where: {
      userId: targetId,
      riskLevel: { in: ['CRITICAL', 'HIGH'] },
    },
    data: {
      userId: null,
      anonymizedAt: now,
      ipAddress: null,
      deviceInfo: null,
      conversationRef: null,
    },
  });

  const deleted = await prisma.securityAlert.deleteMany({
    where: {
      userId: targetId,
      riskLevel: { in: ['LOW', 'MEDIUM'] },
    },
  });

  return {
    anonymizedHighCritical: updated?.count || 0,
    deletedLowMedium: deleted?.count || 0,
  };
}

async function safeCreateRawAuditLog(createArgs, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  try {
    return await prisma.auditLog.create(createArgs);
  } catch (err) {
    monitoringFailureCount += 1;
    console.error(`[SecurityAuditFailure] Failed to persist audit log (#${monitoringFailureCount}):`, err?.message || err);
    return null;
  }
}

module.exports = {
  recordAuditEvent,
  recordAuditEventAsync,
  recordSecurityIncident,
  safeCreateRawAuditLog,
  anonymizeUserSecurityAlerts,
  getMonitoringStats,
  extractRequestContext,
};
