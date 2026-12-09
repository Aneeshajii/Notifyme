# GetNotifye Real-Device Transitions & Motion Test Plan

**Branch:** `feature/ios-transitions`  
**Scope:** Native Stack push/pop, `(tabs)` crossfade, Auth <-> App transitions, iOS native `pageSheet` / `formSheet` modals, Reanimated 4 micro-interactions, Reduce Motion accessibility, and Incoming Call resilience during navigation/sheets.

> **Instructions:** Test on physical **iPhone (iOS)** and **Android** devices using a development or preview EAS build. Leave **Result** cells blank until verified on hardware (`PASS` / `FAIL` + device model).

## 1. Test Matrix

| # | Scenario | Expected Behavior | iPhone Result | Android Result | Notes |
|---|---|---|---|---|---|
| 1 | **Tab Switching** (`Home` / `Messages` / `Scanner` / `Tags` / `Profile`) | ~170ms subtle crossfade (`animation: 'fade'`), **no** horizontal slide, light impact haptic on press (`AppleTabButton`), unread badge stays live. | | | |
| 2 | **Push / Pop Secondary Screens** (`Profile` -> `Subscription` / `Privacy` / `About` / `Support` / `Contact` -> `Legal`) | **iOS:** Native `UINavigationController` parallax push & pop. **Android:** Smooth `slide_from_right` push, no double-bounce or jitter. | | | |
| 3 | **Edge-Swipe Back Mid-Gesture & Cancel** (iOS & Android Gesture Nav) | Swiping from left edge (or anywhere on secondary screen on iOS) previews previous screen underneath; releasing <50% snaps cleanly back forward without losing scroll position or state. | | | |
| 4 | **Horizontal Card Deck vs Edge-Swipe (`Dashboard`)** | Swiping horizontally across the QR card deck scrolls cards smoothly without triggering back navigation or exiting `(tabs)`. | | | |
| 5 | **Deep Link into Secondary Screen** (e.g. `getnotifye://subscriptions`, `getnotifye://privacy`, `getnotifye://legal?page=terms&from=subscriptions`) | Opens directly to target screen without crashing; tapping Back or hardware Back safely falls back to `(tabs)/profile`, `(tabs)/dashboard`, or origin screen when `!canGoBack()`. | | | |
| 6 | **Notification Tap While App Killed (Cold Start)** (`MESSAGE` push with `conversationId`, and `CALL` push) | Launch splash skips/yields cleanly for urgent calls; `MESSAGE` opens `(tabs)/inbox` and navigates to conversation; `CALL` displays `CallScreenModal` + audio without login screen flash. | | | |
| 7 | **Incoming Call While on Secondary Screen or Inside Sheet** (trigger call while on `Legal` or with `AIAssistantModal` / `Create Tag` sheet open) | Incoming call rings immediately and presents `CallScreenModal` cleanly over secondary screen/sheet; accepting connects two-way WebRTC audio without remounting `WebRTCAudioEngine` or disconnecting socket. | | | |
| 8 | **Login -> App & Logout -> Login** | Crossfade transition (`fade`) in both directions; logout feels like clean `pop` dismiss; **no flash** of Login screen when reopening app while already authenticated. | | | |
| 9 | **Android Hardware Back Button** | Pops pushed secondary stack screens -> returns through tab history (`backBehavior="history"`) -> closes open modals (`Tags`, `QRDownloadSheet`, `Inbox` chat, `Profile` modals, `Contact` picker) via `onRequestClose`. | N/A | | |
| 10 | **Native iOS Sheets (`pageSheet` / `formSheet`)** | On iOS: `Tags` Create/Detail, `QRDownloadSheet`, `CallReliabilityModal`, `AIAssistantModal`, `MobileDeliveryAddressModal`, `Inbox` Chat modal, `Profile` Delete/Email modals, and `Contact` Issue Picker swipe down natively; on Android: existing sheet/modal behavior intact; `RazorpayModal` WebView checkout completes cleanly. | | | |
| 11 | **Reduce Motion Enabled** (iOS Settings -> Accessibility -> Motion; Android -> Remove Animations) | Pressables switch from spring scale (`0.97`) to subtle opacity fade; `LiquidScreen`, `LiquidEntrance`, and list items use simple opacity fades with zero slides/bounces/staggers. | | | |
| 12 | **Stagger Cap & Budget Device 60fps** (8+ QR tags or 8+ Inbox threads) | First 8 rows animate with staggered `FadeInDown`; row 9+ mounts instantly with zero queue lag; `subscriptions` / `privacy` / `support` defer initial API calls past push animation via `InteractionManager`. | | | |
| 13 | **Create Tag Success Haptic** | Creating a new QR tag triggers `NotificationFeedbackType.Success` haptic once on save; general scrolling/card navigation stays non-noisy. | | | |

---

## 2. Device Details

- **iPhone Model & iOS Version:** `__________________________`
- **Android Model & OS Version:** `__________________________`
- **Build Profile / Version:** `__________________________`
