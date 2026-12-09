import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  Platform,
  Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import QRCode from 'react-native-qrcode-svg';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { ApplePressable, LiquidBottomSheet } from './AppleMotion';
import { THEME, GOLD_GRADIENT, GOLD_GLOW_SHADOW } from '../constants/theme';

type QRDesignVariant = 'simple' | 'premium' | 'named';

interface QRDownloadSheetProps {
  visible: boolean;
  tag: {
    id: string;
    name: string;
  } | null;
  scannerBaseUrl: string;
  onClose: () => void;
}

const DESIGN_OPTIONS: {
  key: QRDesignVariant;
  title: string;
  subtitle: string;
}[] = [
  { key: 'simple', title: 'Simple QR', subtitle: 'Clean print-ready code' },
  { key: 'premium', title: 'Premium Card', subtitle: 'Black & Gold sticker' },
  { key: 'named', title: 'Named Card', subtitle: 'With tag title on top' },
];

export default function QRDownloadSheet({
  visible,
  tag,
  scannerBaseUrl,
  onClose,
}: QRDownloadSheetProps) {
  const [selectedVariant, setSelectedVariant] = useState<QRDesignVariant>('premium');
  const [saving, setSaving] = useState(false);
  const cardRef = useRef<View>(null);

  if (!tag) return null;

  const qrValue = `${scannerBaseUrl}/${tag.id}`;

  const handleSaveToGallery = async () => {
    if (saving || !cardRef.current) return;
    setSaving(true);
    let capturedUri: string | null = null;

    try {
      const perm = await requestPermissionsAsync(true, ['photo']);
      capturedUri = await captureRef(cardRef, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });

      if (!perm.granted) {
        Alert.alert(
          'Gallery Permission Needed',
          'Photos permission was not granted. Would you like to share or save the QR image via your system share sheet instead?',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Share / Save Image',
              onPress: async () => {
                if (!capturedUri) return;
                try {
                  await Share.share({
                    url: capturedUri,
                    message: `${tag.name} — GetNotifye QR`,
                  });
                } catch {
                  // User dismissed share sheet
                }
              },
            },
          ]
        );
        return;
      }

      await Asset.create(capturedUri);
      Alert.alert(
        'Saved to Gallery',
        `Your "${tag.name}" QR image has been saved to your device photos.`,
        [{ text: 'Done', onPress: onClose }]
      );
    } catch (err: any) {
      Alert.alert(
        'Download Failed',
        err?.message || 'Could not save QR code image right now. Please try again.'
      );
    } finally {
      if (capturedUri && Platform.OS !== 'ios') {
        try {
          releaseCapture(capturedUri);
        } catch {
          // Ignore cleanup errors for temp URI
        }
      }
      setSaving(false);
    }
  };

  const renderPreviewCard = () => {
    if (selectedVariant === 'simple') {
      return (
        <View style={styles.simplePoster}>
          <View style={styles.simpleQrBox}>
            <QRCode
              value={qrValue}
              size={190}
              color="#0B0B0E"
              backgroundColor="#FFFFFF"
              ecl="M"
            />
          </View>
          <Text style={styles.simpleTagCaption} numberOfLines={1}>
            {tag.name}
          </Text>
          <Text style={styles.simpleBrandCaption}>GETNOTIFYE</Text>
        </View>
      );
    }

    const includeName = selectedVariant === 'named';

    return (
      <LinearGradient
        colors={['#14141A', '#0B0B0E', '#111116']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.premiumPoster}
      >
        <View style={styles.cornerTL} />
        <View style={styles.cornerTR} />
        <View style={styles.cornerBL} />
        <View style={styles.cornerBR} />

        <View style={styles.posterHeader}>
          {includeName && (
            <Text style={styles.posterTagName} numberOfLines={1}>
              {tag.name.toUpperCase()}
            </Text>
          )}
          <Text style={styles.posterHeading}>
            SCAN TO <Text style={styles.posterHeadingGold}>REACH ME</Text>
          </Text>
        </View>

        <View style={styles.posterQrRow}>
          <View style={styles.sideIconBubble}>
            <Ionicons name="call-outline" size={14} color={THEME.gold} />
          </View>

          <View style={styles.posterQrFrame}>
            <QRCode
              value={qrValue}
              size={156}
              color="#0B0B0E"
              backgroundColor="#FFFFFF"
              ecl="H"
            />
            <View style={styles.qrCenterBadge}>
              <Text style={styles.qrCenterBadgeText}>N</Text>
            </View>
          </View>

          <View style={styles.sideIconBubble}>
            <Ionicons name="scan-outline" size={14} color={THEME.gold} />
          </View>
        </View>

        <View style={styles.posterBrandBlock}>
          <Text style={styles.posterBrandName}>
            Get<Text style={styles.posterHeadingGold}>Notifye</Text>
          </Text>
          <Text style={styles.posterTagline}>CONNECT  •  SHARE  •  COMMUNICATE</Text>
        </View>

        <View style={styles.trustBar}>
          <View style={styles.trustItem}>
            <Ionicons name="shield-checkmark-outline" size={12} color={THEME.gold} />
            <View>
              <Text style={styles.trustTop}>PRIVATE</Text>
              <Text style={styles.trustBottom}>BY DESIGN</Text>
            </View>
          </View>

          <View style={styles.trustItem}>
            <Ionicons name="flash-outline" size={12} color={THEME.gold} />
            <View>
              <Text style={styles.trustTop}>INSTANT</Text>
              <Text style={styles.trustBottom}>CONNECT</Text>
            </View>
          </View>

          <View style={styles.trustItem}>
            <Ionicons name="lock-closed-outline" size={12} color={THEME.gold} />
            <View>
              <Text style={styles.trustTop}>SECURE</Text>
              <Text style={styles.trustBottom}>PLATFORM</Text>
            </View>
          </View>
        </View>
      </LinearGradient>
    );
  };

  return (
    <LiquidBottomSheet visible={visible} onClose={onClose}>
      <View style={styles.sheetCard}>
        <View style={styles.grabber} />
        <Text style={styles.sheetTitle}>Download QR Code</Text>
        <Text style={styles.sheetSubtitle}>
          Choose a style for &ldquo;{tag.name}&rdquo; and save it as a crisp PNG image.
        </Text>

        {/* 3 Style Selector Pills matching web app choices */}
        <View style={styles.variantRow}>
          {DESIGN_OPTIONS.map((opt) => {
            const active = selectedVariant === opt.key;
            return (
              <ApplePressable
                key={opt.key}
                activeScale={0.96}
                onPress={() => setSelectedVariant(opt.key)}
                style={[styles.variantPill, active && styles.variantPillActive]}
              >
                <Text
                  style={[styles.variantTitle, active && styles.variantTitleActive]}
                  numberOfLines={1}
                >
                  {opt.title}
                </Text>
                <Text style={styles.variantSub} numberOfLines={1}>
                  {opt.subtitle}
                </Text>
              </ApplePressable>
            );
          })}
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.previewScrollContent}
          style={styles.previewScroll}
        >
          <View ref={cardRef} collapsable={false} style={styles.captureHost}>
            {renderPreviewCard()}
          </View>
        </ScrollView>

        <ApplePressable
          activeScale={0.97}
          disabled={saving}
          onPress={handleSaveToGallery}
          style={styles.downloadBtnWrap}
        >
          <LinearGradient
            colors={GOLD_GRADIENT}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.downloadBtn}
          >
            {saving ? (
              <ActivityIndicator size="small" color={THEME.inkOnGold} />
            ) : (
              <>
                <Ionicons name="download-outline" size={20} color={THEME.inkOnGold} />
                <Text style={styles.downloadBtnText}>Save PNG to Gallery</Text>
              </>
            )}
          </LinearGradient>
        </ApplePressable>

        <ApplePressable activeScale={0.97} onPress={onClose} style={styles.cancelBtn}>
          <Text style={styles.cancelBtnText}>Close</Text>
        </ApplePressable>
      </View>
    </LiquidBottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetCard: {
    backgroundColor: THEME.surface,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 22,
    paddingTop: 18,
    paddingBottom: 30,
    alignItems: 'center',
    maxHeight: '92%',
  },
  grabber: {
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(246, 211, 101, 0.3)',
    marginBottom: 14,
  },
  sheetTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 23,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 4,
  },
  sheetSubtitle: {
    fontSize: 13,
    color: THEME.textSecondary,
    textAlign: 'center',
    marginBottom: 14,
  },
  variantRow: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    marginBottom: 14,
  },
  variantPill: {
    flex: 1,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  variantPillActive: {
    backgroundColor: THEME.goldTintStrong,
    borderColor: THEME.goldBorderStrong,
  },
  variantTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: THEME.textPrimary,
    marginBottom: 2,
  },
  variantTitleActive: {
    color: THEME.gold,
  },
  variantSub: {
    fontSize: 10,
    color: THEME.textSecondary,
  },
  previewScroll: {
    width: '100%',
    maxHeight: 375,
    marginBottom: 14,
  },
  previewScrollContent: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  captureHost: {
    borderRadius: 20,
    overflow: 'hidden',
  },

  /* Variant 1: Simple QR */
  simplePoster: {
    width: 268,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingVertical: 24,
    paddingHorizontal: 22,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: THEME.goldDark,
  },
  simpleQrBox: {
    padding: 8,
    backgroundColor: '#FFFFFF',
  },
  simpleTagCaption: {
    marginTop: 14,
    fontSize: 16,
    fontWeight: '800',
    color: '#0B0B0E',
    letterSpacing: 0.4,
  },
  simpleBrandCaption: {
    marginTop: 4,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.goldDark,
    letterSpacing: 2.5,
  },

  /* Variants 2 & 3: Premium / Named Black & Gold Cards */
  premiumPoster: {
    width: 296,
    borderRadius: 20,
    paddingVertical: 20,
    paddingHorizontal: 16,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: THEME.goldBorderStrong,
    position: 'relative',
  },
  cornerTL: {
    position: 'absolute',
    top: 10,
    left: 10,
    width: 16,
    height: 16,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    borderColor: THEME.gold,
    borderTopLeftRadius: 4,
  },
  cornerTR: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 16,
    height: 16,
    borderTopWidth: 2,
    borderRightWidth: 2,
    borderColor: THEME.gold,
    borderTopRightRadius: 4,
  },
  cornerBL: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    width: 16,
    height: 16,
    borderBottomWidth: 2,
    borderLeftWidth: 2,
    borderColor: THEME.gold,
    borderBottomLeftRadius: 4,
  },
  cornerBR: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    width: 16,
    height: 16,
    borderBottomWidth: 2,
    borderRightWidth: 2,
    borderColor: THEME.gold,
    borderBottomRightRadius: 4,
  },
  posterHeader: {
    alignItems: 'center',
    marginBottom: 14,
  },
  posterTagName: {
    fontFamily: THEME.serifFont,
    fontSize: 19,
    fontWeight: '800',
    color: THEME.gold,
    letterSpacing: 1.4,
    marginBottom: 4,
    maxWidth: 240,
  },
  posterHeading: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 1.2,
  },
  posterHeadingGold: {
    color: THEME.gold,
  },
  posterQrRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 16,
  },
  sideIconBubble: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(246, 211, 101, 0.1)',
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  posterQrFrame: {
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: THEME.goldDark,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  qrCenterBadge: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: '#0B0B0E',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrCenterBadgeText: {
    fontSize: 14,
    fontWeight: '900',
    color: THEME.gold,
  },
  posterBrandBlock: {
    alignItems: 'center',
    marginBottom: 14,
  },
  posterBrandName: {
    fontFamily: THEME.serifFont,
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.4,
  },
  posterTagline: {
    fontSize: 8.5,
    fontWeight: '700',
    color: THEME.textSecondary,
    letterSpacing: 2,
    marginTop: 4,
  },
  trustBar: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderWidth: 1,
    borderColor: 'rgba(246, 211, 101, 0.18)',
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 10,
  },
  trustItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  trustTop: {
    fontSize: 7.5,
    fontWeight: '700',
    color: THEME.textSecondary,
  },
  trustBottom: {
    fontSize: 7.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  downloadBtnWrap: {
    width: '100%',
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 10,
    ...GOLD_GLOW_SHADOW,
  },
  downloadBtn: {
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
  },
  downloadBtnText: {
    fontSize: 15.5,
    fontWeight: '700',
    color: THEME.inkOnGold,
  },
  cancelBtn: {
    width: '100%',
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: THEME.surfaceElevated,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: THEME.textSecondary,
  },
});
