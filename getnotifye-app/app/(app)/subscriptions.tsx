import React, { useState, useEffect, useCallback, useMemo, memo } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Alert, Linking, Image, Platform, BackHandler } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { API_BASE, RAZORPAY_KEY_ID } from '../../constants/config';
import api from '../../services/api';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { ApplePressable } from '../../components/AppleMotion';
import { RazorpayModal, RazorpayOrderInfo } from '../../components/RazorpayModal';
import { MyStickerOrderCard } from '../../components/MyStickerOrderCard';
import { setupGooglePlayBilling, purchaseViaGooglePlay, cleanupGooglePlayBilling } from '../../services/iap';
import { LinearGradient } from 'expo-linear-gradient';
import { THEME, GOLD_GRADIENT, CARD_SHADOW } from '../../constants/theme';

const PlanCardItem = memo(({
  plan,
  isCurrent,
  isExpiredTarget,
  isBasic,
  isProcessing,
  activePlanId,
  isBasicLocked,
  onSubscribe
}: {
  plan: any;
  isCurrent: boolean;
  isExpiredTarget: boolean;
  isBasic: boolean;
  isProcessing: boolean;
  activePlanId?: string | number;
  isBasicLocked: boolean;
  onSubscribe: (plan: any) => void;
}) => {
  const isBtnDisabled = isCurrent || isProcessing || isBasicLocked;

  const benefits = useMemo(() => {
    let list: string[] = [];
    try { list = JSON.parse(plan.benefits || "[]"); } catch (e) {}
    if (!isBasic && !list.includes('Autopay • Tag Never Expires')) list.unshift('Autopay • Tag Never Expires');
    if (plan.allowAudioCall && !list.includes('Audio Calling')) list.push('Audio Calling');
    if (plan.allowVideoCall && !list.includes('Video Calling')) list.push('Video Calling');
    if (plan.allowVoiceNotes && !list.includes('Voice Notes (Mic)')) list.push('Voice Notes (Mic)');
    if (plan.allowImageUpload && !list.includes('Image Upload')) list.push('Image Upload');
    if (plan.allowLocationShare && !list.includes('Location Sharing')) list.push('Location Sharing');
    return list;
  }, [plan, isBasic]);

  const imageUrl = useMemo(() => {
    if (!plan.imageUrl) return null;
    return plan.imageUrl.startsWith('/') ? API_BASE.replace('/api', '') + plan.imageUrl : plan.imageUrl;
  }, [plan.imageUrl]);

  return (
    <View style={[styles.planCard, isCurrent && styles.planCardCurrent]}>
      {isCurrent && (
        <View style={styles.currentBadge}>
          <Text style={styles.currentBadgeText}>CURRENT PLAN</Text>
        </View>
      )}
      
      <Text style={styles.planName}>{plan.name}</Text>
      <View style={styles.priceContainer}>
        <Text style={styles.price}>{String.fromCharCode(8377)} {plan.price}</Text>
        <Text style={styles.period}>{plan.billingPeriod === '3_days' ? '/3 days' : (plan.billingPeriod === 'yearly' ? '/yr' : (plan.billingPeriod === 'weekly' ? '/wk' : '/mo'))}</Text>
      </View>
      
      <Text style={styles.planDesc}>
        Up to <Text style={styles.planDescBold}>{plan.maxQrCodes}</Text> secure QR tags. {plan.billingPeriod === '3_days' ? 'Quick 3-day demo plan • Full VIP protection for 72 hours.' : (plan.billingPeriod === 'yearly' ? 'Full 1-year coverage with physical delivery.' : (plan.billingPeriod === 'weekly' ? 'Weekly demo test plan (auto-renews every 7 days).' : `Perfect for ${plan.name.toLowerCase()} usage.`))}
      </Text>

      {!!imageUrl && (
        <View style={styles.stickerPreviewContainer}>
          <Image 
            source={{ uri: imageUrl }}
            style={styles.stickerImage}
            resizeMode="contain"
          />
          {!!plan.hasPhysicalSticker && (
            <View style={styles.stickerTag}>
              <Ionicons name="cube-outline" size={13} color={THEME.gold} />
              <Text style={styles.stickerTagText}>Physical QR Sticker Included</Text>
            </View>
          )}
        </View>
      )}

      {!!plan.hasPhysicalSticker && !imageUrl && (
        <View style={[styles.stickerTag, { alignSelf: 'flex-start', marginBottom: 12 }]}>
          <Ionicons name="cube-outline" size={13} color={THEME.gold} />
          <Text style={styles.stickerTagText}>Physical QR Sticker Included</Text>
        </View>
      )}

      {!!plan.deliveryInfo && (
        <View style={styles.deliveryBadge}>
          <Ionicons name="car-outline" size={15} color={THEME.success} />
          <Text style={styles.deliveryBadgeText}>{plan.deliveryInfo}</Text>
        </View>
      )}

      <ApplePressable
        style={[
          styles.upgradeBtn,
          isCurrent && styles.upgradeBtnCurrent,
          (isProcessing || isBasicLocked) && styles.upgradeBtnDisabled
        ]}
        disabled={isBtnDisabled}
        onPress={() => onSubscribe(plan)}
        activeScale={0.96}
      >
        <Text style={[styles.upgradeBtnText, (isCurrent || isBasicLocked) && styles.upgradeBtnTextCurrent]}>
          {isProcessing && activePlanId === plan.id
            ? (Platform.OS === 'android' ? 'Connecting Google Play...' : 'Connecting...')
            : isCurrent
            ? 'Current Plan'
            : isExpiredTarget
            ? `Renew ${plan.name} (₹${plan.price}${plan.billingPeriod === 'yearly' ? '/yr' : (plan.billingPeriod === 'weekly' ? '/wk' : '/mo')})`
            : isBasic
            ? 'Basic Plan'
            : plan.billingPeriod === '3_days'
            ? `Upgrade to ${plan.name} (₹${plan.price} for 3 Days)`
            : (Platform.OS === 'android'
                ? `Subscribe via Google Play (₹${plan.price}${plan.billingPeriod === 'yearly' ? '/yr' : (plan.billingPeriod === 'weekly' ? '/wk' : '/mo')})`
                : `Upgrade to ${plan.name} (₹${plan.price}${plan.billingPeriod === 'yearly' ? '/yr' : (plan.billingPeriod === 'weekly' ? '/wk' : '/mo')} with Autopay)`)}
        </Text>
      </ApplePressable>

      <Text style={styles.benefitsTitle}>WHAT'S INCLUDED</Text>
      <View style={styles.benefitsList}>
        {benefits.map((b, i) => (
          <View key={i} style={styles.benefitRow}>
            <View style={styles.checkCircle}>
              <Ionicons name="checkmark" size={14} color={THEME.gold} />
            </View>
            <Text style={styles.benefitText}>{b}</Text>
          </View>
        ))}
      </View>
    </View>
  );
});

let cachedSubscriptionPlans: any[] | null = null;

export default function SubscriptionsScreen() {
  const { user, refreshUserData } = useAuth();
  const router = useRouter();
  const [plans, setPlans] = useState<any[]>(cachedSubscriptionPlans ?? []);
  const [loading, setLoading] = useState(cachedSubscriptionPlans === null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [checkoutVisible, setCheckoutVisible] = useState(false);
  const [orderInfo, setOrderInfo] = useState<RazorpayOrderInfo | null>(null);
  const [activePlan, setActivePlan] = useState<any>(null);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)/(tabs)/dashboard');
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
    let isMounted = true;
    const fetchPlans = async () => {
      try {
        const res = await api.get('/subscriptions');
        const nextPlans = Array.isArray(res.data) ? res.data : [];
        cachedSubscriptionPlans = nextPlans;
        if (isMounted) setPlans(nextPlans);
      } catch (err) {
        console.error("Failed to fetch subscriptions:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchPlans();

    if (Platform.OS === 'android') {
      setupGooglePlayBilling(
        async () => {
          if (isMounted) {
            await refreshUserData();
          }
        },
        (err) => {
          console.warn('[SubscriptionsScreen] Google Play Billing notice:', err);
        }
      );
    }

    return () => {
      isMounted = false;
      if (Platform.OS === 'android') {
        cleanupGooglePlayBilling();
      }
    };
  }, [refreshUserData]);

  const handleSubscribe = useCallback(async (plan: any) => {
    const isBasic = plan.price === 0 || plan.name.toLowerCase() === 'basic';
    if (user?.isPremium && isBasic) {
      Alert.alert('Active Subscription', 'Your plan will automatically revert to the Basic Plan once your current billing period ends.');
      return;
    }
    if (plan.price === 0) {
      Alert.alert('Complimentary Plan', 'You are already eligible for the Basic Plan with 1 complimentary QR tag.');
      return;
    }

    if (Platform.OS === 'android') {
      setIsProcessing(true);
      setActivePlan(plan);
      try {
        await purchaseViaGooglePlay(plan, {
          onSuccess: async () => {
            setIsProcessing(false);
            setActivePlan(null);
            await refreshUserData();
            Alert.alert('Subscription Activated! 🎉', `You have successfully subscribed to ${plan.name} via Google Play.`);
          },
          onError: (_errMsg) => {
            setIsProcessing(false);
            setActivePlan(null);
          }
        });
      } catch (e) {
        setIsProcessing(false);
        setActivePlan(null);
      }
      return;
    }

    setIsProcessing(true);
    setActivePlan(plan);
    try {
      const res = await api.post('/create-order', {
        planId: plan.id,
        amount: Math.round(plan.price * 100),
        isAutopay: true,
      });

      const orderData = res.data;
      const orderId = orderData.order_id || orderData.orderId;

      if (!orderId) {
        throw new Error('Unable to generate order ID.');
      }

      setOrderInfo({
        orderId,
        subscriptionId: orderData.subscriptionId || (orderData.isSubscription ? orderId : null),
        isSubscription: orderData.isSubscription || false,
        amount: orderData.amount || Math.round(plan.price * 100),
        key: orderData.key || RAZORPAY_KEY_ID,
        currency: orderData.currency || 'INR',
      });
      setCheckoutVisible(true);
    } catch (err: any) {
      console.error('Error initiating checkout:', err);
      const msg = err.response?.data?.error || err.message || 'Unable to connect to payment gateway. Please check your internet connection.';
      Alert.alert('Checkout Unavailable', msg);
    } finally {
      setIsProcessing(false);
    }
  }, [user?.isPremium, refreshUserData]);

  const handlePaymentSuccess = useCallback(async () => {
    setCheckoutVisible(false);
    setOrderInfo(null);
    setActivePlan(null);
    setIsProcessing(true);
    try {
      await refreshUserData();
    } catch (e) {
      console.warn('Failed to refresh user data after payment:', e);
    } finally {
      setIsProcessing(false);
    }
  }, [refreshUserData]);

  const handlePaymentDismiss = useCallback(() => {
    setCheckoutVisible(false);
    setOrderInfo(null);
    setActivePlan(null);
  }, []);

  const isPaidActive = Boolean(
    user?.isPremium &&
    (!user?.premiumExpiresAt || new Date(user.premiumExpiresAt) >= new Date())
  );
  const basicPlan = plans.find(p => p.name.toLowerCase() === 'basic' || p.price === 0);
  const basicPlanId = basicPlan?.id;
  
  // Detect if user has an expired paid plan
  const hasExpiredPaidPlan = Boolean(
    !isPaidActive &&
    user?.premiumExpiresAt &&
    new Date(user.premiumExpiresAt) < new Date() &&
    (user?.subscriptionId || user?.subscription) &&
    (user?.subscription?.price > 0 || plans.find(p => p.id === user?.subscriptionId)?.price > 0)
  );

  const matchedPaidPlan = (user?.subscriptionId || user?.subscription?.id) 
    ? (plans.find(p => p.id === (user?.subscriptionId || user?.subscription?.id)) || user?.subscription)
    : null;

  const currentPlanId = isPaidActive ? (user?.subscription?.planId || user?.subscriptionId) : null;
  const effectiveCurrentPlanId = currentPlanId || basicPlanId;
  const currentPlan = isPaidActive 
    ? (plans.find(p => p.id === effectiveCurrentPlanId) || basicPlan) 
    : (hasExpiredPaidPlan && matchedPaidPlan ? matchedPaidPlan : basicPlan);

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={THEME.gold} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <LinearGradient
        colors={['rgba(246, 211, 101, 0.10)', 'rgba(11, 11, 14, 0)']}
        style={styles.ambientGlow}
        pointerEvents="none"
      />
      <View style={styles.header}>
        <ApplePressable onPress={handleBack} style={styles.backButton} activeScale={0.92}>
          <Ionicons name="arrow-back" size={24} color={THEME.gold} />
        </ApplePressable>
        <Text style={styles.headerTitle}>Subscription</Text>
        <ApplePressable onPress={refreshUserData} disabled={isProcessing} activeScale={0.94} style={styles.headerRefreshBtn}>
          <Ionicons name="refresh-outline" size={20} color={THEME.gold} />
        </ApplePressable>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.headerContent}>
          <Text style={styles.title}>Choose your plan</Text>
          <Text style={styles.subtitle}>Simple, transparent pricing for vehicle & asset protection. Upgrade your tags and protect your privacy today.</Text>

          <View style={styles.infoBox}>
            <Ionicons name="shield-checkmark" size={20} color={THEME.gold} style={styles.infoIcon} />
            <View style={styles.infoTextContainer}>
              <Text style={styles.infoTextBold}>Physical QR Sticker Kits & Protection</Text>
              <Text style={styles.infoText}>Official weather-proof reflective QR vehicle stickers shipped directly to your door with full vehicle owner calling & safety features included.</Text>
            </View>
          </View>

          {Platform.OS === 'android' && (
            <View style={styles.googlePlayNotice}>
              <Ionicons name="shield-checkmark" size={16} color={THEME.success} />
              <Text style={styles.googlePlayNoticeText}>Secured by Google Play In-App Billing</Text>
            </View>
          )}
        </View>

        {currentPlan && (
          <View style={styles.currentPlanCard}>
            <Text style={styles.currentPlanTitle}>Your Current Subscription</Text>
            
            <View style={styles.currentPlanRow}>
              <View style={styles.currentPlanCol}>
                <Text style={styles.currentPlanLabel}>PLAN NAME</Text>
                <Text style={styles.currentPlanValue}>{currentPlan.name}</Text>
              </View>
              <View style={styles.currentPlanCol}>
                <Text style={styles.currentPlanLabel}>STATUS</Text>
                <View style={styles.statusRow}>
                  <Ionicons 
                    name={isPaidActive ? "checkmark-circle" : (hasExpiredPaidPlan ? "alert-circle" : "checkmark-circle")} 
                    size={16} 
                    color={isPaidActive ? '#10b981' : (hasExpiredPaidPlan ? '#ef4444' : '#0ea5e9')} 
                  />
                  <Text style={[styles.statusText, { color: isPaidActive ? '#10b981' : (hasExpiredPaidPlan ? '#ef4444' : '#0ea5e9') }]}>
                    {isPaidActive ? 'Active' : (hasExpiredPaidPlan ? 'Expired' : 'Basic (Free Plan)')}
                  </Text>
                </View>
              </View>
            </View>
            
            <View style={styles.currentPlanRow}>
              <View style={styles.currentPlanCol}>
                <Text style={styles.currentPlanLabel}>RENEWAL / EXPIRY</Text>
                <Text style={styles.currentPlanValue}>
                  {isPaidActive && user?.premiumExpiresAt 
                    ? new Date(user.premiumExpiresAt).toLocaleDateString() 
                    : (hasExpiredPaidPlan && user?.premiumExpiresAt 
                        ? `Expired on ${new Date(user.premiumExpiresAt).toLocaleDateString()}` 
                        : 'Lifetime Free')}
                </Text>
              </View>
              {Boolean(user?.isPremium) && (
                <View style={styles.currentPlanCol}>
                  <Text style={styles.currentPlanLabel}>AUTO-RENEW</Text>
                  <View style={styles.statusRow}>
                    <Ionicons name={user?.premiumGrantType?.includes('Autopay') ? "repeat" : "shield-outline"} size={14} color="#10b981" />
                    <Text style={[styles.statusText, { color: '#10b981' }]}>
                      {user?.premiumGrantType?.includes('Autopay') ? 'Autopay Active' : 'Active'}
                    </Text>
                  </View>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Customer Physical QR Sticker Order Tracking */}
        <MyStickerOrderCard />

        <View style={styles.plansContainer}>
          {plans.map((plan) => {
            const isCurrent = isPaidActive && effectiveCurrentPlanId === plan.id;
            const isExpiredTarget = hasExpiredPaidPlan && matchedPaidPlan?.id === plan.id;
            const isBasic = plan.price === 0 || plan.name.toLowerCase() === 'basic';
            const isBasicLocked = isPaidActive && isBasic;

            return (
              <PlanCardItem
                key={plan.id}
                plan={plan}
                isCurrent={isCurrent}
                isExpiredTarget={isExpiredTarget}
                isBasic={isBasic}
                isProcessing={isProcessing}
                activePlanId={activePlan?.id}
                isBasicLocked={isBasicLocked}
                onSubscribe={handleSubscribe}
              />
            );
          })}
        </View>
        
        <View style={styles.storeLegalNotice}>
          <Text style={styles.storeLegalText}>
            {Platform.OS === 'android'
              ? '• Payments are securely processed and billed through Google Play.\n• Subscriptions renew automatically unless cancelled at least 24 hours before the end of the current period in Google Play → Subscriptions.\n• Instant activation for vehicle QR tags, caller privacy masking, and emergency alerts.'
              : '• 100% secure payments powered by Razorpay India.\n• Accepted: UPI (Google Pay, PhonePe, Paytm, BHIM), Credit/Debit Cards, Net Banking & Wallets.\n• Instant activation for vehicle QR tags, caller privacy masking, and emergency alerts.'}
          </Text>
          <View style={styles.legalLinksRow}>
            <ApplePressable onPress={() => router.push('/(app)/legal?page=terms&from=subscriptions')} activeScale={0.95}>
              <Text style={styles.legalLinkText}>Terms of Use</Text>
            </ApplePressable>
            <Text style={styles.legalDivider}>•</Text>
            <ApplePressable onPress={() => router.push('/(app)/legal?page=privacy-policy&from=subscriptions')} activeScale={0.95}>
              <Text style={styles.legalLinkText}>Privacy Policy</Text>
            </ApplePressable>
          </View>
        </View>
        
        <View style={{ height: 130 }} />
      </ScrollView>

      {/* Razorpay In-App Checkout Modal (strictly hidden on Android; Android uses Google Play Billing) */}
      {Platform.OS !== 'android' && (
        <RazorpayModal
          visible={checkoutVisible}
          orderInfo={orderInfo}
          planName={activePlan?.name || 'Subscription'}
          planPrice={activePlan?.price || 0}
          user={user}
          onSuccess={handlePaymentSuccess}
          onDismiss={handlePaymentDismiss}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: THEME.bg },
  ambientGlow: { position: 'absolute', top: 0, left: 0, right: 0, height: 260 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: THEME.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: THEME.goldBorder },
  backButton: { padding: 8, marginLeft: -8 },
  headerTitle: { fontFamily: THEME.serifFont, fontSize: 20, fontWeight: '700', color: THEME.textPrimary },
  headerRefreshBtn: { padding: 6, marginRight: -4 },
  restoreText: { fontSize: 15, fontWeight: '600', color: THEME.gold, padding: 4 },
  scrollContent: { padding: 20 },
  headerContent: { alignItems: 'center', marginBottom: 28 },
  title: { fontFamily: THEME.serifFont, fontSize: 28, fontWeight: '700', color: THEME.textPrimary, marginBottom: 8 },
  subtitle: { fontSize: 14.5, color: THEME.textSecondary, textAlign: 'center', lineHeight: 21, marginBottom: 20 },
  infoBox: { flexDirection: 'row', backgroundColor: THEME.surface, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: THEME.goldBorder, width: '100%' },
  infoIcon: { marginTop: 2, marginRight: 12 },
  infoTextContainer: { flex: 1 },
  infoTextBold: { fontSize: 14, fontWeight: '700', color: THEME.textPrimary, marginBottom: 4 },
  infoText: { fontSize: 13, color: THEME.textSecondary, lineHeight: 20 },
  currentPlanCard: {
    backgroundColor: THEME.surface,
    padding: 20,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    marginBottom: 28,
    ...CARD_SHADOW,
  },
  currentPlanTitle: { fontFamily: THEME.serifFont, fontSize: 19, fontWeight: '700', color: THEME.textPrimary, marginBottom: 16 },
  currentPlanRow: { flexDirection: 'row', marginBottom: 14 },
  currentPlanCol: { flex: 1 },
  currentPlanLabel: { fontSize: 11, fontWeight: '700', color: THEME.goldDark, marginBottom: 4, letterSpacing: 1 },
  currentPlanValue: { fontSize: 15, fontWeight: '700', color: THEME.textPrimary },
  statusRow: { flexDirection: 'row', alignItems: 'center' },
  statusText: { fontSize: 15, fontWeight: '700', marginLeft: 6 },
  plansContainer: { gap: 22 },
  planCard: {
    backgroundColor: THEME.surface,
    padding: 24,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    ...CARD_SHADOW,
  },
  planCardCurrent: { borderColor: THEME.gold, borderWidth: 1.5 },
  currentBadge: { position: 'absolute', top: -12, alignSelf: 'center', backgroundColor: THEME.gold, paddingHorizontal: 14, paddingVertical: 4, borderRadius: 12 },
  currentBadgeText: { color: THEME.inkOnGold, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  planName: { fontFamily: THEME.serifFont, fontSize: 20, fontWeight: '700', color: THEME.gold, marginBottom: 10, marginTop: 8 },
  priceContainer: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 8 },
  price: { fontSize: 38, fontWeight: '800', color: THEME.textPrimary, letterSpacing: -0.8 },
  period: { fontSize: 15, fontWeight: '500', color: THEME.textSecondary, marginLeft: 4 },
  planDesc: { fontSize: 14, color: THEME.textSecondary, lineHeight: 20, marginBottom: 22 },
  planDescBold: { fontWeight: '700', color: THEME.textPrimary },
  upgradeBtn: {
    backgroundColor: THEME.gold,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 22,
  },
  upgradeBtnCurrent: { backgroundColor: THEME.surfaceElevated, borderWidth: 1, borderColor: THEME.borderSubtle },
  upgradeBtnDisabled: { opacity: 0.55 },
  upgradeBtnText: { color: THEME.inkOnGold, fontSize: 15, fontWeight: '700' },
  upgradeBtnTextCurrent: { color: THEME.textSecondary },
  benefitsTitle: { fontSize: 11, fontWeight: '700', color: THEME.goldDark, letterSpacing: 1.2, marginBottom: 14 },
  benefitsList: { gap: 12 },
  benefitRow: { flexDirection: 'row', alignItems: 'flex-start' },
  checkCircle: { backgroundColor: THEME.goldTint, borderWidth: 1, borderColor: THEME.goldBorder, borderRadius: 12, width: 20, height: 20, alignItems: 'center', justifyContent: 'center', marginRight: 10, marginTop: 1 },
  benefitText: { fontSize: 14, color: THEME.textPrimary, lineHeight: 20, flex: 1 },
  googlePlayNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.successTint,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.3)',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 12,
    marginTop: 12,
  },
  googlePlayNoticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: THEME.success,
  },
  storeLegalNotice: { marginTop: 24, padding: 16, backgroundColor: THEME.surface, borderRadius: 16, borderWidth: 1, borderColor: THEME.goldBorder },
  storeLegalText: { fontSize: 12, color: THEME.textSecondary, lineHeight: 18, marginBottom: 12 },
  legalLinksRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  legalLinkText: { fontSize: 13, fontWeight: '600', color: THEME.gold },
  legalDivider: { fontSize: 13, color: THEME.textMuted },
  stickerPreviewContainer: { backgroundColor: THEME.surfaceElevated, borderRadius: 14, borderWidth: 1, borderColor: THEME.goldBorder, padding: 12, alignItems: 'center', marginBottom: 16 },
  stickerImage: { width: '100%', height: 140, borderRadius: 10 },
  stickerTag: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: THEME.goldTint, borderWidth: 1, borderColor: THEME.goldBorder, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, marginTop: 8 },
  stickerTagText: { fontSize: 11, fontWeight: '700', color: THEME.gold },
  deliveryBadge: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: THEME.successTint, borderWidth: 1, borderColor: 'rgba(34, 197, 94, 0.3)', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, marginBottom: 16 },
  deliveryBadgeText: { fontSize: 12, fontWeight: '600', color: THEME.success, flex: 1 },
});

