import React, { useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import { THEME, GOLD_GRADIENT, CARD_SHADOW, GOLD_GLOW_SHADOW } from '../../constants/theme';

export default function OnboardingScreen() {
  const { user, refreshUserData } = useAuth();
  const [step, setStep] = useState(1);
  const [tagName, setTagName] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleCreateTag = async () => {
    if (!tagName.trim()) return Alert.alert('Required', 'Please enter a name for your QR tag');
    setIsLoading(true);
    try {
      await api.post('/tags/create', { ownerId: user?.id, name: tagName });
      await refreshUserData();
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.message || 'Failed to create tag');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={['rgba(246, 211, 101, 0.14)', 'rgba(11, 11, 14, 0)']}
        style={styles.ambientGlow}
        pointerEvents="none"
      />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Text style={styles.brandWordmark}>GetNotifye</Text>
          <Text style={styles.stepText}>STEP {step} OF 2</Text>
          <View style={styles.progressBar}>
            <LinearGradient
              colors={GOLD_GRADIENT}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[styles.progressFill, { width: `${(step / 2) * 100}%` }]}
            />
          </View>
        </View>

        {step === 1 && (
          <View style={styles.card}>
            <View style={styles.iconCircle}>
              <Ionicons name="shield-checkmark-outline" size={32} color={THEME.gold} />
            </View>
            <Text style={styles.title}>Welcome to GetNotifye</Text>
            <Text style={styles.subtitle}>
              Place luxury QR tags on your car, bike, luggage, or any item. When someone scans it, they can reach you without ever seeing your phone number.
            </Text>
            <View style={styles.featureList}>
              {[
                { icon: 'lock-closed-outline', text: 'Complete privacy — your number stays hidden' },
                { icon: 'flash-outline', text: 'Instant alerts when someone scans' },
                { icon: 'call-outline', text: 'Real-time voice calls & messaging' },
                { icon: 'qr-code-outline', text: 'Track scan activity at a glance' },
              ].map((f, i) => (
                <View key={i} style={styles.featureRow}>
                  <Ionicons name={f.icon as any} size={18} color={THEME.gold} />
                  <Text style={styles.featureItem}>{f.text}</Text>
                </View>
              ))}
            </View>
            <TouchableOpacity style={styles.primaryBtnWrap} onPress={() => setStep(2)} activeOpacity={0.88}>
              <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>Let's Get Started →</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        )}

        {step === 2 && (
          <View style={styles.card}>
            <View style={styles.iconCircle}>
              <Ionicons name="qr-code-outline" size={32} color={THEME.gold} />
            </View>
            <Text style={styles.title}>Create Your First QR Tag</Text>
            <Text style={styles.subtitle}>Give your QR tag a name so you recognize it immediately — for example, "My Car", "My Bike", or "Home".</Text>
            <View style={styles.inputWrapper}>
              <Text style={styles.label}>TAG NAME</Text>
              <TextInput
                style={styles.input}
                placeholder='e.g. My Car, Bike, Home'
                placeholderTextColor={THEME.textSecondary}
                value={tagName}
                onChangeText={setTagName}
                autoFocus
              />
            </View>
            <TouchableOpacity style={styles.primaryBtnWrap} onPress={handleCreateTag} disabled={isLoading} activeOpacity={0.88}>
              <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryBtn}>
                {isLoading ? (
                  <ActivityIndicator color={THEME.inkOnGold} />
                ) : (
                  <Text style={styles.primaryBtnText}>Create QR Tag</Text>
                )}
              </LinearGradient>
            </TouchableOpacity>
            <TouchableOpacity style={styles.backBtn} onPress={() => setStep(1)}>
              <Text style={styles.backBtnText}>← Back</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  ambientGlow: { position: 'absolute', top: 0, left: 0, right: 0, height: 320 },
  scroll: { flexGrow: 1, padding: 24, justifyContent: 'center' },
  header: { marginBottom: 28, alignItems: 'center' },
  brandWordmark: {
    fontFamily: THEME.serifFont,
    fontSize: 30,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 8,
  },
  stepText: { color: THEME.goldDark, fontSize: 11, fontWeight: '700', letterSpacing: 2, marginBottom: 10 },
  progressBar: { width: '100%', height: 4, backgroundColor: THEME.surfaceElevated, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2 },
  card: {
    backgroundColor: THEME.surface,
    borderRadius: 24,
    padding: 26,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    ...CARD_SHADOW,
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  title: {
    fontFamily: THEME.serifFont,
    fontSize: 24,
    fontWeight: '700',
    color: THEME.textPrimary,
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: { fontSize: 14.5, color: THEME.textSecondary, textAlign: 'center', lineHeight: 21, marginBottom: 22 },
  featureList: { width: '100%', marginBottom: 24, gap: 12 },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  featureItem: { fontSize: 14, color: THEME.textPrimary, flex: 1 },
  inputWrapper: { width: '100%', marginBottom: 20 },
  label: { fontSize: 11, fontWeight: '700', color: THEME.goldDark, letterSpacing: 1.5, marginBottom: 8 },
  input: {
    borderWidth: 1, borderColor: THEME.borderSubtle, borderRadius: 14,
    padding: 15, fontSize: 15, color: THEME.textPrimary, backgroundColor: THEME.surfaceElevated, width: '100%',
  },
  primaryBtnWrap: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
    ...GOLD_GLOW_SHADOW,
  },
  primaryBtn: {
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    width: '100%',
  },
  primaryBtnText: { color: THEME.inkOnGold, fontSize: 16, fontWeight: '700' },
  backBtn: { marginTop: 16, padding: 10 },
  backBtnText: { color: THEME.textSecondary, fontSize: 14, fontWeight: '600' },
});
