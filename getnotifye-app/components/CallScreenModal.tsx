import React, { useRef, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Platform,
  StatusBar,
  Animated,
  Easing,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { ApplePressable } from './AppleMotion';
import { THEME, GOLD_GRADIENT, GOLD_GLOW_SHADOW } from '../constants/theme';

export type CallVisualState =
  | 'idle'
  | 'initiating'
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended'
  | 'failed';

export interface CallScreenModalProps {
  visible: boolean;
  state: CallVisualState;
  callerName: string;
  tagName?: string;
  callDuration: number;
  isMuted: boolean;
  isSpeakerOn: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onEndCall: () => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
}

const getStatusSubline = (state: CallVisualState, displayName: string): string => {
  const caller = displayName && displayName.trim().length > 0 ? displayName.trim() : 'Anonymous Caller';
  switch (state) {
    case 'initiating':
      return 'Establishing Private Voice Link...';
    case 'calling':
      return 'Calling via GetNotifye...';
    case 'ringing':
      return `Incoming QR Call • ${caller}`;
    case 'connecting':
      return 'Connecting Private Audio...';
    case 'connected':
      return caller;
    case 'reconnecting':
      return 'Reconnecting Audio...';
    case 'ended':
      return 'Call Ended';
    case 'failed':
      return 'Call Failed';
    default:
      return '';
  }
};

const CallScreenModalComponent: React.FC<CallScreenModalProps> = ({
  visible,
  state,
  callerName,
  tagName,
  callDuration,
  isMuted,
  isSpeakerOn,
  onAccept,
  onDecline,
  onEndCall,
  onToggleMute,
  onToggleSpeaker,
}) => {
  const signalCycle = useRef(new Animated.Value(0)).current;
  const connectScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const isAnimatedState =
      state === 'initiating' ||
      state === 'calling' ||
      state === 'ringing' ||
      state === 'connecting' ||
      state === 'reconnecting';

    if (isAnimatedState) {
      signalCycle.setValue(0);
      const duration = state === 'connecting' ? 950 : state === 'reconnecting' ? 1800 : 1650;
      const loop = Animated.loop(
        Animated.timing(signalCycle, {
          toValue: 1,
          duration,
          easing: Easing.bezier(0.25, 0.1, 0.25, 1),
          useNativeDriver: true,
        })
      );
      loop.start();
      return () => loop.stop();
    }

    signalCycle.stopAnimation();
    signalCycle.setValue(0);
    return undefined;
  }, [state, signalCycle]);

  useEffect(() => {
    if (state === 'connected') {
      connectScale.setValue(0.92);
      Animated.spring(connectScale, {
        toValue: 1,
        damping: 22,
        stiffness: 260,
        useNativeDriver: true,
      }).start();
    } else {
      connectScale.setValue(1);
    }
  }, [state, connectScale]);

  if (!visible) return null;

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const isIncoming = state === 'ringing';
  const isOutgoing = state === 'initiating' || state === 'calling';
  const isConnected = state === 'connected';
  const isTerminal = state === 'ended' || state === 'failed';
  const isPulsing = isIncoming || isOutgoing || state === 'connecting' || state === 'reconnecting';

  const waveScale = signalCycle.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.36],
  });

  const waveOpacity = isPulsing
    ? signalCycle.interpolate({
        inputRange: [0, 0.3, 1],
        outputRange: [0.5, 0.22, 0],
      })
    : 0;

  const displayName =
    callerName && callerName.trim().length > 0 ? callerName : 'Anonymous Caller';
  const heroTitle = tagName && tagName.trim().length > 0 ? tagName : displayName;

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="fade"
      statusBarTranslucent={true}
    >
      <StatusBar barStyle="light-content" backgroundColor={THEME.bg} />
      <View style={styles.container}>
        {/* Ambient Radial Warm Gold Glow */}
        <LinearGradient
          colors={['rgba(246, 211, 101, 0.16)', 'rgba(212, 175, 55, 0.05)', 'rgba(11, 11, 14, 0)']}
          locations={[0, 0.42, 0.85]}
          style={styles.ambientGlow}
          pointerEvents="none"
        />

        <SafeAreaView style={styles.safeArea}>
          {/* Top Brand & Privacy Status */}
          <View style={styles.topBar}>
            <Text style={styles.brandWordmark}>GetNotifye</Text>
            <View style={styles.topStatusPill}>
              <View
                style={[
                  styles.topStatusDot,
                  isConnected && styles.topStatusDotConnected,
                  state === 'failed' && styles.topStatusDotFailed,
                  state === 'reconnecting' && styles.topStatusDotReconnect,
                ]}
              />
              <Text style={styles.topStatusText}>
                {isConnected ? 'Private Voice • Live' : 'Encrypted QR Voice'}
              </Text>
            </View>
          </View>

          {/* Centerpiece: Hero Tag Title, Subtitle & Glowing Gold QR Seal */}
          <View style={styles.heroSection}>
            <Text style={styles.heroTitle} numberOfLines={2}>
              {heroTitle}
            </Text>

            {isConnected ? (
              <View style={styles.connectedBlock}>
                <View style={styles.connectedLabelRow}>
                  <View style={styles.liveDot} />
                  <Text style={styles.connectedStatusText}>Connected • {displayName}</Text>
                </View>
                <Text style={styles.timerText}>{formatDuration(callDuration)}</Text>
              </View>
            ) : (
              <Text
                style={[
                  styles.stateSubtitle,
                  state === 'failed' && styles.failedText,
                  state === 'ended' && styles.endedText,
                  state === 'reconnecting' && styles.reconnectingText,
                ]}
              >
                {getStatusSubline(state, displayName)}
              </Text>
            )}

            {/* Concentric Glowing Champagne Gold Emblem */}
            <View style={styles.emblemContainer}>
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.pulseRingOuter,
                  {
                    opacity: waveOpacity,
                    transform: [{ scale: waveScale }],
                  },
                ]}
              />
              <View style={styles.haloRingStatic} />

              <Animated.View style={{ transform: [{ scale: connectScale }] }}>
                <LinearGradient
                  colors={
                    state === 'failed'
                      ? ['#7F1D1D', '#450A0A']
                      : state === 'ended'
                      ? ['#27272A', '#18181B']
                      : GOLD_GRADIENT
                  }
                  start={{ x: 0.1, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.goldMedallion}
                >
                  <Ionicons
                    name={
                      state === 'failed'
                        ? 'alert-circle-outline'
                        : isConnected
                        ? 'call'
                        : 'qr-code-outline'
                    }
                    size={54}
                    color={state === 'failed' || state === 'ended' ? '#F8FAFC' : THEME.inkOnGold}
                  />
                </LinearGradient>
              </Animated.View>
            </View>
          </View>

          {/* Bottom Controls Dock */}
          <View style={styles.controlsSection}>
            {isIncoming ? (
              <View style={styles.incomingActionRow}>
                <View style={styles.circleActionWrap}>
                  <ApplePressable
                    style={[styles.circleActionBtn, styles.declineCircleBtn]}
                    onPress={onDecline}
                    activeScale={0.93}
                  >
                    <Ionicons
                      name="call"
                      size={28}
                      color="#FFFFFF"
                      style={styles.hangupIconRotate}
                    />
                  </ApplePressable>
                  <Text style={styles.circleActionLabel}>Decline</Text>
                </View>

                <View style={styles.circleActionWrap}>
                  <ApplePressable
                    style={[styles.circleActionBtn, styles.answerCircleBtn]}
                    onPress={onAccept}
                    activeScale={0.93}
                  >
                    <Ionicons name="call" size={28} color="#FFFFFF" />
                  </ApplePressable>
                  <Text style={styles.circleActionLabel}>Answer</Text>
                </View>
              </View>
            ) : isOutgoing ? (
              <View style={styles.centerActionWrap}>
                <ApplePressable
                  style={[styles.circleActionBtn, styles.declineCircleBtn]}
                  onPress={onEndCall}
                  activeScale={0.93}
                >
                  <Ionicons
                    name="call"
                    size={28}
                    color="#FFFFFF"
                    style={styles.hangupIconRotate}
                  />
                </ApplePressable>
                <Text style={styles.circleActionLabel}>Cancel Call</Text>
              </View>
            ) : !isTerminal ? (
              <View style={styles.activeControlsStack}>
                <View style={styles.utilityRow}>
                  <ApplePressable
                    style={[styles.utilityTile, isMuted && styles.utilityTileActive]}
                    onPress={onToggleMute}
                    activeScale={0.96}
                  >
                    <Ionicons
                      name={isMuted ? 'mic-off' : 'mic'}
                      size={22}
                      color={isMuted ? THEME.inkOnGold : THEME.gold}
                    />
                    <Text
                      style={[
                        styles.utilityLabel,
                        isMuted && styles.utilityLabelActive,
                      ]}
                    >
                      {isMuted ? 'Muted' : 'Mute'}
                    </Text>
                  </ApplePressable>

                  <ApplePressable
                    style={[styles.utilityTile, isSpeakerOn && styles.utilityTileActive]}
                    onPress={onToggleSpeaker}
                    activeScale={0.96}
                  >
                    <Ionicons
                      name={isSpeakerOn ? 'volume-high' : 'volume-medium'}
                      size={22}
                      color={isSpeakerOn ? THEME.inkOnGold : THEME.gold}
                    />
                    <Text
                      style={[
                        styles.utilityLabel,
                        isSpeakerOn && styles.utilityLabelActive,
                      ]}
                    >
                      {isSpeakerOn ? 'Speaker On' : 'Speaker'}
                    </Text>
                  </ApplePressable>
                </View>

                <View style={styles.centerActionWrap}>
                  <ApplePressable
                    style={[styles.circleActionBtn, styles.declineCircleBtn]}
                    onPress={onEndCall}
                    activeScale={0.93}
                  >
                    <Ionicons
                      name="call"
                      size={28}
                      color="#FFFFFF"
                      style={styles.hangupIconRotate}
                    />
                  </ApplePressable>
                  <Text style={styles.circleActionLabel}>End Call</Text>
                </View>
              </View>
            ) : null}
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
  ambientGlow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '72%',
  },
  safeArea: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 38,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandWordmark: {
    fontFamily: THEME.serifFont,
    fontSize: 20,
    fontWeight: '700',
    color: THEME.textPrimary,
  },
  topStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    gap: 7,
  },
  topStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: THEME.gold,
  },
  topStatusDotConnected: {
    backgroundColor: THEME.success,
  },
  topStatusDotFailed: {
    backgroundColor: THEME.danger,
  },
  topStatusDotReconnect: {
    backgroundColor: THEME.warning,
  },
  topStatusText: {
    color: THEME.gold,
    fontSize: 11.5,
    fontWeight: '600',
  },

  heroSection: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  heroTitle: {
    fontFamily: THEME.serifFont,
    fontSize: 36,
    fontWeight: '700',
    color: THEME.textPrimary,
    textAlign: 'center',
    marginBottom: 10,
  },
  stateSubtitle: {
    fontSize: 15,
    fontWeight: '500',
    color: THEME.goldDark,
    letterSpacing: 0.4,
    textAlign: 'center',
    marginBottom: 40,
  },
  reconnectingText: {
    color: THEME.warning,
  },
  failedText: {
    color: '#F87171',
  },
  endedText: {
    color: THEME.textSecondary,
  },
  connectedBlock: {
    alignItems: 'center',
    marginBottom: 28,
  },
  connectedLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 6,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: THEME.success,
  },
  connectedStatusText: {
    color: THEME.success,
    fontSize: 14,
    fontWeight: '600',
  },
  timerText: {
    color: THEME.textPrimary,
    fontSize: 38,
    fontWeight: '300',
    fontVariant: ['tabular-nums'],
    letterSpacing: 1.5,
  },

  emblemContainer: {
    width: 210,
    height: 210,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRingOuter: {
    position: 'absolute',
    width: 164,
    height: 164,
    borderRadius: 82,
    borderWidth: 1.5,
    borderColor: THEME.gold,
    backgroundColor: 'rgba(246, 211, 101, 0.06)',
  },
  haloRingStatic: {
    position: 'absolute',
    width: 176,
    height: 176,
    borderRadius: 88,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
  },
  goldMedallion: {
    width: 132,
    height: 132,
    borderRadius: 66,
    alignItems: 'center',
    justifyContent: 'center',
    ...GOLD_GLOW_SHADOW,
  },

  controlsSection: {
    width: '100%',
    paddingBottom: 6,
  },
  incomingActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  circleActionWrap: {
    alignItems: 'center',
    gap: 12,
  },
  centerActionWrap: {
    alignItems: 'center',
    gap: 12,
  },
  circleActionBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.4,
          shadowRadius: 16,
        }
      : { elevation: 8 }),
  },
  declineCircleBtn: {
    backgroundColor: THEME.danger,
  },
  answerCircleBtn: {
    backgroundColor: THEME.success,
  },
  circleActionLabel: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  hangupIconRotate: {
    transform: [{ rotate: '135deg' }],
  },

  activeControlsStack: {
    gap: 24,
  },
  utilityRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  utilityTile: {
    flex: 1,
    height: 70,
    borderRadius: 18,
    backgroundColor: THEME.surface,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  utilityTileActive: {
    backgroundColor: THEME.gold,
    borderColor: THEME.gold,
  },
  utilityLabel: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  utilityLabelActive: {
    color: THEME.inkOnGold,
  },
});

export const CallScreenModal = React.memo(CallScreenModalComponent);
