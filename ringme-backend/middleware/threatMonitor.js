const jwt = require('jsonwebtoken');
const { JWT_SECRET, isValidAccessTokenPayload } = require('./auth');
const { detectPayloadThreats } = require('../services/threatDetectionService');
const { recordSecurityIncident } = require('../services/securityAuditService');
const { redactSensitiveText } = require('../utils/logSanitizer');

const SELF_PROFILE_PROTECTED_PATH_REGEX = /^\/api\/auth\/(?:profile|me|update-profile)(?:\/[^/]+)?$/i;

function resolvePreRouteActor(req) {
  if (req.user?.id) return { userId: req.user.id, role: req.user.role || null };
  try {
    const authHeader = req.headers?.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      if (isValidAccessTokenPayload(decoded)) {
        return { userId: String(decoded.id), role: decoded.role || null };
      }
    }
  } catch {}
  return { userId: null, role: null };
}

/**
 * Lightweight, non-blocking request threat detector for SQLi, NoSQLi, XSS, path traversal,
 * and protected self-account field tampering. Skips webhook signature routes and static files.
 */
function threatMonitorMiddleware(req, res, next) {
  try {
    const path = (req.originalUrl || req.url || '').split('?')[0];
    if (!path.startsWith('/api/') || path.includes('webhook') || path.includes('exotel-callback')) {
      return next();
    }

    const actor = resolvePreRouteActor(req);
    const isSelfProfileMutation =
      ['PUT', 'PATCH', 'POST'].includes(req.method) && SELF_PROFILE_PROTECTED_PATH_REGEX.test(path);
    const isAdminCaller = actor.role && ['MASTER_ADMIN', 'ADMIN'].includes(actor.role);

    const bodyScan = req.body && typeof req.body === 'object'
      ? detectPayloadThreats(req.body, {
          rootName: 'body',
          checkProtectedFields: isSelfProfileMutation && !isAdminCaller,
        })
      : { detected: false };

    const queryScan = req.query && typeof req.query === 'object'
      ? detectPayloadThreats(req.query, { rootName: 'query', checkProtectedFields: false })
      : { detected: false };

    const combinedFindings = [...(bodyScan.findings || []), ...(queryScan.findings || [])];
    if (combinedFindings.length === 0) {
      return next();
    }

    combinedFindings.sort((a, b) => b.baseScore - a.baseScore);
    const top = combinedFindings[0];
    const hasHighConfidenceBlock = combinedFindings.some(
      (f) => f.category === 'INJECTION' || f.category === 'ACCESS_CONTROL'
    );

    const rawSnippetInput = typeof req.body?.message === 'string'
      ? req.body.message
      : JSON.stringify(req.body || req.query || {});
    const safeSnippet = redactSensitiveText(rawSnippetInput, { maxLength: 200 });

    // Fire-and-forget security incident (never delays or crashes request)
    setImmediate(() => {
      recordSecurityIncident({
        userId: actor.userId,
        threatCategory: top.category,
        reason: top.reason,
        snippet: safeSnippet,
        explanation: `${top.reason} (${combinedFindings.length} indicator(s) on ${path})`,
        baseScore: top.baseScore,
        affectedEndpoint: `${req.method} ${path}`,
        targetedProtectedResource: top.category === 'ACCESS_CONTROL' || path.startsWith('/api/admin'),
        accessDenied: hasHighConfidenceBlock,
        metadata: {
          method: req.method,
          fields: combinedFindings.map((f) => f.field),
        },
        req,
        app: req.app,
      }).catch(() => {});
    });

    if (hasHighConfidenceBlock) {
      return res.status(400).json({
        error: 'Request rejected due to unsafe input pattern.',
      });
    }

    return next();
  } catch {
    // Monitoring failures must never block or crash application requests
    return next();
  }
}

module.exports = {
  threatMonitorMiddleware,
};
