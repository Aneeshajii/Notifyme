import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, ActivityIndicator, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter, useFocusEffect, type Href } from 'expo-router';
import api from '../../services/api';
import { ApplePressable } from '../../components/AppleMotion';
import { THEME, GOLD_GRADIENT, CARD_SHADOW } from '../../constants/theme';

let cachedSupportTickets: any[] | null = null;

export default function SupportScreen() {
  const router = useRouter();
  const [tickets, setTickets] = useState<any[]>(cachedSupportTickets ?? []);
  const [loading, setLoading] = useState(cachedSupportTickets === null);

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

  useEffect(() => {
    let active = true;
    api.get('/tickets/my')
      .then((res) => {
        const next = res.data || [];
        cachedSupportTickets = next;
        if (active) setTickets(next);
      })
      .catch((e) => {
        console.log('Error fetching tickets:', e);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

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
          <Ionicons name="arrow-back" size={24} color={THEME.gold} />
        </ApplePressable>
        <Text style={styles.headerTitle}>Support Center</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.subtitle}>Get help and manage your support tickets.</Text>

        <View style={styles.card}>
          <View style={styles.iconBoxGold}>
            <Ionicons name="book-outline" size={24} color={THEME.gold} />
          </View>
          <Text style={styles.cardTitle}>Knowledge Base</Text>
          <Text style={styles.cardDesc}>Browse quick guides and learn how to use GetNotifye.</Text>
          <ApplePressable style={styles.btnOutline} onPress={handleViewArticles} activeScale={0.97}>
            <Text style={styles.btnOutlineText}>View Help Topics</Text>
          </ApplePressable>
        </View>

        <View style={styles.card}>
          <View style={styles.iconBoxGold}>
            <Ionicons name="chatbubbles-outline" size={24} color={THEME.gold} />
          </View>
          <Text style={styles.cardTitle}>Contact Customer Care</Text>
          <Text style={styles.cardDesc}>Submit a ticket directly to our support team.</Text>
          <ApplePressable style={{ width: '100%', borderRadius: 14, overflow: 'hidden' }} onPress={() => router.push('/(app)/create-ticket?from=support' as Href)} activeScale={0.97}>
            <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.btnPrimary}>
              <Text style={styles.btnPrimaryText}>Create Ticket</Text>
            </LinearGradient>
          </ApplePressable>
        </View>

        <View style={styles.card}>
          <View style={styles.iconBoxDanger}>
            <Ionicons name="alert-circle-outline" size={24} color={THEME.danger} />
          </View>
          <Text style={styles.cardTitle}>Report Abuse</Text>
          <Text style={styles.cardDesc}>Report suspicious activity, scam, or abusive messages.</Text>
          <ApplePressable style={styles.btnDanger} onPress={() => router.push('/(app)/create-ticket?from=support' as Href)} activeScale={0.97}>
            <Text style={styles.btnDangerText}>Report Issue</Text>
          </ApplePressable>
        </View>

        <View style={styles.recentBox}>
          <Text style={styles.recentTitle}>Your Recent Support Tickets</Text>
          {loading ? (
            <ActivityIndicator color={THEME.gold} style={{ padding: 20 }} />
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
                  <Text style={[styles.statusText, t.status === 'RESOLVED' && { color: THEME.success }]}>{t.status || 'OPEN'}</Text>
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
  container: { flex: 1, backgroundColor: THEME.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: THEME.goldBorder },
  backBtn: { marginRight: 14 },
  headerTitle: { fontFamily: THEME.serifFont, fontSize: 24, fontWeight: '700', color: THEME.textPrimary },
  content: { padding: 22, paddingBottom: 130 },
  subtitle: { fontSize: 15, color: THEME.textSecondary, marginBottom: 22 },

  card: {
    backgroundColor: THEME.surface,
    padding: 22,
    borderRadius: 22,
    marginBottom: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    ...CARD_SHADOW,
  },
  iconBoxGold: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  iconBoxDanger: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: THEME.dangerTint,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  cardTitle: { fontFamily: THEME.serifFont, fontSize: 19, fontWeight: '700', color: THEME.textPrimary, marginBottom: 6 },
  cardDesc: { fontSize: 14, color: THEME.textSecondary, textAlign: 'center', marginBottom: 16, lineHeight: 20 },

  btnOutline: {
    width: '100%',
    paddingVertical: 14,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
  },
  btnOutlineText: { color: THEME.gold, fontWeight: '700', fontSize: 14 },

  btnPrimary: {
    width: '100%',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  btnPrimaryText: { color: THEME.inkOnGold, fontWeight: '700', fontSize: 14 },

  btnDanger: {
    width: '100%',
    paddingVertical: 14,
    backgroundColor: THEME.dangerTint,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    alignItems: 'center',
  },
  btnDangerText: { color: THEME.danger, fontWeight: '700', fontSize: 14 },

  recentBox: {
    backgroundColor: THEME.surface,
    padding: 22,
    borderRadius: 22,
    marginTop: 8,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  recentTitle: { fontFamily: THEME.serifFont, fontSize: 19, fontWeight: '700', color: THEME.textPrimary, marginBottom: 14 },
  emptyText: { color: THEME.textMuted, textAlign: 'center', padding: 20 },
  ticketItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: THEME.borderSubtle },
  ticketSubject: { fontSize: 15, fontWeight: '600', color: THEME.textPrimary },
  ticketDate: { fontSize: 12, color: THEME.textSecondary, marginTop: 2 },
  statusBadge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8 },
  statusOpen: { backgroundColor: THEME.goldTint },
  statusResolved: { backgroundColor: THEME.successTint },
  statusText: { fontSize: 11, fontWeight: '700', color: THEME.gold },
});
