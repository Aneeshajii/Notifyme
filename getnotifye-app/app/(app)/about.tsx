import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  BackHandler,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter, useFocusEffect } from 'expo-router';
import { ApplePressable, LiquidEntrance } from '../../components/AppleMotion';
import { ABOUT_CONTACT_CONFIG, type InvestorConfig } from '../../constants/aboutContact';
import { THEME, GOLD_GRADIENT, CARD_SHADOW } from '../../constants/theme';

const InvestorBadge: React.FC<{ investor: InvestorConfig }> = ({ investor }) => {
  const [logoFailed, setLogoFailed] = useState(false);
  return (
    <View
      style={styles.investorChip}
      accessible={true}
      accessibilityLabel={`${investor.name} investor logo`}
    >
      {!logoFailed && investor.logo ? (
        <Image
          source={investor.logo}
          style={styles.investorLogo}
          resizeMode="contain"
          accessibilityLabel={investor.alt}
          onError={() => setLogoFailed(true)}
        />
      ) : (
        <View style={styles.investorFallbackDot}>
          <Text style={styles.investorFallbackText}>
            {investor.name.slice(0, 2).toUpperCase()}
          </Text>
        </View>
      )}
      <Text style={styles.investorName} numberOfLines={1}>
        {investor.name}
      </Text>
    </View>
  );
};

export default function AboutScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isTablet = width >= 700;
  const [founderPhotoError, setFounderPhotoError] = useState(false);
  const { founder, whatGetNotifyeDoes, investors, brandName } = ABOUT_CONTACT_CONFIG;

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
        <Text style={styles.headerTitle}>About Us</Text>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          isTablet && styles.contentTablet,
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerWrap}>
          {/* 1. Founder & Story Hero */}
          <LiquidEntrance delay={0}>
            <View style={styles.heroCard}>
              <View style={styles.avatarRing}>
                {!founderPhotoError ? (
                  <Image
                    source={founder.photo}
                    style={styles.founderPhoto}
                    resizeMode="cover"
                    accessibilityLabel={founder.photoAlt}
                    onError={() => setFounderPhotoError(true)}
                  />
                ) : (
                  <View
                    style={styles.avatarFallback}
                    accessible={true}
                    accessibilityLabel={founder.photoAlt}
                  >
                    <Text style={styles.avatarFallbackText}>{founder.initials}</Text>
                  </View>
                )}
              </View>

              <Text style={styles.brandWordmark}>{brandName}</Text>
              <Text style={styles.founderName}>{founder.name}</Text>
              <View style={styles.titlePill}>
                <Text style={styles.founderTitle}>{founder.title}</Text>
              </View>

              <Text style={styles.storyText}>{founder.story}</Text>
            </View>
          </LiquidEntrance>

          {/* 2. What GetNotifye Does */}
          <LiquidEntrance delay={60}>
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Ionicons name="sparkles-outline" size={20} color={THEME.gold} />
                <Text style={styles.sectionTitle}>What GetNotifye does</Text>
              </View>

              <View style={styles.featureList}>
                {whatGetNotifyeDoes.map((item) => (
                  <View key={item.id} style={styles.featureRow}>
                    <View style={styles.featureIconBox}>
                      <Ionicons name={item.icon} size={20} color={THEME.gold} />
                    </View>
                    <View style={styles.featureCopy}>
                      <Text style={styles.featureTitle}>{item.title}</Text>
                      <Text style={styles.featureDesc}>{item.description}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          </LiquidEntrance>

          {/* 3. Conditional "Backed by" strip (hidden completely when investors array is empty) */}
          {investors.length > 0 && (
            <LiquidEntrance delay={110}>
              <View style={styles.investorsCard}>
                <Text style={styles.investorsHeading}>BACKED BY</Text>
                <View style={styles.investorsStrip}>
                  {investors.map((inv) => (
                    <InvestorBadge key={inv.id} investor={inv} />
                  ))}
                </View>
              </View>
            </LiquidEntrance>
          )}

          {/* 4. Bottom CTA to Contact Us */}
          <LiquidEntrance delay={150}>
            <ApplePressable
              onPress={() => router.push('/(app)/contact')}
              style={styles.ctaWrap}
              activeScale={0.97}
              haptic={true}
              accessibilityLabel="Contact us"
              accessibilityHint="Opens the GetNotifye Contact Us page"
              accessibilityRole="button"
            >
              <LinearGradient
                colors={GOLD_GRADIENT}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.ctaButton}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={20} color={THEME.inkOnGold} />
                <Text style={styles.ctaText}>Contact us</Text>
              </LinearGradient>
            </ApplePressable>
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
  heroCard: {
    alignItems: 'center',
    backgroundColor: THEME.surface,
    paddingHorizontal: 24,
    paddingVertical: 28,
    borderRadius: 24,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    ...CARD_SHADOW,
  },
  avatarRing: {
    width: 110,
    height: 110,
    borderRadius: 55,
    padding: 3,
    borderWidth: 2,
    borderColor: THEME.gold,
    backgroundColor: THEME.bgDeep,
    marginBottom: 16,
    overflow: 'hidden',
  },
  founderPhoto: {
    width: '100%',
    height: '100%',
    borderRadius: 52,
  },
  avatarFallback: {
    flex: 1,
    borderRadius: 52,
    backgroundColor: THEME.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarFallbackText: {
    fontFamily: THEME.serifFont,
    fontSize: 30,
    fontWeight: '700',
    color: THEME.gold,
  },
  brandWordmark: {
    fontFamily: THEME.serifFont,
    fontSize: 28,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 4,
  },
  founderName: {
    fontSize: 17,
    fontWeight: '700',
    color: THEME.gold,
    textAlign: 'center',
    marginBottom: 8,
  },
  titlePill: {
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginBottom: 16,
  },
  founderTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: THEME.gold,
    letterSpacing: 0.4,
    textAlign: 'center',
  },
  storyText: {
    fontSize: 14.5,
    color: THEME.textSecondary,
    lineHeight: 22.5,
    textAlign: 'center',
  },
  sectionCard: {
    backgroundColor: THEME.surface,
    padding: 22,
    borderRadius: 22,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },
  sectionTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 20,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginLeft: 10,
  },
  featureList: {
    gap: 16,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  featureIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  featureCopy: {
    flex: 1,
  },
  featureTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 3,
  },
  featureDesc: {
    fontSize: 13.5,
    color: THEME.textSecondary,
    lineHeight: 20,
  },
  investorsCard: {
    backgroundColor: THEME.surface,
    paddingVertical: 18,
    paddingHorizontal: 20,
    borderRadius: 20,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  investorsHeading: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.goldDark,
    letterSpacing: 1.8,
    textAlign: 'center',
    marginBottom: 12,
  },
  investorsStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
  },
  investorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderLight,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 8,
  },
  investorLogo: {
    width: 24,
    height: 24,
    borderRadius: 6,
  },
  investorFallbackDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: THEME.goldTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  investorFallbackText: {
    fontSize: 10,
    fontWeight: '800',
    color: THEME.gold,
  },
  investorName: {
    fontSize: 13,
    fontWeight: '600',
    color: THEME.textPrimary,
    maxWidth: 140,
  },
  ctaWrap: {
    borderRadius: 16,
    overflow: 'hidden',
    minHeight: 52,
    ...CARD_SHADOW,
  },
  ctaButton: {
    minHeight: 52,
    paddingVertical: 15,
    paddingHorizontal: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  ctaText: {
    fontSize: 16,
    fontWeight: '800',
    color: THEME.inkOnGold,
  },
});
