import React, { useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, BackHandler } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { THEME } from '../../constants/theme';

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: THEME.goldBorder },
  backBtn: { flexDirection: 'row', alignItems: 'center', padding: 4, width: 80 },
  backBtnText: { fontSize: 16, fontWeight: '600', color: THEME.gold, marginLeft: -2 },
  headerTitle: { fontFamily: THEME.serifFont, fontSize: 19, fontWeight: '700', color: THEME.textPrimary, textAlign: 'center', flex: 1 },
  content: { padding: 20, paddingBottom: 130 },
  card: { backgroundColor: THEME.surface, borderRadius: 20, padding: 22, borderWidth: 1, borderColor: THEME.goldBorder },
  subheading: { fontFamily: THEME.serifFont, fontSize: 18, fontWeight: '700', color: THEME.gold, marginTop: 22, marginBottom: 10 },
  paragraph: { fontSize: 14.5, color: THEME.textSecondary, lineHeight: 23, marginBottom: 14 },
});

const LEGAL_CONTENT: Record<string, { title: string, renderContent: () => React.ReactNode }> = {
  'privacy-policy': {
    title: 'Privacy Policy',
    renderContent: () => (
      <>
        <Text style={styles.paragraph}>Last Updated: September 2026</Text>
        <Text style={styles.paragraph}>At GetNotifye, your privacy is our top priority. This Privacy Policy outlines how we collect, use, and protect your personal information in compliance with the App Store (iOS) and Google Play Store regulations.</Text>

        <Text style={styles.subheading}>1. Information We Collect</Text>
        <Text style={styles.paragraph}>- Account Information: Name, email address, and profile picture provided during registration.</Text>
        <Text style={styles.paragraph}>- Usage Data: Device identifiers, IP addresses, and app interaction data to ensure security and improve performance.</Text>
        <Text style={styles.paragraph}>- Communication Data: Messages sent between QR scanners and tag owners. We do not read your private messages unless explicitly reported for abuse.</Text>

        <Text style={styles.subheading}>2. How We Use Your Data</Text>
        <Text style={styles.paragraph}>Your data is strictly used to facilitate the core functionality of GetNotifye-connecting people who scan your QR codes with you securely and anonymously. We do NOT sell your data to third-party brokers.</Text>

        <Text style={styles.subheading}>3. Your Rights & Data Deletion</Text>
        <Text style={styles.paragraph}>Under GDPR and CCPA, you have the right to request access to or deletion of your data. You can delete your account and all associated tags/messages permanently from the app settings at any time.</Text>
      </>
    )
  },
  'terms': {
    title: 'Terms & Conditions',
    renderContent: () => (
      <>
        <Text style={styles.paragraph}>Welcome to GetNotifye. By using our application, you agree to the following terms and conditions.</Text>

        <Text style={styles.subheading}>1. User Conduct & Abuse Policy</Text>
        <Text style={styles.paragraph}>GetNotifye strictly prohibits the transmission of abusive, harassing, or illegal content. Users found violating these terms will be immediately and permanently banned from the platform.</Text>

        <Text style={styles.subheading}>2. QR Code Usage</Text>
        <Text style={styles.paragraph}>You are solely responsible for where you place your physical QR tags. GetNotifye is not liable for physical damages or incidents arising from the physical placement of tags.</Text>

        <Text style={styles.subheading}>3. Service Limitations</Text>
        <Text style={styles.paragraph}>While we strive for 99.9% uptime, GetNotifye is provided "as-is" without warranty. We do not guarantee delivery of notifications in areas without cellular/internet service.</Text>
      </>
    )
  },
  'cookie-policy': {
    title: 'Cookie Policy',
    renderContent: () => (
      <>
        <Text style={styles.paragraph}>GetNotifye uses strict, essential cookies and authentication tokens (JWT) to keep you logged into the app securely.</Text>
        <Text style={styles.paragraph}>We do not use tracking cookies to follow your activity across other apps or websites (zero cross-site tracking). Any local storage used by the app is heavily encrypted and required solely for the app's offline functionality and performance caching.</Text>
      </>
    )
  },
  'data-privacy': {
    title: 'Data & Privacy Practices',
    renderContent: () => (
      <>
        <Text style={styles.subheading}>App Store & Play Store Compliance</Text>
        <Text style={styles.paragraph}>GetNotifye is built from the ground up with a privacy-first architecture:</Text>
        <Text style={styles.paragraph}>- Zero-Knowledge Routing: Scanners cannot see your phone number or email address unless you explicitly share them.</Text>
        <Text style={styles.paragraph}>- End-to-End Encryption (E2EE): Our audio and video calls are transmitted securely using WebRTC standard encryption.</Text>
        <Text style={styles.paragraph}>- User-Generated Content (UGC): To comply with App Store policies, all users have the ability to instantly block scanners and report malicious messages directly to the Master Admin team.</Text>
        <Text style={styles.paragraph}>- Minimum Data Retention: If you delete a QR tag, all scanning history and messages associated with it are instantly soft-deleted and permanently wiped within 30 days.</Text>
      </>
    )
  },
  'disclaimer': {
    title: 'Disclaimer',
    renderContent: () => (
      <>
        <Text style={styles.paragraph}>The GetNotifye service is designed to help you recover lost items and communicate securely. However, it is not a replacement for emergency services, legal documentation, or professional security tracking systems.</Text>
        <Text style={styles.paragraph}>Users utilize this platform at their own risk. GetNotifye, its parent company, and developers bear no liability for lost property, missed communications, or interactions with anonymous scanners.</Text>
      </>
    )
  }
};

export default function LegalScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ page: string; from?: string }>();

  const contentKey = params.page || 'privacy-policy';
  const data = LEGAL_CONTENT[contentKey] || LEGAL_CONTENT['privacy-policy'];

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else if (params.from === 'subscriptions') {
      router.replace('/(app)/subscriptions');
    } else {
      router.replace('/(app)/privacy');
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

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={26} color={THEME.gold} />
          <Text style={styles.backBtnText}>Back</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{data.title}</Text>
        <View style={{ width: 60 }} />
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.card}>
          {data.renderContent()}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
