import React, { useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { ApplePressable } from '../../components/AppleMotion';
import { THEME, CARD_SHADOW } from '../../constants/theme';

export default function AboutScreen() {
  const router = useRouter();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)/(tabs)/profile');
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

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <ApplePressable onPress={handleBack} style={styles.backBtn} activeScale={0.92}>
          <Ionicons name="arrow-back" size={24} color={THEME.gold} />
        </ApplePressable>
        <Text style={styles.headerTitle}>About Us</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.heroBox}>
          <Text style={styles.brandWordmark}>GetNotifye</Text>
          <Text style={styles.heroSubtitle}>SIMPLE • PRIVATE • SECURE</Text>
          <Text style={styles.heroDesc}>
            GetNotifye is a privacy-first communication platform that allows people to connect securely through smart QR codes without exposing their personal contact information.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Ionicons name="book-outline" size={22} color={THEME.gold} />
            <Text style={styles.cardTitle}>Our Story</Text>
          </View>
          <Text style={styles.cardText}>
            GetNotifye was built with a simple idea: people should be reachable when necessary without exposing their personal phone numbers or email addresses.{'\n\n'}
            Whether someone finds your wallet, keys, vehicle, luggage, or any valuable item, GetNotifye makes it easy for them to contact you securely while keeping you in complete control of your privacy.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Ionicons name="compass-outline" size={22} color={THEME.gold} />
            <Text style={styles.cardTitle}>Our Mission</Text>
          </View>
          <Text style={styles.cardText}>
            Our mission is to make communication safer, smarter, and more private for everyone through innovative QR-based technology.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Ionicons name="eye-outline" size={22} color={THEME.gold} />
            <Text style={styles.cardTitle}>Our Vision</Text>
          </View>
          <Text style={styles.cardText}>
            Our vision is to become one of the world's most trusted privacy-first QR communication platforms by delivering secure, simple, and reliable experiences for everyone.
          </Text>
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

  heroBox: {
    alignItems: 'center',
    backgroundColor: THEME.surface,
    padding: 28,
    borderRadius: 24,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    ...CARD_SHADOW,
  },
  brandWordmark: { fontFamily: THEME.serifFont, fontSize: 32, fontWeight: '700', color: THEME.textPrimary, marginBottom: 8 },
  heroSubtitle: { fontSize: 11.5, color: THEME.goldDark, fontWeight: '700', letterSpacing: 2.4, marginBottom: 14 },
  heroDesc: { fontSize: 14.5, color: THEME.textSecondary, textAlign: 'center', lineHeight: 22 },

  card: {
    backgroundColor: THEME.surface,
    padding: 22,
    borderRadius: 22,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  cardTitle: { fontFamily: THEME.serifFont, fontSize: 20, fontWeight: '700', color: THEME.textPrimary, marginLeft: 10 },
  cardText: { fontSize: 14.5, color: THEME.textSecondary, lineHeight: 22 },
});
