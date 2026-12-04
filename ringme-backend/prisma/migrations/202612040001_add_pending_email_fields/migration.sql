-- Non-destructive migration: add pending email change verification fields to User
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pendingEmail" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pendingEmailOtpHash" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pendingEmailExpiresAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pendingEmailAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pendingEmailLastSentAt" TIMESTAMP(3);
