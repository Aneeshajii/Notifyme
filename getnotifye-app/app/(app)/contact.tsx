import React, { useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Alert, ActivityIndicator, Platform, BackHandler, Modal, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import api from '../../services/api';
import { ApplePressable } from '../../components/AppleMotion';

const ISSUE_OPTIONS = [
  'General Inquiry',
  'QR Tag & Sticker Support',
  'Calling / Messaging Issue',
  'Billing & Subscription Help',
  'Report Abuse or Bug'
];

export default function ContactScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const [issueType, setIssueType] = useState('General Inquiry');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showIssuePicker, setShowIssuePicker] = useState(false);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else if (params.from === 'support') {
      router.replace('/(app)/support');
    } else {
      router.replace('/(app)/profile');
    }
  };

  useFocusEffect(useCallback(() => {
    const backAction = () => {
      handleBack();
      return true;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [params.from]));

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
          <Ionicons name="arrow-back" size={24} color="#0f172a" />
        </ApplePressable>
        <Text style={styles.headerTitle}>Contact Us</Text>
      </View>
      
      <ScrollView contentContainerStyle={styles.content}>
        
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Create Support Ticket</Text>
          
          <Text style={styles.label}>What do you need help with?</Text>
          <ApplePressable style={styles.selectBox} onPress={handleSelectIssue} activeScale={0.98}>
            <Text style={styles.selectText}>{issueType}</Text>
            <Ionicons name="chevron-down" size={20} color="#94a3b8" />
          </ApplePressable>

          <Text style={styles.label}>Please describe your problem</Text>
          <TextInput
            style={styles.textArea}
            multiline
            numberOfLines={6}
            placeholder="Tell us more about the issue you are facing..."
            value={description}
            onChangeText={setDescription}
            textAlignVertical="top"
          />

          <ApplePressable 
            style={[styles.btnPrimary, isSubmitting && { opacity: 0.7 }]} 
            onPress={handleSubmit}
            disabled={isSubmitting}
            activeScale={0.97}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.btnPrimaryText}>Submit Ticket</Text>
            )}
          </ApplePressable>
        </View>

      </ScrollView>

      <Modal visible={showIssuePicker} transparent animationType="fade" onRequestClose={() => setShowIssuePicker(false)}>
        <TouchableOpacity activeOpacity={1} onPress={() => setShowIssuePicker(false)} style={{ flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.55)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#ffffff', borderRadius: 20, padding: 20 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: '#0f172a', marginBottom: 12 }}>Select Issue Type</Text>
            {ISSUE_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt}
                onPress={() => { setIssueType(opt); setShowIssuePicker(false); }}
                style={{ paddingVertical: 14, paddingHorizontal: 12, borderRadius: 12, backgroundColor: issueType === opt ? '#eef2ff' : 'transparent', marginBottom: 4 }}
              >
                <Text style={{ fontSize: 15, fontWeight: issueType === opt ? '700' : '500', color: issueType === opt ? '#4f46e5' : '#0f172a' }}>{opt}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => setShowIssuePicker(false)} style={{ marginTop: 8, paddingVertical: 12, alignItems: 'center', backgroundColor: '#f1f5f9', borderRadius: 12 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: '#64748b' }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, paddingVertical: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  backBtn: { marginRight: 16 },
  headerTitle: { fontSize: 24, fontWeight: '800', color: '#0f172a' },
  content: { padding: 24, paddingBottom: 130 },
  
  card: { 
    backgroundColor: '#fff', 
    padding: 24, 
    borderRadius: 20, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    shadowColor: '#0f172a', 
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.04, 
    shadowRadius: 14, 
    elevation: 2,
    borderWidth: 1,
    borderColor: '#e2e8f0'
  },
  cardTitle: { fontSize: 20, fontWeight: '700', color: '#0f172a', marginBottom: 24, letterSpacing: -0.3 },
  
  label: { fontSize: 14, fontWeight: '700', color: '#475569', marginBottom: 8 },
  
  selectBox: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center', 
    padding: 16, 
    borderRadius: 14, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    borderWidth: 1, 
    borderColor: '#cbd5e1', 
    marginBottom: 20,
    backgroundColor: '#ffffff'
  },
  selectText: { fontSize: 16, color: '#0f172a' },

  textArea: { 
    padding: 16, 
    borderRadius: 14, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    borderWidth: 1, 
    borderColor: '#cbd5e1', 
    fontSize: 16, 
    minHeight: 120, 
    marginBottom: 24,
    backgroundColor: '#ffffff'
  },

  btnPrimary: { 
    width: '100%', 
    paddingVertical: 16, 
    backgroundColor: '#4f46e5', 
    borderRadius: 14, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    alignItems: 'center' 
  },
  btnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 16 }
});
