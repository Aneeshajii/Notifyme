# GetNotifye - Smart Vehicle QR & VoIP Calling Platform

GetNotifye enables secure, anonymous peer-to-peer communication between vehicle tag owners and scanners using QR codes, WebRTC VoIP voice calling, instant messaging, and real-time push notifications.

---

## 📱 Latest Mobile App Release (Android APK)

Download the latest production-ready Android APK build featuring **Earpiece Voice Routing** and **Call Status Synchronization**:

* **Direct APK Download:** [Download GetNotifye APK (`ORqPCyS1yob4J7_SU1c7r5GRbbwWjjjrmCxaKrhf9qI.apk`)](https://expo.dev/artifacts/eas/ORqPCyS1yob4J7_SU1c7r5GRbbwWjjjrmCxaKrhf9qI.apk)
* **Direct Web Redirect:** `https://notifyme-api-px9n.onrender.com/download-app`
* **EAS Build Dashboard:** [Build Details #2eae1786-59df-4860-aa83-2368c091fafd](https://expo.dev/accounts/aneesh_at6/projects/getnotifye-app/builds/2eae1786-59df-4860-aa83-2368c091fafd)
* **Build Profile:** `preview` (Release APK signed with remote credentials)
* **SDK Version:** Expo 57 / React Native 0.86.3

---

## 🚀 Recent Updates & Fixes (Commit `994fb39`)

### 1. Audio Routing to Normal Phone Earpiece (Receiver) by Default
* Calls connect using the **normal phone earpiece (receiver)** by default.
* The loudspeaker remains **OFF** when a call connects.
* Tapping the **Speaker** button dynamically routes audio to the loudspeaker with high gain (`3.0x`).
* Tapping the **Speaker** button OFF instantly returns audio to the earpiece (`1.0x` comfortable level).
* Proper audio session management via `expo-audio` (`shouldRouteThroughEarpiece: true`) and Web Audio API gain dynamics.

### 2. Call Status Synchronization & Prevention of Premature "Call Ended"
* **Ringing Timer Cleared:** Backend immediately clears the ringing timeout upon receiving `call-answered` and transitions to `'answered'`.
* **Smart Disconnect Grace Period:** Socket transport upgrades and momentary mobile network handovers no longer abort active or connecting calls.
* **Call ID Synchronization:** All signaling termination events verify matching `callId`. Stale or cross-call disconnect events are strictly filtered out.
* Both caller (mobile browser) and recipient (React Native app) remain in sync in the **Connected** state throughout the entire call.

---

## 📁 Repository Structure

* `getnotifye-app/`: React Native mobile application built with Expo SDK 57, WebRTC Audio Engine, and Expo Router.
* `notifyme-scanner/`: React 19 web application for QR code scanners to call or chat anonymously with tag owners.
* `ringme-backend/`: Node.js Express & Socket.io signaling server with Prisma ORM and PostgreSQL database.
* `notifyme-web-portal/`: Web portal for car owners to manage tags, view analytics, and update privacy settings.
* `notifyme-admin-portal/`: Master Admin portal for managing users, tags, physical QR sticker print requests, and system settings.
