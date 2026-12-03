import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform, NativeModules } from 'react-native';
import api from './api';

export const CALL_CATEGORY_ID = 'call_actions';

let isAppInCall = false;
let currentActiveConversationId: string | null = null;
let currentPushToken: string | null = null;
let currentVoIPToken: string | null = null;

export function setAppCallActiveState(inCall: boolean) {
  isAppInCall = inCall;
}

export function setActiveConversationId(convId: string | null) {
  currentActiveConversationId = convId;
}

export function getCurrentPushToken(): string | null {
  return currentPushToken;
}

export function getCurrentVoIPToken(): string | null {
  return currentVoIPToken;
}

export function wakeDeviceScreen() {
  if (Platform.OS === 'android' && NativeModules.CallAudioRouter?.wakeScreen) {
    NativeModules.CallAudioRouter.wakeScreen().catch(() => {});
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

    // 2. Incoming call handling
    if (data.type === 'CALL') {
      wakeDeviceScreen();
      if (isAppInCall) {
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
        buttonTitle: 'Answer 📞',
        options: {
          opensAppToForeground: true,
        },
      },
      {
        identifier: 'DECLINE',
        buttonTitle: 'Decline ❌',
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

export async function setupNotificationChannels(): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync('incoming_calls_v2', {
        name: 'Incoming Vehicle Calls',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 1000, 800, 1000, 800],
        lightColor: '#ef4444',
        sound: 'ringtone.wav',
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: true,
        audioAttributes: {
          usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
          contentType: Notifications.AndroidAudioContentType.SONIFICATION,
        },
      });

      await Notifications.setNotificationChannelAsync('calls', {
        name: 'Incoming Vehicle Calls',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 1000, 800, 1000, 800, 1000, 800, 1000, 800],
        lightColor: '#ef4444',
        sound: 'ringtone.wav',
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: true,
        audioAttributes: {
          usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
          contentType: Notifications.AndroidAudioContentType.SONIFICATION,
        },
      });

      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Tag Messages',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#4f46e5',
        sound: 'default',
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });

      console.log('[Push] Android notification channels (calls & messages) initialized successfully');
    } catch (err: any) {
      console.warn('[Push] Error creating Android notification channels:', err?.message || err);
    }
  }
}

export async function registerForPushNotificationsAsync(): Promise<string | null> {
  let token: string | null = null;

  try {
    // 1. Ensure channels and categories are initialized
    await setupNotificationCategories();
    await setupNotificationChannels();

    // 2. Request notification permissions
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.warn('[Push] Permission not granted for push notifications, status:', finalStatus);
      return null;
    }

    // 3. Resolve project ID for Expo push token
    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId ??
      '3e34435b-c42a-4591-9dab-035ca16b0bb1';

    let pushTokenData;
    try {
      pushTokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    } catch (tokenErr: any) {
      console.warn('[Push] getExpoPushTokenAsync with projectId error, retrying without arg:', tokenErr?.message);
      pushTokenData = await Notifications.getExpoPushTokenAsync();
    }

    token = pushTokenData?.data || null;
    currentPushToken = token;
    if (__DEV__) {
      console.log('[Push] Expo push token registered.');
    }

    // 4. Save device push token on backend database
    if (token) {
      const res = await api.post('/push/register-device', { 
        pushToken: token,
        platform: Platform.OS,
        voipToken: currentVoIPToken
      });
      console.log('[Push] Device push token registered on backend:', res.data?.message || 'OK');
    }
  } catch (error: any) {
    console.warn('[Push] Push registration error (handled):', error?.message || error);
  }

  return token;
}

// Invalidate / unsubscribe push token on logout
export async function unregisterPushTokenAsync(): Promise<void> {
  try {
    if (currentPushToken) {
      await api.post('/push/unsubscribe', { endpoint: currentPushToken }).catch(() => {});
      currentPushToken = null;
    }
  } catch (e) {
    console.warn('[Push] Unregister error:', e);
  }
}
