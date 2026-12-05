# GetNotifye Native Incoming VoIP Calls — Real-Device Test Plan

> Fill in the **Result**, **Phone Model**, **Android/iOS Version**, and **Notes / Logcat** columns during real-device testing. Do not mark any row PASS until actually observed.

---

## 1. Real-Redis Lua Integration Test (Local Docker)

Command:
```powershell
docker run --rm -p 6379:6379 redis:7
cd ringme-backend
$env:REDIS_URL="redis://localhost:6379"
npm run test:redis-lua
```

| # | Check | Expected | Result | Notes |
|---|---|---|---|---|
| R1 | `LUA_TRANSITION_CALL` lifecycle & `cjson` array round-trip | All transitions succeed; empty & non-empty candidate arrays preserved | | |
| R2 | `LUA_TRANSITION_CALL` expired call rejection | Answer past `expiresAt` returns `expired` and transitions to `missed` | | |
| R3 | 20x parallel `answer`-vs-`cancel` races across 2 instances | Deterministic terminal `cancelled`, zero corrupted state | | |
| R4 | 20x parallel `answer`-vs-`decline` races across 2 instances | Strictly 1 winner transitions per trial | | |
| R5 | `LUA_COMPARE_AND_DELETE` lock release safety | Stale token returns `0`; matching token returns `1` | | |
| R6 | 5x concurrent `LUA_GET_AND_DEL` `consumeDeclineRef` race | Strictly 1 valid consumer; 4 rejected | | |

---

## 2. Android Real-Device Matrix (Preview APK `versionCode: 13` against Staging)

Test on at least two real Android phones (ideally one Pixel/Samsung and one Xiaomi/Redmi/Realme). Before testing, sign in and complete **Profile → Incoming Call Reliability**.

If any case fails, capture logs while reproducing:
```powershell
adb logcat | findstr /i "IncomingCall GetNotifye FirebaseMessaging ForegroundService"
```

| # | Scenario | Expected Behavior | Result | Phone Model | Android Version | Notes / Logcat |
|---|---|---|---|---|---|---|
| A1 | App open (foreground) | Incoming call UI opens, single native ringtone plays (no double ring), Answer/Decline work | | | | |
| A2 | App in background | High-priority notification/full-screen alert appears immediately and rings | | | | |
| A3 | Screen locked | Screen wakes, full-screen incoming call appears and rings | | | | |
| A4 | App swiped away from recents | Direct FCM wakes `IncomingCallMessagingService`, notification appears and rings | | | | |
| A5 | **Locked + swiped away — ring 30+ seconds** | Continues ringing continuously for 30+ seconds without Android freezing `MediaPlayer` early | | | | |
| A6 | Decline from lock screen (app swiped away) | Ringing stops immediately; caller receives `call-rejected` via `/api/calls/decline-by-ref` within ~2–4s | | | | |
| A7 | Answer from lock screen + 1-minute call while screen locks | Two-way audio works clearly for >= 60s while screen locks; `ActiveCallForegroundService` stays active with no `ForegroundServiceStartNotAllowedException` | | | | |
| A8 | Caller cancels while ringing | Ringing stops and notification dismisses immediately on callee phone; missed-call alert appears cleanly | | | | |
| A9 | Full-screen intent permission OFF (Android 14+) | High-priority heads-up call notification still appears with working Answer & Decline buttons (no crash) | | | | |

---

## 3. Backward-Compatibility Test (App `1.0.9` + New Build Side-by-Side)

Sign the **same owner account** into two phones pointed at staging (or staging-configured 1.0.9 + new preview build `versionCode 13`):
- **Phone 1:** Existing released app `1.0.9` (registered only via Expo push token / legacy path).
- **Phone 2:** New preview build `versionCode 13` (registered with native FCM token + Expo token in `Device` table).

| # | Scenario | Expected Behavior | Result | Phone 1 (1.0.9) | Phone 2 (New Build) | Notes |
|---|---|---|---|---|---|---|
| BC1 | Caller places one call to owner's QR tag | **Both phones receive the same call exactly once:** Phone 1 rings via Expo push fallback, Phone 2 rings via direct FCM HTTP v1; **zero duplicate notifications** on either phone | | | | |
| BC2 | Phone 2 answers (or declines) the call | Phone 1 stops ringing / receives call-ended dismissal; caller connects cleanly (or sees rejection) | | | | |
| BC3 | Phone 1 (1.0.9) answers a call | Call connects with UUID v4 `callId` (proving 1.0.9 treats `callId` as opaque string without breaking) | | | | |

---

## 4. iOS PushKit / CallKit & WebRTC Background Matrix *(Pending Phase 4–5)*

| # | Scenario | Expected Behavior | Result | iPhone Model | iOS Version | Notes |
|---|---|---|---|---|---|---|
| I1 | Phase 4 Spike: PushKit VoIP token registration & CallKit ring | Real VoIP hex token registered in `Device.apnsVoipToken`; native iOS CallKit screen appears on VoIP push | | | | |
| I2 | **Condition 2:** Answer from lock screen / background — two-way audio (`WKWebView` check) | Both caller and callee hear each other clearly for >= 60s with screen locked / app backgrounded *(if mic capture drops in `WKWebView`, stop and evaluate `react-native-webrtc` fallback)* | | | | |
| I3 | Stale/expired VoIP push | Still reported to CallKit and immediately ended (zero Apple VoIP push crash/termination) | | | | |
