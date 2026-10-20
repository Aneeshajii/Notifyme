import React, { useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet,
  RefreshControl, Image, Platform
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { useRouter } from 'expo-router';
import { ApplePressable, AppleCard } from '../../components/AppleMotion';

export default function DashboardScreen() {
  const { user, tags, refreshUserData } = useAuth();
  const router = useRouter();
  const [refreshing, setRefreshing] = React.useState(false);

  const activeTags = React.useMemo(() => tags.filter((t: any) => t.isActive).length, [tags]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refreshUserData();
    setRefreshing(false);
  }, []);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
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
          <ApplePressable onPress={() => router.push('/(app)/profile')} activeScale={0.92} style={styles.avatarWrapper}>
            <Image 
              source={{ uri: user?.profilePicUrl || 'https://ui-avatars.com/api/?name=' + (user?.name || 'Guest') + '&background=random' }} 
              style={styles.avatar} 
            />
          </ApplePressable>
        </View>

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
});
