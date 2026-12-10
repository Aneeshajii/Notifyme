import React, { useEffect, useCallback, useState } from 'react';
import {
  StyleSheet,
  ViewStyle,
  StyleProp,
  Pressable,
  Platform,
  View,
  ViewProps,
  Modal,
  Dimensions,
  TouchableOpacity,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  useReducedMotion,
  FadeIn,
  FadeInDown,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { IOS_SPRINGS } from '../constants/theme';

/**
 * Shared iOS HIG harmonic oscillator springs re-exported for consistent usage.
 */
export const ApplePhysics = IOS_SPRINGS;

const MAX_STAGGERED_LIST_ITEMS = 6;

interface ApplePressableProps {
  onPress?: () => void;
  onLongPress?: () => void;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  activeScale?: number;
  activeOpacity?: number;
  disabled?: boolean;
  haptic?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: 'button' | 'link' | 'none' | 'text';
}

const ReanimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * Shared pressable with Reanimated 4 UI-thread spring scale (~0.97)
 * and Reduce Motion fallback (simple opacity fade).
 */
export const ApplePressable: React.FC<ApplePressableProps> = ({
  onPress,
  onLongPress,
  children,
  style,
  activeScale = 0.97,
  disabled = false,
  haptic = false,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole,
}) => {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  const handlePressIn = useCallback(() => {
    if (disabled) return;
    if (!reducedMotion) {
      scale.set(withSpring(activeScale, IOS_SPRINGS.pressDown));
    }

    if (haptic && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  }, [disabled, reducedMotion, activeScale, haptic, scale]);

  const handlePressOut = useCallback(() => {
    if (disabled) return;
    if (!reducedMotion) {
      scale.set(withSpring(1, IOS_SPRINGS.snappy));
    }
  }, [disabled, reducedMotion, scale]);

  return (
    <ReanimatedPressable
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityRole={accessibilityRole}
      style={[styles.squircleContainer, style, animatedStyle]}
    >
      {children}
    </ReanimatedPressable>
  );
};

interface AppleCardProps extends ViewProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  glass?: boolean;
}

export const AppleCard: React.FC<AppleCardProps> = ({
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

/**
 * LiquidScreen: Zero-overhead container so native tab fade and stack push/pop
 * run on the GPU without JS focus replay hitches on back navigation.
 */
export const LiquidScreen: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle> }> = ({
  children,
  style,
}) => {
  return <View style={[{ flex: 1 }, style]}>{children}</View>;
};

/**
 * LiquidEntrance: Crisp, fast section entrance respecting Reduce Motion.
 */
export const LiquidEntrance: React.FC<{
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}> = ({ children, delay = 0, distance = 6, style }) => {
  const reducedMotion = useReducedMotion();
  const cappedDelay = Math.min(delay, 45);
  const cappedDistance = Math.min(distance, 6);

  if (reducedMotion) {
    return (
      <Animated.View entering={FadeIn.duration(110)} style={style}>
        {children}
      </Animated.View>
    );
  }

  return (
    <Animated.View
      entering={FadeInDown.delay(cappedDelay)
        .duration(140)
        .springify()
        .damping(IOS_SPRINGS.snappy.damping)
        .stiffness(IOS_SPRINGS.snappy.stiffness)
        .mass(IOS_SPRINGS.snappy.mass)
        .withInitialValues({ transform: [{ translateY: cappedDistance }] })}
      style={style}
    >
      {children}
    </Animated.View>
  );
};

/**
 * LiquidListItem: Fast staggered FadeInDown for list rows, capped at MAX_STAGGERED_LIST_ITEMS
 * so long lists render immediately without backlog. Falls back to FadeIn for Reduce Motion.
 */
export const LiquidListItem: React.FC<{
  children: React.ReactNode;
  index: number;
  style?: StyleProp<ViewStyle>;
}> = ({ children, index, style }) => {
  const reducedMotion = useReducedMotion();

  if (index >= MAX_STAGGERED_LIST_ITEMS) {
    return <View style={style}>{children}</View>;
  }

  if (reducedMotion) {
    return (
      <Animated.View entering={FadeIn.duration(110)} style={style}>
        {children}
      </Animated.View>
    );
  }

  return (
    <Animated.View
      entering={FadeInDown.delay(index * 20)
        .duration(130)
        .springify()
        .damping(IOS_SPRINGS.snappy.damping)
        .stiffness(IOS_SPRINGS.snappy.stiffness)
        .mass(IOS_SPRINGS.snappy.mass)}
      style={style}
    >
      {children}
    </Animated.View>
  );
};

/**
 * LiquidBottomSheet: Uses native iOS `pageSheet` on iOS and Reanimated spring
 * bottom sheet with translucent backdrop on Android (or fade under Reduce Motion).
 */
export const LiquidBottomSheet: React.FC<{
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
}> = ({ visible, onClose, children, sheetStyle }) => {
  const isIOS = Platform.OS === 'ios';
  const reducedMotion = useReducedMotion();
  const [renderModal, setRenderModal] = useState(visible);
  const backdropOpacity = useSharedValue(0);
  const sheetTranslateY = useSharedValue(Dimensions.get('window').height * 0.7);

  useEffect(() => {
    if (isIOS) return;
    let rafId: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (visible) {
      rafId = requestAnimationFrame(() => setRenderModal(true));
      backdropOpacity.set(withTiming(1, { duration: 120 }));
      sheetTranslateY.set(reducedMotion ? 0 : Dimensions.get('window').height * 0.45);
      if (!reducedMotion) {
        sheetTranslateY.set(withSpring(0, IOS_SPRINGS.criticallyDamped));
      }
    } else if (renderModal) {
      backdropOpacity.set(withTiming(0, { duration: 110 }));
      if (!reducedMotion) {
        sheetTranslateY.set(withTiming(Dimensions.get('window').height * 0.55, { duration: 120 }));
      }
      timer = setTimeout(() => setRenderModal(false), 125);
    }
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (timer) clearTimeout(timer);
    };
  }, [visible, isIOS, reducedMotion, renderModal, backdropOpacity, sheetTranslateY]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.get(),
  }));

  const sheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.get() }],
  }));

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
        <Animated.View style={[styles.sheetBackdrop, backdropStyle]}>
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        </Animated.View>
        <Animated.View style={[styles.sheetContainer, sheetStyle, sheetAnimStyle]}>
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
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: Platform.OS === 'android' ? 2 : 5,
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
