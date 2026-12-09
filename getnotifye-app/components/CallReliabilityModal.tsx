import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  AppState,
  Platform,
  TouchableOpacity,
} from 'react-native';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { ApplePressable, LiquidBottomSheet } from './AppleMotion';
import { THEME, GOLD_GRADIENT, CARD_SHADOW } from '../constants/theme';
import {
  AndroidCallReliabilityStatus,
  getAndroidCallReliabilityStatus,
  getCurrentFcmToken,
  registerForPushNotificationsAsync,
  requestMicrophonePermissionInApp,
  requestNotificationPermissionOrOpenSettings,
  openFullScreenIntentSettingsDirect,
  checkAndPromptBatteryOptimization,
  openPhoneAutostartSettings,
} from '../services/notifications';

interface Props {
  visible: boolean;
  onClose: () => void;
}

type PermissionStepId = 'mic' | 'notifications' | 'fsi' | 'battery';

interface PermissionStep {
  id: PermissionStepId;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  description: string;
  note?: string;
  allowLabel: string;
}

const OEM_GUIDANCE: Record<string, string> = {
  'Xiaomi / Redmi / POCO': 'Enable Autostart and set Battery Saver to "No restrictions" for instant lock-screen ringing.',
  'Oppo / OnePlus': 'Enable Auto-launch and Allow background activity in Battery settings.',
  Realme: 'Enable Auto-launch and Allow background activity so incoming calls ring without delay.',
  'Vivo / iQOO': 'Allow High Background Power Consumption and Autostart for GetNotifye.',
  Samsung: 'Add GetNotifye to "Never sleeping apps" under Device Care -> Battery.',
  'Huawei / Honor': 'Switch GetNotifye to Manual launch (Auto-launch + Run in background).',
};

export const CallReliabilityModal: React.FC<Props> = ({ visible, onClose }) => {
  const reducedMotion = useReducedMotion();
  const [status, setStatus] = useState<AndroidCallReliabilityStatus | null>(null);
  const [initialQueue, setInitialQueue] = useState<PermissionStepId[] | null>(null);
  const [handledIds, setHandledIds] = useState<PermissionStepId[]>([]);
  const [busy, setBusy] = useState(false);

  const applyStatus = useCallback((s: AndroidCallReliabilityStatus) => {
    setStatus(s);
    setInitialQueue((prev) => {
      if (prev !== null) return prev;
      const missing: PermissionStepId[] = [];
      if (!s.microphoneGranted) missing.push('mic');
      if (!s.notificationsGranted) missing.push('notifications');
      if (s.apiLevel >= 34 && !s.fullScreenIntentGranted) missing.push('fsi');
      if (!s.batteryOptimizationIgnored) missing.push('battery');
      return missing;
    });
    if (s.notificationsGranted && !getCurrentFcmToken()) {
      registerForPushNotificationsAsync().catch(() => {});
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    const s = await getAndroidCallReliabilityStatus();
    applyStatus(s);
  }, [applyStatus]);

  const handleClose = useCallback(() => {
    setHandledIds([]);
    setInitialQueue(null);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'android') return;
    let active = true;
    getAndroidCallReliabilityStatus()
      .then((s) => {
        if (active) applyStatus(s);
      })
      .catch(() => {});
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && active) {
        getAndroidCallReliabilityStatus()
          .then((s) => {
            if (active) applyStatus(s);
          })
          .catch(() => {});
      }
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [visible, applyStatus]);

  const allPendingSteps = useMemo<PermissionStep[]>(() => {
    if (!status) return [];
    const list: PermissionStep[] = [];
    const isAndroid14Plus = status.apiLevel >= 34;

    if (!status.microphoneGranted) {
      list.push({
        id: 'mic',
        icon: 'mic-outline',
        title: 'Allow Microphone Access',
        description: 'GetNotifye uses your microphone only when you answer a QR voice call or send a voice note.',
        allowLabel: 'Allow',
      });
    }

    if (!status.notificationsGranted) {
      list.push({
        id: 'notifications',
        icon: 'notifications-outline',
        title: 'Allow Call & Message Alerts',
        description: 'So incoming calls, missed call alerts, and scanner messages notify you immediately.',
        allowLabel: 'Allow',
      });
    }

    if (isAndroid14Plus && !status.fullScreenIntentGranted) {
      list.push({
        id: 'fsi',
        icon: 'phone-portrait-outline',
        title: 'Show Calls on Lock Screen',
        description: 'Let incoming QR calls wake your lock screen directly so you never miss someone calling at your car.',
        note: 'Android asks you to toggle this once on the next screen, then press Back.',
        allowLabel: 'Allow',
      });
    }

    if (!status.batteryOptimizationIgnored) {
      list.push({
        id: 'battery',
        icon: 'battery-charging-outline',
        title: 'Allow Background Ringing',
        description: 'Stops Android from delaying calls when your phone sits idle or locked in your pocket.',
        note: 'Tap Allow, pick "Unrestricted" or "Don\'t optimize" for GetNotifye, then press Back.',
        allowLabel: 'Allow',
      });
    }

    return list;
  }, [status]);

  const remainingSteps = useMemo(
    () => allPendingSteps.filter((step) => !handledIds.includes(step.id)),
    [allPendingSteps, handledIds]
  );

  const currentStep = remainingSteps[0] || null;
  const totalSteps = Math.max(initialQueue?.length ?? 0, remainingSteps.length);
  const currentStepIndex = initialQueue && currentStep ? initialQueue.indexOf(currentStep.id) : -1;
  const currentStepNumber = currentStepIndex >= 0 ? currentStepIndex + 1 : 1;

  const markStepHandled = useCallback((id: PermissionStepId) => {
    setHandledIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const handleAllow = async () => {
    if (!currentStep || busy) return;
    setBusy(true);
    try {
      if (currentStep.id === 'mic') {
        await requestMicrophonePermissionInApp();
        await refreshStatus();
        markStepHandled('mic');
      } else if (currentStep.id === 'notifications') {
        const granted = await requestNotificationPermissionOrOpenSettings(false);
        await refreshStatus();
        if (granted) {
          await registerForPushNotificationsAsync().catch(() => {});
        }
        // Advance calmly whether user allowed or tapped Don't allow (no sudden Settings redirect)
        markStepHandled('notifications');
      } else if (currentStep.id === 'fsi') {
        await openFullScreenIntentSettingsDirect();
        // Do not auto-skip yet; when user returns from toggle, refreshStatus() drops fsi if granted
      } else if (currentStep.id === 'battery') {
        await checkAndPromptBatteryOptimization();
        // When user returns from battery choice, refreshStatus() updates automatically
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDenyOrSkip = () => {
    if (!currentStep || remainingSteps.length <= 1) {
      handleClose();
      return;
    }
    markStepHandled(currentStep.id);
  };

  if (!visible || Platform.OS !== 'android') return null;

  return (
    <LiquidBottomSheet visible={visible} onClose={handleClose}>
      <View style={styles.sheet}>
        <View style={styles.grabber} />

        {currentStep ? (
          <Animated.View
            key={currentStep.id}
            entering={reducedMotion ? FadeIn.duration(150) : FadeIn.duration(220)}
            exiting={FadeOut.duration(140)}
            style={styles.wizardBody}
          >
            {/* Subtle Step Pill + Close */}
            <View style={styles.topMetaRow}>
              <View style={styles.stepPill}>
                <Text style={styles.stepPillText}>
                  Step {currentStepNumber} of {totalSteps}
                </Text>
              </View>
              <TouchableOpacity onPress={handleClose} style={styles.closeIconBtn}>
                <Ionicons name="close" size={20} color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Centered Single-Permission Prompt */}
            <View style={styles.bigIconWrap}>
              <Ionicons name={currentStep.icon} size={32} color={THEME.gold} />
            </View>

            <Text style={styles.title}>{currentStep.title}</Text>
            <Text style={styles.description}>{currentStep.description}</Text>

            {!!currentStep.note && (
              <View style={styles.noteBox}>
                <Ionicons name="information-circle-outline" size={16} color={THEME.gold} />
                <Text style={styles.noteText}>{currentStep.note}</Text>
              </View>
            )}

            {/* Progress Dots */}
            {totalSteps > 1 && (
              <View style={styles.dotsRow}>
                {(initialQueue || allPendingSteps.map((s) => s.id)).map((stepId, idx) => {
                  const isActive = stepId === currentStep.id;
                  const isDone = idx < currentStepNumber - 1;
                  return (
                    <View
                      key={stepId}
                      style={[
                        styles.dot,
                        isActive && styles.dotActive,
                        !isActive && isDone && styles.dotDone,
                        idx > 0 && { marginLeft: 6 },
                      ]}
                    />
                  );
                })}
              </View>
            )}

            {/* Simple Allow / Don't Allow Buttons */}
            <View style={styles.actionsRow}>
              <ApplePressable
                activeScale={0.96}
                onPress={handleDenyOrSkip}
                disabled={busy}
                style={styles.denyBtn}
              >
                <Text style={styles.denyBtnText}>Not Now</Text>
              </ApplePressable>

              <ApplePressable
                activeScale={0.96}
                onPress={handleAllow}
                disabled={busy}
                style={styles.allowWrap}
              >
                <LinearGradient
                  colors={GOLD_GRADIENT}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.allowBtn}
                >
                  <Text style={styles.allowBtnText}>{currentStep.allowLabel}</Text>
                </LinearGradient>
              </ApplePressable>
            </View>
          </Animated.View>
        ) : (
          <View style={styles.wizardBody}>
            <View style={styles.topMetaRow}>
              <View style={styles.stepPillReady}>
                <Text style={styles.stepPillReadyText}>All Permissions Ready</Text>
              </View>
              <TouchableOpacity onPress={handleClose} style={styles.closeIconBtn}>
                <Ionicons name="close" size={20} color={THEME.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={[styles.bigIconWrap, styles.bigIconWrapOk]}>
              <Ionicons name="checkmark-done" size={32} color={THEME.success} />
            </View>

            <Text style={styles.title}>You&rsquo;re All Set</Text>
            <Text style={styles.description}>
              Incoming QR calls, alerts, and audio permissions are configured on your phone.
            </Text>

            {!!status?.oemName && (
              <View style={styles.oemCard}>
                <Text style={styles.oemTitle}>{status.oemName} Tip</Text>
                <Text style={styles.oemDesc}>
                  {OEM_GUIDANCE[status.oemName] ||
                    'Allow background activity in phone settings if calls ever delay while sleeping.'}
                </Text>
                <ApplePressable
                  activeScale={0.97}
                  onPress={openPhoneAutostartSettings}
                  style={styles.oemBtn}
                >
                  <Text style={styles.oemBtnText}>Open Brand Settings</Text>
                </ApplePressable>
              </View>
            )}

            <ApplePressable activeScale={0.97} onPress={handleClose} style={styles.fullDoneWrap}>
              <LinearGradient
                colors={GOLD_GRADIENT}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.allowBtn}
              >
                <Text style={styles.allowBtnText}>Done</Text>
              </LinearGradient>
            </ApplePressable>
          </View>
        )}
      </View>
    </LiquidBottomSheet>
  );
};

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: THEME.surface,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 28,
  },
  grabber: {
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(246, 211, 101, 0.28)',
    alignSelf: 'center',
    marginBottom: 14,
  },
  wizardBody: {
    alignItems: 'center',
  },
  topMetaRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  stepPill: {
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 100,
  },
  stepPillText: {
    color: THEME.gold,
    fontSize: 12,
    fontWeight: '700',
  },
  stepPillReady: {
    backgroundColor: THEME.successTint,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.35)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 100,
  },
  stepPillReadyText: {
    color: THEME.success,
    fontSize: 12,
    fontWeight: '700',
  },
  closeIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  bigIconWrapOk: {
    backgroundColor: THEME.successTint,
    borderColor: 'rgba(34, 197, 94, 0.35)',
  },
  title: {
    fontFamily: THEME.serifFont,
    fontSize: 23,
    fontWeight: '700',
    color: THEME.textPrimary,
    textAlign: 'center',
    marginBottom: 8,
  },
  description: {
    fontSize: 14.5,
    color: THEME.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
    paddingHorizontal: 8,
    marginBottom: 16,
  },
  noteBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 16,
  },
  noteText: {
    flex: 1,
    fontSize: 12.5,
    color: THEME.textSecondary,
    lineHeight: 18,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  dotActive: {
    width: 22,
    backgroundColor: THEME.gold,
  },
  dotDone: {
    backgroundColor: 'rgba(246, 211, 101, 0.48)',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
    marginTop: 4,
  },
  denyBtn: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  denyBtnText: {
    color: THEME.textSecondary,
    fontSize: 15.5,
    fontWeight: '600',
  },
  allowWrap: {
    flex: 1.35,
    borderRadius: 14,
    overflow: 'hidden',
  },
  allowBtn: {
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  allowBtnText: {
    color: THEME.inkOnGold,
    fontSize: 15.5,
    fontWeight: '700',
  },
  oemCard: {
    width: '100%',
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 16,
    padding: 14,
    marginBottom: 18,
    ...CARD_SHADOW,
  },
  oemTitle: {
    color: THEME.gold,
    fontSize: 13.5,
    fontWeight: '700',
    marginBottom: 4,
  },
  oemDesc: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    lineHeight: 18,
    marginBottom: 10,
  },
  oemBtn: {
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  oemBtnText: {
    color: THEME.gold,
    fontSize: 13,
    fontWeight: '700',
  },
  fullDoneWrap: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
  },
});
