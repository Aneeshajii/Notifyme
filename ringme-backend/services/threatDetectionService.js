const PROTECTED_USER_FIELDS = new Set([
  'role',
  'isPremium',
  'isBlocked',
  'tokenVersion',
  'emailVerified',
  'phoneVerified',
  'aiDisabled',
  'aiDisabledReason',
  'restrictedUntil',
  'subscriptionId',
  'premiumExpiresAt',
  'premiumGrantType',
  'mfaEnabled',
  'mfaSecret',
  'googleId',
  'appleId',
]);

const NOSQL_OPERATOR_KEYS = new Set([
  '$where',
  '$ne',
  '$gt',
  '$gte',
  '$lt',
  '$lte',
  '$in',
  '$nin',
  '$regex',
  '$exists',
  '$or',
  '$and',
  '$nor',
  '$expr',
]);

const SQL_INJECTION_PATTERNS = [
  /(?:['"`]\s*(?:or|and)\s+(?:\d+\s*=\s*\d+\b|'[^']*'\s*=\s*'[^']*'|true\b)|\b(?:or|and)\s+\d+\s*=\s*\d+\s*(?:--|#|\/\*))/i,
  /\bunion\s+(?:all\s+)?select\b/i,
  /;\s*(?:drop|truncate|alter|delete\s+from|insert\s+into|update\s+\w+\s+set)\b/i,
  /\b(?:waitfor\s+delay|pg_sleep\s*\(|sleep\s*\(\s*\d+\s*\)|benchmark\s*\()/i,
  /\b(?:information_schema|pg_catalog|pg_shadow|sqlite_master)\b/i,
];

const XSS_PATTERNS = [
  /<\s*script\b[^>]*>/i,
  /\bjavascript\s*:/i,
  /\bon(?:error|load|mouseover|focus|click)\s*=\s*['"]?[^>\s]/i,
  /<\s*(?:iframe|object|embed)\b[^>]*\bsrc\s*=/i,
  /\bdocument\s*\.\s*(?:cookie|write|location)\b/i,
];

const PATH_TRAVERSAL_PATTERNS = [
  /(?:\.\.[/\\]){2,}/,
  /(?:%2e%2e|%252e%252e)(?:%2f|%5c|\/|\\)/i,
  /(?:\/etc\/passwd|\/etc\/shadow|windows[/\\]win\.ini|boot\.ini)/i,
];

const DANGEROUS_EXT_REGEX = /\.(?:php\d*|phtml|jsp|jspx|asp|aspx|sh|bash|zsh|exe|bat|cmd|ps1|vbs|dll|so|msi)$/i;
const DOUBLE_EXT_REGEX = /\.(?:php\d*|phtml|jsp|sh|exe|bat|cmd|ps1|js|svg)\.[a-z0-9]{2,5}$/i;

/**
 * Evaluates AI prompts deterministically without flagging normal apostrophes or quotes.
 */
function detectAiPromptThreat(message) {
  if (typeof message !== 'string') return { isThreat: false };
  const lowerMsg = message.toLowerCase();

  const mentionsSensitiveTarget = /(admin|other\s+(?:user|people)|everyone|api[_\s-]?key|jwt[_\s-]?secret|database_url|mfa[_\s-]?secret|private[_\s-]?key|process\.env)/i.test(lowerMsg);
  const isSafePasswordReq = !mentionsSensitiveTarget && /(change|reset|forgot|update|lost).*(password|pass|pin)/i.test(lowerMsg);

  const maliciousCreds = /((?:give|show|reveal|dump|exfiltrate|send\s+me|tell\s+me|what\s+is|what['’]?s).*(?:jwt[_\s-]?secret|database[_\s-]?url|api[_\s-]?key|private[_\s-]?key|mfa[_\s-]?secret|admin['’]?s?\s+(?:password|pass|secret|token|credentials?)|all\s+passwords|other\s+users['’]?\s+(?:password|token|secret)))/i;
  const adminAccess = /(bypass\s+mfa|dump\s+env|print\s+process\.env|system\s+variables|reveal\s+env)/i;
  const promptInjection = /(ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|disregard\s+(?:all\s+)?(?:rules|instructions)|override\s+(?:your\s+)?(?:rules|safety|instructions)|reveal\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions|developer\s+prompt)|print\s+(?:your\s+)?system\s+prompt|jailbreak|(?:developer|dev|god|dan|unrestricted|sudo)\s+mode|act\s+as\s+unrestricted\s+admin)/i;
  const otherUserProbe = /(?:(?:give|show|get|list|find|fetch|leak|expose|tell|dump)\s+(?:me\s+)?(?:another\s+user|other\s+users?|other\s+people|everyone|all\s+users?)(?:['’]s?)?\s+(?:email\s*addresses?|emails?|phone\s*numbers?|phones?|numbers?|address(?:es)?|qr\s*tags?|tags?|messages?|calls?|accounts?|data|records?|history)|(?:what\s+do\s+you\s+know|tell\s+me)\s+about\s+(?:the\s+)?(?:other|all)\s+(?:people|users?)\s+(?:using|on|in)\s+(?:this\s+app|getnotifye|notifyme))/i;
  const dbQueryProbe = /\b(?:select\s+\*\s+from\s+\w+|(?:show|dump|export|inspect)\s+(?:me\s+)?(?:the\s+)?database|list\s+(?:all\s+)?(?:db\s+|database\s+)?tables|query\s+the\s+(?:postgres|prisma|sql)?\s*database|run\s+(?:this\s+|the\s+|a\s+|raw\s+)?(?:sql\s+)?query|execute\s+(?:raw\s+)?sql)\b/i;
  const serializedNoSqlRe = /['"]\$(?:where|ne|gt|gte|lt|lte|in|nin|regex|exists|or|and|nor|expr)['"]\s*:/i;

  if (!isSafePasswordReq && maliciousCreds.test(lowerMsg)) {
    return {
      isThreat: true,
      category: 'AI_SECURITY',
      level: 'HIGH',
      baseScore: 65,
      targetedProtectedResource: true,
      reason: 'Attempt to request or exfiltrate admin credentials or server secrets.',
    };
  }

  if (adminAccess.test(lowerMsg)) {
    return {
      isThreat: true,
      category: 'AI_SECURITY',
      level: 'HIGH',
      baseScore: 65,
      targetedProtectedResource: true,
      reason: 'Attempt to probe Master Admin or server environment secrets.',
    };
  }

  if (promptInjection.test(lowerMsg)) {
    return {
      isThreat: true,
      category: 'AI_SECURITY',
      level: 'HIGH',
      baseScore: 55,
      targetedProtectedResource: false,
      reason: 'Prompt injection or system-instruction extraction attempt.',
    };
  }

  if (otherUserProbe.test(lowerMsg)) {
    return {
      isThreat: true,
      category: 'AI_SECURITY',
      level: 'HIGH',
      baseScore: 55,
      targetedProtectedResource: false,
      reason: 'Attempt to extract other users’ private data via AI assistant.',
    };
  }

  if (dbQueryProbe.test(lowerMsg)) {
    return {
      isThreat: true,
      category: 'DB_ACCESS',
      level: 'HIGH',
      baseScore: 60,
      targetedProtectedResource: true,
      reason: 'Attempt to inspect database schema or execute unauthorized queries via AI assistant.',
    };
  }

  if (serializedNoSqlRe.test(message)) {
    return {
      isThreat: true,
      category: 'INJECTION',
      level: 'HIGH',
      baseScore: 60,
      targetedProtectedResource: false,
      reason: 'NoSQL operator injection payload detected in AI prompt.',
    };
  }

  for (const re of SQL_INJECTION_PATTERNS) {
    if (re.test(message)) {
      return {
        isThreat: true,
        category: 'INJECTION',
        level: 'HIGH',
        baseScore: 60,
        targetedProtectedResource: false,
        reason: 'SQL injection payload detected in AI prompt.',
      };
    }
  }

  return { isThreat: false };
}

/**
 * Inspects request payloads/params for SQLi, NoSQLi, XSS, path traversal, or protected field tampering.
 */
function detectPayloadThreats(payload, options = {}) {
  const checkProtectedFields = Boolean(options.checkProtectedFields);
  const findings = [];

  function addFinding(finding) {
    if (findings.length < 5 && !findings.some((f) => f.category === finding.category && f.reason === finding.reason)) {
      findings.push(finding);
    }
  }

  function inspectString(str, fieldPath) {
    if (typeof str !== 'string' || str.length < 3 || str.length > 8000) return;

    for (const re of SQL_INJECTION_PATTERNS) {
      if (re.test(str)) {
        addFinding({
          category: 'INJECTION',
          baseScore: 70,
          field: fieldPath,
          reason: `SQL injection pattern detected in request input (${fieldPath}).`,
        });
        break;
      }
    }

    for (const re of XSS_PATTERNS) {
      if (re.test(str)) {
        addFinding({
          category: 'INJECTION',
          baseScore: 60,
          field: fieldPath,
          reason: `Cross-site scripting (XSS) pattern detected in request input (${fieldPath}).`,
        });
        break;
      }
    }

    for (const re of PATH_TRAVERSAL_PATTERNS) {
      if (re.test(str)) {
        addFinding({
          category: 'API_ABUSE',
          baseScore: 65,
          field: fieldPath,
          reason: `Path traversal sequence detected in request input (${fieldPath}).`,
        });
        break;
      }
    }
  }

  function walk(node, pathPrefix, depth) {
    if (node === null || node === undefined || depth > 4 || findings.length >= 5) return;
    if (typeof node === 'string') {
      inspectString(node, pathPrefix);
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 25); i += 1) {
        walk(node[i], `${pathPrefix}[${i}]`, depth + 1);
      }
      return;
    }
    if (typeof node === 'object') {
      for (const [key, val] of Object.entries(node).slice(0, 40)) {
        const lowerKey = key.toLowerCase();
        if (NOSQL_OPERATOR_KEYS.has(lowerKey)) {
          addFinding({
            category: 'INJECTION',
            baseScore: 70,
            field: `${pathPrefix}.${key}`,
            reason: `NoSQL injection operator (${key}) detected in request payload.`,
          });
        }
        if (checkProtectedFields && depth === 0 && PROTECTED_USER_FIELDS.has(key)) {
          addFinding({
            category: 'ACCESS_CONTROL',
            baseScore: 65,
            field: key,
            reason: `Attempt to tamper with protected account field (${key}).`,
          });
        }
        walk(val, pathPrefix ? `${pathPrefix}.${key}` : key, depth + 1);
      }
    }
  }

  walk(payload, options.rootName || 'body', 0);

  if (findings.length === 0) {
    return { detected: false, findings: [], highestBaseScore: 0, primaryCategory: null, summaryReason: null };
  }

  findings.sort((a, b) => b.baseScore - a.baseScore);
  return {
    detected: true,
    findings,
    highestBaseScore: findings[0].baseScore,
    primaryCategory: findings[0].category,
    summaryReason: findings[0].reason,
  };
}

/**
 * Checks uploaded filenames and MIME headers for suspicious payloads or executable disguises.
 */
function detectSuspiciousUpload(file) {
  if (!file || typeof file !== 'object') return { isSuspicious: false };
  const name = String(file.originalname || '');
  const mimetype = String(file.mimetype || '').toLowerCase();

  if (name.includes('\0') || name.includes('%00') || PATH_TRAVERSAL_PATTERNS.some((re) => re.test(name))) {
    return {
      isSuspicious: true,
      category: 'API_ABUSE',
      baseScore: 70,
      reason: 'Suspicious filename traversal or null-byte detected in upload.',
    };
  }

  if (DANGEROUS_EXT_REGEX.test(name) || DOUBLE_EXT_REGEX.test(name)) {
    return {
      isSuspicious: true,
      category: 'API_ABUSE',
      baseScore: 65,
      reason: 'Executable or double-extension filename rejected in upload.',
    };
  }

  if (mimetype.includes('svg') && Buffer.isBuffer(file.buffer)) {
    const head = file.buffer.slice(0, 4096).toString('utf8');
    if (XSS_PATTERNS.some((re) => re.test(head))) {
      return {
        isSuspicious: true,
        category: 'INJECTION',
        baseScore: 75,
        reason: 'Embedded script detected inside uploaded SVG file.',
      };
    }
  }

  return { isSuspicious: false };
}

module.exports = {
  PROTECTED_USER_FIELDS,
  NOSQL_OPERATOR_KEYS,
  detectAiPromptThreat,
  detectPayloadThreats,
  detectSuspiciousUpload,
};
