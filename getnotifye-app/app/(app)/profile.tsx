import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, Linking, Platform, Modal, TextInput, ActivityIndicator, KeyboardAvoidingView, NativeModules } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { WEB_APP_URL } from '../../constants/config';
import { useRouter } from 'expo-router';
import api from '../../services/api';
import * as SecureStore from 'expo-secure-store';
import { ApplePressable, LiquidScreen } from '../../components/AppleMotion';

export default function ProfileScreen() {
  const { user, logout, refreshUserData } = useAuth();
  const router = useRouter();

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
      <LiquidScreen>
        <View style={styles.header}>
        <Text style={styles.headerTitle}>Profile</Text>
      </View>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        


        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{user?.name?.[0]?.toUpperCase()}</Text>
          </View>
          <Text style={styles.name}>{user?.name}</Text>
          <Text style={styles.email}>{user?.email}</Text>
        </View>



        <View style={styles.section}>
          <Text style={styles.sectionTitle}>BILLING & PLAN</Text>
          
          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/subscriptions')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="card-outline" size={20} color="#0f172a" />
            </View>
            <Text style={styles.menuText}>Subscription Plan</Text>
            <View style={styles.planStatusBox}>
              <Text style={styles.planStatusText}>{user?.isPremium ? 'Pro' : 'Basic'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#cbd5e1" />
          </ApplePressable>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SETTINGS & SUPPORT</Text>
          
          {Platform.OS === 'android' && (
            <ApplePressable
              style={styles.menuItem}
              onPress={async () => {
                if (NativeModules.CallAudioRouter) {
                  try {
                    const isIgnored = await NativeModules.CallAudioRouter.isBatteryOptimizationIgnored();
                    if (!isIgnored) {
                      await NativeModules.CallAudioRouter.requestIgnoreBatteryOptimization();
                    } else {
                      await NativeModules.CallAudioRouter.openAutostartSettings();
                    }
                  } catch {
                    Alert.alert('Background Settings', 'Please ensure Autostart and Unrestricted Battery are enabled for GetNotifye in Phone Settings.');
                  }
                }
              }}
              activeScale={0.98}
            >
              <View style={styles.menuIconBox}>
                <Ionicons name="notifications-outline" size={20} color="#0f172a" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.menuText}>Incoming Call Reliability</Text>
                <Text style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>Allow calls to ring when phone is locked</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#cbd5e1" />
            </ApplePressable>
          )}

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/privacy')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="shield-outline" size={20} color="#0f172a" />
            </View>
            <Text style={styles.menuText}>Privacy Center</Text>
            <Ionicons name="chevron-forward" size={20} color="#cbd5e1" />
          </ApplePressable>

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/about')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="information-circle-outline" size={20} color="#0f172a" />
            </View>
            <Text style={styles.menuText}>About Us</Text>
            <Ionicons name="chevron-forward" size={20} color="#cbd5e1" />
          </ApplePressable>
          
          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/support')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="help-circle-outline" size={20} color="#0f172a" />
            </View>
            <Text style={styles.menuText}>Support Center</Text>
            <Ionicons name="chevron-forward" size={20} color="#cbd5e1" />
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
              <Ionicons name="at-outline" size={20} color="#0f172a" />
            </View>
            <Text style={styles.menuText}>Change Email Address</Text>
            <Ionicons name="chevron-forward" size={20} color="#cbd5e1" />
          </ApplePressable>

          <ApplePressable style={styles.menuItem} onPress={() => router.push('/(app)/contact?from=profile')} activeScale={0.98}>
            <View style={styles.menuIconBox}>
              <Ionicons name="mail-outline" size={20} color="#0f172a" />
            </View>
            <Text style={styles.menuText}>Contact Us</Text>
            <Ionicons name="chevron-forward" size={20} color="#cbd5e1" />
          </ApplePressable>
        </View>

        <ApplePressable style={styles.logoutBtn} onPress={handleLogout} activeScale={0.97}>
          <Ionicons name="log-out-outline" size={20} color="#ef4444" />
          <Text style={styles.logoutText}>Log Out</Text>
        </ApplePressable>

        <ApplePressable style={styles.deleteBtn} onPress={handleDeleteAccount} activeScale={0.97}>
          <Ionicons name="trash-outline" size={18} color="#94a3b8" />
          <Text style={styles.deleteText}>Delete Account</Text>
        </ApplePressable>
        <View style={{ height: 120 }} />
      </ScrollView>

      {/* Account Deletion Confirmation Modal */}
      <Modal
        visible={showDeleteModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => !isDeleting && setShowDeleteModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.deleteModalOverlay}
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
        transparent={true}
        animationType="slide"
        onRequestClose={() => !emailBusy && setShowEmailModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.deleteModalOverlay}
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
                  style={[styles.confirmDeleteBtn, { backgroundColor: '#4f46e5' }, (!newEmail.trim() || emailBusy) && styles.confirmDeleteBtnDisabled]}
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
                  {emailBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.confirmDeleteBtnText}>Send Code to New Email</Text>}
                </ApplePressable>
              </>
            ) : (
              <>
                <TextInput
                  style={styles.deleteOtpInput}
                  placeholder="000000"
                  placeholderTextColor="#cbd5e1"
                  keyboardType="number-pad"
                  maxLength={6}
                  value={newEmailOtp}
                  onChangeText={(t) => setNewEmailOtp(t.replace(/[^0-9]/g, '').slice(0, 6))}
                  editable={!emailBusy}
                />
                <ApplePressable
                  style={[styles.confirmDeleteBtn, { backgroundColor: '#10b981' }, (newEmailOtp.trim().length < 6 || emailBusy) && styles.confirmDeleteBtnDisabled]}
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
                  {emailBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.confirmDeleteBtnText}>Confirm New Email</Text>}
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
      </LiquidScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: { paddingHorizontal: 24, paddingVertical: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  headerTitle: { fontSize: 24, fontWeight: '800', color: '#0f172a' },
  scrollContent: { padding: 24, paddingBottom: 130 },
  profileCard: { 
    alignItems: 'center', 
    backgroundColor: '#fff', 
    padding: 24, 
    borderRadius: 24, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    borderWidth: 1, 
    borderColor: '#e2e8f0', 
    marginBottom: 24, 
    shadowColor: '#0f172a', 
    shadowOffset: { width: 0, height: 8 }, 
    shadowOpacity: 0.04, 
    shadowRadius: 16, 
    elevation: 2 
  },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: '#e0e7ff', justifyContent: 'center', alignItems: 'center', marginBottom: 16 },
  avatarText: { fontSize: 32, fontWeight: '700', color: '#4f46e5' },
  name: { fontSize: 22, fontWeight: '700', color: '#0f172a', marginBottom: 4 },
  email: { fontSize: 15, color: '#64748b', marginBottom: 12 },
  premiumBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fef3c7', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, gap: 4 },
  premiumText: { color: '#d97706', fontSize: 12, fontWeight: '700' },
  section: { marginBottom: 24 },
  sectionTitle: { fontSize: 12, fontWeight: '700', color: '#94a3b8', letterSpacing: 1, marginBottom: 12, marginLeft: 8 },
  menuItem: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    backgroundColor: '#fff', 
    padding: 16, 
    borderRadius: 18, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    marginBottom: 8, 
    borderWidth: 1, 
    borderColor: '#e2e8f0',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.02,
    shadowRadius: 8,
    elevation: 1
  },
  menuIconBox: { 
    width: 40, 
    height: 40, 
    borderRadius: 12, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    backgroundColor: '#f1f5f9', 
    justifyContent: 'center', 
    alignItems: 'center', 
    marginRight: 16 
  },
  menuText: { flex: 1, fontSize: 16, fontWeight: '600', color: '#0f172a' },
  planStatusBox: { 
    backgroundColor: '#f1f5f9', 
    paddingHorizontal: 10, 
    paddingVertical: 4, 
    borderRadius: 8, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    marginRight: 12 
  },
  planStatusText: { fontSize: 12, fontWeight: '700', color: '#64748b' },
  logoutBtn: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    justifyContent: 'center', 
    backgroundColor: '#fff', 
    padding: 16, 
    borderRadius: 18, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    marginTop: 16, 
    borderWidth: 1, 
    borderColor: '#fecaca', 
    shadowColor: '#ef4444', 
    shadowOffset: { width: 0, height: 4 }, 
    shadowOpacity: 0.04, 
    shadowRadius: 8, 
    elevation: 1 
  },
  logoutText: { color: '#ef4444', fontSize: 16, fontWeight: '600', marginLeft: 8 },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 14, marginTop: 8 },
  deleteText: { color: '#94a3b8', fontSize: 14, fontWeight: '500', marginLeft: 6 },

  // Delete Account Confirmation Modal Styles
  deleteModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  deleteModalCard: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    padding: 28,
    paddingBottom: Platform.OS === 'ios' ? 44 : 28,
    alignItems: 'center',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: -8 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
    elevation: 8,
  },
  deleteWarningIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#fee2e2',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  deleteModalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0f172a',
    marginBottom: 8,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  deleteModalSubtitle: {
    fontSize: 14,
    color: '#64748b',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
    paddingHorizontal: 8,
  },
  deleteEmailBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    gap: 6,
    marginBottom: 20,
  },
  deleteEmailText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  deleteOtpInput: {
    width: '100%',
    backgroundColor: '#f8fafc',
    borderWidth: 2,
    borderColor: '#cbd5e1',
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    paddingVertical: 14,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 10,
    textAlign: 'center',
    color: '#0f172a',
    marginBottom: 12,
  },
  resendCodeBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 20,
  },
  resendCodeText: {
    fontSize: 14,
    color: '#4f46e5',
    fontWeight: '600',
  },
  confirmDeleteBtn: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#dc2626',
    paddingVertical: 16,
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    marginBottom: 12,
    shadowColor: '#dc2626',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 2,
  },
  confirmDeleteBtnDisabled: {
    backgroundColor: '#fca5a5',
    shadowOpacity: 0,
  },
  confirmDeleteBtnText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  cancelDeleteBtn: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 16,
    alignItems: 'center',
    backgroundColor: '#f1f5f9',
  },
  cancelDeleteBtnText: {
    color: '#475569',
    fontSize: 15,
    fontWeight: '600',
  },
});
