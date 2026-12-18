const defaultPrisma = require('../prismaClient');
const defaultRedis = require('../redisClient');
const defaultFcmService = require('./fcmService');
const { sanitizeControlChars, redactSensitiveText } = require('./logSanitizer');

const EMAIL_COOLDOWN_SECONDS = 300;
const localEmailCooldown = new Map();

async function shouldSendEmailForGroup(groupKey, redis) {
  const key = `sec:notify:email:${groupKey || 'global'}`;
  if (redis && redis.status === 'ready') {
    try {
      const res = await redis.set(key, '1', 'EX', EMAIL_COOLDOWN_SECONDS, 'NX');
      return res === 'OK';
    } catch {
      // Fallback below
    }
  }
  const now = Date.now();
  const prev = localEmailCooldown.get(key) || 0;
  if (prev > now) return false;
  if (localEmailCooldown.size > 1000) {
    const k = localEmailCooldown.keys().next().value;
    if (k) localEmailCooldown.delete(k);
  }
  localEmailCooldown.set(key, now + EMAIL_COOLDOWN_SECONDS * 1000);
  return true;
}

async function sendCriticalAlertEmail(alert, deps = {}) {
  const recipient = (process.env.CRITICAL_ALERT_EMAIL || process.env.MASTER_ADMIN_EMAIL || '').trim();
  const apiKey = (process.env.SMTP_PASS || '').trim();
  if (!recipient || !apiKey) return { sent: false, reason: 'email_not_configured' };

  const fetchImpl = deps.fetch || global.fetch;
  if (typeof fetchImpl !== 'function') return { sent: false, reason: 'fetch_unavailable' };

  const allowed = await shouldSendEmailForGroup(alert.incidentGroupKey || alert.id, deps.redis || defaultRedis);
  if (!allowed) return { sent: false, reason: 'cooldown_active' };

  const escapeHtml = (val) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const safeAlertId = escapeHtml(alert.id);
  const safeUserId = escapeHtml(alert.userId || 'Anonymous / Pre-Auth');
  const safeRiskLevel = escapeHtml(alert.riskLevel);
  const safeReason = escapeHtml(sanitizeControlChars(alert.reason || 'Critical security alert'));
  const safeCategory = escapeHtml(sanitizeControlChars(alert.threatCategory || 'SECURITY'));
  const safeEndpoint = escapeHtml(sanitizeControlChars(alert.affectedEndpoint || 'N/A'));
  const safeExplanation = escapeHtml(redactSensitiveText(alert.explanation || '', { maxLength: 200 }));

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #fecaca; border-radius: 10px; background: #fff;">
      <h2 style="color: #b91c1c; margin-top: 0;">CRITICAL Security Alert — GetNotifye</h2>
      <p><strong>Alert ID:</strong> ${safeAlertId}</p>
      <p><strong>Category:</strong> ${safeCategory}</p>
      <p><strong>Risk Score:</strong> ${Number(alert.riskScore ?? 80)}/100 (${safeRiskLevel})</p>
      <p><strong>Target User ID:</strong> ${safeUserId}</p>
      <p><strong>Endpoint:</strong> ${safeEndpoint}</p>
      <p><strong>Reason:</strong> ${safeReason}</p>
      ${safeExplanation ? `<p><strong>Summary:</strong> ${safeExplanation}</p>` : ''}
      <p style="color: #64748b; font-size: 12px;">Review and respond in the Master Admin Portal → Security Alerts.</p>
    </div>
  `;

  try {
    const resp = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.SMTP_FROM || 'GetNotifye Security <no-reply@getnotifye.com>',
        to: recipient,
        subject: `[CRITICAL] Security Alert: ${safeCategory} (${alert.id.slice(0, 8)})`,
        html,
      }),
    });
    return { sent: resp.ok, status: resp.status };
  } catch (err) {
    console.warn('[MasterAdminNotifier] Email alert delivery failed:', err?.message || err);
    return { sent: false, reason: 'send_failed' };
  }
}

async function sendCriticalAlertPush(alert, deps = {}) {
  if (String(process.env.CRITICAL_ALERT_PUSH_ENABLED || 'true').toLowerCase() === 'false') {
    return { sent: 0, reason: 'disabled' };
  }

  const fcmService = deps.fcmService || defaultFcmService;
  if (!fcmService || typeof fcmService.isConfigured !== 'function' || !fcmService.isConfigured()) {
    return { sent: 0, reason: 'fcm_not_configured' };
  }

  const prisma = deps.prisma || defaultPrisma;
  try {
    const masterAdmins = await prisma.user.findMany({
      where: { role: 'MASTER_ADMIN', isBlocked: false },
      select: { id: true },
    });
    if (!masterAdmins.length) return { sent: 0, reason: 'no_master_admin' };

    const devices = await prisma.device.findMany({
      where: {
        userId: { in: masterAdmins.map((u) => u.id) },
        isActive: true,
        fcmToken: { not: null },
      },
      select: { fcmToken: true },
      take: 10,
    });

    let sent = 0;
    for (const dev of devices) {
      if (!dev.fcmToken) continue;
      const res = await fcmService.sendDataMessage(dev.fcmToken, {
        android: { ttl: 45000 },
        data: {
          type: 'SECURITY_ALERT_CRITICAL',
          alertId: alert.id,
          riskLevel: alert.riskLevel || 'CRITICAL',
          riskScore: String(alert.riskScore ?? 85),
          threatCategory: String(alert.threatCategory || 'SECURITY'),
          timestamp: new Date().toISOString(),
        },
      });
      if (res?.ok) sent += 1;
    }
    return { sent };
  } catch (err) {
    console.warn('[MasterAdminNotifier] FCM push alert failed:', err?.message || err);
    return { sent: 0, reason: 'push_error' };
  }
}

/**
 * Emits real-time Socket.IO events strictly to authenticated 'master-admin-room',
 * and triggers external Master Admin notifications for CRITICAL incidents.
 */
async function notifyMasterAdminSecurityAlert({ io, alert, isEscalatedOrNew = true, userSummary = null }, deps = {}) {
  if (!alert) return;

  try {
    if (io && typeof io.to === 'function') {
      const safePayload = {
        id: alert.id,
        userId: alert.userId || null,
        username: userSummary?.name || null,
        riskLevel: alert.riskLevel,
        riskScore: alert.riskScore ?? 50,
        threatCategory: alert.threatCategory || 'SECURITY',
        reason: sanitizeControlChars(alert.reason || ''),
        explanation: redactSensitiveText(alert.explanation || '', { maxLength: 200 }),
        status: alert.status || 'new',
        affectedEndpoint: alert.affectedEndpoint || null,
        occurrenceCount: alert.occurrenceCount || 1,
        requestId: alert.requestId || null,
        createdAt: alert.createdAt,
        updatedAt: alert.updatedAt,
      };
      io.to('master-admin-room').emit(isEscalatedOrNew ? 'security:alert:new' : 'security:alert:updated', safePayload);
    }

    if (alert.riskLevel === 'CRITICAL' && isEscalatedOrNew) {
      await Promise.allSettled([
        sendCriticalAlertPush(alert, deps),
        sendCriticalAlertEmail(alert, deps),
      ]);
    }
  } catch (err) {
    console.warn('[MasterAdminNotifier] Unexpected notification failure:', err?.message || err);
  }
}

module.exports = {
  notifyMasterAdminSecurityAlert,
  sendCriticalAlertEmail,
  sendCriticalAlertPush,
};
