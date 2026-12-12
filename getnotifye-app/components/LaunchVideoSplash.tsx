import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  AppState,
  DeviceEventEmitter,
  Image,
  LayoutChangeEvent,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as SplashScreen from 'expo-splash-screen';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import { THEME } from '../constants/theme';

const LAUNCH_VIDEO_SOURCE = require('../assets/launch-reveal.mp4');
const BRAND_LOGO_SOURCE = require('../assets/logo.png');

const FIRST_FRAME_FALLBACK_MS = 1500;
const STALL_TIMEOUT_MS = 2200;
const STALL_POLL_INTERVAL_MS = 550;
const MAX_PLAYBACK_WATCHDOG_MS = 7500;
const STATIC_FALLBACK_HOLD_MS = 1100;
const REDUCED_MOTION_HOLD_MS = 800;

type FallbackReason =
  | 'reduced_motion'
  | 'player_error'
  | 'play_exception'
  | 'first_frame_timeout'
  | 'playback_stall';

// Guarantees the intro reveal plays only once per cold process launch.
let hasCompletedLaunchAnimationThisProcess = false;

export const hasLaunchAnimationFinished = () => hasCompletedLaunchAnimationThisProcess;

interface LaunchVideoSplashProps {
  /** Set true when cold-booting directly into an urgent incoming call so the user is never delayed. */
  forceSkip?: boolean;
  onFinish: () => void;
}

export const LaunchVideoSplash: React.FC<LaunchVideoSplashProps> = ({ forceSkip = false, onFinish }) => {
  const reducedMotion = useReducedMotion();

  const [dismissed, setDismissed] = useState(hasCompletedLaunchAnimationThisProcess);
  const [showStaticFallback, setShowStaticFallback] = useState(false);
  const [videoDetached, setVideoDetached] = useState(false);
  const [isFadingOut, setIsFadingOut] = useState(false);

  const opacity = useSharedValue(1);
  const playerReadyRef = useRef(false);
  const surfaceReadyRef = useRef(false);
  const playbackTriggeredRef = useRef(false);
  const firstFrameRenderedRef = useRef(false);
  const fallbackActiveRef = useRef(false);
  const finishingRef = useRef(false);
  const nativeSplashHiddenRef = useRef(false);

  const lastMediaTimeRef = useRef(0);
  const lastProgressWallMsRef = useRef(0);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallbackHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const overlayAnimStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
  }));

  const restoreSystemBars = useCallback(() => {
    if (Platform.OS === 'android') {
      try {
        NavigationBar.setHidden(false);
        NavigationBar.setStyle('light');
      } catch {}
    }
  }, []);

  const hideNativeSplashSafely = useCallback(() => {
    if (nativeSplashHiddenRef.current) return;
    nativeSplashHiddenRef.current = true;
    try {
      SplashScreen.hideAsync().catch(() => {});
    } catch {}
  }, []);

  const notifyFinished = useCallback(() => {
    DeviceEventEmitter.emit('launch-splash-finished');
    onFinish();
  }, [onFinish]);

  const completeAndUnmount = useCallback((immediate = false) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    hasCompletedLaunchAnimationThisProcess = true;

    if (fallbackHoldTimerRef.current) {
      clearTimeout(fallbackHoldTimerRef.current);
      fallbackHoldTimerRef.current = null;
    }

    hideNativeSplashSafely();
    restoreSystemBars();

    if (immediate) {
      setVideoDetached(true);
      setDismissed(true);
      notifyFinished();
      return;
    }

    setIsFadingOut(true);
    const fadeMs = reducedMotion ? 160 : 420;

    requestAnimationFrame(() => {
      opacity.set(withTiming(0, { duration: fadeMs, easing: Easing.out(Easing.cubic) }));
      fadeTimerRef.current = setTimeout(() => {
        setVideoDetached(true);
        setDismissed(true);
        notifyFinished();
      }, fadeMs + 20);
    });
  }, [hideNativeSplashSafely, notifyFinished, opacity, reducedMotion, restoreSystemBars]);

  // Configure player strictly muted; playback is gated until both player ready + surface attached.
  const player = useVideoPlayer(LAUNCH_VIDEO_SOURCE, (instance) => {
    instance.loop = false;
    instance.muted = true;
    instance.volume = 0;
    instance.audioMixingMode = 'mixWithOthers';
    instance.timeUpdateEventInterval = 0.5;
  });

  const playerRef = useRef(player);
  useEffect(() => {
    playerRef.current = player;
  }, [player]);

  const activateStaticFallback = useCallback(
    (reason: FallbackReason) => {
      if (finishingRef.current || fallbackActiveRef.current) return;
      fallbackActiveRef.current = true;

      try {
        player.pause();
      } catch {}

      setVideoDetached(true);
      setShowStaticFallback(true);
      hideNativeSplashSafely();

      const holdMs = reason === 'reduced_motion' ? REDUCED_MOTION_HOLD_MS : STATIC_FALLBACK_HOLD_MS;
      fallbackHoldTimerRef.current = setTimeout(() => {
        fallbackHoldTimerRef.current = null;
        completeAndUnmount(false);
      }, holdMs);
    },
    [completeAndUnmount, hideNativeSplashSafely, player]
  );

  const tryStartPlayback = useCallback(() => {
    if (
      finishingRef.current ||
      fallbackActiveRef.current ||
      playbackTriggeredRef.current ||
      forceSkip ||
      reducedMotion ||
      hasCompletedLaunchAnimationThisProcess
    ) {
      return;
    }
    if (!playerReadyRef.current || !surfaceReadyRef.current) {
      return;
    }

    playbackTriggeredRef.current = true;
    requestAnimationFrame(() => {
      if (finishingRef.current || fallbackActiveRef.current) return;
      try {
        const activePlayer = playerRef.current;
        activePlayer.muted = true;
        activePlayer.volume = 0;
        activePlayer.currentTime = 0;
        activePlayer.play();
        lastMediaTimeRef.current = 0;
        lastProgressWallMsRef.current = Date.now();
      } catch {
        activateStaticFallback('play_exception');
      }
    });
  }, [activateStaticFallback, forceSkip, reducedMotion]);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
      if (fallbackHoldTimerRef.current) clearTimeout(fallbackHoldTimerRef.current);
      try {
        player.pause();
      } catch {}
    };
  }, [player]);

  // Hide Android system navigation bar cleanly during fullscreen launch splash
  useEffect(() => {
    if (dismissed) return;
    if (Platform.OS === 'android') {
      try {
        NavigationBar.setHidden(true);
      } catch {}
    }
    return () => {
      restoreSystemBars();
    };
  }, [dismissed, restoreSystemBars]);

  // Immediate bypass when an urgent cold-boot incoming call wakes the app
  useEffect(() => {
    if (forceSkip && !finishingRef.current) {
      try {
        player.pause();
      } catch {}
      completeAndUnmount(true);
    }
  }, [forceSkip, player, completeAndUnmount]);

  // Respect system Reduce Motion preference with the static branded Obsidian splash
  useEffect(() => {
    if (dismissed || forceSkip || !reducedMotion) return;
    activateStaticFallback('reduced_motion');
  }, [dismissed, forceSkip, reducedMotion, activateStaticFallback]);

  // Manage player lifecycle, 1.5s first-frame fallback, stall detection, and hard safety cap
  useEffect(() => {
    if (dismissed || forceSkip || reducedMotion) return;

    if (player.status === 'readyToPlay') {
      playerReadyRef.current = true;
      tryStartPlayback();
    } else if (player.status === 'error') {
      activateStaticFallback('player_error');
      return;
    }

    const endSub = player.addListener('playToEnd', () => {
      completeAndUnmount(false);
    });

    const playingSub = player.addListener('playingChange', ({ isPlaying }) => {
      if (isPlaying) {
        lastProgressWallMsRef.current = Date.now();
      }
    });

    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') {
        playerReadyRef.current = true;
        try {
          const activePlayer = playerRef.current;
          activePlayer.muted = true;
          activePlayer.volume = 0;
        } catch {}
        tryStartPlayback();
      } else if (status === 'error') {
        activateStaticFallback('player_error');
      }
    });

    const timeSub = player.addListener('timeUpdate', ({ currentTime }) => {
      if (currentTime > lastMediaTimeRef.current + 0.05) {
        lastMediaTimeRef.current = currentTime;
        lastProgressWallMsRef.current = Date.now();
      }
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' && !finishingRef.current) {
        try {
          player.pause();
        } catch {}
        completeAndUnmount(true);
      }
    });

    // If first frame never renders within 1.5s, hide native splash and show static branded fallback
    const firstFrameFallbackTimer = setTimeout(() => {
      if (!firstFrameRenderedRef.current && !fallbackActiveRef.current && !finishingRef.current) {
        activateStaticFallback('first_frame_timeout');
      }
    }, FIRST_FRAME_FALLBACK_MS);

    // Detect mid-playback stalls on constrained Android decoders and recover gracefully
    const stallCheckInterval = setInterval(() => {
      if (
        !firstFrameRenderedRef.current ||
        fallbackActiveRef.current ||
        finishingRef.current ||
        !lastProgressWallMsRef.current
      ) {
        return;
      }
      if (Date.now() - lastProgressWallMsRef.current >= STALL_TIMEOUT_MS) {
        activateStaticFallback('playback_stall');
      }
    }, STALL_POLL_INTERVAL_MS);

    // Hard safety cap (~5.0s video + startup/decode slack) so startup is never blocked
    const maxPlaybackWatchdog = setTimeout(() => {
      completeAndUnmount(false);
    }, MAX_PLAYBACK_WATCHDOG_MS);

    return () => {
      endSub.remove();
      playingSub.remove();
      statusSub.remove();
      timeSub.remove();
      appStateSub.remove();
      clearTimeout(firstFrameFallbackTimer);
      clearInterval(stallCheckInterval);
      clearTimeout(maxPlaybackWatchdog);
    };
  }, [
    player,
    dismissed,
    forceSkip,
    reducedMotion,
    tryStartPlayback,
    activateStaticFallback,
    completeAndUnmount,
  ]);

  const handleVideoLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0 && !surfaceReadyRef.current) {
        surfaceReadyRef.current = true;
        tryStartPlayback();
      }
    },
    [tryStartPlayback]
  );

  const handleFirstFrameRender = useCallback(() => {
    if (fallbackActiveRef.current || finishingRef.current) return;
    firstFrameRenderedRef.current = true;
    lastProgressWallMsRef.current = Date.now();
    hideNativeSplashSafely();
  }, [hideNativeSplashSafely]);

  if (dismissed || hasCompletedLaunchAnimationThisProcess) {
    return null;
  }

  return (
    <Animated.View
      style={[
        styles.overlay,
        showStaticFallback ? styles.overlayObsidian : styles.overlayVideoBackdrop,
        overlayAnimStyle,
      ]}
      pointerEvents={isFadingOut ? 'none' : 'auto'}
    >
      <StatusBar hidden={true} style="light" />
      {!videoDetached && !showStaticFallback && (
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          nativeControls={false}
          allowsPictureInPicture={false}
          startsPictureInPictureAutomatically={false}
          useExoShutter={false}
          surfaceType="textureView"
          onLayout={handleVideoLayout}
          onFirstFrameRender={handleFirstFrameRender}
        />
      )}
      {showStaticFallback && (
        <View style={styles.brandedFallbackContainer}>
          <View style={styles.logoCard}>
            <Image
              source={BRAND_LOGO_SOURCE}
              style={styles.brandLogo}
              resizeMode="contain"
              accessibilityLabel="GetNotifye"
            />
          </View>
          <View style={styles.goldDivider} />
          <Text style={styles.brandTagline}>WE SIMPLIFY YOUR DAILY LYF</Text>
        </View>
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    elevation: 9999,
    justifyContent: 'center',
    alignItems: 'center',
  },
  overlayVideoBackdrop: {
    backgroundColor: '#000000',
  },
  overlayObsidian: {
    backgroundColor: THEME.bg,
  },
  brandedFallbackContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  logoCard: {
    backgroundColor: '#000000',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: THEME.goldBorder,
    paddingHorizontal: 26,
    paddingVertical: 14,
    marginBottom: 20,
  },
  brandLogo: {
    width: 210,
    height: 118,
  },
  goldDivider: {
    width: 44,
    height: 2,
    borderRadius: 1,
    backgroundColor: THEME.goldDark,
    marginBottom: 14,
    opacity: 0.85,
  },
  brandTagline: {
    color: THEME.goldMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2.2,
    textAlign: 'center',
  },
});
