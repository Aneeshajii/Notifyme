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
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { ApplePressable } from './AppleMotion';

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

const getStatusSubline = (state: CallVisualState): string => {
  switch (state) {
    case 'initiating':
      return 'Establishing Internet Call...';
    case 'calling':
      return 'Calling via GetNotifye...';
    case 'ringing':
      return 'Incoming Internet Call';
    case 'connecting':
      return 'Connecting Audio...';
    case 'connected':
      return 'Connected';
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
      const duration = state === 'connecting' ? 950 : state === 'reconnecting' ? 1800 : 1550;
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

  const isPulsing =
    state === 'initiating' ||
    state === 'calling' ||
    state === 'ringing' ||
    state === 'connecting' ||
    state === 'reconnecting';

  // Signature staggered connectivity animation derived cleanly from one native driver clock
  const dotOpacity = isPulsing
    ? signalCycle.interpolate({
        inputRange: [0, 0.25, 0.7, 1],
        outputRange: [0.65, 1, 0.85, 0.65],
      })
    : isTerminal
      ? 0.4
      : 1;

  const innerArcOpacity = isPulsing
    ? signalCycle.interpolate({
        inputRange: [0, 0.15, 0.45, 0.85, 1],
        outputRange: [0.25, 0.95, 1, 0.35, 0.25],
      })
    : isTerminal
      ? 0.28
      : 1;

  const outerArcOpacity = isPulsing
    ? signalCycle.interpolate({
        inputRange: [0, 0.25, 0.55, 0.92, 1],
        outputRange: [0.16, 0.25, 1, 0.28, 0.16],
      })
    : isTerminal
      ? 0.2
      : 1;

  const waveScale = signalCycle.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1.18],
  });

  const waveOpacity = isPulsing
    ? signalCycle.interpolate({
        inputRange: [0, 0.2, 0.75, 1],
        outputRange: [0, 0.45, 0.08, 0],
      })
    : 0;

  const primarySymbolColor =
    state === 'failed' ? '#DC2626' : state === 'ended' ? '#71717A' : '#FFFFFF';

  const displayName =
    callerName && callerName.trim().length > 0 ? callerName : 'Anonymous Caller';

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="fade"
      statusBarTranslucent={true}
    >
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      <View style={styles.container}>
        <SafeAreaView style={styles.safeArea}>
          {/* Top Signature GetNotifye Header */}
          <View style={styles.topBar}>
            <Image
              source={require('../assets/logo.png')}
              style={styles.brandLogo}
              resizeMode="contain"
              accessibilityLabel="GetNotifye"
            />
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
                {isConnected ? 'Internet Voice · Live' : 'Internet Voice · Private'}
              </Text>
            </View>
          </View>

          {/* Centerpiece: Signal Core & Identity Hierarchy */}
          <View style={styles.heroSection}>
            {/* GetNotifye Signature Connectivity Core */}
            <Animated.View
              style={[
                styles.signalCoreFrame,
                isConnected && styles.signalCoreFrameConnected,
                { transform: [{ scale: connectScale }] },
              ]}
            >
              <View style={styles.signalCoreInnerRing} />

              <View style={styles.signalSvgBox}>
                {/* Base / Expanding Outer Propagation Wave */}
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.svgLayer,
                    {
                      opacity: waveOpacity,
                      transform: [{ scale: waveScale }],
                    },
                  ]}
                >
                  <Svg width={68} height={68} viewBox="0 0 72 72">
                    <Path
                      d="M 19 6 A 47 47 0 0 1 66 53"
                      stroke="#FFFFFF"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      fill="none"
                    />
                  </Svg>
                </Animated.View>

                {/* Anchor Dot */}
                <Animated.View
                  pointerEvents="none"
                  style={[styles.svgLayer, { opacity: dotOpacity }]}
                >
                  <Svg width={68} height={68} viewBox="0 0 72 72">
                    <Circle cx={19} cy={53} r={6.8} fill={primarySymbolColor} />
                  </Svg>
                </Animated.View>

                {/* Inner Geometric Signal Arc */}
                <Animated.View
                  pointerEvents="none"
                  style={[styles.svgLayer, { opacity: innerArcOpacity }]}
                >
                  <Svg width={68} height={68} viewBox="0 0 72 72">
                    <Path
                      d="M 19 32.5 A 20.5 20.5 0 0 1 39.5 53"
                      stroke={primarySymbolColor}
                      strokeWidth={7}
                      strokeLinecap="round"
                      fill="none"
                    />
                  </Svg>
                </Animated.View>

                {/* Outer Geometric Signal Arc */}
                <Animated.View
                  pointerEvents="none"
                  style={[styles.svgLayer, { opacity: outerArcOpacity }]}
                >
                  <Svg width={68} height={68} viewBox="0 0 72 72">
                    <Path
                      d="M 19 14.5 A 38.5 38.5 0 0 1 57.5 53"
                      stroke={primarySymbolColor}
                      strokeWidth={7}
                      strokeLinecap="round"
                      fill="none"
                    />
                  </Svg>
                </Animated.View>
              </View>
            </Animated.View>

            {/* Primary Identity */}
            <Text style={styles.callerName} numberOfLines={2}>
              {displayName}
            </Text>

            {/* Scanned Tag Badge */}
            {!!tagName && (
              <View style={styles.tagBadge}>
                <Ionicons name="qr-code-outline" size={14} color="#A1A1AA" />
                <Text style={styles.tagName} numberOfLines={1}>
                  {tagName}
                </Text>
              </View>
            )}

            {/* Accurate Call State & Duration Display */}
            <View style={styles.stateWrapper}>
              {isConnected ? (
                <View style={styles.connectedBlock}>
                  <View style={styles.connectedLabelRow}>
                    <View style={styles.liveDot} />
                    <Text style={styles.connectedStatusText}>Connected</Text>
                  </View>
                  <Text style={styles.timerText}>{formatDuration(callDuration)}</Text>
                </View>
              ) : (
                <Text
                  style={[
                    styles.stateSubtitle,
                    state === 'connecting' && styles.stateSubtitleBright,
                    state === 'reconnecting' && styles.reconnectingText,
                    state === 'failed' && styles.failedText,
                    state === 'ended' && styles.endedText,
                  ]}
                >
                  {getStatusSubline(state)}
                </Text>
              )}
            </View>
          </View>

          {/* Bottom Controls Dock */}
          <View style={styles.controlsSection}>
            {isIncoming ? (
              /* INCOMING RECEIVER CONTROLS */
              <View style={styles.actionDock}>
                <ApplePressable
                  style={styles.declineCapsule}
                  onPress={onDecline}
                  activeScale={0.96}
                >
                  <Ionicons
                    name="call"
                    size={20}
                    color="#EF4444"
                    style={styles.hangupIconRotate}
                  />
                  <Text style={styles.capsuleLabel}>Decline</Text>
                </ApplePressable>

                <ApplePressable
                  style={styles.answerCapsule}
                  onPress={onAccept}
                  activeScale={0.96}
                >
                  <Ionicons name="call" size={20} color="#FFFFFF" />
                  <Text style={styles.capsuleLabel}>Answer</Text>
                </ApplePressable>
              </View>
            ) : isOutgoing ? (
              /* OUTGOING CANCEL CONTROL (if invoked from mobile) */
              <ApplePressable
                style={styles.cancelSingleCapsule}
                onPress={onEndCall}
                activeScale={0.96}
              >
                <Ionicons
                  name="call"
                  size={20}
                  color="#EF4444"
                  style={styles.hangupIconRotate}
                />
                <Text style={styles.capsuleLabel}>Cancel Call</Text>
              </ApplePressable>
            ) : !isTerminal ? (
              /* CONNECTING / CONNECTED CONTROLS */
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
                      color={isMuted ? '#000000' : '#FFFFFF'}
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
                    style={[
                      styles.utilityTile,
                      isSpeakerOn && styles.utilityTileActive,
                    ]}
                    onPress={onToggleSpeaker}
                    activeScale={0.96}
                  >
                    <Ionicons
                      name={isSpeakerOn ? 'volume-high' : 'volume-medium'}
                      size={22}
                      color={isSpeakerOn ? '#000000' : '#FFFFFF'}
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

                <ApplePressable
                  style={styles.endCallCapsule}
                  onPress={onEndCall}
                  activeScale={0.96}
                >
                  <Ionicons
                    name="call"
                    size={20}
                    color="#FFFFFF"
                    style={styles.hangupIconRotate}
                  />
                  <Text style={styles.capsuleLabel}>End Call</Text>
                </ApplePressable>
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
    backgroundColor: '#000000',
  },
  safeArea: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'android' ? 28 : 12,
    paddingBottom: Platform.OS === 'ios' ? 40 : 32,
  },
  topBar: {
    alignItems: 'center',
    gap: 12,
    paddingTop: 6,
  },
  brandLogo: {
    width: 92,
    height: 51,
  },
  topStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#0A0A0B',
    borderWidth: 1,
    borderColor: '#222226',
  },
  topStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#A1A1AA',
  },
  topStatusDotConnected: {
    backgroundColor: '#22C55E',
  },
  topStatusDotReconnect: {
    backgroundColor: '#E4E4E7',
  },
  topStatusDotFailed: {
    backgroundColor: '#DC2626',
  },
  topStatusText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.3,
  },
  heroSection: {
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  signalCoreFrame: {
    width: 128,
    height: 128,
    borderRadius: 64,
    backgroundColor: '#070708',
    borderWidth: 1,
    borderColor: '#26262A',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 28,
    position: 'relative',
  },
  signalCoreFrameConnected: {
    borderColor: '#3F3F46',
    backgroundColor: '#0A0A0C',
  },
  signalCoreInnerRing: {
    position: 'absolute',
    width: 106,
    height: 106,
    borderRadius: 53,
    borderWidth: 1,
    borderColor: '#161618',
  },
  signalSvgBox: {
    width: 68,
    height: 68,
    justifyContent: 'center',
    alignItems: 'center',
  },
  svgLayer: {
    position: 'absolute',
    width: 68,
    height: 68,
    justifyContent: 'center',
    alignItems: 'center',
  },
  callerName: {
    fontSize: 32,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.9,
    lineHeight: 38,
    marginBottom: 12,
  },
  tagBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#0D0D0F',
    borderWidth: 1,
    borderColor: '#26262A',
    marginBottom: 20,
    maxWidth: '90%',
  },
  tagName: {
    fontSize: 14,
    color: '#E4E4E7',
    fontWeight: '500',
    letterSpacing: -0.1,
  },
  stateWrapper: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectedBlock: {
    alignItems: 'center',
    gap: 6,
  },
  connectedLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#22C55E',
  },
  connectedStatusText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#A1A1AA',
    letterSpacing: 0.2,
  },
  timerText: {
    fontSize: 34,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.5,
  },
  stateSubtitle: {
    fontSize: 16,
    fontWeight: '500',
    color: '#A1A1AA',
    letterSpacing: -0.1,
  },
  stateSubtitleBright: {
    color: '#FFFFFF',
  },
  reconnectingText: {
    color: '#D4D4D8',
  },
  failedText: {
    color: '#EF4444',
  },
  endedText: {
    color: '#71717A',
  },
  controlsSection: {
    width: '100%',
    paddingBottom: 6,
  },
  actionDock: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
    padding: 8,
    borderRadius: 24,
    backgroundColor: '#09090B',
    borderWidth: 1,
    borderColor: '#1E1E22',
  },
  declineCapsule: {
    flex: 1,
    height: 60,
    borderRadius: 17,
    backgroundColor: '#160B0B',
    borderWidth: 1,
    borderColor: '#4A1818',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  answerCapsule: {
    flex: 1,
    height: 60,
    borderRadius: 17,
    backgroundColor: '#15803D',
    borderWidth: 1,
    borderColor: '#22C55E',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  cancelSingleCapsule: {
    width: '100%',
    height: 60,
    borderRadius: 18,
    backgroundColor: '#160B0B',
    borderWidth: 1,
    borderColor: '#4A1818',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  capsuleLabel: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  hangupIconRotate: {
    transform: [{ rotate: '135deg' }],
  },
  activeControlsStack: {
    width: '100%',
    gap: 12,
  },
  utilityRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  utilityTile: {
    flex: 1,
    height: 76,
    borderRadius: 20,
    backgroundColor: '#0E0E10',
    borderWidth: 1,
    borderColor: '#26262A',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  utilityTileActive: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FFFFFF',
  },
  utilityLabel: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  utilityLabelActive: {
    color: '#000000',
  },
  endCallCapsule: {
    width: '100%',
    height: 60,
    borderRadius: 18,
    backgroundColor: '#B91C1C',
    borderWidth: 1,
    borderColor: '#DC2626',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
});

export const CallScreenModal: React.FC<CallScreenModalProps> = CallScreenModalComponent;
