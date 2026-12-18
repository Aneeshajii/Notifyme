import React, { useCallback, useState, useEffect, useMemo } from 'react';
import {
  View, Text, ScrollView, StyleSheet,
  RefreshControl, Image, Platform, Linking, DeviceEventEmitter, Dimensions
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '../../../context/AuthContext';
import { useRouter } from 'expo-router';
import { ApplePressable, LiquidScreen, LiquidEntrance } from '../../../components/AppleMotion';
import api from '../../../services/api';
import { THEME, GOLD_GRADIENT, CARD_SHADOW, GOLD_GLOW_SHADOW } from '../../../constants/theme';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

const formatActivityTimestamp = (dateStr?: string) => {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86400000);

  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (dayDiff === 0) return `Today, ${timeStr}`;
  if (dayDiff === 1) return `Yesterday, ${timeStr}`;
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
};

const formatRecentActivity = (
  msg: any,
  tagsById: Map<string, string>
): { title: string; subtitle: string; icon: keyof typeof Ionicons.glyphMap } => {
  if (!msg) {
    return {
      title: 'No recent activity yet',
      subtitle: 'Latest calls & scanner messages will appear here',
      icon: 'pulse-outline',
    };
  }
  const tagLabel = (msg.tagId && tagsById.get(msg.tagId)) || msg.tagName || msg.senderInfo || 'QR Tag';
  const timeLabel = formatActivityTimestamp(msg.createdAt);

  if (msg.mediaType === 'call_event') {
    try {
      const parsed = JSON.parse(msg.content);
      const isMissed = parsed.type === 'missed' || parsed.type === 'rejected';
      return {
        title: isMissed ? `Missed call · ${tagLabel}` : `Voice call · ${tagLabel}`,
        subtitle: timeLabel,
        icon: 'call-outline',
      };
    } catch {
      return { title: `Voice call · ${tagLabel}`, subtitle: timeLabel, icon: 'call-outline' };
    }
  }
  if (msg.mediaType === 'audio') {
    return { title: `Voice note · ${tagLabel}`, subtitle: timeLabel, icon: 'mic-outline' };
  }
  if (msg.mediaType === 'image') {
    return { title: `Photo shared · ${tagLabel}`, subtitle: timeLabel, icon: 'image-outline' };
  }
  if (msg.latitude && msg.longitude) {
    return { title: `Location shared · ${tagLabel}`, subtitle: timeLabel, icon: 'location-outline' };
  }
  return {
    title: `New message · ${tagLabel}`,
    subtitle: timeLabel,
    icon: 'chatbubble-outline',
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
  const insets = useSafeAreaInsets();
  const { user, tags, messages, refreshUserData, socket } = useAuth();
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [activeCardIndex, setActiveCardIndex] = useState(0);

  const tagsById = useMemo(() => {
    const map = new Map<string, string>();
    if (Array.isArray(tags)) {
      tags.forEach((t: any) => {
        if (t?.id && t?.name) map.set(t.id, t.name);
      });
    }
    return map;
  }, [tags]);

  const recentActivities = useMemo(() => {
    if (!Array.isArray(messages) || messages.length === 0) {
      return [formatRecentActivity(null, tagsById)];
    }
    const sorted = [...messages].sort(
      (a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    return sorted.slice(0, 3).map((m: any) => formatRecentActivity(m, tagsById));
  }, [messages, tagsById]);

  const fetchAnnouncements = useCallback(async () => {
    try {
      const res = await api.get('/announcements/active');
      setAnnouncements(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.log('Failed to fetch announcements in dashboard:', err);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api.get('/announcements/active')
      .then((res) => {
        if (active) setAnnouncements(Array.isArray(res.data) ? res.data : []);
      })
      .catch((err) => {
        console.log('Failed to fetch announcements in dashboard:', err);
      });
    return () => { active = false; };
  }, []);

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
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 112 + insets.bottom }]}
        >
          {/* Editorial Luxury Header */}
          <View style={styles.header}>
            <Text style={styles.brandWordmark}>GetNotifye</Text>
            <ApplePressable
              onPress={() => DeviceEventEmitter.emit('open-ai-assistant')}
              activeScale={0.94}
              style={styles.askAiPill}
            >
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
                      onPress={() => router.push('/(app)/(tabs)/tags')}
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
                  onPress={() => router.push('/(app)/(tabs)/tags')}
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

          {/* 2x2 Bento Quick Actions */}
          <LiquidEntrance delay={90} distance={16}>
            <View style={styles.quickGrid}>
              <View style={styles.quickGridRow}>
                <ApplePressable
                  style={styles.quickTile}
                  activeScale={0.95}
                  onPress={() => router.push({ pathname: '/(app)/(tabs)/tags', params: { action: 'create' } })}
                >
                  <Ionicons name="add" size={24} color={THEME.gold} />
                  <Text style={styles.quickTileLabel}>Add Tag</Text>
                </ApplePressable>

                <ApplePressable
                  style={styles.quickTile}
                  activeScale={0.95}
                  onPress={() => router.push('/(app)/(tabs)/inbox')}
                >
                  <Ionicons name="chatbubble-outline" size={21} color={THEME.gold} />
                  <Text style={styles.quickTileLabel}>Messages</Text>
                </ApplePressable>
              </View>

              <View style={styles.quickGridRow}>
                <ApplePressable
                  style={styles.quickTile}
                  activeScale={0.95}
                  onPress={() => router.push('/(app)/(tabs)/profile')}
                >
                  <Ionicons name="person-outline" size={21} color={THEME.gold} />
                  <Text style={styles.quickTileLabel}>Profile</Text>
                </ApplePressable>

                <ApplePressable
                  style={styles.quickTile}
                  activeScale={0.95}
                  onPress={() => router.push('/(app)/support')}
                >
                  <Ionicons name="help-circle-outline" size={22} color={THEME.gold} />
                  <Text style={styles.quickTileLabel}>Support</Text>
                </ApplePressable>
              </View>
            </View>
          </LiquidEntrance>

          {/* Subscription Row + Recent Feed */}
          <LiquidEntrance delay={140} distance={18}>
            <View style={styles.sectionPad}>
              <ApplePressable
                onPress={() => router.push('/(app)/subscriptions')}
                activeScale={0.97}
                style={styles.subscriptionCard}
              >
                <View style={styles.rowCardLeft}>
                  <Ionicons name="card-outline" size={22} color={THEME.gold} />
                  <Text style={styles.subscriptionCardTitle}>Subscription</Text>
                </View>
                <Ionicons name="chevron-forward" size={19} color={THEME.textSecondary} />
              </ApplePressable>

              <View style={styles.recentHeaderRow}>
                <Text style={styles.recentSectionTitle}>Recent</Text>
                <ApplePressable onPress={() => router.push('/(app)/(tabs)/inbox')} activeScale={0.95}>
                  <Text style={styles.viewAllLink}>View all</Text>
                </ApplePressable>
              </View>

              <View style={styles.recentList}>
                {recentActivities.map((item, idx) => (
                  <ApplePressable
                    key={`${item.title}-${idx}`}
                    onPress={() => router.push('/(app)/(tabs)/inbox')}
                    activeScale={0.97}
                    style={styles.recentItemCard}
                  >
                    <View style={styles.recentIconCircle}>
                      <Ionicons name={item.icon} size={18} color={THEME.gold} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowCardTitle} numberOfLines={1}>{item.title}</Text>
                      <Text style={styles.rowCardSub} numberOfLines={1}>{item.subtitle}</Text>
                    </View>
                  </ApplePressable>
                ))}
              </View>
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

  quickGrid: {
    paddingHorizontal: 22,
    gap: 12,
    marginTop: 22,
    marginBottom: 14,
  },
  quickGridRow: {
    flexDirection: 'row',
    gap: 12,
  },
  quickTile: {
    flex: 1,
    backgroundColor: THEME.surface,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    justifyContent: 'space-between',
    gap: 12,
    ...CARD_SHADOW,
  },
  quickTileLabel: {
    color: THEME.textPrimary,
    fontSize: 15.5,
    fontWeight: '700',
  },

  sectionPad: {
    paddingHorizontal: 22,
    gap: 14,
  },
  subscriptionCard: {
    backgroundColor: THEME.surface,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    ...CARD_SHADOW,
  },
  subscriptionCardTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  recentHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 2,
  },
  recentSectionTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 22,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  viewAllLink: {
    color: THEME.gold,
    fontSize: 13.5,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  recentList: {
    gap: 10,
  },
  recentItemCard: {
    backgroundColor: THEME.surface,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    ...CARD_SHADOW,
  },
  recentIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: THEME.goldTint,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    paddingRight: 10,
  },
  rowCardTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  rowCardSub: {
    color: THEME.textSecondary,
    fontSize: 13,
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
