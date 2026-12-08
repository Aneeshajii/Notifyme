import React, { useCallback, useState, useEffect, useMemo } from 'react';
import {
  View, Text, ScrollView, StyleSheet,
  RefreshControl, Image, Platform, Linking, DeviceEventEmitter, Dimensions
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from 'expo-router';
import { ApplePressable, LiquidScreen, LiquidEntrance } from '../../components/AppleMotion';
import api from '../../services/api';
import { THEME, GOLD_GRADIENT, CARD_SHADOW, GOLD_GLOW_SHADOW } from '../../constants/theme';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

const getRelativeTime = (dateStr?: string) => {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

const formatRecentActivity = (msg: any): { title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap } => {
  if (!msg) {
    return {
      title: 'No recent scans yet',
      subtitle: 'Your latest calls and scanner alerts will appear here.',
      icon: 'pulse-outline',
    };
  }
  const sender = msg.senderInfo || 'Anonymous Scanner';
  if (msg.mediaType === 'call_event') {
    try {
      const parsed = JSON.parse(msg.content);
      const isMissed = parsed.type === 'missed' || parsed.type === 'rejected';
      return {
        title: isMissed ? `Missed call • ${sender}` : `Voice call • ${sender}`,
        subtitle: getRelativeTime(msg.createdAt),
        icon: isMissed ? 'call-outline' : 'call',
      };
    } catch {
      return { title: `Voice call • ${sender}`, subtitle: getRelativeTime(msg.createdAt), icon: 'call-outline' };
    }
  }
  if (msg.mediaType === 'audio') {
    return { title: `Voice note • ${sender}`, subtitle: getRelativeTime(msg.createdAt), icon: 'mic-outline' };
  }
  if (msg.mediaType === 'image') {
    return { title: `Photo received • ${sender}`, subtitle: getRelativeTime(msg.createdAt), icon: 'image-outline' };
  }
  if (msg.latitude && msg.longitude) {
    return { title: `Location shared • ${sender}`, subtitle: getRelativeTime(msg.createdAt), icon: 'location-outline' };
  }
  return {
    title: msg.content ? `${sender}: ${msg.content}` : `Message from ${sender}`,
    subtitle: getRelativeTime(msg.createdAt),
    icon: 'chatbubble-ellipses-outline',
  };
};

const AnnouncementBannerItem = ({ ann }: { ann: any }) => {
  const imageUrl = useMemo(() => {
    if (!ann.imageUrl) return null;
    return ann.imageUrl.startsWith('/') ? api.defaults.baseURL?.replace('/api', '') + ann.imageUrl : ann.imageUrl;
  }, [ann.imageUrl]);

  const formattedDate = useMemo(() => {
    return new Date(ann.createdAt).toLocaleDateString();
  }, [ann.createdAt]);

  return (
    <ApplePressable
      onPress={() => (ann.actionUrl ? Linking.openURL(ann.actionUrl) : null)}
      activeScale={0.98}
      style={styles.announcementCard}
    >
      <View style={styles.announcementHeader}>
        <View style={styles.announcementBadge}>
          <Ionicons name="megaphone" size={12} color={THEME.gold} />
          <Text style={styles.announcementBadgeText}>ANNOUNCEMENT</Text>
        </View>
        <Text style={styles.announcementTime}>{formattedDate}</Text>
      </View>

      {!!imageUrl && (
        <Image
          source={{ uri: imageUrl }}
          style={styles.announcementImage}
          resizeMode="cover"
        />
      )}

      <Text style={styles.announcementTitle}>{ann.title}</Text>
      <Text style={styles.announcementDescription}>{ann.description}</Text>

      {!!ann.actionUrl && !!ann.actionButtonText && (
        <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.announcementActionButton}>
          <Text style={styles.announcementActionText}>{ann.actionButtonText}</Text>
          <Ionicons name="arrow-forward" size={14} color={THEME.inkOnGold} style={{ marginLeft: 6 }} />
        </LinearGradient>
      )}
    </ApplePressable>
  );
};

export default function DashboardScreen() {
  const { user, tags, messages, refreshUserData, socket } = useAuth();
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [activeCardIndex, setActiveCardIndex] = useState(0);

  const recentMessage = useMemo(() => {
    if (!Array.isArray(messages) || messages.length === 0) return null;
    const sorted = [...messages].sort(
      (a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    return sorted[0];
  }, [messages]);

  const recentActivity = useMemo(() => formatRecentActivity(recentMessage), [recentMessage]);

  const fetchAnnouncements = useCallback(async () => {
    try {
      const res = await api.get('/announcements/active');
      setAnnouncements(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.log('Failed to fetch announcements in dashboard:', err);
    }
  }, []);

  useEffect(() => {
    fetchAnnouncements();
  }, [fetchAnnouncements]);

  useEffect(() => {
    if (!socket) return;
    const handleUpdate = () => {
      fetchAnnouncements();
    };
    socket.on('announcement-published', handleUpdate);
    socket.on('announcement-updated', handleUpdate);
    socket.on('announcement-deleted', handleUpdate);
    return () => {
      socket.off('announcement-published', handleUpdate);
      socket.off('announcement-updated', handleUpdate);
      socket.off('announcement-deleted', handleUpdate);
    };
  }, [socket, fetchAnnouncements]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      refreshUserData(),
      fetchAnnouncements(),
    ]);
    setRefreshing(false);
  }, [refreshUserData, fetchAnnouncements]);

  const cardWidth = tags.length > 1 ? SCREEN_WIDTH - 64 : SCREEN_WIDTH - 44;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <LinearGradient
        colors={['rgba(246, 211, 101, 0.14)', 'rgba(212, 175, 55, 0.03)', 'rgba(11, 11, 14, 0)']}
        locations={[0, 0.32, 0.65]}
        style={styles.ambientGlow}
        pointerEvents="none"
      />
      <LiquidScreen>
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={THEME.gold} />}
          contentContainerStyle={styles.scrollContent}
        >
          {/* Editorial Luxury Header */}
          <View style={styles.header}>
            <Text style={styles.brandWordmark}>GetNotifye</Text>
            <ApplePressable
              onPress={() => DeviceEventEmitter.emit('open-ai-assistant')}
              activeScale={0.94}
              style={styles.askAiPill}
            >
              <Ionicons name="sparkles-outline" size={14} color={THEME.gold} />
              <Text style={styles.askAiText}>Ask AI</Text>
            </ApplePressable>
          </View>

          {/* Active Announcements */}
          {announcements.length > 0 && (
            <View style={styles.announcementContainer}>
              {announcements.map((ann: any) => (
                <AnnouncementBannerItem key={ann.id} ann={ann} />
              ))}
            </View>
          )}

          {/* Hero Swipeable Gold Tag Deck */}
          <LiquidEntrance delay={40} distance={14}>
            {tags.length > 0 ? (
              <View style={{ marginBottom: 28 }}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  decelerationRate="fast"
                  snapToInterval={cardWidth + 14}
                  snapToAlignment="start"
                  scrollEventThrottle={16}
                  onMomentumScrollEnd={(e) => {
                    const x = e.nativeEvent.contentOffset.x;
                    const idx = Math.round(x / (cardWidth + 14));
                    setActiveCardIndex(Math.max(0, Math.min(idx, tags.length - 1)));
                  }}
                  contentContainerStyle={styles.deckContent}
                >
                  {tags.map((tag: any) => (
                    <ApplePressable
                      key={tag.id}
                      onPress={() => router.push('/(app)/tags')}
                      activeScale={0.96}
                      style={{ width: cardWidth }}
                    >
                      <LinearGradient
                        colors={GOLD_GRADIENT}
                        start={{ x: 0.1, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={styles.heroGoldCard}
                      >
                        <View style={styles.heroCardTopRow}>
                          <Text style={styles.heroCardLabel}>QR TAG</Text>
                          <Ionicons name="qr-code-outline" size={24} color={THEME.inkMutedOnGold} />
                        </View>
                        <View style={styles.heroCardBottom}>
                          <Text style={styles.heroCardTitle} numberOfLines={1}>{tag.name}</Text>
                          <View style={styles.heroStatusPill}>
                            <Text style={styles.heroStatusText}>
                              {tag.isActive ? 'Active' : 'Paused'}
                            </Text>
                          </View>
                        </View>
                      </LinearGradient>
                    </ApplePressable>
                  ))}
                </ScrollView>
                {tags.length > 1 && (
                  <View style={styles.paginationDotsRow}>
                    {tags.map((t: any, idx: number) => (
                      <View
                        key={t.id || idx}
                        style={[
                          styles.paginationDot,
                          idx === activeCardIndex && styles.paginationDotActive,
                        ]}
                      />
                    ))}
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.emptyDeckWrap}>
                <ApplePressable
                  onPress={() => router.push('/(app)/tags')}
                  activeScale={0.96}
                  style={styles.emptyHeroCard}
                >
                  <Text style={styles.emptyHeroKicker}>GET STARTED</Text>
                  <Text style={styles.emptyHeroTitle}>Create Your First QR Tag</Text>
                  <Text style={styles.emptyHeroSubtitle}>Protect your vehicle or item while keeping your number private.</Text>
                </ApplePressable>
              </View>
            )}
          </LiquidEntrance>

          {/* 3 Quick Actions (No duplicate Scan) */}
          <LiquidEntrance delay={90} distance={16}>
            <View style={styles.quickActionsRow}>
              <ApplePressable
                style={styles.quickActionItem}
                activeScale={0.91}
                onPress={() => router.push({ pathname: '/(app)/tags', params: { action: 'create' } })}
              >
                <View style={styles.quickActionCircle}>
                  <Ionicons name="add" size={26} color={THEME.gold} />
                </View>
                <Text style={styles.quickActionLabel}>Add Tag</Text>
              </ApplePressable>

              <ApplePressable
                style={styles.quickActionItem}
                activeScale={0.91}
                onPress={() => router.push('/(app)/tags')}
              >
                <View style={styles.quickActionCircle}>
                  <Ionicons name="qr-code-outline" size={24} color={THEME.gold} />
                </View>
                <Text style={styles.quickActionLabel}>QR Tags</Text>
              </ApplePressable>

              <ApplePressable
                style={styles.quickActionItem}
                activeScale={0.91}
                onPress={() => router.push('/(app)/support')}
              >
                <View style={styles.quickActionCircle}>
                  <Ionicons name="help-circle-outline" size={26} color={THEME.gold} />
                </View>
                <Text style={styles.quickActionLabel}>Support</Text>
              </ApplePressable>
            </View>
          </LiquidEntrance>

          {/* Subscription & Recent Activity Cards */}
          <LiquidEntrance delay={140} distance={18}>
            <View style={styles.sectionPad}>
              <ApplePressable
                onPress={() => router.push('/(app)/subscriptions')}
                activeScale={0.97}
                style={styles.rowCard}
              >
                <View style={styles.rowCardLeft}>
                  <View style={styles.rowCardIconBox}>
                    <Ionicons name="card-outline" size={22} color={THEME.gold} />
                  </View>
                  <View>
                    <Text style={styles.rowCardTitle}>Subscription</Text>
                    <Text style={styles.rowCardSub}>
                      {user?.subscription?.planName || (user?.isPremium ? 'Premium Active' : 'Manage plan & QR limits')}
                    </Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color={THEME.textSecondary} />
              </ApplePressable>

              <ApplePressable
                onPress={() => router.push('/(app)/inbox')}
                activeScale={0.97}
                style={styles.rowCard}
              >
                <View style={styles.rowCardLeft}>
                  <View style={styles.rowCardIconBox}>
                    <Ionicons name={recentActivity.icon} size={20} color={THEME.gold} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.activityEyebrow}>RECENT ACTIVITY</Text>
                    <Text style={styles.rowCardTitle} numberOfLines={1}>{recentActivity.title}</Text>
                    <Text style={styles.rowCardSub} numberOfLines={1}>{recentActivity.subtitle}</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color={THEME.textSecondary} />
              </ApplePressable>
            </View>
          </LiquidEntrance>
        </ScrollView>
      </LiquidScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  ambientGlow: { position: 'absolute', top: 0, left: 0, right: 0, height: 320 },
  scrollContent: { paddingBottom: 130 },

  header: {
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 22,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandWordmark: {
    fontFamily: THEME.serifFont,
    fontSize: 30,
    fontWeight: '700',
    color: THEME.textPrimary,
    letterSpacing: -0.5,
  },
  askAiPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 100,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    backgroundColor: THEME.surface,
  },
  askAiText: {
    color: THEME.gold,
    fontSize: 13.5,
    fontWeight: '700',
  },

  deckContent: {
    paddingHorizontal: 22,
    gap: 14,
  },
  paginationDotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
  },
  paginationDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(246, 211, 101, 0.25)',
  },
  paginationDotActive: {
    width: 18,
    backgroundColor: THEME.gold,
  },
  heroGoldCard: {
    borderRadius: 24,
    padding: 24,
    minHeight: 196,
    justifyContent: 'space-between',
    ...GOLD_GLOW_SHADOW,
  },
  heroCardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroCardLabel: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.8,
    color: THEME.inkOnGold,
  },
  heroCardBottom: {
    marginTop: 28,
  },
  heroCardTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 32,
    fontWeight: '700',
    color: THEME.inkOnGold,
    marginBottom: 12,
  },
  heroStatusPill: {
    alignSelf: 'flex-start',
    backgroundColor: THEME.inkOnGold,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 100,
  },
  heroStatusText: {
    color: THEME.gold,
    fontSize: 12.5,
    fontWeight: '700',
  },

  emptyDeckWrap: {
    paddingHorizontal: 22,
    marginBottom: 30,
  },
  emptyHeroCard: {
    backgroundColor: THEME.surface,
    borderRadius: 24,
    padding: 24,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    ...CARD_SHADOW,
  },
  emptyHeroKicker: {
    color: THEME.goldDark,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2,
    marginBottom: 8,
  },
  emptyHeroTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 24,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 6,
  },
  emptyHeroSubtitle: {
    fontSize: 14,
    color: THEME.textSecondary,
    lineHeight: 20,
  },

  quickActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 22,
    marginBottom: 28,
  },
  quickActionItem: {
    alignItems: 'center',
    gap: 10,
  },
  quickActionCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    justifyContent: 'center',
    alignItems: 'center',
    ...CARD_SHADOW,
  },
  quickActionLabel: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },

  sectionPad: {
    paddingHorizontal: 22,
    gap: 14,
  },
  rowCard: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...CARD_SHADOW,
  },
  rowCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    flex: 1,
    paddingRight: 10,
  },
  rowCardIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    justifyContent: 'center',
    alignItems: 'center',
  },
  activityEyebrow: {
    color: THEME.goldDark,
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 2,
  },
  rowCardTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  rowCardSub: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    marginTop: 2,
  },

  announcementContainer: {
    paddingHorizontal: 22,
    marginBottom: 20,
    gap: 12,
  },
  announcementCard: {
    backgroundColor: THEME.surface,
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    ...CARD_SHADOW,
  },
  announcementHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  announcementBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.goldTint,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 100,
    gap: 5,
  },
  announcementBadgeText: {
    color: THEME.gold,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  announcementTime: {
    fontSize: 12,
    color: THEME.textSecondary,
    fontWeight: '500',
  },
  announcementImage: {
    width: '100%',
    height: 160,
    borderRadius: 16,
    marginBottom: 14,
    backgroundColor: THEME.surfaceElevated,
  },
  announcementTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 19,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 6,
  },
  announcementDescription: {
    fontSize: 14,
    color: THEME.textSecondary,
    lineHeight: 21,
    marginBottom: 12,
  },
  announcementActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    marginTop: 4,
  },
  announcementActionText: {
    color: THEME.inkOnGold,
    fontSize: 14,
    fontWeight: '700',
  },
});
