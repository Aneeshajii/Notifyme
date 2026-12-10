const { detectPayloadThreats } = require('../services/threatDetectionService');
const { recordSecurityIncident } = require('../services/securityAuditService');

const SELF_PROFILE_PROTECTED_PATH_REGEX = /^\/api\/auth\/(?:profile|me|update-profile)$/i;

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

    const isSelfProfileMutation =
      ['PUT', 'PATCH', 'POST'].includes(req.method) && SELF_PROFILE_PROTECTED_PATH_REGEX.test(path);
    const isAdminCaller = req.user && ['MASTER_ADMIN', 'ADMIN'].includes(req.user.role);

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

    // Fire-and-forget security incident (never delays or crashes request)
    setImmediate(() => {
      recordSecurityIncident({
        userId: req.user?.id || null,
        threatCategory: top.category,
        reason: top.reason,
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
