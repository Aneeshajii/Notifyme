import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Alert, ActivityIndicator, BackHandler, Modal, TouchableOpacity, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import api from '../../services/api';
import { ApplePressable } from '../../components/AppleMotion';
import { THEME, GOLD_GRADIENT, CARD_SHADOW } from '../../constants/theme';

const ISSUE_OPTIONS = [
  'General Inquiry',
  'QR Tag & Sticker Support',
  'Calling / Messaging Issue',
  'Billing & Subscription Help',
  'Report Abuse or Bug'
];

export default function CreateTicketScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const [issueType, setIssueType] = useState('General Inquiry');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showIssuePicker, setShowIssuePicker] = useState(false);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else if (params.from === 'support') {
      router.replace('/(app)/support');
    } else {
      router.replace('/(app)/(tabs)/profile');
    }
  }, [router, params.from]);

  useFocusEffect(useCallback(() => {
    const backAction = () => {
      handleBack();
      return true;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [handleBack]));

  const handleSelectIssue = () => {
    setShowIssuePicker(true);
  };

  const handleSubmit = async () => {
    if (!description.trim()) {
      Alert.alert('Error', 'Please describe your problem before submitting.');
      return;
    }
    setIsSubmitting(true);
    try {
      await api.post('/tickets', {
        subject: issueType,
        description: description.trim(),
        priority: issueType.includes('Abuse') ? 'high' : 'medium'
      });
      Alert.alert('Success', 'Your support ticket has been submitted successfully! We will contact you soon.', [
        { text: 'OK', onPress: handleBack }
      ]);
    } catch (err: any) {
      Alert.alert('Submission Error', err?.response?.data?.error || 'Failed to submit support ticket. Please check your connection.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <ApplePressable onPress={handleBack} style={styles.backBtn} activeScale={0.92}>
          <Ionicons name="arrow-back" size={24} color={THEME.gold} />
        </ApplePressable>
        <Text style={styles.headerTitle}>Support Ticket</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Create Support Ticket</Text>

          <Text style={styles.label}>WHAT DO YOU NEED HELP WITH?</Text>
          <ApplePressable style={styles.selectBox} onPress={handleSelectIssue} activeScale={0.98}>
            <Text style={styles.selectText}>{issueType}</Text>
            <Ionicons name="chevron-down" size={20} color={THEME.gold} />
          </ApplePressable>

          <Text style={styles.label}>PLEASE DESCRIBE YOUR PROBLEM</Text>
          <TextInput
            style={styles.textArea}
            multiline
            numberOfLines={6}
            placeholder="Tell us more about the issue you are facing..."
            placeholderTextColor={THEME.textMuted}
            value={description}
            onChangeText={setDescription}
            textAlignVertical="top"
          />

          <ApplePressable
            style={[{ borderRadius: 14, overflow: 'hidden' }, isSubmitting && { opacity: 0.7 }]}
            onPress={handleSubmit}
            disabled={isSubmitting}
            activeScale={0.97}
          >
            <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.btnPrimary}>
              {isSubmitting ? (
                <ActivityIndicator color={THEME.inkOnGold} />
              ) : (
                <Text style={styles.btnPrimaryText}>Submit Ticket</Text>
              )}
            </LinearGradient>
          </ApplePressable>
        </View>
      </ScrollView>

      <Modal
        visible={showIssuePicker}
        transparent={Platform.OS !== 'ios'}
        presentationStyle={Platform.OS === 'ios' ? 'formSheet' : undefined}
        animationType={Platform.OS === 'ios' ? 'slide' : 'fade'}
        onRequestClose={() => setShowIssuePicker(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setShowIssuePicker(false)}
          style={{
            flex: 1,
            backgroundColor: Platform.OS === 'ios' ? THEME.surface : 'rgba(0, 0, 0, 0.78)',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <View style={{ backgroundColor: THEME.surface, borderWidth: 1, borderColor: THEME.goldBorder, borderRadius: 24, padding: 20 }}>
            <Text style={{ fontFamily: THEME.serifFont, fontSize: 20, fontWeight: '700', color: THEME.textPrimary, marginBottom: 14 }}>Select Issue Type</Text>
            {ISSUE_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt}
                onPress={() => { setIssueType(opt); setShowIssuePicker(false); }}
                style={{ paddingVertical: 14, paddingHorizontal: 14, borderRadius: 12, backgroundColor: issueType === opt ? THEME.goldTintStrong : 'transparent', marginBottom: 4 }}
              >
                <Text style={{ fontSize: 15, fontWeight: issueType === opt ? '700' : '500', color: issueType === opt ? THEME.gold : THEME.textPrimary }}>{opt}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => setShowIssuePicker(false)} style={{ marginTop: 10, paddingVertical: 12, alignItems: 'center', backgroundColor: THEME.surfaceElevated, borderRadius: 12 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: THEME.textSecondary }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: THEME.goldBorder },
  backBtn: { marginRight: 14 },
  headerTitle: { fontFamily: THEME.serifFont, fontSize: 24, fontWeight: '700', color: THEME.textPrimary },
  content: { padding: 22, paddingBottom: 130 },

  card: {
    backgroundColor: THEME.surface,
    padding: 24,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    ...CARD_SHADOW,
  },
  cardTitle: { fontFamily: THEME.serifFont, fontSize: 22, fontWeight: '700', color: THEME.textPrimary, marginBottom: 22 },
  label: { fontSize: 11, fontWeight: '700', color: THEME.goldDark, letterSpacing: 1.4, marginBottom: 8 },
  selectBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    marginBottom: 20,
    backgroundColor: THEME.surfaceElevated,
  },
  selectText: { fontSize: 15.5, color: THEME.textPrimary },
  textArea: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    fontSize: 15.5,
    color: THEME.textPrimary,
    minHeight: 130,
    marginBottom: 24,
    backgroundColor: THEME.surfaceElevated,
  },
  btnPrimary: {
    width: '100%',
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
  },
  btnPrimaryText: { color: THEME.inkOnGold, fontWeight: '700', fontSize: 16 },
});
