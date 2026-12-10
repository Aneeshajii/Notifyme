const SENSITIVE_KEY_REGEX = /^(password|pass|pwd|secret|token|access_?token|refresh_?token|id_?token|mfa_?secret|otp|otp_?hash|pendingEmailOtpHash|fcm_?token|apns_?voip_?token|expo_?push_?token|api_?key|authorization|cookie|set-cookie|private_?key|razorpay_?signature)$/i;

/**
 * Strips ANSI escapes and control characters (including CR/LF) to prevent log injection.
 */
function sanitizeControlChars(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, ' ')
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Redacts credentials, tokens, API keys, emails, and phone numbers from free-form text
 * and truncates cleanly for safe forensic evidence snippets (default 200 chars).
 */
function redactSensitiveText(input, options = {}) {
  const maxLength = Number.isInteger(options.maxLength) && options.maxLength > 0 ? options.maxLength : 200;
  let text = sanitizeControlChars(input);
  if (!text) return '';

  // Bearer / Basic auth headers
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi, '$1 [REDACTED_TOKEN]');
  // JWTs (header.payload.signature)
  text = text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g, '[REDACTED_JWT]');
  // Common provider keys / secret prefixes
  text = text.replace(/\b(AIza[0-9A-Za-z\-_]{16,}|rzp_(?:live|test)_[0-9A-Za-z]{8,}|sk_(?:live|test)_[0-9A-Za-z]{8,}|xox[baprs]-[0-9A-Za-z-]{10,}|whsec_[0-9A-Za-z]{8,})\b/gi, '[REDACTED_KEY]');
  // Key-value secret assignments (password=..., api_key: ..., otp=..., token=...)
  text = text.replace(/\b(password|pass|pwd|secret|token|otp|api_?key|jwt_?secret|mfa_?secret|fcm_?token|database_?url)\s*([=:])\s*(['"]?)[^\s'",;}{]+(\3)/gi, '$1$2[REDACTED]');
  // Postgres/Redis URIs with credentials
  text = text.replace(/\b(?:postgres(?:ql)?|rediss?):\/\/[^\s'"]+/gi, '[REDACTED_URI]');
  // Emails
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  // Phone numbers / long digit sequences (7+ digits with separators)
  text = text.replace(/(?:\+?\d[\d\s().-]{6,}\d)/g, '[REDACTED_PHONE]');

  if (text.length > maxLength) {
    return text.slice(0, Math.max(0, maxLength - 3)).trimEnd() + '...';
  }
  return text;
}

/**
 * Recursively redacts sensitive fields from metadata objects before persisting to audit logs.
 */
function redactMetadata(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[TRUNCATED]';
  if (typeof value === 'string') return redactSensitiveText(value, { maxLength: 300 });
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redactMetadata(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 40)) {
      if (SENSITIVE_KEY_REGEX.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactMetadata(v, depth + 1);
      }
    }
    return out;
  }
  return sanitizeControlChars(String(value)).slice(0, 200);
}

module.exports = {
  sanitizeControlChars,
  redactSensitiveText,
  redactMetadata,
};
