import React, { useRef, useEffect, memo } from 'react';
import {
  StyleSheet,
  ViewStyle,
  StyleProp,
  Pressable,
  Platform,
  View,
  ViewProps,
  Animated,
} from 'react-native';

// Pre-resolve Haptics at module level to eliminate runtime require() overhead on touch down
let HapticsModule: any = null;
if (Platform.OS !== 'web') {
  try {
    HapticsModule = require('expo-haptics');
  } catch {}
}

/**
 * Apple Human Interface Guidelines (HIG) Harmonic Oscillator Spring Constants
 * Configured for native-driver physics execution at 120 FPS
 */
export const ApplePhysics = {
  // Snappy response for buttons, toggles, badges (~0.82 damping ratio)
  snappy: {
    damping: 24,
    stiffness: 300,
    mass: 1.0,
    overshootClamping: false,
    restDisplacementThreshold: 0.001,
    restSpeedThreshold: 0.001,
  },

  // Instant press-down response (crisp, high stiffness)
  pressDown: {
    damping: 28,
    stiffness: 450,
    mass: 0.8,
    overshootClamping: false,
    restDisplacementThreshold: 0.001,
    restSpeedThreshold: 0.001,
  },

  // Critically damped for sheets, modals, page transitions (damping ratio 1.0, 0 overshoot)
  criticallyDamped: {
    damping: 34,
    stiffness: 280,
    mass: 1.0,
    overshootClamping: true,
    restDisplacementThreshold: 0.001,
    restSpeedThreshold: 0.001,
  },

  // Gentle, fluid motion for ambient elements
  gentle: {
    damping: 28,
    stiffness: 180,
    mass: 1.0,
    overshootClamping: false,
    restDisplacementThreshold: 0.001,
    restSpeedThreshold: 0.001,
  },
};

interface ApplePressableProps {
  onPress?: () => void;
  onLongPress?: () => void;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  activeScale?: number;
  activeOpacity?: number;
  disabled?: boolean;
  haptic?: boolean;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * Apple-style fluid pressable with direct manipulation, immediate micro-compression,
 * continuous squircle geometry, and interruptible native spring dynamics
 */
const ApplePressableComponent: React.FC<ApplePressableProps> = ({
  onPress,
  onLongPress,
  children,
  style,
  activeScale = 0.965,
  activeOpacity = 0.92,
  disabled = false,
  haptic = true,
}) => {
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const opacityAnim = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    if (disabled) return;

    // Immediate micro-compression on pointer/touch down (native thread)
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: activeScale,
        ...ApplePhysics.pressDown,
        useNativeDriver: true,
      }),
      Animated.spring(opacityAnim, {
        toValue: activeOpacity,
        ...ApplePhysics.pressDown,
        useNativeDriver: true,
      }),
    ]).start();

    if (haptic && HapticsModule && typeof HapticsModule.impactAsync === 'function') {
      HapticsModule.impactAsync(HapticsModule.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const handlePressOut = () => {
    if (disabled) return;

    // Snappy Apple harmonic oscillator release (native thread)
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        ...ApplePhysics.snappy,
        useNativeDriver: true,
      }),
      Animated.spring(opacityAnim, {
        toValue: 1,
        ...ApplePhysics.snappy,
        useNativeDriver: true,
      }),
    ]).start();
  };

  return (
    <AnimatedPressable
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={disabled}
      style={[
        styles.squircleContainer,
        style,
        {
          transform: [{ scale: scaleAnim }],
          opacity: opacityAnim,
        },
      ]}
    >
      {children}
    </AnimatedPressable>
  );
};

export const ApplePressable = memo(ApplePressableComponent);

interface AppleCardProps extends ViewProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  glass?: boolean;
}

/**
 * Apple-style continuous curvature squircle card with diffuse ambient lighting
 */
const AppleCardComponent: React.FC<AppleCardProps> = ({
  children,
  style,
  glass = false,
  ...props
}) => {
  return (
    <View
      style={[
        styles.appleCard,
        glass && styles.glassCard,
        style,
      ]}
      {...props}
    >
      {children}
    </View>
  );
};

export const AppleCard = memo(AppleCardComponent);

const styles = StyleSheet.create({
  squircleContainer: {
    // Continuous curvature for iOS squircle geometry
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
  },
  appleCard: {
    backgroundColor: '#ffffff',
    borderRadius: 24,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    // Multi-layer ambient shadow (diffuse, low opacity, large blur)
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.04,
    shadowRadius: 20,
    elevation: 3,
    borderWidth: 1,
    borderColor: 'rgba(15, 23, 42, 0.05)',
  },
  glassCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    borderColor: 'rgba(255, 255, 255, 0.65)',
  },
});

/**
 * LiquidScreen: Ambient page container with watery, fluid-continuous entrance.
 * Micro-breath scale (0.992 -> 1) and gentle liquid flow (3.5dp -> 0) prevent
 * stiffness, hesitation, and frame flickering across screen transitions.
 */
const LiquidScreenComponent: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle> }> = ({
  children,
  style,
}) => {
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const translateYAnim = useRef(new Animated.Value(3.5)).current;
  const scaleAnim = useRef(new Animated.Value(0.992)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.spring(translateYAnim, {
        toValue: 0,
        damping: 30,
        stiffness: 240,
        mass: 0.85,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        damping: 28,
        stiffness: 220,
        mass: 0.85,
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  return (
    <Animated.View
      style={[
        {
          flex: 1,
          opacity: opacityAnim,
          transform: [
            { translateY: translateYAnim },
            { scale: scaleAnim }
          ],
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
};

export const LiquidScreen = memo(LiquidScreenComponent);

export default ApplePressable;
