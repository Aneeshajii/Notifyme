-- Non-destructive migration: add tokenVersion to User for instant JWT revocation
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "tokenVersion" INTEGER NOT NULL DEFAULT 0;
