import React, { useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Alert,
  BackHandler,
  Linking,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { ApplePressable, LiquidEntrance } from '../../components/AppleMotion';
import { ABOUT_CONTACT_CONFIG } from '../../constants/aboutContact';
import { THEME, CARD_SHADOW } from '../../constants/theme';

export default function ContactScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isTablet = width >= 700;
  const { contact, legal } = ABOUT_CONTACT_CONFIG;

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)/(tabs)/profile');
    }
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      const backAction = () => {
        handleBack();
        return true;
      };
      const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
      return () => backHandler.remove();
    }, [handleBack])
  );

  const openExternal = useCallback(async (url: string, fallbackTitle: string) => {
    try {
      const supported = await Linking.canOpenURL(url);
      if (!supported) {
        Alert.alert(fallbackTitle, `Could not open ${url} on this device.`);
        return;
      }
      await Linking.openURL(url);
    } catch {
      Alert.alert(fallbackTitle, `Unable to launch external app for ${url}.`);
    }
  }, []);

  const emailUrl = `mailto:${contact.supportEmail}?subject=${encodeURIComponent('GetNotifye Inquiry')}`;
  const whatsappUrl = `https://wa.me/${contact.whatsappNumberE164}?text=${encodeURIComponent(contact.whatsappPrefillText)}`;
  const grievanceMailUrl = `mailto:${legal.grievanceOfficer.email}?subject=${encodeURIComponent('DPDP / Grievance Inquiry')}`;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <ApplePressable
          onPress={handleBack}
          style={styles.backBtn}
          activeScale={0.92}
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <Ionicons name="arrow-back" size={24} color={THEME.gold} />
        </ApplePressable>
        <Text style={styles.headerTitle}>Contact Us</Text>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          isTablet && styles.contentTablet,
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerWrap}>
          {/* Friendly Header & SLA */}
          <LiquidEntrance delay={0}>
            <View style={styles.heroBanner}>
              <Text style={styles.heroHeading}>{contact.headerTitle}</Text>
              <View style={styles.slaPill}>
                <Ionicons name="time-outline" size={14} color={THEME.gold} />
                <Text style={styles.slaText}>{contact.responseTimeNote}</Text>
              </View>
            </View>
          </LiquidEntrance>

          {/* Direct External Contact Channels */}
          <LiquidEntrance delay={55}>
            <View style={styles.channelsGroup}>
              <ApplePressable
                onPress={() => openExternal(emailUrl, 'Email App Unavailable')}
                style={styles.channelCard}
                activeScale={0.98}
                haptic={true}
                accessibilityLabel={`Email GetNotifye at ${contact.supportEmail}`}
                accessibilityRole="link"
              >
                <View style={styles.channelIconBox}>
                  <Ionicons name="mail-outline" size={24} color={THEME.gold} />
                </View>
                <View style={styles.channelTextWrap}>
                  <Text style={styles.channelTitle}>Email</Text>
                  <Text style={styles.channelValue}>{contact.supportEmail}</Text>
                </View>
                <Ionicons name="open-outline" size={18} color={THEME.textSecondary} />
              </ApplePressable>

              <ApplePressable
                onPress={() => openExternal(whatsappUrl, 'WhatsApp Unavailable')}
                style={styles.channelCard}
                activeScale={0.98}
                haptic={true}
                accessibilityLabel={`Message GetNotifye on WhatsApp (${contact.whatsappDisplay})`}
                accessibilityRole="link"
              >
                <View style={styles.channelIconBox}>
                  <Ionicons name="logo-whatsapp" size={24} color={THEME.gold} />
                </View>
                <View style={styles.channelTextWrap}>
                  <Text style={styles.channelTitle}>WhatsApp</Text>
                  <Text style={styles.channelValue}>{contact.whatsappDisplay}</Text>
                </View>
                <Ionicons name="open-outline" size={18} color={THEME.textSecondary} />
              </ApplePressable>

              <ApplePressable
                onPress={() => openExternal(contact.instagramUrl, 'Instagram Unavailable')}
                style={styles.channelCard}
                activeScale={0.98}
                haptic={true}
                accessibilityLabel={`Open GetNotifye on Instagram (${contact.instagramHandle})`}
                accessibilityRole="link"
              >
                <View style={styles.channelIconBox}>
                  <Ionicons name="logo-instagram" size={24} color={THEME.gold} />
                </View>
                <View style={styles.channelTextWrap}>
                  <Text style={styles.channelTitle}>Instagram</Text>
                  <Text style={styles.channelValue}>{contact.instagramHandle}</Text>
                </View>
                <Ionicons name="open-outline" size={18} color={THEME.textSecondary} />
              </ApplePressable>
            </View>
          </LiquidEntrance>

          {/* Support Center Link Card (NO contact form, NO ticket list here) */}
          <LiquidEntrance delay={105}>
            <ApplePressable
              onPress={() => router.push('/(app)/support')}
              style={styles.supportLinkCard}
              activeScale={0.98}
              accessibilityLabel="Need help with your account or a problem? Visit Support Center."
              accessibilityRole="button"
            >
              <View style={styles.supportLinkIcon}>
                <Ionicons name="help-buoy-outline" size={22} color={THEME.gold} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.supportLinkText}>
                  Need help with your account or a problem?{' '}
                  <Text style={styles.supportLinkAccent}>Visit Support Center.</Text>
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={THEME.gold} />
            </ApplePressable>
          </LiquidEntrance>

          {/* Company & DPDP Grievance Officer Section */}
          <LiquidEntrance delay={145}>
            <View style={styles.legalCard}>
              <Text style={styles.legalEyebrow}>COMPANY DETAILS</Text>
              <Text style={styles.companyName}>{legal.companyName}</Text>
              <Text style={styles.legalText}>{legal.companyAddress}</Text>

              <View style={styles.divider} />

              <Text style={styles.legalEyebrow}>{legal.grievanceOfficer.heading.toUpperCase()}</Text>
              <Text style={styles.grievanceRow}>
                <Text style={styles.grievanceLabel}>Officer: </Text>
                {legal.grievanceOfficer.name}
              </Text>
              <ApplePressable
                onPress={() => openExternal(grievanceMailUrl, 'Email App Unavailable')}
                style={styles.grievanceEmailBtn}
                activeScale={0.98}
                accessibilityLabel={`Email Grievance Officer at ${legal.grievanceOfficer.email}`}
                accessibilityRole="link"
              >
                <Text style={styles.grievanceEmailText}>{legal.grievanceOfficer.email}</Text>
              </ApplePressable>
              <Text style={styles.legalMuted}>{legal.grievanceOfficer.responseTime}</Text>
            </View>
          </LiquidEntrance>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.goldBorder,
  },
  backBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  headerTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 23,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  content: {
    padding: 20,
    paddingBottom: 120,
  },
  contentTablet: {
    paddingHorizontal: 32,
  },
  innerWrap: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  heroBanner: {
    marginBottom: 20,
    paddingVertical: 6,
  },
  heroHeading: {
    fontFamily: THEME.serifFont,
    fontSize: 28,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 10,
  },
  slaPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 6,
  },
  slaText: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.gold,
  },
  channelsGroup: {
    gap: 12,
    marginBottom: 20,
  },
  channelCard: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 74,
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderRadius: 20,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    ...CARD_SHADOW,
  },
  channelIconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  channelTextWrap: {
    flex: 1,
  },
  channelTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 3,
  },
  channelValue: {
    fontSize: 13.5,
    color: THEME.textSecondary,
  },
  supportLinkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 18,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    marginBottom: 22,
    gap: 12,
  },
  supportLinkIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: THEME.goldTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  supportLinkText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: THEME.textSecondary,
  },
  supportLinkAccent: {
    color: THEME.gold,
    fontWeight: '700',
  },
  legalCard: {
    backgroundColor: THEME.surface,
    padding: 20,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  legalEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.goldDark,
    letterSpacing: 1.4,
    marginBottom: 6,
  },
  companyName: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 4,
  },
  legalText: {
    fontSize: 13.5,
    color: THEME.textSecondary,
    lineHeight: 20,
  },
  divider: {
    height: 1,
    backgroundColor: THEME.borderSubtle,
    marginVertical: 16,
  },
  grievanceRow: {
    fontSize: 13.5,
    color: THEME.textPrimary,
    marginBottom: 4,
  },
  grievanceLabel: {
    color: THEME.textSecondary,
    fontWeight: '600',
  },
  grievanceEmailBtn: {
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  grievanceEmailText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: THEME.gold,
    textDecorationLine: 'underline',
  },
  legalMuted: {
    fontSize: 12.5,
    color: THEME.textMuted,
    lineHeight: 18,
    marginTop: 2,
  },
});
