import React, { useState, useCallback, useEffect, memo } from 'react';
import {
  View, Text, StyleSheet, FlatList, ScrollView,
  Alert, RefreshControl, Modal, TextInput, ActivityIndicator, Share, Platform
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import QRCode from 'react-native-qrcode-svg';
import { useAuth } from '../../../context/AuthContext';
import api from '../../../services/api';
import { ApplePressable, LiquidScreen, LiquidBottomSheet, LiquidListItem } from '../../../components/AppleMotion';
import * as Haptics from 'expo-haptics';
import QRDownloadSheet from '../../../components/QRDownloadSheet';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { THEME, GOLD_GRADIENT, CARD_SHADOW, GOLD_GLOW_SHADOW } from '../../../constants/theme';

const SCANNER_BASE = 'https://notifyme-pztc.vercel.app/scan';

interface TagCardItemProps {
  tag: any;
  index: number;
  onSelect: (tag: any) => void;
}

const TagCardItem = memo(({ tag, index, onSelect }: TagCardItemProps) => {
  const statusLabel = tag.status === 'deleted' ? 'Deleted' : (tag.isActive ? 'Active' : 'Paused');

  return (
    <LiquidListItem index={index}>
    <ApplePressable activeScale={0.97} onPress={() => onSelect(tag)} style={styles.cardWrap}>
      <View style={styles.tagCardDark}>
        <View style={styles.cardMainRow}>
          <View style={styles.qrThumbWrap}>
            <QRCode
              value={`${SCANNER_BASE}/${tag.id}`}
              size={76}
              color="#0B0B0E"
              backgroundColor="#FFFFFF"
            />
          </View>

          <View style={styles.tagInfoCol}>
            <Text style={[styles.tagName, { color: THEME.textPrimary }]} numberOfLines={1}>
              {tag.name}
            </Text>

            <View
              style={[
                styles.statusBadge,
                tag.isActive
                  ? {
                      backgroundColor: THEME.goldTintStrong,
                      borderWidth: 1,
                      borderColor: THEME.goldBorder,
                    }
                  : {
                      backgroundColor: THEME.surfaceElevated,
                      borderWidth: 1,
                      borderColor: THEME.borderSubtle,
                    },
              ]}
            >
              <Text
                style={[
                  styles.statusText,
                  { color: tag.isActive ? THEME.gold : THEME.textSecondary },
                ]}
              >
                {statusLabel}
              </Text>
            </View>
          </View>

          <Text style={styles.clickToViewText}>{'click to\nview'}</Text>
        </View>

        {!tag.isActive && !!tag.adminReason && (
          <View style={styles.adminReasonBox}>
            <Text style={styles.adminReasonTitle}>Notice from Admin</Text>
            <Text style={styles.adminReasonText}>{tag.adminReason}</Text>
          </View>
        )}
      </View>
    </ApplePressable>
    </LiquidListItem>
  );
});

export default function TagsScreen() {
  const insets = useSafeAreaInsets();
  const tabBarClearance = 58 + Math.max(insets.bottom, Platform.OS === 'android' ? 12 : 8);
  const ctaBottomOffset = tabBarClearance + 24;
  const { user, tags, fetchTagsAndMessages } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [creating, setCreating] = useState(false);
  const [selectedTag, setSelectedTag] = useState<any>(null);
  const [downloadTag, setDownloadTag] = useState<any>(null);

  const router = useRouter();
  const params = useLocalSearchParams<{ action?: string }>();
  const maxAllowed = user?.subscription?.maxQrCodes ?? (user?.isPremium ? 999 : 1);
  const isLimitReached = tags.length >= maxAllowed;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (user) await fetchTagsAndMessages(user.id);
    setRefreshing(false);
  }, [user]);

  const renderTagItem = useCallback(({ item, index }: { item: any; index: number }) => (
    <TagCardItem tag={item} index={index} onSelect={setSelectedTag} />
  ), []);

  const handleOpenCreate = useCallback(() => {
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
  }, [isLimitReached, maxAllowed, tags.length, router]);

  useEffect(() => {
    if (params?.action === 'create') {
      router.setParams({ action: undefined as any });
      handleOpenCreate();
    }
  }, [params?.action, handleOpenCreate, router]);

  const handleCreate = async () => {
    if (!newTagName.trim()) return Alert.alert('Required', 'Enter a tag name');
    setCreating(true);
    try {
      await api.post('/tags/create', { ownerId: user?.id, name: newTagName });
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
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
      <LinearGradient
        colors={['rgba(246, 211, 101, 0.12)', 'rgba(11, 11, 14, 0)']}
        style={styles.ambientGlow}
        pointerEvents="none"
      />
      <LiquidScreen>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>My QR Tags</Text>
            {isLimitReached && (
              <Text style={styles.limitSubtitle}>Plan limit reached ({tags.length}/{maxAllowed})</Text>
            )}
          </View>
        </View>

        {tags.length === 0 ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={THEME.gold} />}
            contentContainerStyle={{ padding: 22, paddingTop: 12, paddingBottom: ctaBottomOffset + 88 }}
          >
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconCircle}>
                <Ionicons name="qr-code-outline" size={34} color={THEME.gold} />
              </View>
              <Text style={styles.emptyTitle}>No QR Tags Yet</Text>
              <Text style={styles.emptySubtitle}>Create your first QR tag and place it on anything you want to protect.</Text>
            </View>
          </ScrollView>
        ) : (
          <FlatList
            data={tags}
            keyExtractor={(item) => item.id}
            renderItem={renderTagItem}
            contentContainerStyle={{ padding: 22, paddingTop: 8, paddingBottom: ctaBottomOffset + 96 }}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={THEME.gold} />}
            initialNumToRender={5}
            maxToRenderPerBatch={5}
            windowSize={5}
            removeClippedSubviews={Platform.OS === 'android'}
          />
        )}

        {/* Primary Bottom Create CTA */}
        <View style={[styles.bottomCtaDock, { bottom: ctaBottomOffset }]}>
          <ApplePressable onPress={handleOpenCreate} activeScale={0.97} style={styles.bottomCtaWrap}>
            <LinearGradient
              colors={isLimitReached ? ['#26262E', '#1D1D24'] : GOLD_GRADIENT}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.bottomCtaBtn}
            >
              {isLimitReached && <Ionicons name="lock-closed-outline" size={16} color={THEME.gold} style={{ marginRight: 8 }} />}
              <Text style={[styles.bottomCtaText, isLimitReached && { color: THEME.gold }]}>
                {isLimitReached ? 'Upgrade to Create More Tags' : 'Create New Tag'}
              </Text>
            </LinearGradient>
          </ApplePressable>
        </View>

        {/* QR Detail & Actions Modal */}
        <LiquidBottomSheet visible={!!selectedTag} onClose={() => setSelectedTag(null)}>
          <View style={styles.modalCard}>
            <View style={styles.modalGrabber} />

            <Text style={styles.modalTitle}>{selectedTag?.name}</Text>

            <View style={styles.qrContainer}>
              {selectedTag && (
                <QRCode value={`${SCANNER_BASE}/${selectedTag.id}`} size={210} color="#0B0B0E" backgroundColor="#FFFFFF" />
              )}
            </View>

            {selectedTag && !selectedTag.isActive && !!selectedTag.adminReason && (
              <View style={styles.adminReasonModalBox}>
                <Text style={styles.adminReasonModalTitle}>Notice from Admin</Text>
                <Text style={styles.adminReasonModalText}>{selectedTag.adminReason}</Text>
              </View>
            )}

            <Text style={styles.qrHint}>Show or print this QR code. When scanned, people can message or call you safely.</Text>

            <View style={styles.modalPrimaryRow}>
              <ApplePressable
                style={styles.primaryHalfWrap}
                onPress={() => {
                  if (selectedTag) handleShare(selectedTag);
                }}
              >
                <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.primaryHalfBtn}>
                  <Ionicons name="share-outline" size={19} color={THEME.inkOnGold} />
                  <Text style={styles.shareFullBtnText}>Share Link</Text>
                </LinearGradient>
              </ApplePressable>

              <ApplePressable
                style={styles.downloadModalBtn}
                onPress={() => {
                  const tagToDownload = selectedTag;
                  setSelectedTag(null);
                  if (tagToDownload) {
                    setTimeout(() => setDownloadTag(tagToDownload), 180);
                  }
                }}
              >
                <Ionicons name="download-outline" size={19} color={THEME.gold} />
                <Text style={styles.downloadModalBtnText}>Download QR</Text>
              </ApplePressable>
            </View>

            <View style={styles.modalSecondaryRow}>
              {selectedTag?.status !== 'deleted' && (
                <ApplePressable
                  style={[styles.actionModalBtn, styles.pauseModalBtn]}
                  onPress={async () => {
                    await handleToggle(selectedTag);
                    setSelectedTag(null);
                  }}
                >
                  <Ionicons name={selectedTag?.isActive ? 'pause-outline' : 'play-outline'} size={20} color={THEME.gold} />
                  <Text style={styles.pauseModalBtnText}>
                    {selectedTag?.isActive ? 'Pause' : 'Resume'}
                  </Text>
                </ApplePressable>
              )}

              <ApplePressable
                style={[styles.actionModalBtn, styles.deleteModalBtn]}
                onPress={() => {
                  const tagToDelete = selectedTag;
                  setSelectedTag(null);
                  if (tagToDelete) handleDelete(tagToDelete);
                }}
              >
                <Ionicons name="trash-outline" size={20} color={THEME.danger} />
                <Text style={styles.deleteModalBtnText}>Delete</Text>
              </ApplePressable>
            </View>

            <ApplePressable style={styles.closeBtn} activeScale={0.97} onPress={() => setSelectedTag(null)}>
              <Text style={styles.closeBtnText}>Close</Text>
            </ApplePressable>
          </View>
        </LiquidBottomSheet>

        {/* Create Tag Modal */}
        <LiquidBottomSheet visible={showCreate} onClose={() => setShowCreate(false)}>
          <View style={styles.modalCard}>
            <View style={styles.modalGrabber} />
            <Text style={styles.modalTitle}>Create New Tag</Text>
            <Text style={styles.modalSubtitle}>Name your item so you recognize who is scanning it.</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="e.g. My Car, Home, Bike"
              placeholderTextColor={THEME.textSecondary}
              value={newTagName}
              onChangeText={setNewTagName}
              autoFocus
            />
            <ApplePressable style={styles.shareFullWrap} onPress={handleCreate} disabled={creating}>
              <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.shareFullBtn}>
                {creating ? <ActivityIndicator color={THEME.inkOnGold} /> : <Text style={styles.shareFullBtnText}>Create Tag</Text>}
              </LinearGradient>
            </ApplePressable>
            <ApplePressable style={styles.closeBtn} activeScale={0.97} onPress={() => setShowCreate(false)}>
              <Text style={styles.closeBtnText}>Cancel</Text>
            </ApplePressable>
          </View>
        </LiquidBottomSheet>

        {/* Download Styled QR PNG Sheet */}
        <QRDownloadSheet
          visible={!!downloadTag}
          tag={downloadTag}
          scannerBaseUrl={SCANNER_BASE}
          onClose={() => setDownloadTag(null)}
        />
      </LiquidScreen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  ambientGlow: { position: 'absolute', top: 0, left: 0, right: 0, height: 280 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 16,
  },
  title: {
    fontFamily: THEME.serifFont,
    fontSize: 30,
    fontWeight: '700',
    color: THEME.textPrimary,
    letterSpacing: -0.4,
  },
  limitSubtitle: { fontSize: 12.5, fontWeight: '600', color: THEME.goldDark, marginTop: 4 },
  countPill: {
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 100,
  },
  countPillText: { color: THEME.gold, fontSize: 12.5, fontWeight: '700' },

  emptyBox: { alignItems: 'center', paddingTop: 64, paddingBottom: 40 },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  emptyTitle: { fontFamily: THEME.serifFont, fontSize: 22, fontWeight: '700', color: THEME.textPrimary, marginBottom: 8 },
  emptySubtitle: { fontSize: 14.5, color: THEME.textSecondary, textAlign: 'center', lineHeight: 21, paddingHorizontal: 20 },

  cardWrap: { marginBottom: 16 },
  tagCardDark: {
    backgroundColor: THEME.surface,
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    ...CARD_SHADOW,
  },
  cardMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  qrThumbWrap: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 7,
    marginRight: 16,
  },
  tagInfoCol: {
    flex: 1,
    justifyContent: 'center',
    paddingRight: 8,
  },
  tagName: {
    fontFamily: THEME.serifFont,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  statusBadge: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: 100,
    alignSelf: 'flex-start',
    marginTop: 8,
  },
  statusText: { fontSize: 12.5, fontWeight: '700' },
  clickToViewText: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
    textAlign: 'center',
    paddingLeft: 6,
  },

  adminReasonBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    padding: 12,
    borderRadius: 12,
    marginTop: 14,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    borderWidth: 1,
  },
  adminReasonTitle: { color: '#FCA5A5', fontWeight: '700', fontSize: 13, marginBottom: 3 },
  adminReasonText: { color: '#FECACA', fontSize: 13, lineHeight: 19 },

  bottomCtaDock: {
    position: 'absolute',
    left: 22,
    right: 22,
    bottom: 92,
  },
  bottomCtaWrap: {
    borderRadius: 16,
    overflow: 'hidden',
    ...GOLD_GLOW_SHADOW,
  },
  bottomCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 16,
  },
  bottomCtaText: {
    color: THEME.inkOnGold,
    fontSize: 16,
    fontWeight: '700',
  },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.78)', justifyContent: 'flex-end' },
  modalCard: {
    backgroundColor: THEME.surface,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: THEME.goldBorder,
    padding: 26,
    paddingBottom: 34,
    alignItems: 'center',
  },
  modalGrabber: {
    width: 44,
    height: 4,
    backgroundColor: 'rgba(246, 211, 101, 0.3)',
    borderRadius: 2,
    marginBottom: 20,
  },
  modalTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 25,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 8,
  },
  modalSubtitle: {
    fontSize: 13.5,
    color: THEME.textSecondary,
    textAlign: 'center',
    marginBottom: 18,
  },
  qrContainer: {
    padding: 18,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    marginVertical: 14,
    borderWidth: 2,
    borderColor: THEME.goldDark,
  },
  adminReasonModalBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    padding: 12,
    borderRadius: 12,
    width: '100%',
    marginBottom: 16,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    borderWidth: 1,
  },
  adminReasonModalTitle: { color: '#FCA5A5', fontWeight: '700', fontSize: 13.5, marginBottom: 4 },
  adminReasonModalText: { color: '#FECACA', fontSize: 13.5, lineHeight: 19 },
  qrHint: { fontSize: 13.5, color: THEME.textSecondary, textAlign: 'center', marginBottom: 20, lineHeight: 20 },
  shareFullWrap: { width: '100%', borderRadius: 14, overflow: 'hidden', marginBottom: 12 },
  shareFullBtn: {
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 24,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareFullBtnText: { color: THEME.inkOnGold, fontWeight: '700', fontSize: 15.5 },
  modalPrimaryRow: { flexDirection: 'row', gap: 12, width: '100%', marginBottom: 12 },
  primaryHalfWrap: { flex: 1, borderRadius: 14, overflow: 'hidden' },
  primaryHalfBtn: {
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 14,
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  downloadModalBtn: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 15,
    paddingHorizontal: 14,
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.goldTintStrong,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
  },
  downloadModalBtnText: { color: THEME.gold, fontWeight: '700', fontSize: 15 },
  modalSecondaryRow: { flexDirection: 'row', gap: 12, width: '100%', marginBottom: 12 },
  actionModalBtn: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pauseModalBtn: {
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  pauseModalBtnText: { color: THEME.gold, fontWeight: '700', fontSize: 15 },
  deleteModalBtn: {
    backgroundColor: THEME.dangerTint,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  deleteModalBtnText: { color: THEME.danger, fontWeight: '700', fontSize: 15 },
  closeBtn: { paddingVertical: 12, width: '100%', alignItems: 'center' },
  closeBtnText: { color: THEME.textSecondary, fontSize: 15, fontWeight: '600' },
  modalInput: {
    width: '100%',
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 14,
    padding: 15,
    fontSize: 15.5,
    color: THEME.textPrimary,
    backgroundColor: THEME.surfaceElevated,
    marginBottom: 18,
  },
});
