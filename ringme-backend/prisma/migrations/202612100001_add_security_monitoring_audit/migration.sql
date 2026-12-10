-- Additive-only, non-destructive migration for Security Monitoring, User Audit & AI Threat Alert System
-- Safe for existing AuditLog, SecurityAlert, and User writers (no drops, no renames).

-- 1. User security restriction & AI disable controls
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "aiDisabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "aiDisabledReason" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "aiDisabledAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "restrictedUntil" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "restrictionReason" TEXT;

-- 2. AuditLog structured security & correlation fields
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "userId" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "eventType" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "actionDescription" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "deviceInfo" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "platform" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "requestId" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "status" TEXT DEFAULT 'SUCCESS';
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "riskLevel" TEXT DEFAULT 'LOW';
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "riskScore" INTEGER DEFAULT 0;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "detectionReason" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "alertId" TEXT;

CREATE INDEX IF NOT EXISTS "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "AuditLog_eventType_createdAt_idx" ON "AuditLog"("eventType", "createdAt");
CREATE INDEX IF NOT EXISTS "AuditLog_riskLevel_createdAt_idx" ON "AuditLog"("riskLevel", "createdAt");
CREATE INDEX IF NOT EXISTS "AuditLog_requestId_idx" ON "AuditLog"("requestId");

-- 3. SecurityAlert enrichment, incident grouping & forensic anonymization support
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "riskScore" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "threatCategory" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "ipAddress" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "deviceInfo" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "affectedEndpoint" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "auditLogId" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "requestId" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "incidentGroupKey" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "occurrenceCount" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "lastOccurredAt" TIMESTAMP(3);
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "notes" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "resolvedBy" TEXT;
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMP(3);
ALTER TABLE "SecurityAlert" ADD COLUMN IF NOT EXISTS "anonymizedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "SecurityAlert_userId_createdAt_idx" ON "SecurityAlert"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "SecurityAlert_riskLevel_createdAt_idx" ON "SecurityAlert"("riskLevel", "createdAt");
CREATE INDEX IF NOT EXISTS "SecurityAlert_status_createdAt_idx" ON "SecurityAlert"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "SecurityAlert_threatCategory_createdAt_idx" ON "SecurityAlert"("threatCategory", "createdAt");
CREATE INDEX IF NOT EXISTS "SecurityAlert_incidentGroupKey_status_idx" ON "SecurityAlert"("incidentGroupKey", "status");
