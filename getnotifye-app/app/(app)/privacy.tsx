import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity, Alert, ActivityIndicator, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { ApplePressable } from '../../components/AppleMotion';
import { THEME } from '../../constants/theme';

let cachedPrivacySettings: {
  hideEmail: boolean;
  hidePhone: boolean;
  allowAnonymousMsg: boolean;
  allowAudioCalls: boolean;
  allowImageSharing: boolean;
} | null = null;
let cachedBlockedUsers: any[] | null = null;

export default function PrivacyScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === 'MASTER_ADMIN' || user?.role === 'ADMIN';
  const [blockedUsers, setBlockedUsers] = useState<any[]>(cachedBlockedUsers ?? []);
  const [loadingBlocked, setLoadingBlocked] = useState(isAdmin && cachedBlockedUsers === null);
  const [loadingSettings, setLoadingSettings] = useState(cachedPrivacySettings === null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  
  const [settings, setSettings] = useState(
    cachedPrivacySettings ?? {
      hideEmail: true,
      hidePhone: true,
      allowAnonymousMsg: true,
      allowAudioCalls: true,
      allowImageSharing: true,
    }
  );

  const fetchBlockedUsers = useCallback(async () => {
    try {
      const res = await api.get('/auth/blocked');
      cachedBlockedUsers = Array.isArray(res.data) ? res.data : [];
      setBlockedUsers(cachedBlockedUsers);
    } catch (error) {
      console.log('Error fetching blocked users:', error);
    } finally {
      setLoadingBlocked(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (isAdmin) {
      api.get('/auth/blocked')
        .then((res) => {
          cachedBlockedUsers = Array.isArray(res.data) ? res.data : [];
          if (active) setBlockedUsers(cachedBlockedUsers);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoadingBlocked(false);
        });
    }

    api.get('/auth/privacy')
      .then((res) => {
        if (res.data) {
          const next = {
            hideEmail: res.data.hideEmail ?? true,
            hidePhone: res.data.hidePhone ?? true,
            allowAnonymousMsg: (res.data.allowMessages ?? res.data.allowAnonymousMsg) ?? true,
            allowAudioCalls: res.data.allowAudioCalls ?? true,
            allowImageSharing: res.data.allowImageSharing ?? true,
          };
          cachedPrivacySettings = next;
          if (active) setSettings(next);
        }
      })
      .catch((error) => {
        console.log('Error fetching privacy settings:', error);
      })
      .finally(() => {
        if (active) setLoadingSettings(false);
      });

    return () => { active = false; };
  }, [isAdmin]);

  const toggleSetting = async (key: keyof typeof settings) => {
    const nextVal = !settings[key];
    const prevVal = settings[key];

    // Optimistically update UI
    setSettings(prev => ({ ...prev, [key]: nextVal }));
    setSavingKey(key);

    try {
      const payload: any = {
        [key === 'allowAnonymousMsg' ? 'allowMessages' : key]: nextVal,
      };
      if (key === 'allowAnonymousMsg') {
        payload.allowAnonymousMsg = nextVal;
        payload.allowMessages = nextVal;
      }
      await api.put('/auth/privacy', payload);
      cachedPrivacySettings = { ...settings, [key]: nextVal };
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2200);
    } catch (error) {
      console.error('Failed to update privacy setting:', error);
      // Revert if error
      setSettings(prev => ({ ...prev, [key]: prevVal }));
      Alert.alert('Update Failed', 'Could not save your privacy setting. Please try again.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleUnblock = async (scannerId: string) => {
    if (!isAdmin) return;
    try {
      await api.delete(`/auth/blocked/${encodeURIComponent(scannerId)}`);
      Alert.alert('Success', 'User unblocked.');
      void fetchBlockedUsers();
    } catch {
      Alert.alert('Error', 'Unable to unblock user.');
    }
  };

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)/(tabs)/profile');
    }
  }, [router]);

  useFocusEffect(useCallback(() => {
    const backAction = () => {
      handleBack();
      return true;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [handleBack]));

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <ApplePressable onPress={handleBack} style={styles.backBtn} activeScale={0.92}>
          <Ionicons name="arrow-back" size={24} color={THEME.gold} />
        </ApplePressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Privacy Center</Text>
        </View>
        {saveSuccess ? (
          <View style={styles.savedBadge}>
            <Ionicons name="checkmark-circle" size={14} color={THEME.gold} />
            <Text style={styles.savedBadgeText}>Saved</Text>
          </View>
        ) : loadingSettings ? (
          <ActivityIndicator size="small" color={THEME.gold} />
        ) : null}
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        
        <Text style={styles.sectionHeader}>Visibility Privacy</Text>
        <SeniorToggle 
          title="Hide Email Address" 
          description="Your email will not be visible to people who scan your QR. They can only message you through the app." 
          checked={settings.hideEmail} 
          onChange={() => toggleSetting('hideEmail')} 
          isSaving={savingKey === 'hideEmail'}
        />
        <SeniorToggle 
          title="Hide Phone Number" 
          description="Your phone number stays private and is never shown to scanners." 
          checked={settings.hidePhone} 
          onChange={() => toggleSetting('hidePhone')} 
          isSaving={savingKey === 'hidePhone'}
        />

        <Text style={[styles.sectionHeader, { marginTop: 24 }]}>Communication Permissions</Text>
        <SeniorToggle 
          title="Allow Anonymous Messages" 
          description="Allow people to message you without creating an account. Turn off to stop receiving messages." 
          checked={settings.allowAnonymousMsg} 
          onChange={() => toggleSetting('allowAnonymousMsg')} 
          isSaving={savingKey === 'allowAnonymousMsg'}
        />
        <SeniorToggle 
          title="Allow Audio Calls" 
          description="Allow people to call you securely over the internet. Turn off if you do not want to receive incoming calls." 
          checked={settings.allowAudioCalls} 
          onChange={() => toggleSetting('allowAudioCalls')} 
          isSaving={savingKey === 'allowAudioCalls'}
        />
        <SeniorToggle 
          title="Allow Image Sharing" 
          description="Allow scanners to attach and send photos in chat." 
          checked={settings.allowImageSharing} 
          onChange={() => toggleSetting('allowImageSharing')} 
          isSaving={savingKey === 'allowImageSharing'}
        />

        <Text style={[styles.sectionHeader, { marginTop: 24 }]}>Legal & Compliance</Text>
        <View style={styles.legalBox}>
          {[
            { name: 'Privacy Policy', key: 'privacy-policy' },
            { name: 'Terms & Conditions', key: 'terms' },
            { name: 'Cookie Policy', key: 'cookie-policy' },
            { name: 'Data & Privacy Practices', key: 'data-privacy' },
            { name: 'Disclaimer', key: 'disclaimer' }
          ].map((item, i) => (
            <TouchableOpacity 
              key={i} 
              style={styles.legalBtn}
              onPress={() => router.push(`/(app)/legal?page=${item.key}&from=privacy` as any)}
            >
              <Text style={styles.legalBtnText}>{item.name}</Text>
              <Ionicons name="arrow-forward" size={16} color={THEME.gold} />
            </TouchableOpacity>
          ))}
        </View>

        {isAdmin && (
          <>
            <Text style={[styles.sectionHeader, { marginTop: 24 }]}>Blocked Users</Text>
            <View style={styles.legalBox}>
              {loadingBlocked ? (
                <ActivityIndicator size="small" color={THEME.gold} style={{ padding: 16 }} />
              ) : blockedUsers.length === 0 ? (
                <Text style={{ textAlign: 'center', color: THEME.textSecondary, padding: 16 }}>No blocked users found.</Text>
              ) : (
                blockedUsers.map((bu, index) => (
                  <View key={bu.id} style={[styles.legalBtn, index === blockedUsers.length - 1 && { borderBottomWidth: 0 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.legalBtnText}>
                        {bu.scannerId === 'anonymous' ? 'Anonymous Scanner' : `Scanner: ${bu.scannerId}`}
                      </Text>
                      <Text style={{ fontSize: 12, color: THEME.textSecondary, marginTop: 4 }}>
                        Blocked on: {new Date(bu.createdAt).toLocaleDateString()}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={{ backgroundColor: THEME.goldTint, borderWidth: 1, borderColor: THEME.goldBorder, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 }}
                      onPress={() => handleUnblock(bu.scannerId)}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '600', color: THEME.gold }}>Unblock</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </View>
          </>
        )}

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: THEME.goldBorder },
  backBtn: { padding: 8, marginRight: 12, marginLeft: -8 },
  headerTitle: { fontFamily: THEME.serifFont, fontSize: 22, fontWeight: '700', color: THEME.textPrimary },
  savedBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: THEME.goldTint, borderWidth: 1, borderColor: THEME.goldBorder, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  savedBadgeText: { fontSize: 12, fontWeight: '700', color: THEME.gold },
  content: { padding: 22, paddingBottom: 130 },
  sectionHeader: { fontFamily: THEME.serifFont, fontSize: 20, fontWeight: '700', color: THEME.textPrimary, marginBottom: 14 },
  toggleContainer: { flexDirection: 'row', alignItems: 'center', backgroundColor: THEME.surface, padding: 16, borderRadius: 18, marginBottom: 12, borderWidth: 1, borderColor: THEME.goldBorder },
  toggleTextContainer: { flex: 1, paddingRight: 16 },
  toggleTitle: { fontSize: 16, fontWeight: '600', color: THEME.textPrimary },
  toggleDesc: { fontSize: 13.5, color: THEME.textSecondary, lineHeight: 19 },
  legalBox: { backgroundColor: THEME.surface, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: THEME.goldBorder },
  legalBtn: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: THEME.borderSubtle },
  legalBtnText: { fontSize: 15.5, fontWeight: '600', color: THEME.textPrimary }
});

const SeniorToggle = React.memo(({ title, description, checked, onChange, isSaving }: any) => (
  <View style={styles.toggleContainer}>
    <View style={styles.toggleTextContainer}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <Text style={styles.toggleTitle}>{title}</Text>
        {isSaving && <ActivityIndicator size="small" color={THEME.gold} />}
      </View>
      <Text style={styles.toggleDesc}>{description}</Text>
    </View>
    <Switch
      value={checked}
      onValueChange={onChange}
      disabled={isSaving}
      trackColor={{ false: '#2A2A34', true: THEME.goldDark }}
      thumbColor={checked ? THEME.gold : '#9CA3AF'}
    />
  </View>
));
SeniorToggle.displayName = 'SeniorToggle';
