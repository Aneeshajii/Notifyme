import { Platform } from 'react-native';

export const GOLD_GRADIENT = ['#F6D365', '#D4AF37'] as const;
export const GOLD_GRADIENT_SUBTLE = ['rgba(246, 211, 101, 0.20)', 'rgba(212, 175, 55, 0.06)'] as const;
export const OBSIDIAN_CARD_GRADIENT = ['#17171D', '#111115'] as const;

export const IOS_SPRINGS = {
  pressDown: {
    damping: 26,
    stiffness: 520,
    mass: 0.5,
  },
  snappy: {
    damping: 22,
    stiffness: 420,
    mass: 0.65,
  },
  gentle: {
    damping: 22,
    stiffness: 320,
    mass: 0.75,
  },
  criticallyDamped: {
    damping: 32,
    stiffness: 380,
    mass: 0.7,
    overshootClamping: true,
  },
} as const;

export const THEME = {
  // Core canvas & surfaces
  bg: '#0B0B0E',
  bgDeep: '#070709',
  surface: '#141418',
  surfaceElevated: '#1A1A20',
  inputBg: '#0F0F13',
  tabBarBg: '#0E0E12',

  // Gold accents
  gold: '#F6D365',
  goldDark: '#D4AF37',
  goldMuted: '#B89535',
  goldTint: 'rgba(246, 211, 101, 0.12)',
  goldTintStrong: 'rgba(246, 211, 101, 0.20)',
  goldBorder: 'rgba(246, 211, 101, 0.22)',
  goldBorderStrong: 'rgba(246, 211, 101, 0.42)',
  goldGlow: 'rgba(246, 211, 101, 0.14)',

  // Borders & hairlines
  borderSubtle: 'rgba(255, 255, 255, 0.08)',
  borderLight: 'rgba(255, 255, 255, 0.14)',

  // Typography
  textPrimary: '#F8FAFC',
  textSecondary: '#9CA3AF',
  textMuted: '#6B7280',
  inkOnGold: '#0B0B0E',
  inkMutedOnGold: 'rgba(11, 11, 14, 0.72)',

  // Status colors
  success: '#22C55E',
  successTint: 'rgba(34, 197, 94, 0.16)',
  danger: '#EF4444',
  dangerTint: 'rgba(239, 68, 68, 0.14)',
  warning: '#F59E0B',
  warningTint: 'rgba(245, 158, 11, 0.16)',

  // Font families
  serifFont: Platform.select({
    ios: 'Georgia',
    android: 'serif',
    default: 'serif',
  }),
} as const;

export const CARD_SHADOW = Platform.select({
  ios: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
  },
  android: {
    elevation: 2,
  },
  default: {},
});

export const GOLD_GLOW_SHADOW = Platform.select({
  ios: {
    shadowColor: '#D4AF37',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
  },
  android: {
    elevation: 8,
  },
  default: {},
});
