import React from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Platform,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { ApplePressable } from './AppleMotion';

export type CallVisualState = 'ringing' | 'connecting' | 'connected' | 'reconnecting' | 'ended';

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
  if (!visible) return null;

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const isIncoming = state === 'ringing';
  const isEnded = state === 'ended';

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="fade"
      statusBarTranslucent={true}
    >
      <StatusBar barStyle="light-content" backgroundColor="#0b0f19" />
      <LinearGradient
        colors={['#0f172a', '#1e1b4b', '#0b0f19']}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.gradientContainer}
      >
        <SafeAreaView style={styles.safeArea}>
          {/* Header Badge */}
          <View style={styles.headerBadgeRow}>
            <View style={styles.secureBadge}>
              <Ionicons name="shield-checkmark" size={13} color="#10b981" />
              <Text style={styles.secureBadgeText}>End-to-End Encrypted</Text>
            </View>
          </View>

          {/* Caller Identity Section */}
          <View style={styles.callerSection}>
            <View style={styles.avatarGlow}>
              <View style={styles.avatarInner}>
                <Ionicons name="person" size={54} color="#f8fafc" />
              </View>
            </View>

            <Text style={styles.callerName} numberOfLines={1}>
              {callerName || 'Anonymous Scanner'}
            </Text>

            {!!tagName && (
              <View style={styles.tagBadge}>
                <Ionicons name="pricetag-outline" size={13} color="#a5b4fc" />
                <Text style={styles.tagBadgeText} numberOfLines={1}>
                  {tagName}
                </Text>
              </View>
            )}

            {/* State & Duration Label */}
            <View style={styles.stateContainer}>
              {state === 'ringing' && (
                <Text style={styles.stateSubtitle}>GetNotifye Voice Call...</Text>
              )}
              {state === 'connecting' && (
                <View style={styles.statusPill}>
                  <Ionicons name="sync-outline" size={14} color="#38bdf8" />
                  <Text style={[styles.stateSubtitle, { color: '#38bdf8', marginLeft: 6 }]}>
                    Connecting secure channel...
                  </Text>
                </View>
              )}
              {state === 'connected' && (
                <View style={styles.statusPill}>
                  <View style={styles.greenPulseDot} />
                  <Text style={styles.durationText}>{formatDuration(callDuration)}</Text>
                </View>
              )}
              {state === 'reconnecting' && (
                <View style={styles.statusPill}>
                  <Ionicons name="warning-outline" size={14} color="#fbbf24" />
                  <Text style={[styles.stateSubtitle, { color: '#fbbf24', marginLeft: 6 }]}>
                    Reconnecting...
                  </Text>
                </View>
              )}
              {state === 'ended' && (
                <Text style={[styles.stateSubtitle, { color: '#f87171' }]}>
                  Call Ended
                </Text>
              )}
            </View>
          </View>

          {/* Action Controls Section */}
          <View style={styles.controlsSection}>
            {isIncoming ? (
              /* INCOMING CALL CONTROLS (Decline / Answer) */
              <View style={styles.incomingButtonsRow}>
                <View style={styles.actionCol}>
                  <ApplePressable
                    style={[styles.circularBtn, styles.declineBtn]}
                    onPress={onDecline}
                    activeScale={0.88}
                  >
                    <Ionicons
                      name="call"
                      size={32}
                      color="#fff"
                      style={{ transform: [{ rotate: '135deg' }] }}
                    />
                  </ApplePressable>
                  <Text style={styles.buttonLabel}>Decline</Text>
                </View>

                <View style={styles.actionCol}>
                  <ApplePressable
                    style={[styles.circularBtn, styles.acceptBtn]}
                    onPress={onAccept}
                    activeScale={0.88}
                  >
                    <Ionicons name="call" size={32} color="#fff" />
                  </ApplePressable>
                  <Text style={styles.buttonLabel}>Answer</Text>
                </View>
              </View>
            ) : !isEnded ? (
              /* ACTIVE CALL CONTROLS (Mute / Speaker / End) */
              <View style={styles.activeCallContainer}>
                <View style={styles.utilityControlsRow}>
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
                        size={28}
                        color={isMuted ? '#0f172a' : '#fff'}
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
                        size={28}
                        color={isSpeakerOn ? '#0f172a' : '#fff'}
                      />
                    </ApplePressable>
                    <Text style={styles.utilityLabel}>
                      {isSpeakerOn ? 'Speaker On' : 'Speaker'}
                    </Text>
                  </View>
                </View>

                {/* Big End Call Button */}
                <View style={styles.endCallWrapper}>
                  <ApplePressable
                    style={[styles.circularBtn, styles.endCallBtn]}
                    onPress={onEndCall}
                    activeScale={0.88}
                  >
                    <Ionicons
                      name="call"
                      size={32}
                      color="#fff"
                      style={{ transform: [{ rotate: '135deg' }] }}
                    />
                  </ApplePressable>
                  <Text style={styles.buttonLabel}>End Call</Text>
                </View>
              </View>
            ) : null}
          </View>
        </SafeAreaView>
      </LinearGradient>
    </Modal>
  );
};

const styles = StyleSheet.create({
  gradientContainer: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'android' ? 24 : 12,
    paddingBottom: 40,
  },
  headerBadgeRow: {
    alignItems: 'center',
    paddingTop: 8,
  },
  secureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  secureBadgeText: {
    color: '#e2e8f0',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  callerSection: {
    alignItems: 'center',
    marginTop: 20,
  },
  avatarGlow: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(99, 102, 241, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
    borderWidth: 2,
    borderColor: 'rgba(129, 140, 248, 0.3)',
  },
  avatarInner: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#312e81',
    justifyContent: 'center',
    alignItems: 'center',
  },
  callerName: {
    fontSize: 28,
    fontWeight: '800',
    color: '#ffffff',
    textAlign: 'center',
    letterSpacing: -0.5,
    marginBottom: 8,
  },
  tagBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(79, 70, 229, 0.2)',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.25)',
    marginBottom: 16,
  },
  tagBadgeText: {
    color: '#c7d2fe',
    fontSize: 14,
    fontWeight: '600',
  },
  stateContainer: {
    marginTop: 4,
    alignItems: 'center',
  },
  stateSubtitle: {
    fontSize: 16,
    fontWeight: '500',
    color: '#94a3b8',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
  },
  greenPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10b981',
    marginRight: 8,
  },
  durationText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
    fontVariant: ['tabular-nums'],
  },
  controlsSection: {
    paddingBottom: 20,
  },
  incomingButtonsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  activeCallContainer: {
    alignItems: 'center',
    gap: 32,
  },
  utilityControlsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 48,
  },
  actionCol: {
    alignItems: 'center',
  },
  circularBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  declineBtn: {
    backgroundColor: '#ef4444',
  },
  acceptBtn: {
    backgroundColor: '#10b981',
  },
  endCallBtn: {
    backgroundColor: '#ef4444',
  },
  utilityBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  utilityBtnActive: {
    backgroundColor: '#ffffff',
    borderColor: '#ffffff',
  },
  buttonLabel: {
    color: '#cbd5e1',
    fontSize: 14,
    fontWeight: '600',
    marginTop: 10,
  },
  utilityLabel: {
    color: '#94a3b8',
    fontSize: 13,
    fontWeight: '500',
    marginTop: 8,
  },
  endCallWrapper: {
    alignItems: 'center',
  },
});
