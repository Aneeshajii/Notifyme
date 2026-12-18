import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import { THEME, GOLD_GRADIENT } from '../../../constants/theme';

export default function ScannerScreen() {
  const isFocused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  useEffect(() => {
    if (!permission) {
      requestPermission();
    }
  }, [permission, requestPermission]);

  const isSafeHttpUrl = (raw: string): boolean => {
    try {
      const parsed = new URL(raw.trim());
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  const handleBarCodeScanned = useCallback(({ data }: { data: string }) => {
    if (scanned) return;
    setScanned(true);
    const safeUrl = typeof data === 'string' && isSafeHttpUrl(data) ? data.trim() : null;

    if (safeUrl && (safeUrl.includes('getnotifye') || safeUrl.includes('notifyme') || safeUrl.includes('/scan/'))) {
      Alert.alert(
        'GetNotifye QR Detected',
        'Open this QR code link to contact the owner?',
        [
          { text: 'Cancel', style: 'cancel', onPress: () => setScanned(false) },
          {
            text: 'Open',
            onPress: () => {
              Linking.openURL(safeUrl).catch(() => Alert.alert('Error', 'Cannot open this link'));
              setScanned(false);
            }
          }
        ]
      );
    } else if (safeUrl) {
      Alert.alert(
        'QR Code Scanned',
        `Content: ${safeUrl}`,
        [
          { text: 'OK', onPress: () => setScanned(false) },
          {
            text: 'Open URL',
            onPress: () => {
              Linking.openURL(safeUrl).catch(() => Alert.alert('Error', 'Cannot open this URL'));
              setScanned(false);
            }
          }
        ]
      );
    } else {
      Alert.alert(
        'QR Code Scanned',
        `Content: ${String(data || '').slice(0, 300)}`,
        [{ text: 'OK', onPress: () => setScanned(false) }]
      );
    }
  }, [scanned]);

  if (!permission) {
    return (
      <SafeAreaView style={styles.container}>
        <Text style={styles.permText}>Requesting camera permission...</Text>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.permIconCircle}>
          <Ionicons name="camera-outline" size={42} color={THEME.gold} />
        </View>
        <Text style={styles.permTitle}>Camera Access Needed</Text>
        <Text style={styles.permText}>GetNotifye needs camera access to scan QR codes safely.</Text>
        <TouchableOpacity style={styles.permBtnWrap} onPress={requestPermission} activeOpacity={0.88}>
          <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.permBtn}>
            <Text style={styles.permBtnText}>Grant Permission</Text>
          </LinearGradient>
        </TouchableOpacity>
        <TouchableOpacity style={styles.settingsBtn} onPress={() => Linking.openSettings()}>
          <Text style={styles.settingsBtnText}>Open Settings</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.fullScreen}>
      {isFocused && (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torchOn}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
        />
      )}

      <View style={styles.overlay}>
        <SafeAreaView style={styles.topBar}>
          <Text style={styles.scanTitle}>Scan QR Code</Text>
          <TouchableOpacity onPress={() => setTorchOn(!torchOn)} style={[styles.torchBtn, torchOn && styles.torchBtnActive]}>
            <Ionicons name={torchOn ? 'flash' : 'flash-off'} size={20} color={torchOn ? THEME.inkOnGold : THEME.gold} />
          </TouchableOpacity>
        </SafeAreaView>

        <View style={styles.scanFrame}>
          <View style={[styles.corner, styles.cornerTL]} />
          <View style={[styles.corner, styles.cornerTR]} />
          <View style={[styles.corner, styles.cornerBL]} />
          <View style={[styles.corner, styles.cornerBR]} />
        </View>

        <View style={styles.bottomHint}>
          <View style={styles.hintPill}>
            <Text style={styles.hintText}>Align a GetNotifye QR inside the frame</Text>
          </View>
          {scanned && (
            <TouchableOpacity style={styles.scanAgainWrap} onPress={() => setScanned(false)}>
              <LinearGradient colors={GOLD_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.scanAgainBtn}>
                <Text style={styles.scanAgainText}>Tap to Scan Again</Text>
              </LinearGradient>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
  );
}

const FRAME_SIZE = 244;

const styles = StyleSheet.create({
  fullScreen: { flex: 1, backgroundColor: THEME.bg },
  container: { flex: 1, backgroundColor: THEME.bg, justifyContent: 'center', alignItems: 'center', padding: 32 },
  permIconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  permTitle: { fontFamily: THEME.serifFont, fontSize: 22, fontWeight: '700', color: THEME.textPrimary, marginBottom: 8 },
  permText: { fontSize: 14.5, color: THEME.textSecondary, textAlign: 'center', lineHeight: 21 },
  permBtnWrap: { marginTop: 22, width: '75%', borderRadius: 14, overflow: 'hidden' },
  permBtn: { borderRadius: 14, paddingHorizontal: 24, paddingVertical: 14, alignItems: 'center' },
  permBtnText: { color: THEME.inkOnGold, fontWeight: '700', fontSize: 15 },
  settingsBtn: {
    marginTop: 12,
    width: '75%',
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  settingsBtnText: { color: THEME.textPrimary, fontWeight: '600', fontSize: 15 },
  overlay: { flex: 1, justifyContent: 'space-between', alignItems: 'center' },
  topBar: { width: '100%', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', padding: 20, paddingTop: 56 },
  scanTitle: { fontFamily: THEME.serifFont, fontSize: 20, fontWeight: '700', color: THEME.textPrimary, flex: 1, textAlign: 'center' },
  torchBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11, 11, 14, 0.72)',
    borderWidth: 1,
    borderColor: THEME.goldBorderStrong,
    borderRadius: 20,
    position: 'absolute',
    right: 20,
    top: 52,
  },
  torchBtnActive: {
    backgroundColor: THEME.gold,
    borderColor: THEME.gold,
  },
  scanFrame: { width: FRAME_SIZE, height: FRAME_SIZE, position: 'relative' },
  corner: { position: 'absolute', width: 32, height: 32, borderColor: THEME.gold, borderWidth: 3.5 },
  cornerTL: { top: 0, left: 0, borderBottomWidth: 0, borderRightWidth: 0, borderTopLeftRadius: 8 },
  cornerTR: { top: 0, right: 0, borderBottomWidth: 0, borderLeftWidth: 0, borderTopRightRadius: 8 },
  cornerBL: { bottom: 0, left: 0, borderTopWidth: 0, borderRightWidth: 0, borderBottomLeftRadius: 8 },
  cornerBR: { bottom: 0, right: 0, borderTopWidth: 0, borderLeftWidth: 0, borderBottomRightRadius: 8 },
  bottomHint: { paddingBottom: 108, alignItems: 'center', gap: 14 },
  hintPill: {
    backgroundColor: 'rgba(11, 11, 14, 0.75)',
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 100,
  },
  hintText: { fontSize: 13.5, color: THEME.textPrimary, fontWeight: '500', textAlign: 'center' },
  scanAgainWrap: { borderRadius: 14, overflow: 'hidden' },
  scanAgainBtn: { borderRadius: 14, paddingHorizontal: 24, paddingVertical: 12 },
  scanAgainText: { color: THEME.inkOnGold, fontWeight: '700' },
});
