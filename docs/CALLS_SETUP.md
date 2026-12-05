# GetNotifye Native Incoming VoIP Calls — Setup & Deployment Guide

> **Status:** Covers Backend (Phase 2), Android Direct FCM + Native Hardening (Phases 3 / 3.5), Real-Redis Lua verification, and Staging EAS builds. iOS PushKit/CallKit & APNs `.p8` setup will be added in Phases 4–6 after Android real-device validation.

---

## 1. Local Real-Redis Lua Verification (Docker)

The unit suite (`scripts/native-calls-test.js`) uses an in-memory mock Redis. To verify `LUA_TRANSITION_CALL`, `LUA_COMPARE_AND_DELETE`, and `LUA_GET_AND_DEL` against Redis's actual embedded Lua 5.1 + `cjson` engine:

```powershell
# Terminal 1: Start a clean local Redis 7 container
docker run --rm -p 6379:6379 redis:7

# Terminal 2: Run the real-Redis Lua integration test
cd ringme-backend
$env:REDIS_URL="redis://localhost:6379"
npm run test:redis-lua
```

- `scripts/redis-lua-integration-test.js` does **not** load `.env`, so it can never accidentally touch production Redis.
- When `REDIS_URL` is unset, `npm test` skips this integration suite cleanly.
- Non-local Redis hosts are refused unless `ALLOW_REMOTE_TEST_REDIS=1` is explicitly set.

---

## 2. EAS Build Profile API URL (`EXPO_PUBLIC_API_BASE_URL`)

Both the JS app (`getnotifye-app/constants/config.ts`) and the native Android headless Decline receiver (`getnotifye-app/plugins/withCallAudioRouter.js` → `IncomingCallActionReceiver.kt`) compile their fixed HTTPS API URL from the **`EXPO_PUBLIC_API_BASE_URL`** environment variable in `getnotifye-app/eas.json` (or EAS Environment Variables).

### Profile Mapping in `getnotifye-app/eas.json`

| EAS Profile | `EXPO_PUBLIC_API_BASE_URL` | Build Type | Notes |
|---|---|---|---|
| `development` | Staging HTTPS URL (e.g. `https://<your-staging-api>.onrender.com/api`) | Dev Client | Fails build if missing, non-HTTPS, or pointing at production Render host |
| `preview` | Staging HTTPS URL (e.g. `https://<your-staging-api>.onrender.com/api`) | Internal APK | Fails build if missing, non-HTTPS, or pointing at production Render host |
| `production` | Production HTTPS URL (`https://notifyme-api-px9n.onrender.com/api`) | Play Store AAB | `autoIncrement: true` |

### How to Point `preview` at Your Real Staging Backend

**Option A — Edit `getnotifye-app/eas.json` (recommended for branch testing):**
Replace `https://notifyme-api-staging.onrender.com/api` under `build.preview.env` and `build.development.env` with your actual Render staging service URL (must start with `https://` and end with `/api`).

**Option B — Override with EAS Environment Variables (no git commit needed):**
```powershell
cd getnotifye-app
npx eas-cli env:create --name EXPO_PUBLIC_API_BASE_URL --value "https://<your-staging-api>.onrender.com/api" --environment preview --visibility plaintext
```

### Build-Time Safety Guards
- **HTTPS enforced:** `http://` or malformed URLs throw a build error in both `withCallAudioRouter.js` and `constants/config.ts`.
- **No accidental preview → production leak:** `preview` and `development` EAS builds refuse to compile against `notifyme-api-px9n.onrender.com` unless `ALLOW_PROD_API_IN_PREVIEW=1` is explicitly set.
- **Custom API domain recommendation:** If you later move the backend to a custom domain behind Cloudflare (e.g. `https://api.getnotifye.com/api`), update `production.env.EXPO_PUBLIC_API_BASE_URL` and ship an app build so the fixed native decline URL matches.

---

## 3. Staging Backend, Neon Branch & Migration Checklist

Deploy the backend and Prisma migration **before** installing/releasing the new app build. Released v1.0.9 apps continue working via the preserved Expo push fallback and `/api/push/register-device` endpoint.

1. **Create a Neon branch (copy of production DB)** — never test migrations directly on production.
2. **Verify and apply the additive `Device` migration on the Neon staging branch:**
   ```powershell
   cd ringme-backend
   # Set DATABASE_URL and DIRECT_URL to your Neon STAGING branch
   npx prisma migrate status

   # If Prisma reports error P3005 ("database schema is not empty" from earlier `prisma db push`),
   # baseline pre-existing migrations ONCE before running migrate deploy:
   # npx prisma migrate resolve --applied <existing_migration_folder_name>

   npx prisma migrate deploy
   ```
   Confirm the `Device` table was added cleanly without dropping or altering existing tables.
3. **Create a staging Redis instance** (must support Redis Pub/Sub + Lua `EVAL`; allocate at least 3 connections per backend instance: 1 main + 1 Socket.IO pub + 1 Socket.IO sub).
4. **Configure Firebase credentials (same Firebase project check):**
   - Download a Service Account JSON from the **exact same Firebase project** that generated `getnotifye-app/google-services.json` (mismatch causes `SENDER_ID_MISMATCH` on every Android call push).
   - Base64-encode it locally (never commit the JSON!) and set `FIREBASE_SERVICE_ACCOUNT_BASE64` on your Render staging service:
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("path\to\firebase-service-account.json")) | Set-Clipboard
     ```
5. **Deploy the staging backend on Render** (from branch `feature/native-calls`) with all env vars from `ringme-backend/.env.example`.
6. **Verify `/health` on staging:**
   - Must return HTTP `200` with `postgres: "ok"` and `redis: "ok"`.
   - Render startup logs must show `[Socket.IO] Redis adapter attached (dedicated pub/sub clients)` and no `FCM not configured` warning.
7. **Build & install the staging Android preview APK (`versionCode: 13`):**
   ```powershell
   cd getnotifye-app
   npx eas-cli build --platform android --profile preview
   ```

---

## 4. Google Play Console Declarations (Android)

When shipping this build to Google Play:

- **Foreground Service — Microphone (`FOREGROUND_SERVICE_MICROPHONE`):** Required to keep active two-way VoIP microphone capture alive when the screen locks on Android 14+ (`ActiveCallForegroundService`).
- **Full-Screen Intent (`USE_FULL_SCREEN_INTENT`):** Declare as a real-time calling app. If Play rejects or a user revokes it on Android 14+, the app automatically falls back to a high-priority heads-up notification with Answer/Decline actions.
- **Battery Optimization (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`):** **Removed.** Not declared in the manifest; onboarding opens the standard system list (`ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS`), so **no Play declaration is required**.
- **Unused permissions removed:** `FOREGROUND_SERVICE_PHONE_CALL` and `FOREGROUND_SERVICE_MEDIA_PLAYBACK` are stripped from the manifest.
