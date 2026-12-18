import React, { useMemo } from 'react';
import { Tabs } from 'expo-router';
import { View, Text, StyleSheet, Platform, Pressable } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  useReducedMotion,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useAuth } from '../../../context/AuthContext';
import { IOS_SPRINGS, THEME } from '../../../constants/theme';

const renderHomeTabIcon = ({ color, size }: { color: any; size: number }) => (
  <Ionicons name="home-outline" size={size} color={color} />
);

const renderTagsTabIcon = ({ color, size }: { color: any; size: number }) => (
  <Ionicons name="pricetag-outline" size={size} color={color} />
);

const renderProfileTabIcon = ({ color, size }: { color: any; size: number }) => (
  <Ionicons name="person-outline" size={size} color={color} />
);

const AppleTabButton = (props: any) => {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const { onPress, onPressIn, onPressOut, style, children, ...rest } = props;

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  return (
    <Pressable
      {...rest}
      style={[style, { flex: 1 }]}
      onPress={(e) => {
        if (Platform.OS !== 'web') {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
        onPress?.(e);
      }}
      onPressIn={(e) => {
        if (!reducedMotion) {
          scale.set(withSpring(0.92, IOS_SPRINGS.pressDown));
        }
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        if (!reducedMotion) {
          scale.set(withSpring(1, IOS_SPRINGS.snappy));
        }
        onPressOut?.(e);
      }}
    >
      <Animated.View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center' }, animStyle]}>
        {children}
      </Animated.View>
    </Pressable>
  );
};

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const tabBottomPadding = Math.max(insets.bottom, Platform.OS === 'android' ? 12 : 8);
  const tabBarHeight = 58 + tabBottomPadding;

  const { messages } = useAuth();
  const unreadCount = useMemo(
    () => messages.filter((m: any) => m.status !== 'read' && m.senderRole === 'scanner').length,
    [messages]
  );

  return (
    <Tabs
      backBehavior="history"
      detachInactiveScreens={false}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: THEME.bg },
        tabBarStyle: [
          styles.tabBar,
          {
            height: tabBarHeight,
            paddingBottom: tabBottomPadding,
            paddingTop: 8,
          },
        ],
        tabBarActiveTintColor: THEME.gold,
        tabBarInactiveTintColor: '#71717A',
        tabBarLabelStyle: styles.tabLabel,
        tabBarButton: (props) => <AppleTabButton {...props} />,
        lazy: false,
        freezeOnBlur: false,
        animation: 'fade',
        transitionSpec: {
          animation: 'timing',
          config: { duration: 100 },
        },
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Home',
          tabBarIcon: renderHomeTabIcon,
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: 'Messages',
          tabBarIcon: ({ color, size }) => (
            <View>
              <Ionicons name="chatbubble-outline" size={size} color={color} />
              {unreadCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
                </View>
              )}
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="scanner"
        options={{
          title: '',
          tabBarIcon: ({ focused }) => (
            <View style={styles.floatingButtonContainer}>
              <View style={[styles.floatingButton, focused && styles.floatingButtonFocused]}>
                <Ionicons name="scan-outline" size={24} color={THEME.gold} />
              </View>
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="tags"
        options={{
          title: 'Tags',
          tabBarIcon: renderTagsTabIcon,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: renderProfileTabIcon,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: THEME.tabBarBg,
    borderTopWidth: 1,
    borderTopColor: THEME.goldBorder,
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -8 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
    elevation: 20,
  },
  tabLabel: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  badge: {
    position: 'absolute',
    top: -6,
    right: -10,
    backgroundColor: THEME.goldDark,
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: THEME.tabBarBg,
  },
  badgeText: { color: THEME.inkOnGold, fontSize: 10, fontWeight: '800' },
  floatingButtonContainer: {
    top: -10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  floatingButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(17, 17, 22, 0.68)',
    borderWidth: 1.5,
    borderColor: 'rgba(246, 211, 101, 0.58)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
  },
  floatingButtonFocused: {
    backgroundColor: 'rgba(246, 211, 101, 0.16)',
    borderColor: THEME.gold,
  },
});
