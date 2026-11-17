import React, { useCallback, useState, useEffect, useMemo, memo } from 'react';
import {
  View, Text, ScrollView, StyleSheet,
  RefreshControl, Image, Platform, Linking, DeviceEventEmitter
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from 'expo-router';
import { ApplePressable, LiquidScreen } from '../../components/AppleMotion';
import api from '../../services/api';

const AnnouncementBannerItem = memo(({ ann }: { ann: any }) => {
  const imageUrl = useMemo(() => {
    if (!ann.imageUrl) return null;
    return ann.imageUrl.startsWith('/') ? api.defaults.baseURL?.replace('/api', '') + ann.imageUrl : ann.imageUrl;
  }, [ann.imageUrl]);

  const formattedDate = useMemo(() => {
    return new Date(ann.createdAt).toLocaleDateString();
  }, [ann.createdAt]);

  return (
    <ApplePressable
      onPress={() => ann.actionUrl ? Linking.openURL(ann.actionUrl) : null}
      activeScale={0.98}
      style={styles.announcementCard}
    >
      <View style={styles.announcementHeader}>
        <View style={styles.announcementBadge}>
          <Ionicons name="megaphone" size={13} color="#4f46e5" />
          <Text style={styles.announcementBadgeText}>ANNOUNCEMENT</Text>
        </View>
        <Text style={styles.announcementTime}>
          {formattedDate}
        </Text>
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
        <View style={styles.announcementActionButton}>
          <Text style={styles.announcementActionText}>{ann.actionButtonText}</Text>
          <Ionicons name="arrow-forward" size={14} color="#ffffff" style={{ marginLeft: 6 }} />
        </View>
      )}
    </ApplePressable>
  );
});

export default function DashboardScreen() {
  const { user, tags, refreshUserData, socket } = useAuth();
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [announcements, setAnnouncements] = useState<any[]>([]);

  const activeTags = React.useMemo(() => tags.filter((t: any) => t.isActive).length, [tags]);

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
      fetchAnnouncements()
    ]);
    setRefreshing(false);
  }, [refreshUserData, fetchAnnouncements]);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <LiquidScreen>
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}
          contentContainerStyle={{ paddingBottom: 130 }} // Extra padding for the floating tab bar scanner
        >

          <View style={styles.header}>
            <View>
              <Text style={styles.greeting}>{user?.name || 'Guest'},</Text>
              <Text style={styles.subGreeting}>GetNotifye Welcomes you</Text>
            </View>
            <View style={styles.headerRightGroup}>
              <ApplePressable
                onPress={() => DeviceEventEmitter.emit('open-ai-assistant')}
                activeScale={0.92}
                style={styles.aiHeaderPill}
              >
                <LinearGradient
                  colors={['#6366f1', '#8b5cf6', '#d946ef']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.aiHeaderGradient}
                >
                  <Ionicons name="sparkles" size={13} color="white" />
                  <Text style={styles.aiHeaderText}>Ask AI</Text>
                </LinearGradient>
              </ApplePressable>

              <ApplePressable onPress={() => router.push('/(app)/profile')} activeScale={0.92} style={styles.avatarWrapper}>
                <Image 
                  source={{ uri: user?.profilePicUrl || 'https://ui-avatars.com/api/?name=' + (user?.name || 'Guest') + '&background=random' }} 
                  style={styles.avatar} 
                />
              </ApplePressable>
            </View>
          </View>

        {/* Active Announcements Display */}
        {announcements.length > 0 && (
          <View style={styles.announcementContainer}>
            {announcements.map((ann: any) => (
              <AnnouncementBannerItem key={ann.id} ann={ann} />
            ))}
          </View>
        )}

        <View style={styles.centerContainer}>
          <ApplePressable onPress={() => router.push('/(app)/tags')} activeScale={0.97} style={styles.bigTagCard}>
            <View style={styles.qrIconWrapper}>
              <Ionicons name="qr-code-outline" size={42} color="#0f172a" />
            </View>
            <Text style={styles.bigTagText}>{activeTags} {activeTags === 1 ? 'Tag' : 'Tags'}</Text>
          </ApplePressable>
        </View>

        <View style={styles.gridContainer}>
          <View style={styles.gridRow}>
            <ApplePressable style={styles.gridCard} onPress={() => router.push('/(app)/tags')}>
              <Ionicons name="add-outline" size={32} color="#0f172a" style={styles.gridIcon} />
              <Text style={styles.gridText}>Add Tag</Text>
            </ApplePressable>
            
            <ApplePressable style={styles.gridCard} onPress={() => router.push('/(app)/inbox')}>
              <Ionicons name="chatbubble-outline" size={32} color="#0f172a" style={styles.gridIcon} />
              <Text style={styles.gridText}>Messages</Text>
            </ApplePressable>
          </View>

          <View style={styles.gridRow}>
            <ApplePressable style={styles.gridCard} onPress={() => router.push('/(app)/profile')}>
              <Ionicons name="person-outline" size={32} color="#0f172a" style={styles.gridIcon} />
              <Text style={styles.gridText}>Profile</Text>
            </ApplePressable>
            
            <ApplePressable style={styles.gridCard} onPress={() => router.push('/(app)/subscriptions')}>
              <Ionicons name="card-outline" size={32} color="#0f172a" style={styles.gridIcon} />
              <Text style={styles.gridText}>Subscription</Text>
            </ApplePressable>
          </View>
        </View>

      </ScrollView>
      </LiquidScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f2f2f7' }, // Apple standard light gray canvas
  header: { 
    padding: 24, 
    paddingBottom: 28,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  aiHeaderPill: {
    borderRadius: 100,
    overflow: 'hidden',
    shadowColor: '#8b5cf6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 3,
  },
  aiHeaderGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 5,
  },
  aiHeaderText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  greeting: { fontSize: 28, fontWeight: '800', color: '#0f172a', letterSpacing: -1, marginBottom: 4 },
  subGreeting: { fontSize: 18, color: '#64748b', fontWeight: '500', letterSpacing: -0.4 },
  avatarWrapper: {
    borderRadius: 24,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#e2e8f0',
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
  
  centerContainer: { alignItems: 'center', marginBottom: 36 },
  bigTagCard: {
    backgroundColor: '#ffffff',
    width: 168,
    height: 168,
    borderRadius: 36,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.05,
    shadowRadius: 24,
    elevation: 4,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.04)',
  },
  qrIconWrapper: {
    backgroundColor: '#f2f2f7',
    padding: 14,
    borderRadius: 20,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    marginBottom: 14,
  },
  bigTagText: { fontSize: 22, fontWeight: '700', color: '#0f172a', letterSpacing: -0.5 },

  gridContainer: { paddingHorizontal: 24, gap: 16 },
  gridRow: { flexDirection: 'row', gap: 16 },
  gridCard: {
    flex: 1,
    backgroundColor: '#ffffff',
    height: 132,
    borderRadius: 24,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.04,
    shadowRadius: 18,
    elevation: 3,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.04)',
  },
  gridIcon: { marginBottom: 10 },
  gridText: { fontSize: 16, fontWeight: '600', color: '#0f172a', letterSpacing: -0.3 },

  announcementContainer: {
    paddingHorizontal: 24,
    marginBottom: 24,
    gap: 12,
  },
  announcementCard: {
    backgroundColor: '#ffffff',
    borderRadius: 24,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    padding: 20,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.05,
    shadowRadius: 20,
    elevation: 3,
    borderWidth: 1,
    borderColor: 'rgba(79, 70, 229, 0.12)',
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
    backgroundColor: '#eef2ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 100,
    gap: 5,
  },
  announcementBadgeText: {
    color: '#4f46e5',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  announcementTime: {
    fontSize: 12,
    color: '#94a3b8',
    fontWeight: '500',
  },
  announcementImage: {
    width: '100%',
    height: 160,
    borderRadius: 16,
    marginBottom: 14,
    backgroundColor: '#f1f5f9',
  },
  announcementTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0f172a',
    letterSpacing: -0.4,
    marginBottom: 6,
  },
  announcementDescription: {
    fontSize: 14,
    color: '#475569',
    lineHeight: 21,
    marginBottom: 12,
  },
  announcementActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#4f46e5',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
    marginTop: 4,
  },
  announcementActionText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
