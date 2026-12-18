import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, Linking, Platform, Modal, TextInput, ActivityIndicator, KeyboardAvoidingView, NativeModules } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../../context/AuthContext';
import { WEB_APP_URL } from '../../../constants/config';
import { useRouter } from 'expo-router';
import api from '../../../services/api';
import * as SecureStore from 'expo-secure-store';
import { ApplePressable, LiquidScreen } from '../../../components/AppleMotion';
import { CallReliabilityModal } from '../../../components/CallReliabilityModal';
import {
  getCallRingtonePreference,
  setCallRingtonePreference,
  type CallRingtonePreference,
} from '../../../services/notifications';
import { LinearGradient } from 'expo-linear-gradient';
import { THEME, GOLD_GRADIENT, CARD_SHADOW } from '../../../constants/theme';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { user, logout, refreshUserData } = useAuth();
  const router = useRouter();
  const [showReliabilityModal, setShowReliabilityModal] = useState(false);
  const [showRingtoneModal, setShowRingtoneModal] = useState(false);
  const [callRingtonePref, setCallRingtonePref] = useState<CallRingtonePreference>('phone');

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let active = true;
    getCallRingtonePreference()
      .then((pref) => {
        if (active) setCallRingtonePref(pref);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const handleSelectRingtone = useCallback(async (pref: CallRingtonePreference) => {
    const saved = await setCallRingtonePreference(pref);
    setCallRingtonePref(saved);
    setShowRingtoneModal(false);
  }, []);

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteOtp, setDeleteOtp] = useState('');
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailStep, setEmailStep] = useState<'request' | 'confirm'>('request');
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [oldEmailOtp, setOldEmailOtp] = useState('');
  const [newEmailOtp, setNewEmailOtp] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);

  const handleLogout = useCallback(() => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: logout }
    ]);
  }, [logout]);

  const requestDeleteAccountOtp = useCallback(async () => {
    setIsSendingOtp(true);
    try {
      const res = await api.post('/auth/delete-account/request-otp');
      setShowDeleteModal(true);
      setDeleteOtp('');
      Alert.alert(
        'Confirmation Code Sent',
        res.data?.message || `A 6-digit confirmation code has been sent to ${user?.email}. Enter it to permanently delete your account.`
      );
    } catch (err: any) {
      Alert.alert('Error', err?.response?.data?.error || 'Failed to send confirmation code. Please check your connection.');
    } finally {
      setIsSendingOtp(false);
    }
  }, [user?.email]);

  const handleDeleteAccount = useCallback(() => {
    Alert.alert(
      'Delete Account',
      `Permanently delete your account? All your tags, messages, scan history, and data will be permanently wiped.\n\nTo confirm, we will email a 6-digit verification code to:\n${user?.email}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send Code & Continue',
          style: 'destructive',
          onPress: requestDeleteAccountOtp
        }
      ]
    );
  }, [user?.email, requestDeleteAccountOtp]);

  const handleConfirmDeleteAccount = useCallback(async () => {
    if (!deleteOtp.trim() || deleteOtp.trim().length < 6) {
      Alert.alert('Code Required', 'Please enter the complete 6-digit verification code sent to your email.');
      return;
    }

    setIsDeleting(true);
    try {
      await api.delete('/auth/me', { data: { otp: deleteOtp.trim() } });
      setShowDeleteModal(false);
      Alert.alert('Account Deleted', 'Your account and all associated data have been permanently removed.');
      logout();
    } catch (err: any) {
      Alert.alert('Deletion Failed', err?.response?.data?.error || 'Invalid or expired confirmation code. Please check your email and try again.');
    } finally {
      setIsDeleting(false);
    }
  }, [deleteOtp, logout]);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <LinearGradient
        colors={['rgba(246, 211, 101, 0.10)', 'rgba(11, 11, 14, 0)']}
        style={styles.ambientGlow}
        pointerEvents="none"
      />
      <LiquidScreen>
        <View style={styles.header}>
        <Text style={styles.headerTitle}>Profile</Text>
      </View>
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingBottom: 112 + insets.bottom }]} showsVerticalScrollIndicator={false}>

        <View style={styles.profileCard}>
          <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.avatar}>
            <Text style={styles.avatarText}>{user?.name?.[0]?.toUpperCase()}</Text>
          </LinearGradient>
          <Text style={styles.name}>{user?.name}</Text>
          <Text style={styles.email}>{user?.email}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>BILLING & PLAN</Text>

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/subscriptions')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="card-outline" size={20} color={THEME.gold} />
            </View>
            <Text style={styles.menuText}>Subscription Plan</Text>
            <View style={styles.planStatusBox}>
              <Text style={styles.planStatusText}>{user?.isPremium ? 'Pro' : 'Basic'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </ApplePressable>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SETTINGS & SUPPORT</Text>

          {Platform.OS === 'android' && (
            <>
              <ApplePressable
                style={styles.menuItem}
                onPress={() => setShowReliabilityModal(true)}
                activeScale={0.98}
              >
                <View style={styles.menuIconBox}>
                  <Ionicons name="notifications-outline" size={20} color={THEME.gold} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.menuText}>Incoming Call Reliability</Text>
                  <Text style={{ fontSize: 11.5, color: THEME.textSecondary, marginTop: 2 }}>Lock-screen calls, battery & OEM autostart</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
              </ApplePressable>

              <ApplePressable
                style={styles.menuItem}
                onPress={() => setShowRingtoneModal(true)}
                activeScale={0.98}
                accessibilityLabel="Call ringtone preference"
                accessibilityRole="button"
              >
                <View style={styles.menuIconBox}>
                  <Ionicons name="musical-notes-outline" size={20} color={THEME.gold} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.menuText}>Call ringtone</Text>
                  <Text style={{ fontSize: 11.5, color: THEME.textSecondary, marginTop: 2 }}>
                    {callRingtonePref === 'app' ? 'GetNotifye tone' : 'Phone ringtone'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
              </ApplePressable>
            </>
          )}

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/privacy')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="shield-outline" size={20} color={THEME.gold} />
            </View>
            <Text style={styles.menuText}>Privacy Center</Text>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </ApplePressable>

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/about')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="information-circle-outline" size={20} color={THEME.gold} />
            </View>
            <Text style={styles.menuText}>About Us</Text>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </ApplePressable>

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/support')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="help-circle-outline" size={20} color={THEME.gold} />
            </View>
            <Text style={styles.menuText}>Support Center</Text>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </ApplePressable>

          <ApplePressable
            style={styles.menuItem}
            onPress={() => {
              setEmailStep('request');
              setNewEmail('');
              setCurrentPassword('');
              setOldEmailOtp('');
              setNewEmailOtp('');
              setShowEmailModal(true);
            }}
            activeScale={0.98}
          >
            <View style={styles.menuIconBox}>
              <Ionicons name="at-outline" size={20} color={THEME.gold} />
            </View>
            <Text style={styles.menuText}>Change Email Address</Text>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </ApplePressable>

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/contact?from=profile')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="mail-outline" size={20} color={THEME.gold} />
            </View>
            <Text style={styles.menuText}>Contact Us</Text>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </ApplePressable>
        </View>

        <ApplePressable style={styles.logoutBtn} onPress={handleLogout} activeScale={0.97}>
          <Ionicons name="log-out-outline" size={20} color={THEME.danger} />
          <Text style={styles.logoutText}>Log Out</Text>
        </ApplePressable>

        <ApplePressable style={styles.deleteBtn} onPress={handleDeleteAccount} activeScale={0.97}>
          <Ionicons name="trash-outline" size={18} color={THEME.textMuted} />
          <Text style={styles.deleteText}>Delete Account</Text>
        </ApplePressable>
        <View style={{ height: 120 }} />
      </ScrollView>

      {/* Account Deletion Confirmation Modal */}
      <Modal
        visible={showDeleteModal}
        transparent={Platform.OS !== 'ios'}
        presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined}
        animationType="slide"
        onRequestClose={() => !isDeleting && setShowDeleteModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.deleteModalOverlay, Platform.OS === 'ios' && styles.iosModalOverlay]}
        >
          <View style={styles.deleteModalCard}>
            <View style={styles.deleteWarningIconBox}>
              <Ionicons name="warning" size={32} color="#dc2626" />
            </View>

            <Text style={styles.deleteModalTitle}>Confirm Account Deletion</Text>
            <Text style={styles.deleteModalSubtitle}>
              To permanently delete your account, enter the 6-digit confirmation code sent to your registered email:
            </Text>

            <View style={styles.deleteEmailBadge}>
              <Ionicons name="mail" size={14} color="#64748b" />
              <Text style={styles.deleteEmailText}>{user?.email}</Text>
            </View>

            <TextInput
              style={styles.deleteOtpInput}
              placeholder="000000"
              placeholderTextColor="#cbd5e1"
              value={deleteOtp}
              onChangeText={(text) => setDeleteOtp(text.replace(/[^0-9]/g, '').slice(0, 6))}
              keyboardType="number-pad"
              maxLength={6}
              autoFocus
              editable={!isDeleting}
            />

            <ApplePressable
              style={styles.resendCodeBtn}
              onPress={requestDeleteAccountOtp}
              disabled={isSendingOtp || isDeleting}
              activeScale={0.96}
            >
              <Text style={styles.resendCodeText}>
                {isSendingOtp ? 'Sending new code...' : "Didn't receive code? Resend"}
              </Text>
            </ApplePressable>

            <ApplePressable
              style={[
                styles.confirmDeleteBtn,
                (deleteOtp.trim().length < 6 || isDeleting) && styles.confirmDeleteBtnDisabled
              ]}
              onPress={handleConfirmDeleteAccount}
              disabled={deleteOtp.trim().length < 6 || isDeleting}
              activeScale={0.97}
            >
              {isDeleting ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <>
                  <Ionicons name="trash" size={18} color="#ffffff" style={{ marginRight: 6 }} />
                  <Text style={styles.confirmDeleteBtnText}>Permanently Delete Account</Text>
                </>
              )}
            </ApplePressable>

            <ApplePressable
              style={styles.cancelDeleteBtn}
              onPress={() => setShowDeleteModal(false)}
              disabled={isDeleting}
              activeScale={0.97}
            >
              <Text style={styles.cancelDeleteBtnText}>Cancel</Text>
            </ApplePressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Verified Two-Step Email Change Modal */}
      <Modal
        visible={showEmailModal}
        transparent={Platform.OS !== 'ios'}
        presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined}
        animationType="slide"
        onRequestClose={() => !emailBusy && setShowEmailModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.deleteModalOverlay, Platform.OS === 'ios' && styles.iosModalOverlay]}
        >
          <View style={styles.deleteModalCard}>
            <Text style={styles.deleteModalTitle}>Change Email Address</Text>
            <Text style={styles.deleteModalSubtitle}>
              {emailStep === 'request'
                ? 'Enter your new email and verify your identity. Your email will only update after confirming the OTP sent to the new address.'
                : `Enter the 6-digit verification code sent to ${newEmail}.`}
            </Text>

            {emailStep === 'request' ? (
              <>
                <TextInput
                  style={[styles.deleteOtpInput, { fontSize: 15, letterSpacing: 0, textAlign: 'left', paddingHorizontal: 14, marginBottom: 10 }]}
                  placeholder="New email address"
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  value={newEmail}
                  onChangeText={setNewEmail}
                  editable={!emailBusy}
                />
                <TextInput
                  style={[styles.deleteOtpInput, { fontSize: 15, letterSpacing: 0, textAlign: 'left', paddingHorizontal: 14, marginBottom: 10 }]}
                  placeholder="Current password (if set)"
                  placeholderTextColor="#94a3b8"
                  secureTextEntry
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  editable={!emailBusy}
                />
                <TextInput
                  style={[styles.deleteOtpInput, { fontSize: 15, letterSpacing: 2, textAlign: 'center', marginBottom: 8 }]}
                  placeholder="Or current-email OTP (Google/Apple)"
                  placeholderTextColor="#94a3b8"
                  keyboardType="number-pad"
                  maxLength={6}
                  value={oldEmailOtp}
                  onChangeText={(t) => setOldEmailOtp(t.replace(/[^0-9]/g, '').slice(0, 6))}
                  editable={!emailBusy}
                />
                <ApplePressable
                  style={styles.resendCodeBtn}
                  disabled={emailBusy}
                  onPress={async () => {
                    setEmailBusy(true);
                    try {
                      const res = await api.post('/auth/email-change/request-reauth-otp');
                      Alert.alert('Code Sent', res.data?.message || 'Check your current email inbox.');
                    } catch (err: any) {
                      Alert.alert('Error', err?.response?.data?.message || 'Failed to send code.');
                    } finally {
                      setEmailBusy(false);
                    }
                  }}
                >
                  <Text style={styles.resendCodeText}>No password? Send code to current email</Text>
                </ApplePressable>
                <ApplePressable
                  style={[styles.confirmDeleteBtn, { backgroundColor: THEME.goldDark }, (!newEmail.trim() || emailBusy) && styles.confirmDeleteBtnDisabled]}
                  disabled={!newEmail.trim() || emailBusy}
                  onPress={async () => {
                    setEmailBusy(true);
                    try {
                      const res = await api.post('/auth/email-change/request', {
                        newEmail: newEmail.trim(),
                        currentPassword: currentPassword || undefined,
                        oldEmailOtp: oldEmailOtp || undefined
                      });
                      setEmailStep('confirm');
                      Alert.alert('Verify New Email', res.data?.message || 'Check your new email inbox for the 6-digit code.');
                    } catch (err: any) {
                      Alert.alert('Error', err?.response?.data?.message || 'Unable to start email change.');
                    } finally {
                      setEmailBusy(false);
                    }
                  }}
                >
                  {emailBusy ? <ActivityIndicator color={THEME.inkOnGold} /> : <Text style={[styles.confirmDeleteBtnText, { color: THEME.inkOnGold }]}>Send Code to New Email</Text>}
                </ApplePressable>
              </>
            ) : (
              <>
                <TextInput
                  style={styles.deleteOtpInput}
                  placeholder="000000"
                  placeholderTextColor={THEME.textMuted}
                  keyboardType="number-pad"
                  maxLength={6}
                  value={newEmailOtp}
                  onChangeText={(t) => setNewEmailOtp(t.replace(/[^0-9]/g, '').slice(0, 6))}
                  editable={!emailBusy}
                />
                <ApplePressable
                  style={[styles.confirmDeleteBtn, { backgroundColor: THEME.goldDark }, (newEmailOtp.trim().length < 6 || emailBusy) && styles.confirmDeleteBtnDisabled]}
                  disabled={newEmailOtp.trim().length < 6 || emailBusy}
                  onPress={async () => {
                    setEmailBusy(true);
                    try {
                      const currentRefreshToken = await SecureStore.getItemAsync('refreshToken').catch(() => null);
                      const res = await api.post('/auth/email-change/confirm', {
                        otp: newEmailOtp.trim(),
                        currentRefreshToken: currentRefreshToken || undefined
                      });
                      if (res.data?.accessToken) {
                        await SecureStore.setItemAsync('userToken', res.data.accessToken).catch(() => {});
                      }
                      await refreshUserData();
                      setShowEmailModal(false);
                      Alert.alert('Email Updated', res.data?.message || 'Your email address has been updated.');
                    } catch (err: any) {
                      Alert.alert('Verification Failed', err?.response?.data?.message || 'Invalid code.');
                    } finally {
                      setEmailBusy(false);
                    }
                  }}
                >
                  {emailBusy ? <ActivityIndicator color={THEME.inkOnGold} /> : <Text style={[styles.confirmDeleteBtnText, { color: THEME.inkOnGold }]}>Confirm New Email</Text>}
                </ApplePressable>
              </>
            )}

            <ApplePressable
              style={styles.cancelDeleteBtn}
              onPress={() => setShowEmailModal(false)}
              disabled={emailBusy}
            >
              <Text style={styles.cancelDeleteBtnText}>Cancel</Text>
            </ApplePressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <CallReliabilityModal
        visible={showReliabilityModal}
        onClose={() => setShowReliabilityModal(false)}
      />

      {/* Call Ringtone Picker Modal (Android) */}
      <Modal
        visible={showRingtoneModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowRingtoneModal(false)}
      >
        <View style={styles.deleteModalOverlay}>
          <View style={styles.deleteModalCard}>
            <View style={[styles.deleteWarningIconBox, { backgroundColor: THEME.goldTint }]}>
              <Ionicons name="musical-notes-outline" size={28} color={THEME.gold} />
            </View>
            <Text style={styles.deleteModalTitle}>Call ringtone</Text>
            <Text style={styles.deleteModalSubtitle}>
              Choose which ringtone plays for incoming GetNotifye calls (respecting silent, vibrate & Do Not Disturb).
            </Text>

            <ApplePressable
              style={[
                styles.ringtoneOption,
                callRingtonePref === 'phone' && styles.ringtoneOptionActive,
              ]}
              onPress={() => handleSelectRingtone('phone')}
              activeScale={0.98}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.ringtoneOptionTitle}>Phone ringtone</Text>
                <Text style={styles.ringtoneOptionDesc}>Uses the ringtone selected in your phone Settings</Text>
              </View>
              <Ionicons
                name={callRingtonePref === 'phone' ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={callRingtonePref === 'phone' ? THEME.gold : THEME.textMuted}
              />
            </ApplePressable>

            <ApplePressable
              style={[
                styles.ringtoneOption,
                callRingtonePref === 'app' && styles.ringtoneOptionActive,
              ]}
              onPress={() => handleSelectRingtone('app')}
              activeScale={0.98}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.ringtoneOptionTitle}>GetNotifye tone</Text>
                <Text style={styles.ringtoneOptionDesc}>Uses the built-in GetNotifye call ringtone</Text>
              </View>
              <Ionicons
                name={callRingtonePref === 'app' ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={callRingtonePref === 'app' ? THEME.gold : THEME.textMuted}
              />
            </ApplePressable>

            <ApplePressable
              style={[styles.cancelDeleteBtn, { marginTop: 8 }]}
              onPress={() => setShowRingtoneModal(false)}
            >
              <Text style={styles.cancelDeleteBtnText}>Close</Text>
            </ApplePressable>
          </View>
        </View>
      </Modal>
      </LiquidScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  ambientGlow: { position: 'absolute', top: 0, left: 0, right: 0, height: 240 },
  header: { paddingHorizontal: 22, paddingTop: 14, paddingBottom: 14 },
  headerTitle: { fontFamily: THEME.serifFont, fontSize: 30, fontWeight: '700', color: THEME.textPrimary },
  scrollContent: { padding: 22, paddingBottom: 130 },
  profileCard: {
    alignItems: 'center',
    backgroundColor: THEME.surface,
    padding: 24,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    marginBottom: 26,
    ...CARD_SHADOW,
  },
  avatar: { width: 78, height: 78, borderRadius: 39, justifyContent: 'center', alignItems: 'center', marginBottom: 14 },
  avatarText: { fontFamily: THEME.serifFont, fontSize: 32, fontWeight: '700', color: THEME.inkOnGold },
  name: { fontFamily: THEME.serifFont, fontSize: 22, fontWeight: '700', color: THEME.textPrimary, marginBottom: 4 },
  email: { fontSize: 14.5, color: THEME.textSecondary, marginBottom: 4 },
  premiumBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: THEME.goldTint, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, gap: 4 },
  premiumText: { color: THEME.gold, fontSize: 12, fontWeight: '700' },
  section: { marginBottom: 24 },
  sectionTitle: { fontSize: 11.5, fontWeight: '700', color: THEME.goldDark, letterSpacing: 1.4, marginBottom: 12, marginLeft: 6 },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    padding: 16,
    borderRadius: 18,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  menuIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  menuText: { flex: 1, fontSize: 15.5, fontWeight: '600', color: THEME.textPrimary },
  planStatusBox: {
    backgroundColor: THEME.goldTintStrong,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    marginRight: 10,
  },
  planStatusText: { fontSize: 12, fontWeight: '700', color: THEME.gold },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.dangerTint,
    padding: 16,
    borderRadius: 18,
    marginTop: 12,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  logoutText: { color: THEME.danger, fontSize: 16, fontWeight: '700', marginLeft: 8 },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 14, marginTop: 8 },
  deleteText: { color: THEME.textMuted, fontSize: 14, fontWeight: '500', marginLeft: 6 },

  deleteModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    justifyContent: 'flex-end',
  },
  iosModalOverlay: {
    backgroundColor: THEME.surface,
    justifyContent: 'center',
  },
  deleteModalCard: {
    backgroundColor: THEME.surface,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderTopWidth: 1,
    borderColor: THEME.goldBorder,
    padding: 26,
    paddingBottom: Platform.OS === 'ios' ? 44 : 28,
    alignItems: 'center',
  },
  deleteWarningIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: THEME.dangerTint,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  deleteModalTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 22,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 8,
    textAlign: 'center',
  },
  deleteModalSubtitle: {
    fontSize: 14,
    color: THEME.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
    paddingHorizontal: 8,
  },
  deleteEmailBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
    marginBottom: 20,
  },
  deleteEmailText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.textPrimary,
  },
  deleteOtpInput: {
    width: '100%',
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 16,
    paddingVertical: 14,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: 10,
    textAlign: 'center',
    color: THEME.textPrimary,
    marginBottom: 12,
  },
  resendCodeBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 16,
  },
  resendCodeText: {
    fontSize: 14,
    color: THEME.gold,
    fontWeight: '600',
  },
  confirmDeleteBtn: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: THEME.danger,
    paddingVertical: 16,
    borderRadius: 14,
    marginBottom: 12,
  },
  confirmDeleteBtnDisabled: {
    opacity: 0.45,
  },
  confirmDeleteBtnText: {
    color: '#ffffff',
    fontSize: 15.5,
    fontWeight: '700',
  },
  cancelDeleteBtn: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  cancelDeleteBtnText: {
    color: THEME.textSecondary,
    fontSize: 15,
    fontWeight: '600',
  },
  ringtoneOption: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  ringtoneOptionActive: {
    borderColor: THEME.goldBorderStrong,
    backgroundColor: THEME.goldTint,
  },
  ringtoneOptionTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 2,
  },
  ringtoneOptionDesc: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },
});
