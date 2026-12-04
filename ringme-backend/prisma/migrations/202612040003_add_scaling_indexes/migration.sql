-- Non-destructive, idempotent scaling indexes for 100k+ user workloads (Task 15)

-- User: subscription expiry batch cron & role filtering
CREATE INDEX IF NOT EXISTS "User_isPremium_premiumExpiresAt_idx" ON "User"("isPremium", "premiumExpiresAt");
CREATE INDEX IF NOT EXISTS "User_role_idx" ON "User"("role");

-- Session: per-user session lookup & expired session cleanup cron
CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session"("userId");
CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "Session"("expiresAt");

-- AuditLog: entity history, admin activity, and retention cleanup cron
CREATE INDEX IF NOT EXISTS "AuditLog_entityId_idx" ON "AuditLog"("entityId");
CREATE INDEX IF NOT EXISTS "AuditLog_adminId_idx" ON "AuditLog"("adminId");
CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- Payment: user payment history & revenue status aggregation
CREATE INDEX IF NOT EXISTS "Payment_userId_idx" ON "Payment"("userId");
CREATE INDEX IF NOT EXISTS "Payment_status_idx" ON "Payment"("status");

-- SupportTicket: user ticket list & admin status filters
CREATE INDEX IF NOT EXISTS "SupportTicket_userId_idx" ON "SupportTicket"("userId");
CREATE INDEX IF NOT EXISTS "SupportTicket_status_idx" ON "SupportTicket"("status");

-- ScanHistory: per-tag scan analytics & chronological ordering
CREATE INDEX IF NOT EXISTS "ScanHistory_tagId_idx" ON "ScanHistory"("tagId");
CREATE INDEX IF NOT EXISTS "ScanHistory_scannedAt_idx" ON "ScanHistory"("scannedAt");

-- OtpVerification: OTP lookup by user+phone/scope & expired OTP cleanup cron
CREATE INDEX IF NOT EXISTS "OtpVerification_userId_phone_idx" ON "OtpVerification"("userId", "phone");
CREATE INDEX IF NOT EXISTS "OtpVerification_expiresAt_idx" ON "OtpVerification"("expiresAt");
