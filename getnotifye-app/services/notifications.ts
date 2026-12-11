import * as Notifications from 'expo-notifications';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform, NativeModules, Linking, PermissionsAndroid } from 'react-native';
import api from './api';

export const CALL_CATEGORY_ID = 'call_actions';
const DEVICE_ID_STORAGE_KEY = 'getnotifye_persistent_device_id_v1';

let isAppInCall = false;
let currentActiveConversationId: string | null = null;
let currentPushToken: string | null = null;
let currentFcmToken: string | null = null;
let currentVoIPToken: string | null = null;
let cachedDeviceId: string | null = null;
let tokenRotationListenerSub: Notifications.EventSubscription | null = null;

export function setAppCallActiveState(inCall: boolean) {
  isAppInCall = inCall;
}

export function setActiveConversationId(convId: string | null) {
  currentActiveConversationId = convId;
}

export function getCurrentPushToken(): string | null {
  return currentPushToken;
}

export function getCurrentFcmToken(): string | null {
  return currentFcmToken;
}

export function getCurrentVoIPToken(): string | null {
  return currentVoIPToken;
}

export function setCurrentVoIPToken(token: string | null) {
  currentVoIPToken = token;
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const fromSecure = await SecureStore.getItemAsync(DEVICE_ID_STORAGE_KEY);
    if (fromSecure && fromSecure.trim()) {
      cachedDeviceId = fromSecure.trim();
      return cachedDeviceId;
    }
  } catch {}
  try {
    const fromAsync = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (fromAsync && fromAsync.trim()) {
      cachedDeviceId = fromAsync.trim();
      await SecureStore.setItemAsync(DEVICE_ID_STORAGE_KEY, cachedDeviceId).catch(() => {});
      return cachedDeviceId;
    }
  } catch {}

  const generated = `${Platform.OS}-${Crypto.randomUUID()}`;
  cachedDeviceId = generated;
  await SecureStore.setItemAsync(DEVICE_ID_STORAGE_KEY, generated).catch(() => {});
  await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, generated).catch(() => {});
  return generated;
}

export function wakeDeviceScreen() {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.wakeScreen) {
    NativeModules.CallAudioRouter.wakeScreen().catch(() => {});
  }
}

export function startNativeIncomingRingtone(callId: string) {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.startIncomingRingtone) {
    NativeModules.CallAudioRouter.startIncomingRingtone(String(callId || '')).catch(() => {});
  }
}

export function stopNativeIncomingRingtone() {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.stopIncomingRingtone) {
    NativeModules.CallAudioRouter.stopIncomingRingtone().catch(() => {});
  }
}

export async function consumePendingNativeCall(): Promise<any | null> {
  if (Platform.OS !== 'android' || !NativeModules.CallAudioRouter?.consumePendingIncomingCall) {
    return null;
  }
  try {
    const raw = await NativeModules.CallAudioRouter.consumePendingIncomingCall();
    if (typeof raw === 'string' && raw.trim().startsWith('{')) {
      return JSON.parse(raw);
    }
    return null;
  } catch {
    return null;
  }
}

export async function consumePendingNativeDecline(): Promise<any | null> {
  if (Platform.OS !== 'android' || !NativeModules.CallAudioRouter?.consumePendingDecline) {
    return null;
  }
  try {
    const raw = await NativeModules.CallAudioRouter.consumePendingDecline();
    if (typeof raw === 'string' && raw.trim().startsWith('{')) {
      return JSON.parse(raw);
    }
    return null;
  } catch {
    return null;
  }
}

export interface AndroidCallReliabilityStatus {
  microphoneGranted: boolean;
  notificationsGranted: boolean;
  fullScreenIntentGranted: boolean;
  batteryOptimizationIgnored: boolean;
  oemAutostartConfirmed: boolean;
  apiLevel: number;
  manufacturer: string;
  brand: string;
  model: string;
  oemName: string | null;
  needsOemAutostart: boolean;
}

export interface NativeCallDiagEvent {
  ts: number;
  callId: string;
  stage: string;
  detail?: string;
}

export interface NativeCallDiagnosticsSnapshot {
  channelId?: string;
  notificationsEnabled?: boolean;
  channelImportance?: number;
  channelSoundSet?: boolean;
  channelBypassDnd?: boolean;
  canUseFullScreenIntent?: boolean;
  batteryOptimizationIgnored?: boolean;
  deviceIdleMode?: boolean;
  powerSaveMode?: boolean;
  events: NativeCallDiagEvent[];
}

export interface BackendPushDiagnostics {
  fcm: { configured: boolean; projectId: string | null };
  devices: {
    deviceId: string;
    platform: string;
    appVersion?: string | null;
    isActive: boolean;
    isAvailable: boolean;
    hasFcmToken: boolean;
    fcmTokenPrefix?: string | null;
    hasExpoPushToken: boolean;
    tokenUpdatedAt?: string | null;
    updatedAt?: string | null;
  }[];
  recentCallDispatches: {
    ts: string;
    callId: string | null;
    type: string;
    targetCount: number;
    sent: number;
    failed: number;
    invalidated: number;
    deduped: number;
    results?: { device: string; channel: string; path?: string; fallbackReason?: string | null; ok: boolean; errorCode?: string; messageId?: string | null }[];
  }[];
}

const OEM_AUTOSTART_CONFIRMED_KEY = 'getnotifye_oem_autostart_confirmed_v1';
const CALL_RINGTONE_PREF_KEY = 'getnotifye_call_ringtone_pref_v1';

export type CallRingtonePreference = 'phone' | 'app';

export async function getCallRingtonePreference(): Promise<CallRingtonePreference> {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.getCallRingtonePreference) {
    try {
      const mode = await NativeModules.CallAudioRouter.getCallRingtonePreference();
      return mode === 'app' ? 'app' : 'phone';
    } catch {}
  }
  try {
    const saved = await AsyncStorage.getItem(CALL_RINGTONE_PREF_KEY);
    return saved === 'app' ? 'app' : 'phone';
  } catch {
    return 'phone';
  }
}

export async function setCallRingtonePreference(pref: CallRingtonePreference): Promise<CallRingtonePreference> {
  const clean: CallRingtonePreference = pref === 'app' ? 'app' : 'phone';
  await AsyncStorage.setItem(CALL_RINGTONE_PREF_KEY, clean).catch(() => {});
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.setCallRingtonePreference) {
    try {
      const saved = await NativeModules.CallAudioRouter.setCallRingtonePreference(clean);
      return saved === 'app' ? 'app' : 'phone';
    } catch {}
  }
  return clean;
}

export function ensureNativeCallChannels() {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.ensureChannels) {
    NativeModules.CallAudioRouter.ensureChannels().catch(() => {});
  }
}

// Ensure native call notification channels exist at top-level JS module load
ensureNativeCallChannels();

export async function confirmOemAutostartDone(confirmed = true): Promise<void> {
  await AsyncStorage.setItem(OEM_AUTOSTART_CONFIRMED_KEY, confirmed ? '1' : '0').catch(() => {});
}

export async function getNativeCallDiagnostics(): Promise<NativeCallDiagnosticsSnapshot> {
  if (Platform.OS !== 'android' || !NativeModules.CallAudioRouter?.getCallDiagnostics) {
    return { events: [] };
  }
  try {
    const raw = await NativeModules.CallAudioRouter.getCallDiagnostics();
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return {
      ...parsed,
      events: Array.isArray(parsed?.events) ? parsed.events : [],
    };
  } catch {
    return { events: [] };
  }
}

export async function clearNativeCallDiagnostics(): Promise<void> {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.clearCallDiagnostics) {
    await NativeModules.CallAudioRouter.clearCallDiagnostics().catch(() => {});
  }
}

export async function fetchBackendPushDiagnostics(): Promise<BackendPushDiagnostics | null> {
  try {
    const res = await api.get('/push/diagnostics');
    return res.data || null;
  } catch {
    return null;
  }
}

export async function getAndroidCallReliabilityStatus(): Promise<AndroidCallReliabilityStatus> {
  const defaultStatus: AndroidCallReliabilityStatus = {
    microphoneGranted: true,
    notificationsGranted: true,
    fullScreenIntentGranted: true,
    batteryOptimizationIgnored: true,
    oemAutostartConfirmed: true,
    apiLevel: Number(Platform.Version) || 0,
    manufacturer: '',
    brand: '',
    model: '',
    oemName: null,
    needsOemAutostart: false,
  };
  if (Platform.OS !== 'android') return defaultStatus;

  let microphoneGranted = false;
  try {
    microphoneGranted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  } catch {}

  let notificationsGranted = false;
  try {
    const perm = await Notifications.getPermissionsAsync();
    notificationsGranted = perm.status === 'granted';
  } catch {}

  let fullScreenIntentGranted = true;
  if (NativeModules.CallAudioRouter?.canUseFullScreenIntent) {
    try {
      fullScreenIntentGranted = Boolean(await NativeModules.CallAudioRouter.canUseFullScreenIntent());
    } catch {}
  }

  let batteryOptimizationIgnored = false;
  if (NativeModules.CallAudioRouter?.isBatteryOptimizationIgnored) {
    try {
      batteryOptimizationIgnored = Boolean(await NativeModules.CallAudioRouter.isBatteryOptimizationIgnored());
    } catch {}
  }

  let manufacturer = '';
  let brand = '';
  let model = '';
  let apiLevel = Number(Platform.Version) || 0;
  if (NativeModules.CallAudioRouter?.getDeviceBrandInfo) {
    try {
      const info = await NativeModules.CallAudioRouter.getDeviceBrandInfo();
      if (info) {
        manufacturer = String(info.manufacturer || '');
        brand = String(info.brand || '');
        model = String(info.model || '');
        if (info.apiLevel) apiLevel = Number(info.apiLevel);
      }
    } catch {}
  }

  const mLower = `${manufacturer} ${brand}`.toLowerCase();
  let oemName: string | null = null;
  if (/xiaomi|redmi|poco/.test(mLower)) oemName = 'Xiaomi / Redmi / POCO';
  else if (/oppo|oneplus/.test(mLower)) oemName = 'Oppo / OnePlus';
  else if (/realme/.test(mLower)) oemName = 'Realme';
  else if (/vivo|iqoo/.test(mLower)) oemName = 'Vivo / iQOO';
  else if (/samsung/.test(mLower)) oemName = 'Samsung';
  else if (/huawei|honor/.test(mLower)) oemName = 'Huawei / Honor';

  let oemAutostartConfirmed = false;
  try {
    oemAutostartConfirmed = (await AsyncStorage.getItem(OEM_AUTOSTART_CONFIRMED_KEY)) === '1';
  } catch {}

  return {
    microphoneGranted,
    notificationsGranted,
    fullScreenIntentGranted,
    batteryOptimizationIgnored,
    oemAutostartConfirmed,
    apiLevel,
    manufacturer,
    brand,
    model,
    oemName,
    needsOemAutostart: Boolean(oemName),
  };
}

export async function requestMicrophonePermissionInApp(): Promise<'granted' | 'denied' | 'never_ask_again'> {
  if (Platform.OS !== 'android') return 'granted';
  try {
    const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    if (already) return 'granted';
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    if (result === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
    if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return 'never_ask_again';
    return 'denied';
  } catch {
    return 'denied';
  }
}

export async function requestNotificationPermissionOrOpenSettings(
  openSettingsIfAlreadyBlocked = false
): Promise<boolean> {
  try {
    const cur = await Notifications.getPermissionsAsync();
    if (cur.status === 'granted') return true;
    // Only offer Settings if OS permanently disabled the in-app popup prior to this tap;
    // never redirect to Settings immediately after the user taps "Don't allow" on the popup.
    if (cur.canAskAgain === false) {
      if (openSettingsIfAlreadyBlocked) {
        await Linking.openSettings().catch(() => {});
      }
      return false;
    }
    const req = await Notifications.requestPermissionsAsync();
    return req.status === 'granted';
  } catch {
    return false;
  }
}

export async function checkAndPromptFullScreenIntent(): Promise<void> {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.canUseFullScreenIntent) {
    try {
      const allowed = await NativeModules.CallAudioRouter.canUseFullScreenIntent();
      if (!allowed && NativeModules.CallAudioRouter?.openFullScreenIntentSettings) {
        await NativeModules.CallAudioRouter.openFullScreenIntentSettings();
      }
    } catch {}
  }
}

export async function openFullScreenIntentSettingsDirect(): Promise<void> {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.openFullScreenIntentSettings) {
    try {
      const opened = await NativeModules.CallAudioRouter.openFullScreenIntentSettings();
      if (!opened) await Linking.openSettings().catch(() => {});
    } catch {
      await Linking.openSettings().catch(() => {});
    }
  }
}

export async function checkAndPromptBatteryOptimization(): Promise<void> {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.requestIgnoreBatteryOptimization) {
    try {
      const isIgnored = await NativeModules.CallAudioRouter.isBatteryOptimizationIgnored();
      if (!isIgnored) {
        await NativeModules.CallAudioRouter.requestIgnoreBatteryOptimization();
      }
    } catch {}
  }
}

export async function openPhoneAutostartSettings(): Promise<void> {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.openAutostartSettings) {
    try {
      await NativeModules.CallAudioRouter.openAutostartSettings();
    } catch {}
  }
}

// Configure notification behavior when app is in foreground
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = (notification.request.content.data || {}) as Record<string, any>;

    // 1. Silent dismissals for call cancellations / ended
    if (data.type === 'CALL_ENDED' || data.type === 'CALL_CANCELLED') {
      stopNativeIncomingRingtone();
      try {
        await Notifications.dismissAllNotificationsAsync();
      } catch {}
      return {
        shouldShowAlert: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: false,
        shouldShowList: false,
      };
    }

    // 2. Incoming call handling: on Android, native IncomingCallRingtoneManager is the SINGLE ringtone source (shouldPlaySound: false)
    if (data.type === 'CALL') {
      wakeDeviceScreen();
      if (isAppInCall || Platform.OS === 'android') {
        return {
          shouldShowAlert: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
          shouldShowBanner: false,
          shouldShowList: false,
        };
      }
      return {
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
        priority: Notifications.AndroidNotificationPriority.MAX,
      };
    }

    // 3. Message handling: suppress notification if user is actively viewing this exact conversation
    if (data.type === 'MESSAGE' && data.conversationId && currentActiveConversationId === data.conversationId) {
      return {
        shouldShowAlert: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: false,
        shouldShowList: false,
      };
    }

    return {
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
      priority: Notifications.AndroidNotificationPriority.HIGH,
    };
  },
});

export async function setupNotificationCategories(): Promise<void> {
  try {
    await Notifications.setNotificationCategoryAsync(CALL_CATEGORY_ID, [
      {
        identifier: 'ANSWER',
        buttonTitle: 'Answer',
        options: {
          opensAppToForeground: true,
        },
      },
      {
        identifier: 'DECLINE',
        buttonTitle: 'Decline',
        options: {
          isDestructive: true,
          opensAppToForeground: false,
        },
      },
    ]);
  } catch (err: any) {
    console.warn('[Push] Error setting up notification categories:', err?.message || err);
  }
}

/**
 * Android notification channel setup (JS side):
 * - Native IncomingCallRingtoneManager owns the single canonical `incoming_calls_v6` channel.
 * - JS ONLY creates the `messages` channel (duplicate `calls` channel removed) and ensures native channels exist.
 */
export async function setupNotificationChannels(): Promise<void> {
  if (Platform.OS === 'android') {
    ensureNativeCallChannels();
    try {
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Tag Messages & Missed Calls',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#4f46e5',
        sound: 'default',
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    } catch (err: any) {
      console.warn('[Push] Error creating Android messages channel:', err?.message || err);
    }
  }
}

function maskTokenPrefix(token: string | null | undefined): string {
  if (!token || typeof token !== 'string') return 'none';
  const trimmed = token.trim();
  return trimmed.length > 8 ? `${trimmed.slice(0, 8)}...` : `${trimmed}...`;
}

function logDevicePushRegistration(stage: string, detail: string) {
  console.log(`[PushReg] ${stage}: ${detail}`);
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.recordCallDiagnostic) {
    NativeModules.CallAudioRouter.recordCallDiagnostic('DEVICE_REG', stage, detail).catch(() => {});
  }
}

function attachNativeTokenRotationListener(deviceId: string, appVersion: string) {
  if (tokenRotationListenerSub) return;
  try {
    tokenRotationListenerSub = Notifications.addPushTokenListener(async (tokenObj) => {
      const nextRaw = typeof tokenObj?.data === 'string' ? tokenObj.data.trim() : '';
      if (!nextRaw) return;
      if (Platform.OS === 'android' && nextRaw !== currentFcmToken) {
        currentFcmToken = nextRaw;
        const fcmPrefix = maskTokenPrefix(nextRaw);
        try {
          await api.patch(`/push/devices/${encodeURIComponent(deviceId)}/token`, {
            fcmToken: nextRaw,
            appVersion,
          });
          logDevicePushRegistration('PUSH_TOKEN_ROTATED', `fcmRegistered=true fcmPrefix=${fcmPrefix} synced=true`);
        } catch (err: any) {
          logDevicePushRegistration(
            'PUSH_TOKEN_ROTATED',
            `fcmRegistered=false fcmPrefix=${fcmPrefix} synced=false reason=${err?.response?.status || err?.message || 'patch_failed'}`
          );
        }
      }
    });
  } catch {}
}

export async function registerForPushNotificationsAsync(): Promise<string | null> {
  let expoToken: string | null = null;
  let fcmToken: string | null = null;
  let fcmAcquireError: string | null = null;

  try {
    await setupNotificationCategories();
    await setupNotificationChannels();

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.warn('[Push] Notification permission not granted, status:', finalStatus);
      logDevicePushRegistration('PUSH_REG_SKIPPED', `fcmRegistered=false fcmPrefix=none reason=permission_${finalStatus}`);
      return null;
    }

    const deviceId = await getOrCreateDeviceId();
    const appVersion = String(Constants?.expoConfig?.version || '1.0.9');

    // 1. Obtain native device push token (FCM token on Android) for direct FCM HTTP v1 delivery
    if (Platform.OS === 'android') {
      try {
        const nativeTokenRes = await Notifications.getDevicePushTokenAsync();
        if (typeof nativeTokenRes?.data === 'string' && nativeTokenRes.data.trim()) {
          fcmToken = nativeTokenRes.data.trim();
          currentFcmToken = fcmToken;
        } else {
          fcmAcquireError = 'empty_fcm_token';
        }
      } catch (nativeErr: any) {
        fcmAcquireError = nativeErr?.code || nativeErr?.message || 'get_device_push_token_failed';
        console.warn('[Push] Native FCM token unavailable (falling back to Expo token):', nativeErr?.message || nativeErr);
      }
    }

    // 2. Obtain Expo push token (for non-call notifications & backward-compatible fallback)
    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId ??
      '3e34435b-c42a-4591-9dab-035ca16b0bb1';

    try {
      const pushTokenData = await Notifications.getExpoPushTokenAsync({ projectId });
      expoToken = pushTokenData?.data || null;
      currentPushToken = expoToken;
    } catch {
      try {
        const pushTokenData = await Notifications.getExpoPushTokenAsync();
        expoToken = pushTokenData?.data || null;
        currentPushToken = expoToken;
      } catch (tokenErr: any) {
        console.warn('[Push] Expo push token error:', tokenErr?.message || tokenErr);
      }
    }

    const fcmPrefix = maskTokenPrefix(fcmToken);
    const hasExpo = Boolean(expoToken);

    // 3. Register with new per-device /api/push/devices endpoint (deduped by deviceId)
    if (fcmToken || expoToken || currentVoIPToken) {
      try {
        await api.post('/push/devices', {
          deviceId,
          platform: Platform.OS,
          fcmToken: fcmToken || undefined,
          apnsVoipToken: currentVoIPToken || undefined,
          expoPushToken: expoToken || undefined,
          appVersion,
        });
        logDevicePushRegistration(
          'PUSH_REG_OK',
          `fcmRegistered=${Boolean(fcmToken)} fcmPrefix=${fcmPrefix} expoRegistered=${hasExpo} reason=${fcmToken ? 'direct_fcm_ready' : (fcmAcquireError || 'no_fcm_token')}`
        );
      } catch (devErr: any) {
        // Fallback to legacy endpoint if backend hasn't deployed /push/devices yet
        if (devErr?.response?.status === 404 && expoToken) {
          await api.post('/push/register-device', {
            deviceId,
            pushToken: expoToken,
            fcmToken: fcmToken || undefined,
            platform: Platform.OS,
            voipToken: currentVoIPToken,
            appVersion,
          }).then(() => {
            logDevicePushRegistration(
              'PUSH_REG_LEGACY_OK',
              `fcmRegistered=${Boolean(fcmToken)} fcmPrefix=${fcmPrefix} expoRegistered=${hasExpo} reason=legacy_register_device_404`
            );
          }).catch((legErr: any) => {
            logDevicePushRegistration(
              'PUSH_REG_FAILED',
              `fcmRegistered=false fcmPrefix=${fcmPrefix} expoRegistered=${hasExpo} reason=legacy_err_${legErr?.response?.status || 'network'}`
            );
          });
        } else {
          console.warn('[Push] Device registration error:', devErr?.message || devErr);
          logDevicePushRegistration(
            'PUSH_REG_FAILED',
            `fcmRegistered=false fcmPrefix=${fcmPrefix} expoRegistered=${hasExpo} reason=api_${devErr?.response?.status || devErr?.message || 'err'}`
          );
        }
      }

      attachNativeTokenRotationListener(deviceId, appVersion);
    } else {
      logDevicePushRegistration(
        'PUSH_REG_EMPTY',
        `fcmRegistered=false fcmPrefix=none expoRegistered=false reason=${fcmAcquireError || 'no_push_tokens_obtained'}`
      );
    }
  } catch (error: any) {
    console.warn('[Push] Push registration error (handled):', error?.message || error);
    logDevicePushRegistration('PUSH_REG_EXCEPTION', `fcmRegistered=false fcmPrefix=none reason=${error?.message || 'unknown'}`);
  }

  return fcmToken || expoToken;
}

// Invalidate / unsubscribe device & push tokens on logout
export async function unregisterPushTokenAsync(): Promise<void> {
  try {
    if (tokenRotationListenerSub) {
      tokenRotationListenerSub.remove();
      tokenRotationListenerSub = null;
    }
    const deviceId = await getOrCreateDeviceId().catch(() => null);
    if (deviceId) {
      await api.delete(`/push/devices/${encodeURIComponent(deviceId)}`).catch(() => {});
    }
    if (currentPushToken) {
      await api.post('/push/unsubscribe', { endpoint: currentPushToken, deviceId: deviceId || undefined }).catch(() => {});
      currentPushToken = null;
    }
    currentFcmToken = null;
    currentVoIPToken = null;
  } catch (e) {
    console.warn('[Push] Unregister error:', e);
  }
}
