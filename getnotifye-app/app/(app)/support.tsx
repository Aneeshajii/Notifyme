import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, ActivityIndicator, Platform, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import api from '../../services/api';
import { ApplePressable } from '../../components/AppleMotion';

export default function SupportScreen() {
  const router = useRouter();
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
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
  }, []));

  useEffect(() => {
    fetchMyTickets();
  }, []);

  const fetchMyTickets = async () => {
    try {
      setLoading(true);
      const res = await api.get('/tickets/my');
      setTickets(res.data || []);
    } catch (e) {
      console.log('Error fetching tickets:', e);
    } finally {
      setLoading(false);
    }
  };

  const handleViewArticles = () => {
    Alert.alert(
      'GetNotifye Help Topics',
      '1. Setting Up QR Tags: Scan sticker, register in app.\n2. Audio/Video Calls: Callers connect through web/app securely.\n3. Privacy & Safety: Block senders or report abuse directly in chat.\n4. Subscriptions: Manage plan in Profile settings.',
      [{ text: 'Close' }]
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <ApplePressable onPress={handleBack} style={styles.backBtn} activeScale={0.92}>
          <Ionicons name="arrow-back" size={24} color="#0f172a" />
        </ApplePressable>
        <Text style={styles.headerTitle}>Support Center</Text>
      </View>
      
      <ScrollView contentContainerStyle={styles.content}>
        
        <Text style={styles.subtitle}>Get help and manage your support tickets.</Text>

        <View style={styles.card}>
          <View style={[styles.iconBox, { backgroundColor: '#e0e7ff' }]}>
            <Ionicons name="book" size={24} color="#4f46e5" />
          </View>
          <Text style={styles.cardTitle}>Knowledge Base</Text>
          <Text style={styles.cardDesc}>Browse quick guides and learn how to use GetNotifye.</Text>
          <ApplePressable style={styles.btnOutline} onPress={handleViewArticles} activeScale={0.97}>
            <Text style={styles.btnOutlineText}>View Help Topics</Text>
          </ApplePressable>
        </View>

        <View style={styles.card}>
          <View style={[styles.iconBox, { backgroundColor: '#ecfdf5' }]}>
            <Ionicons name="chatbubbles" size={24} color="#10b981" />
          </View>
          <Text style={styles.cardTitle}>Contact Customer Care</Text>
          <Text style={styles.cardDesc}>Submit a ticket directly to our support team.</Text>
          <ApplePressable style={styles.btnPrimary} onPress={() => router.push('/(app)/contact?from=support')} activeScale={0.97}>
            <Text style={styles.btnPrimaryText}>Create Ticket</Text>
          </ApplePressable>
        </View>

        <View style={styles.card}>
          <View style={[styles.iconBox, { backgroundColor: '#fef2f2' }]}>
            <Ionicons name="alert-circle" size={24} color="#ef4444" />
          </View>
          <Text style={styles.cardTitle}>Report Abuse</Text>
          <Text style={styles.cardDesc}>Report suspicious activity, scam, or abusive messages.</Text>
          <ApplePressable style={styles.btnDanger} onPress={() => router.push('/(app)/contact?from=support')} activeScale={0.97}>
            <Text style={styles.btnDangerText}>Report Issue</Text>
          </ApplePressable>
        </View>

        <View style={styles.recentBox}>
          <Text style={styles.recentTitle}>Your Recent Support Tickets</Text>
          {loading ? (
            <ActivityIndicator color="#4f46e5" style={{ padding: 20 }} />
          ) : tickets.length === 0 ? (
            <Text style={styles.emptyText}>You haven't submitted any support tickets yet.</Text>
          ) : (
            tickets.map((t) => (
              <View key={t.id} style={styles.ticketItem}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.ticketSubject}>{t.subject || 'Support Request'}</Text>
                  <Text style={styles.ticketDate}>{new Date(t.createdAt).toLocaleDateString()}</Text>
                </View>
                <View style={[styles.statusBadge, t.status === 'RESOLVED' ? styles.statusResolved : styles.statusOpen]}>
                  <Text style={styles.statusText}>{t.status || 'OPEN'}</Text>
                </View>
              </View>
            ))
          )}
        </View>

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, paddingVertical: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  backBtn: { marginRight: 16 },
  headerTitle: { fontSize: 24, fontWeight: '800', color: '#0f172a' },
  content: { padding: 24, paddingBottom: 130 },
  
  subtitle: { fontSize: 16, color: '#64748b', marginBottom: 24 },

  card: { 
    backgroundColor: '#fff', 
    padding: 24, 
    borderRadius: 20, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    marginBottom: 16, 
    alignItems: 'center', 
    shadowColor: '#0f172a', 
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.04, 
    shadowRadius: 14, 
    elevation: 2,
    borderWidth: 1,
    borderColor: '#e2e8f0'
  },
  iconBox: { 
    width: 48, 
    height: 48, 
    borderRadius: 24, 
    alignItems: 'center', 
    justifyContent: 'center', 
    marginBottom: 16 
  },
  cardTitle: { fontSize: 18, fontWeight: '700', color: '#0f172a', marginBottom: 8, letterSpacing: -0.3 },
  cardDesc: { fontSize: 14, color: '#64748b', textAlign: 'center', marginBottom: 16, lineHeight: 20 },
  
  btnOutline: { 
    width: '100%', 
    paddingVertical: 14, 
    backgroundColor: '#f8fafc', 
    borderRadius: 14, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    borderWidth: 1, 
    borderColor: '#e2e8f0', 
    alignItems: 'center' 
  },
  btnOutlineText: { color: '#0f172a', fontWeight: '700', fontSize: 14 },

  btnPrimary: { 
    width: '100%', 
    paddingVertical: 14, 
    backgroundColor: '#10b981', 
    borderRadius: 14, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    alignItems: 'center' 
  },
  btnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  btnDanger: { 
    width: '100%', 
    paddingVertical: 14, 
    backgroundColor: '#fef2f2', 
    borderRadius: 14, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    borderWidth: 1, 
    borderColor: '#fecaca', 
    alignItems: 'center' 
  },
  btnDangerText: { color: '#ef4444', fontWeight: '700', fontSize: 14 },

  recentBox: { 
    backgroundColor: '#fff', 
    padding: 24, 
    borderRadius: 20, 
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    marginTop: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.03,
    shadowRadius: 10,
    elevation: 1
  },
  recentTitle: { fontSize: 18, fontWeight: '700', color: '#0f172a', marginBottom: 16 },
  emptyText: { color: '#94a3b8', textAlign: 'center', padding: 24 },
  ticketItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  ticketSubject: { fontSize: 15, fontWeight: '600', color: '#0f172a' },
  ticketDate: { fontSize: 12, color: '#94a3b8', marginTop: 2 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  statusOpen: { backgroundColor: '#e0e7ff' },
  statusResolved: { backgroundColor: '#ecfdf5' },
  statusText: { fontSize: 11, fontWeight: '700', color: '#4f46e5' },
});
