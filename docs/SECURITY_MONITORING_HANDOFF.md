# GetNotifye Security Monitoring, Audit & AI Threat Alert System — Operations & Compliance Guide

## 1. Exact Staging Migration Commands (STAGING ONLY — NEVER PRODUCTION)

Set your **staging** PostgreSQL credentials (`DATABASE_URL` pooled + `DIRECT_URL` direct unpooled) and run:

```powershell
cd c:\Users\anees\OneDrive\Desktop\email\ringme-backend
$env:DATABASE_URL="<STAGING_POOLED_DATABASE_URL>"
$env:DIRECT_URL="<STAGING_DIRECT_DATABASE_URL>"

npx prisma migrate status --schema prisma/schema.prisma
npx prisma migrate deploy --schema prisma/schema.prisma
npx prisma generate --schema prisma/schema.prisma
```

The new additive migration `202612100001_add_security_monitoring_audit` only adds nullable/defaulted columns (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`) and non-destructive indexes (`CREATE INDEX IF NOT EXISTS`). Existing `AuditLog`, `SecurityAlert`, and `User` writers continue functioning with zero downtime.

---

## 2. Local Automated Test & Typecheck Verification

```powershell
# Backend security, native calls, and security monitoring test suites
cd c:\Users\anees\OneDrive\Desktop\email\ringme-backend
npm test

# Admin Portal TypeScript check, linter, and production Vite bundle
cd c:\Users\anees\OneDrive\Desktop\email\notifyme-admin-portal
npx tsc --noEmit
npm run lint
npm run build
```

---

## 3. Compliance Text (Ready to Publish)

### Privacy Policy Clause (Security Monitoring, Audit Logging & AI Protection)

> **Security Monitoring, Fraud Prevention & Activity Logging**
> To protect GetNotifye accounts, QR tag owners, and platform infrastructure from unauthorized access, automated abuse, and AI misuse, we collect and retain limited security and audit telemetry. This includes:
> - **Account & Authentication Activity:** timestamps, event outcomes (success/failure), IP addresses, device/platform identifiers, correlation request IDs, password/MFA changes, QR tag management actions, and subscription/payment verification events.
> - **AI Assistant Telemetry:** For normal interactions with the GetNotifye AI Assistant, only non-content operational metadata (timestamp, message character length, plan tier, and response outcome) is recorded in audit logs, and personal identifiers such as email addresses and names are excluded from AI prompts. If our automated safety filters detect a security policy violation (such as prompt injection, SQL/NoSQL probing, or attempts to extract confidential data), a redacted and truncated excerpt (maximum 200 characters, with emails, phone numbers, tokens, and keys masked) is retained strictly for security investigation.
> - **What We Never Store in Security Logs:** We never log passwords, authentication tokens, one-time verification codes (OTPs), push tokens, API keys, call audio, or private message conversations in security audit records.
> - **Retention & Access:** Standard operational audit records and low/medium security alerts are automatically pruned after the configured retention window (180 days by default). Critical high-severity security incident records are retained longer for forensic integrity and, when an account is deleted or terminated, user-identifying references on high/critical alerts are anonymized rather than exposing personal profile data. Access to security alerts and individual audit trails is strictly restricted to authorized Master Admin security personnel.

### Terms of Service Clause (Acceptable Use & Security Enforcement)

> **Security, Automated Abuse & AI Safety**
> You may not attempt to bypass authentication controls, probe or exploit APIs or databases (including SQL injection, NoSQL operator injection, cross-site scripting, path traversal, or accessing another user's private records), upload disguised executables, or manipulate the GetNotifye AI Assistant through prompt injection or unauthorized data-extraction requests. GetNotifye employs automated risk scoring and real-time security alerting. Accounts engaging in suspected abuse or policy violations may be subject to temporary access restrictions, AI Assistant deactivation, session revocation, or permanent suspension pending security review.

### Google Play Data Safety Form Disclosures

- **Data Types Collected (for App Functionality, Fraud Prevention & Security):**
  - **Device or other IDs & Diagnostics / App Activity:** Device/platform metadata (OS type, app version), IP address (transient security logging), and authentication/API audit events (collected, encrypted in transit, not sold, not used for advertising).
  - **In-app Interactions (AI Assistant):** Operational telemetry metadata; flagged security abuse snippets are redacted (secrets/emails/phones masked, <= 200 chars) and used solely for **Fraud prevention, security, and compliance**.
- **Data Sharing:** Personal profile details (such as email and full name) are **not** shared with external AI inference providers; operational AI prompts are processed under ephemerality/privacy terms strictly to fulfill user requests.
- **Data Deletion:** When a user deletes their account (`/api/auth/me` or admin termination), personal account records and private messages/tags are erased; high/critical forensic security alerts retain anonymized metadata only (user reference and IP/device identifiers cleared).
