-- Additive, non-destructive migration: add Device table for per-device native VoIP/FCM/Expo push routing (Phase 2)
CREATE TABLE IF NOT EXISTS "Device" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "fcmToken" TEXT,
    "apnsVoipToken" TEXT,
    "expoPushToken" TEXT,
    "appVersion" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "tokenUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Device_userId_deviceId_key" ON "Device"("userId", "deviceId");
CREATE INDEX IF NOT EXISTS "Device_userId_isActive_idx" ON "Device"("userId", "isActive");
CREATE INDEX IF NOT EXISTS "Device_fcmToken_idx" ON "Device"("fcmToken");
CREATE INDEX IF NOT EXISTS "Device_apnsVoipToken_idx" ON "Device"("apnsVoipToken");
CREATE INDEX IF NOT EXISTS "Device_expoPushToken_idx" ON "Device"("expoPushToken");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Device_userId_fkey'
    ) THEN
        ALTER TABLE "Device"
            ADD CONSTRAINT "Device_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
