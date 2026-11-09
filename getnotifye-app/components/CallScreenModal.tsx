import React, { useRef, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Platform,
  StatusBar,
  Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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

export const CallScreenModal: React.FC<CallScreenModalProps> = ({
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
  const pulseAnim = useRef(new Animated.Value(0)).current;

  // Subtle natural breathing pulse for incoming ring state
  useEffect(() => {
    if (state === 'ringing') {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 1400,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 0,
            duration: 1400,
            useNativeDriver: true,
          }),
        ])
      );
      loop.start();
      return () => loop.stop();
    } else {
      pulseAnim.setValue(0);
    }
  }, [state]);

  if (!visible) return null;

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const isIncoming = state === 'ringing';
  const isTerminal = state === 'ended' || state === 'failed';

  const pulseScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.14],
  });

  const pulseOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.35, 0],
  });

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
          {/* Minimal GetNotifye Identity Bar */}
          <View style={styles.topBar}>
            <View style={styles.brandRow}>
              <Ionicons name="lock-closed-outline" size={13} color="#9ca3af" />
              <Text style={styles.brandText}>GetNotifye Internet Call</Text>
            </View>
          </View>

          {/* Recipient / Caller Identity Section */}
          <View style={styles.identitySection}>
            {/* Minimal Avatar with Ambient Subtle Ring */}
            <View style={styles.avatarWrapper}>
              {isIncoming && (
                <Animated.View
                  style={[
                    styles.pulseRing,
                    {
                      transform: [{ scale: pulseScale }],
                      opacity: pulseOpacity,
                    },
                  ]}
                />
              )}
              <View style={styles.avatarCircle}>
                <Ionicons name="person" size={46} color="#e5e5e5" />
              </View>
            </View>

            {/* Caller / Recipient Name */}
            <Text style={styles.callerName} numberOfLines={1}>
              {callerName || 'Anonymous Caller'}
            </Text>

            {/* Tag Identity */}
            {!!tagName && (
              <Text style={styles.tagName} numberOfLines={1}>
                {tagName}
              </Text>
            )}

            {/* Accurate Call Status Label */}
            <View style={styles.stateWrapper}>
              {state === 'initiating' && (
                <Text style={styles.stateSubtitle}>Initiating Call...</Text>
              )}
              {state === 'calling' && (
                <Text style={styles.stateSubtitle}>Calling...</Text>
              )}
              {state === 'ringing' && (
                <Text style={styles.stateSubtitle}>Incoming Internet Call</Text>
              )}
              {state === 'connecting' && (
                <Text style={styles.stateSubtitle}>Connecting...</Text>
              )}
              {state === 'connected' && (
                <Text style={styles.timerText}>{formatDuration(callDuration)}</Text>
              )}
              {state === 'reconnecting' && (
                <Text style={[styles.stateSubtitle, styles.reconnectingText]}>
                  Reconnecting...
                </Text>
              )}
              {state === 'ended' && (
                <Text style={styles.stateSubtitle}>Call Ended</Text>
              )}
              {state === 'failed' && (
                <Text style={[styles.stateSubtitle, styles.failedText]}>
                  Call Failed
                </Text>
              )}
            </View>
          </View>

          {/* Action Controls Section */}
          <View style={styles.controlsSection}>
            {isIncoming ? (
              /* INCOMING CALL CONTROLS: Decline and Answer */
              <View style={styles.incomingRow}>
                <View style={styles.actionCol}>
                  <ApplePressable
                    style={[styles.callBtn, styles.declineBtn]}
                    onPress={onDecline}
                    activeScale={0.9}
                  >
                    <Ionicons
                      name="call"
                      size={32}
                      color="#ffffff"
                      style={{ transform: [{ rotate: '135deg' }] }}
                    />
                  </ApplePressable>
                  <Text style={styles.controlLabel}>Decline</Text>
                </View>

                <View style={styles.actionCol}>
                  <ApplePressable
                    style={[styles.callBtn, styles.answerBtn]}
                    onPress={onAccept}
                    activeScale={0.9}
                  >
                    <Ionicons name="call" size={32} color="#ffffff" />
                  </ApplePressable>
                  <Text style={styles.controlLabel}>Answer</Text>
                </View>
              </View>
            ) : !isTerminal ? (
              /* ACTIVE / CONNECTING CALL CONTROLS */
              <View style={styles.activeContainer}>
                {/* Utility Controls Row */}
                <View style={styles.utilityRow}>
                  {/* Mute Toggle */}
                  <View style={styles.actionCol}>
                    <ApplePressable
                      style={[
                        styles.utilityBtn,
                        isMuted && styles.utilityBtnActive,
                      ]}
                      onPress={onToggleMute}
                      activeScale={0.9}
                    >
                      <Ionicons
                        name={isMuted ? 'mic-off' : 'mic'}
                        size={26}
                        color={isMuted ? '#000000' : '#ffffff'}
                      />
                    </ApplePressable>
                    <Text style={styles.utilityLabel}>
                      {isMuted ? 'Muted' : 'Mute'}
                    </Text>
                  </View>

                  {/* Speaker Toggle */}
                  <View style={styles.actionCol}>
                    <ApplePressable
                      style={[
                        styles.utilityBtn,
                        isSpeakerOn && styles.utilityBtnActive,
                      ]}
                      onPress={onToggleSpeaker}
                      activeScale={0.9}
                    >
                      <Ionicons
                        name={isSpeakerOn ? 'volume-high' : 'volume-medium'}
                        size={26}
                        color={isSpeakerOn ? '#000000' : '#ffffff'}
                      />
                    </ApplePressable>
                    <Text style={styles.utilityLabel}>
                      {isSpeakerOn ? 'Speaker On' : 'Speaker'}
                    </Text>
                  </View>
                </View>

                {/* End Call Button */}
                <View style={styles.actionCol}>
                  <ApplePressable
                    style={[styles.callBtn, styles.endCallBtn]}
                    onPress={onEndCall}
                    activeScale={0.9}
                  >
                    <Ionicons
                      name="call"
                      size={32}
                      color="#ffffff"
                      style={{ transform: [{ rotate: '135deg' }] }}
                    />
                  </ApplePressable>
                  <Text style={styles.controlLabel}>End Call</Text>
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
    backgroundColor: '#000000',
  },
  safeArea: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 32,
    paddingTop: Platform.OS === 'android' ? 24 : 12,
    paddingBottom: Platform.OS === 'ios' ? 44 : 36,
  },
  topBar: {
    alignItems: 'center',
    paddingTop: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  brandText: {
    color: '#9ca3af',
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.3,
  },
  identitySection: {
    alignItems: 'center',
    marginTop: 16,
  },
  avatarWrapper: {
    position: 'relative',
    width: 104,
    height: 104,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  pulseRing: {
    position: 'absolute',
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  avatarCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#1c1c1e',
    borderWidth: 1,
    borderColor: '#2c2c2e',
    justifyContent: 'center',
    alignItems: 'center',
  },
  callerName: {
    fontSize: 28,
    fontWeight: '600',
    color: '#ffffff',
    textAlign: 'center',
    letterSpacing: -0.4,
    marginBottom: 4,
  },
  tagName: {
    fontSize: 15,
    color: '#9ca3af',
    fontWeight: '400',
    textAlign: 'center',
    marginBottom: 10,
  },
  stateWrapper: {
    marginTop: 4,
    alignItems: 'center',
  },
  stateSubtitle: {
    fontSize: 16,
    fontWeight: '400',
    color: '#9ca3af',
    letterSpacing: -0.1,
  },
  timerText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#ffffff',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.5,
  },
  reconnectingText: {
    color: '#f59e0b',
  },
  failedText: {
    color: '#ef4444',
  },
  controlsSection: {
    paddingBottom: 16,
  },
  incomingRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  activeContainer: {
    alignItems: 'center',
    gap: 36,
  },
  utilityRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 52,
  },
  actionCol: {
    alignItems: 'center',
  },
  callBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  declineBtn: {
    backgroundColor: '#ef4444',
  },
  answerBtn: {
    backgroundColor: '#22c55e',
  },
  endCallBtn: {
    backgroundColor: '#ef4444',
  },
  utilityBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#1c1c1e',
    borderWidth: 1,
    borderColor: '#2c2c2e',
    justifyContent: 'center',
    alignItems: 'center',
  },
  utilityBtnActive: {
    backgroundColor: '#ffffff',
    borderColor: '#ffffff',
  },
  controlLabel: {
    color: '#9ca3af',
    fontSize: 13,
    fontWeight: '500',
    marginTop: 10,
  },
  utilityLabel: {
    color: '#9ca3af',
    fontSize: 13,
    fontWeight: '500',
    marginTop: 8,
  },
});
