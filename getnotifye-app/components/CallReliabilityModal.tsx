import React, { useEffect, useState, useCallback } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  ScrollView,
  AppState,
  Platform,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ApplePressable } from './AppleMotion';
import {
  AndroidCallReliabilityStatus,
  getAndroidCallReliabilityStatus,
  getCurrentFcmToken,
  registerForPushNotificationsAsync,
  requestNotificationPermissionOrOpenSettings,
  openFullScreenIntentSettingsDirect,
  checkAndPromptBatteryOptimization,
  openPhoneAutostartSettings,
} from '../services/notifications';

interface Props {
  visible: boolean;
  onClose: () => void;
}

const OEM_GUIDANCE: Record<string, string> = {
  'Xiaomi / Redmi / POCO': 'Enable Autostart for GetNotifye and set Battery Saver to "No restrictions" so locked-screen calls ring immediately.',
  'Oppo / OnePlus': 'Enable Auto-launch / Allow background activity in Battery & Startup settings.',
  'Realme': 'Enable Auto-launch and Allow background activity so Realme power management does not delay incoming calls.',
  'Vivo / iQOO': 'Allow High Background Power Consumption and Autostart for GetNotifye.',
  'Samsung': 'Add GetNotifye to "Never sleeping apps" under Device Care → Battery → Background usage limits.',
  'Huawei / Honor': 'Switch GetNotifye to Manual app launch (Auto-launch + Run in background).',
};

export const CallReliabilityModal: React.FC<Props> = ({ visible, onClose }) => {
  const [status, setStatus] = useState<AndroidCallReliabilityStatus | null>(null);

  const refreshStatus = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    const s = await getAndroidCallReliabilityStatus();
    setStatus(s);
    if (s.notificationsGranted && !getCurrentFcmToken()) {
      registerForPushNotificationsAsync().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    refreshStatus();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshStatus();
      }
    });
    return () => sub.remove();
  }, [visible, refreshStatus]);

  if (!visible || Platform.OS !== 'android') return null;

  const isAndroid14Plus = (status?.apiLevel || 0) >= 34;
  const allCoreReady = Boolean(
    status?.notificationsGranted &&
    (!isAndroid14Plus || status?.fullScreenIntentGranted) &&
    status?.batteryOptimizationIgnored
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.headerRow}>
            <View style={styles.headerIcon}>
              <Ionicons name="call-outline" size={22} color="#4f46e5" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Incoming Call Reliability</Text>
              <Text style={styles.subtitle}>
                Ensure vehicle QR calls ring even when your phone is locked or in the background.
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeIconBtn}>
              <Ionicons name="close" size={22} color="#64748b" />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {/* 1. Android 13+ Notifications */}
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.cardTitle}>1. Call Notifications</Text>
                <View style={[styles.badge, status?.notificationsGranted ? styles.badgeOk : styles.badgeWarn]}>
                  <Text style={[styles.badgeText, status?.notificationsGranted ? styles.badgeTextOk : styles.badgeTextWarn]}>
                    {status?.notificationsGranted ? 'Allowed' : 'Required'}
                  </Text>
                </View>
              </View>
              <Text style={styles.cardDesc}>
                Required on Android 13+ so incoming calls and missed-call alerts can appear.
              </Text>
              {!status?.notificationsGranted && (
                <ApplePressable
                  style={styles.actionBtn}
                  onPress={async () => {
                    await requestNotificationPermissionOrOpenSettings();
                    await refreshStatus();
                  }}
                >
                  <Text style={styles.actionBtnText}>Allow Notifications</Text>
                </ApplePressable>
              )}
            </View>

            {/* 2. Android 14+ Full-Screen Intent */}
            {isAndroid14Plus && (
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <Text style={styles.cardTitle}>2. Lock-Screen Call Display</Text>
                  <View style={[styles.badge, status?.fullScreenIntentGranted ? styles.badgeOk : styles.badgeWarn]}>
                    <Text style={[styles.badgeText, status?.fullScreenIntentGranted ? styles.badgeTextOk : styles.badgeTextWarn]}>
                      {status?.fullScreenIntentGranted ? 'Enabled' : 'Recommended'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.cardDesc}>
                  Lets incoming calls wake your lock screen directly. If left off, calls safely fall back to a high-priority heads-up notification with Answer & Decline buttons.
                </Text>
                {!status?.fullScreenIntentGranted && (
                  <ApplePressable style={styles.actionBtn} onPress={openFullScreenIntentSettingsDirect}>
                    <Text style={styles.actionBtnText}>Enable Full-Screen Calls</Text>
                  </ApplePressable>
                )}
              </View>
            )}

            {/* 3. Battery Optimization */}
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.cardTitle}>{isAndroid14Plus ? '3.' : '2.'} Unrestricted Battery</Text>
                <View style={[styles.badge, status?.batteryOptimizationIgnored ? styles.badgeOk : styles.badgeWarn]}>
                  <Text style={[styles.badgeText, status?.batteryOptimizationIgnored ? styles.badgeTextOk : styles.badgeTextWarn]}>
                    {status?.batteryOptimizationIgnored ? 'Unrestricted' : 'Action Needed'}
                  </Text>
                </View>
              </View>
              <Text style={styles.cardDesc}>
                Prevents Android Doze mode from delaying high-priority call alerts when idle. Tap below, find GetNotifye in the list, and choose "Don't optimize" or "Unrestricted".
              </Text>
              {!status?.batteryOptimizationIgnored && (
                <ApplePressable style={styles.actionBtn} onPress={checkAndPromptBatteryOptimization}>
                  <Text style={styles.actionBtnText}>Open Battery Settings</Text>
                </ApplePressable>
              )}
            </View>

            {/* 4. OEM Autostart */}
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.cardTitle}>
                  {isAndroid14Plus ? '4.' : '3.'} Background Autostart{status?.oemName ? ` (${status.oemName})` : ''}
                </Text>
                <View style={[styles.badge, styles.badgeInfo]}>
                  <Text style={[styles.badgeText, styles.badgeTextInfo]}>Device Setting</Text>
                </View>
              </View>
              <Text style={styles.cardDesc}>
                {(status?.oemName && OEM_GUIDANCE[status.oemName]) ||
                  'Some Android devices restrict background apps after swipe-away. Enable Autostart / Background Activity if calls do not ring while locked.'}
              </Text>
              <ApplePressable style={styles.secondaryBtn} onPress={openPhoneAutostartSettings}>
                <Text style={styles.secondaryBtnText}>Open Phone Autostart Settings</Text>
              </ApplePressable>
            </View>

            <Text style={styles.footnote}>
              Note: If you manually Force-Stop GetNotifye in Android Settings, Android blocks all background messages until you reopen the app.
            </Text>
          </ScrollView>

          <ApplePressable style={[styles.doneBtn, allCoreReady && styles.doneBtnReady]} onPress={onClose}>
            <Text style={styles.doneBtnText}>{allCoreReady ? 'All Set — Done' : 'Continue for Now'}</Text>
          </ApplePressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '86%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 14,
  },
  headerIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#eef2ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIconBtn: {
    padding: 4,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0f172a',
  },
  subtitle: {
    fontSize: 13,
    color: '#475569',
    marginTop: 2,
    lineHeight: 18,
  },
  list: {
    marginBottom: 14,
  },
  card: {
    backgroundColor: '#f8fafc',
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
    flex: 1,
  },
  cardDesc: {
    fontSize: 12.5,
    color: '#475569',
    lineHeight: 18,
  },
  badge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgeOk: { backgroundColor: '#dcfce7' },
  badgeWarn: { backgroundColor: '#fef3c7' },
  badgeInfo: { backgroundColor: '#e0e7ff' },
  badgeText: { fontSize: 11, fontWeight: '700' },
  badgeTextOk: { color: '#166534' },
  badgeTextWarn: { color: '#92400e' },
  badgeTextInfo: { color: '#3730a3' },
  actionBtn: {
    marginTop: 10,
    backgroundColor: '#4f46e5',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  actionBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryBtn: {
    marginTop: 10,
    backgroundColor: '#e2e8f0',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#0f172a',
    fontSize: 13,
    fontWeight: '700',
  },
  footnote: {
    fontSize: 11.5,
    color: '#64748b',
    lineHeight: 16,
    marginTop: 4,
    marginBottom: 8,
  },
  doneBtn: {
    backgroundColor: '#0f172a',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  doneBtnReady: {
    backgroundColor: '#16a34a',
  },
  doneBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
});
