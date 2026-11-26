import React, { useState, useCallback, memo } from 'react';
import {
  View, Text, StyleSheet, FlatList, ScrollView,
  Alert, RefreshControl, Modal, TextInput, ActivityIndicator, Share, Platform
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import { WEB_APP_URL } from '../../constants/config';
import { ApplePressable, LiquidScreen } from '../../components/AppleMotion';
import { useRouter } from 'expo-router';

const SCANNER_BASE = 'https://notifyme-pztc.vercel.app/scan';

interface TagCardItemProps {
  tag: any;
  onSelect: (tag: any) => void;
}

const TagCardItem = memo(({ tag, onSelect }: TagCardItemProps) => {
  const qrValue = React.useMemo(() => `${SCANNER_BASE}/${tag.id}`, [tag.id]);

  return (
    <ApplePressable activeScale={0.97} onPress={() => onSelect(tag)} style={styles.tagCard}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={styles.tagLeft}>
          <View style={styles.qrPreview}>
            <QRCode value={qrValue} size={56} />
          </View>
          <View style={styles.tagInfo}>
            <Text style={styles.tagName}>{tag.name}</Text>
            <View style={[styles.statusBadge, { backgroundColor: tag.isActive ? '#dcfce7' : '#f2f2f7' }]}>
              <View style={[styles.statusDot, { backgroundColor: tag.isActive ? '#34C759' : '#8e8e93' }]} />
              <Text style={[styles.statusText, { color: tag.isActive ? '#15803d' : '#64748b' }]}>
                {tag.status === 'deleted' ? 'Deleted' : (tag.isActive ? 'Active' : 'Paused')}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {!tag.isActive && !!tag.adminReason && (
        <View style={{ backgroundColor: '#fef2f2', padding: 12, borderRadius: 12, marginTop: 12, borderColor: '#fecaca', borderWidth: 1 }}>
          <Text style={{ color: '#991b1b', fontWeight: 'bold', fontSize: 14, marginBottom: 4 }}>Notice from Admin:</Text>
          <Text style={{ color: '#7f1d1d', fontSize: 14, lineHeight: 20 }}>{tag.adminReason}</Text>
        </View>
      )}
    </ApplePressable>
  );
});

export default function TagsScreen() {
  const { user, tags, fetchTagsAndMessages } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [creating, setCreating] = useState(false);
  const [selectedTag, setSelectedTag] = useState<any>(null);

  const router = useRouter();
  const maxAllowed = user?.subscription?.maxQrCodes ?? (user?.isPremium ? 999 : 1);
  const isLimitReached = tags.length >= maxAllowed;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (user) await fetchTagsAndMessages(user.id);
    setRefreshing(false);
  }, [user]);

  const renderTagItem = useCallback(({ item }: { item: any }) => (
    <TagCardItem tag={item} onSelect={setSelectedTag} />
  ), []);

  const handleOpenCreate = () => {
    if (isLimitReached) {
      Alert.alert(
        'QR Tag Limit Reached',
        `Your current plan allows ${maxAllowed} QR tag (${tags.length}/${maxAllowed} created). Upgrade to Pro to generate additional QR tags.`,
        [
          { text: 'Maybe Later', style: 'cancel' },
          { text: 'Upgrade to Pro', onPress: () => router.push('/(app)/subscriptions') }
        ]
      );
      return;
    }
    setShowCreate(true);
  };

  const handleCreate = async () => {
    if (!newTagName.trim()) return Alert.alert('Required', 'Enter a tag name');
    setCreating(true);
    try {
      await api.post('/tags/create', { ownerId: user?.id, name: newTagName });
      setNewTagName('');
      setShowCreate(false);
      if (user) await fetchTagsAndMessages(user.id);
    } catch (err: any) {
      const serverMsg = err.response?.data?.message || err.response?.data?.error;
      if (err.response?.status === 403 || serverMsg?.includes('Limit reached') || serverMsg?.includes('allows')) {
        setShowCreate(false);
        Alert.alert(
          'QR Tag Limit Reached',
          'Your current plan allows 1 QR code. Upgrade to Pro to generate additional QR codes.',
          [
            { text: 'Maybe Later', style: 'cancel' },
            { text: 'Upgrade to Pro', onPress: () => router.push('/(app)/subscriptions') }
          ]
        );
      } else {
        Alert.alert('Unable to Create Tag', serverMsg || 'Failed to create tag. Please try again.');
      }
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (tag: any) => {
    try {
      await api.put(`/tags/${tag.id}`, {
        isActive: !tag.isActive,
        status: tag.isActive ? 'paused' : 'active'
      });
      if (user) await fetchTagsAndMessages(user.id);
    } catch (err: any) {
      const serverMsg = err.response?.data?.error || err.response?.data?.message;
      Alert.alert('Error', serverMsg || 'Failed to update tag');
    }
  };

  const handleDelete = (tag: any) => {
    Alert.alert('Delete Tag', `Delete "${tag.name}"? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            await api.delete(`/tags/${tag.id}`);
            if (user) await fetchTagsAndMessages(user.id);
          } catch {
            Alert.alert('Error', 'Failed to delete tag');
          }
        }
      }
    ]);
  };

  const handleShare = async (tag: any) => {
    const url = `${SCANNER_BASE}/${tag.id}`;
    await Share.share({ message: `Scan my GetNotifye QR: ${url}`, url });
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <LiquidScreen>
        <View style={styles.header}>
        <View>
          <Text style={styles.title}>My QR Tags</Text>
          {isLimitReached && (
            <Text style={styles.limitSubtitle}>Plan limit reached ({tags.length}/{maxAllowed})</Text>
          )}
        </View>
        <ApplePressable 
          style={[styles.addBtn, isLimitReached && styles.addBtnDisabled]} 
          activeScale={isLimitReached ? 1 : 0.9} 
          onPress={handleOpenCreate}
        >
          <Ionicons 
            name={isLimitReached ? "lock-closed-outline" : "add"} 
            size={isLimitReached ? 20 : 24} 
            color={isLimitReached ? "#64748b" : "#007AFF"} 
          />
        </ApplePressable>
      </View>

      {tags.length === 0 ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}
          contentContainerStyle={{ padding: 20, paddingTop: 8, paddingBottom: 130 }}
        >
          <View style={styles.emptyBox}>
            <Text style={styles.emptyEmoji}>🏷️</Text>
            <Text style={styles.emptyTitle}>No QR Tags Yet</Text>
            <Text style={styles.emptySubtitle}>Create your first QR tag and place it on anything you want to protect.</Text>
            <ApplePressable style={styles.createBtn} onPress={handleOpenCreate}>
              <Text style={styles.createBtnText}>+ Create QR Tag</Text>
            </ApplePressable>
          </View>
        </ScrollView>
      ) : (
        <FlatList
          data={tags}
          keyExtractor={(item) => item.id}
          renderItem={renderTagItem}
          contentContainerStyle={{ padding: 20, paddingTop: 8, paddingBottom: 130 }}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#6366f1" />}
          initialNumToRender={5}
          maxToRenderPerBatch={5}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
        />
      )}

      <Modal visible={!!selectedTag} transparent animationType="fade" onRequestClose={() => setSelectedTag(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={{ width: 44, height: 5, backgroundColor: '#cbd5e1', borderRadius: 3, marginBottom: 20 }} />
            
            <Text style={styles.modalTitle}>{selectedTag?.name}</Text>
            
            <View style={styles.qrContainer}>
              {selectedTag && (
                <QRCode value={`${SCANNER_BASE}/${selectedTag.id}`} size={220} />
              )}
            </View>

            {selectedTag && !selectedTag.isActive && !!selectedTag.adminReason && (
              <View style={{ backgroundColor: '#fef2f2', padding: 12, borderRadius: 12, width: '100%', marginBottom: 20, borderColor: '#fecaca', borderWidth: 1 }}>
                <Text style={{ color: '#991b1b', fontWeight: 'bold', fontSize: 14, marginBottom: 4 }}>Notice from Admin:</Text>
                <Text style={{ color: '#7f1d1d', fontSize: 14, lineHeight: 20 }}>{selectedTag.adminReason}</Text>
              </View>
            )}

            <Text style={styles.qrHint}>Show or print this QR code. When scanned, people can message or call you safely.</Text>

            <View style={{ flexDirection: 'row', gap: 12, width: '100%', marginBottom: 16 }}>
              {selectedTag?.status !== 'deleted' && (
                <ApplePressable 
                  style={[styles.actionModalBtn, { flex: 1, backgroundColor: '#f1f5f9' }]} 
                  onPress={async () => {
                    await handleToggle(selectedTag);
                    setSelectedTag(null);
                  }}
                >
                  <Ionicons name={selectedTag?.isActive ? 'pause-outline' : 'play-outline'} size={22} color="#0f172a" />
                  <Text style={{ color: '#0f172a', fontWeight: '700', marginLeft: 8, fontSize: 16 }}>
                    {selectedTag?.isActive ? 'Pause' : 'Resume'}
                  </Text>
                </ApplePressable>
              )}
              
              <ApplePressable 
                style={[styles.actionModalBtn, { flex: 1, backgroundColor: '#fef2f2' }]} 
                onPress={() => {
                  handleDelete(selectedTag);
                  setSelectedTag(null);
                }}
              >
                <Ionicons name="trash-outline" size={22} color="#ef4444" />
                <Text style={{ color: '#ef4444', fontWeight: '700', marginLeft: 8, fontSize: 16 }}>Delete</Text>
              </ApplePressable>
            </View>

            <ApplePressable style={styles.closeBtn} activeScale={0.97} onPress={() => setSelectedTag(null)}>
              <Text style={styles.closeBtnText}>Close</Text>
            </ApplePressable>
          </View>
        </View>
      </Modal>

      <Modal visible={showCreate} transparent animationType="fade" onRequestClose={() => setShowCreate(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Create New Tag</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="e.g. My Car, Home, Bike"
              placeholderTextColor="#8e8e93"
              value={newTagName}
              onChangeText={setNewTagName}
              autoFocus
            />
            <ApplePressable style={styles.shareFullBtn} onPress={handleCreate} disabled={creating}>
              {creating ? <ActivityIndicator color="white" /> : <Text style={styles.shareFullBtnText}>Create Tag</Text>}
            </ApplePressable>
            <ApplePressable style={styles.closeBtn} activeScale={0.97} onPress={() => setShowCreate(false)}>
              <Text style={styles.closeBtnText}>Cancel</Text>
            </ApplePressable>
          </View>
        </View>
      </Modal>
      </LiquidScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f2f2f7' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16 },
  title: { fontSize: 32, fontWeight: '800', color: '#0f172a', letterSpacing: -1 },
  limitSubtitle: { fontSize: 13, fontWeight: '600', color: '#64748b', marginTop: 2 },
  addBtn: {
    backgroundColor: '#e5e5ea',
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
  },
  addBtnDisabled: {
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  
  emptyBox: { alignItems: 'center', paddingTop: 60, paddingBottom: 40 },
  emptyEmoji: { fontSize: 56, marginBottom: 16 },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: '#0f172a', marginBottom: 8 },
  emptySubtitle: { fontSize: 15, color: '#64748b', textAlign: 'center', lineHeight: 20, marginBottom: 24, paddingHorizontal: 20 },
  createBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 18,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    paddingHorizontal: 28,
    paddingVertical: 14,
    shadowColor: '#007AFF',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
  },
  createBtnText: { color: 'white', fontWeight: '700', fontSize: 16 },
  
  tagCard: {
    backgroundColor: '#ffffff',
    borderRadius: 24,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    padding: 18,
    marginBottom: 16,
    justifyContent: 'center',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.04,
    shadowRadius: 18,
    elevation: 3,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.04)',
  },
  tagLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  qrPreview: {
    marginRight: 14,
    padding: 6,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.04)',
  },
  tagInfo: { flex: 1 },
  tagName: { fontSize: 18, fontWeight: '700', color: '#0f172a', letterSpacing: -0.4 },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    alignSelf: 'flex-start',
    marginTop: 8,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontSize: 12, fontWeight: '600' },
  
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)', justifyContent: 'flex-end' },
  modalCard: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 36,
    borderTopRightRadius: 36,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    padding: 28,
    alignItems: 'center',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: -10 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
  },
  modalTitle: { fontSize: 24, fontWeight: '800', color: '#0f172a', marginBottom: 6, letterSpacing: -0.5 },
  qrContainer: {
    padding: 20,
    backgroundColor: '#ffffff',
    borderRadius: 28,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.06,
    shadowRadius: 20,
    elevation: 4,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.05)',
  },
  qrHint: { fontSize: 15, color: '#64748b', textAlign: 'center', marginBottom: 20, lineHeight: 22 },
  shareFullBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 18,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    paddingVertical: 16,
    paddingHorizontal: 32,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    width: '100%',
    justifyContent: 'center',
    marginBottom: 12,
    shadowColor: '#007AFF',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
  },
  shareFullBtnText: { color: 'white', fontWeight: '700', fontSize: 16 },
  actionModalBtn: {
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: { paddingVertical: 14, width: '100%', alignItems: 'center' },
  closeBtnText: { color: '#007AFF', fontSize: 16, fontWeight: '600' },
  modalInput: {
    width: '100%',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    padding: 16,
    fontSize: 16,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
    marginBottom: 20,
  },
});

