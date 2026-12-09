import React, { useRef, useEffect, useCallback, useState } from 'react';
import {
  StyleSheet,
  ViewStyle,
  StyleProp,
  Pressable,
  Platform,
  View,
  ViewProps,
  Animated,
  Modal,
  Dimensions,
  TouchableOpacity,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';

/**
 * Apple Human Interface Guidelines (HIG) Harmonic Oscillator Spring Constants
 * Tuned for silky native-driver UI thread responsiveness at 60–120 FPS.
 */
export const ApplePhysics = {
  // Fluid release bounce with soft settle
  snappy: {
    damping: 20,
    stiffness: 340,
    mass: 0.78,
    overshootClamping: false,
    restDisplacementThreshold: 0.001,
    restSpeedThreshold: 0.001,
  },

  // Instant tactile micro-compression on touch-down
  pressDown: {
    damping: 24,
    stiffness: 460,
    mass: 0.65,
    overshootClamping: false,
    restDisplacementThreshold: 0.001,
    restSpeedThreshold: 0.001,
  },

  // Critically damped iOS sheet & modal spring (smooth, zero abrupt bounce)
  criticallyDamped: {
    damping: 28,
    stiffness: 290,
    mass: 0.9,
    overshootClamping: true,
    restDisplacementThreshold: 0.001,
    restSpeedThreshold: 0.001,
  },

  // Liquid screen entrance curve
  gentle: {
    damping: 24,
    stiffness: 220,
    mass: 0.85,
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
 * Apple-style fluid pressable with native spring compression, continuous curvature,
 * and immediate haptic feedback.
 */
const ApplePressableComponent: React.FC<ApplePressableProps> = ({
  onPress,
  onLongPress,
  children,
  style,
  activeScale = 0.955,
  activeOpacity = 0.9,
  disabled = false,
  haptic = true,
}) => {
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const opacityAnim = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    if (disabled) return;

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

    if (haptic && Platform.OS !== 'web') {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      } catch {}
    }
  };

  const handlePressOut = () => {
    if (disabled) return;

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

export const ApplePressable: React.FC<ApplePressableProps> = ApplePressableComponent;

interface AppleCardProps extends ViewProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  glass?: boolean;
}

const AppleCardComponent: React.FC<AppleCardProps> = ({
  children,
  style,
  glass = false,
  ...props
}) => {
  return (
    <View style={[styles.appleCard, glass && styles.glassCard, style]} {...props}>
      {children}
    </View>
  );
};

export const AppleCard: React.FC<AppleCardProps> = AppleCardComponent;

/**
 * LiquidScreen: Smooth iOS-grade entrance spring re-triggered cleanly on tab/screen focus
 * so every tab switch glides effortlessly without flicker or blank flashes.
 */
const LiquidScreenComponent: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle> }> = ({
  children,
  style,
}) => {
  const opacityAnim = useRef(new Animated.Value(0.92)).current;
  const translateYAnim = useRef(new Animated.Value(12)).current;
  const scaleAnim = useRef(new Animated.Value(0.988)).current;

  const runEntrance = useCallback(() => {
    opacityAnim.setValue(0.88);
    translateYAnim.setValue(12);
    scaleAnim.setValue(0.988);

    Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 240,
        useNativeDriver: true,
      }),
      Animated.spring(translateYAnim, {
        toValue: 0,
        ...ApplePhysics.gentle,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        ...ApplePhysics.gentle,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacityAnim, scaleAnim, translateYAnim]);

  useFocusEffect(
    useCallback(() => {
      runEntrance();
    }, [runEntrance])
  );

  return (
    <Animated.View
      style={[
        {
          flex: 1,
          opacity: opacityAnim,
          transform: [{ translateY: translateYAnim }, { scale: scaleAnim }],
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
};

export const LiquidScreen: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle> }> = LiquidScreenComponent;

/**
 * LiquidEntrance: Staggered spring entrance for dashboard/tag/profile cards.
 */
export const LiquidEntrance: React.FC<{
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}> = ({ children, delay = 0, distance = 16, style }) => {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(distance)).current;
  const scale = useRef(new Animated.Value(0.975)).current;

  useEffect(() => {
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 280,
        delay,
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        delay,
        ...ApplePhysics.gentle,
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        delay,
        ...ApplePhysics.gentle,
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [delay, distance, opacity, scale, translateY]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
};

/**
 * LiquidBottomSheet: Butter-smooth iOS spring bottom sheet modal with translucent backdrop fade.
 */
export const LiquidBottomSheet: React.FC<{
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
}> = ({ visible, onClose, children, sheetStyle }) => {
  const isIOS = Platform.OS === 'ios';
  const [renderModal, setRenderModal] = useState(visible);
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const sheetTranslateY = useRef(new Animated.Value(Dimensions.get('window').height * 0.7)).current;

  useEffect(() => {
    if (isIOS) return;
    if (visible) {
      setRenderModal(true);
      backdropOpacity.setValue(0);
      sheetTranslateY.setValue(Dimensions.get('window').height * 0.6);

      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.spring(sheetTranslateY, {
          toValue: 0,
          ...ApplePhysics.criticallyDamped,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (renderModal) {
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(sheetTranslateY, {
          toValue: Dimensions.get('window').height * 0.65,
          duration: 200,
          useNativeDriver: true,
        }),
      ]).start(() => {
        setRenderModal(false);
      });
    }
  }, [visible, isIOS]);

  if (isIOS) {
    if (!visible) return null;
    return (
      <Modal
        visible={visible}
        transparent={false}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={onClose}
      >
        <View style={[styles.iosPageSheetRoot, sheetStyle]}>{children}</View>
      </Modal>
    );
  }

  if (!renderModal) return null;

  return (
    <Modal visible={renderModal} transparent animationType="none" onRequestClose={onClose}>
      <View style={styles.sheetRoot}>
        <Animated.View style={[styles.sheetBackdrop, { opacity: backdropOpacity }]}>
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        </Animated.View>
        <Animated.View style={[styles.sheetContainer, sheetStyle, { transform: [{ translateY: sheetTranslateY }] }]}>
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  squircleContainer: {
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
  },
  appleCard: {
    backgroundColor: '#141418',
    borderRadius: 24,
    ...(Platform.OS === 'ios' ? { borderCurve: 'continuous' as any } : {}),
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.4,
    shadowRadius: 20,
    elevation: 5,
    borderWidth: 1,
    borderColor: 'rgba(246, 211, 101, 0.22)',
  },
  glassCard: {
    backgroundColor: 'rgba(20, 20, 24, 0.9)',
    borderColor: 'rgba(246, 211, 101, 0.28)',
  },
  sheetRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
  },
  sheetContainer: {
    width: '100%',
  },
  iosPageSheetRoot: {
    flex: 1,
    backgroundColor: '#141418',
    justifyContent: 'flex-start',
  },
});

export default ApplePressable;
