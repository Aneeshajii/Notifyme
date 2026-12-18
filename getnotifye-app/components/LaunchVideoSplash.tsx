import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  AppState,
  DeviceEventEmitter,
  Dimensions,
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
const LOAD_READY_TIMEOUT_MS = 4000;
const STALL_TIMEOUT_MS = 2200;
const STALL_POLL_INTERVAL_MS = 550;
const MAX_PLAYBACK_WATCHDOG_MS = 9000;
const STATIC_FALLBACK_HOLD_MS = 1100;
const REDUCED_MOTION_HOLD_MS = 800;

// TEMP_SPLASH_DIAGNOSTICS: remove this block once Samsung A-series device verification is complete
const SPLASH_LOG_TAG = '[LaunchVideoSplash]';

type FallbackReason =
  | 'reduced_motion'
  | 'player_error'
  | 'play_exception'
  | 'load_ready_timeout'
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
  const mountTimeMsRef = useRef<number | null>(null);
  const playerReadyRef = useRef(false);
  const surfaceReadyRef = useRef(false);
  const playbackTriggeredRef = useRef(false);
  const firstFrameRenderedRef = useRef(false);
  const fallbackActiveRef = useRef(false);
  const finishingRef = useRef(false);
  const nativeSplashHiddenRef = useRef(false);
  const firstFrameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const logDiag = useCallback((event: string, data?: Record<string, unknown>, level: 'log' | 'warn' = 'log') => {
    const now = Date.now();
    if (mountTimeMsRef.current === null) {
      mountTimeMsRef.current = now;
    }
    const elapsedMs = now - mountTimeMsRef.current;
    const payload = { elapsedMs, ...(data || {}) };
    if (level === 'warn') {
      console.warn(`${SPLASH_LOG_TAG} ${event}`, JSON.stringify(payload));
    } else {
      console.log(`${SPLASH_LOG_TAG} ${event}`, JSON.stringify(payload));
    }
  }, []);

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

  const hideNativeSplashSafely = useCallback((trigger = 'unknown') => {
    if (nativeSplashHiddenRef.current) return;
    nativeSplashHiddenRef.current = true;
    logDiag('nativeSplashHidden', { trigger });
    try {
      SplashScreen.hideAsync().catch(() => {});
    } catch {}
  }, [logDiag]);

  const notifyFinished = useCallback(() => {
    DeviceEventEmitter.emit('launch-splash-finished');
    onFinish();
  }, [onFinish]);

  const completeAndUnmount = useCallback((immediate = false, reason = 'normal') => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    hasCompletedLaunchAnimationThisProcess = true;

    logDiag('completeAndUnmount', {
      immediate,
      reason,
      usedFallback: fallbackActiveRef.current,
      firstFrameRendered: firstFrameRenderedRef.current,
      lastMediaTimeSec: Number(lastMediaTimeRef.current.toFixed(2)),
    });

    if (fallbackHoldTimerRef.current) {
      clearTimeout(fallbackHoldTimerRef.current);
      fallbackHoldTimerRef.current = null;
    }

    hideNativeSplashSafely(`complete:${reason}`);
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
  }, [hideNativeSplashSafely, logDiag, notifyFinished, opacity, reducedMotion, restoreSystemBars]);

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
    (reason: FallbackReason, detail?: string) => {
      if (finishingRef.current || fallbackActiveRef.current) return;
      fallbackActiveRef.current = true;

      logDiag(
        'fallbackTriggered',
        {
          reason,
          detail: detail || null,
          playerReady: playerReadyRef.current,
          surfaceReady: surfaceReadyRef.current,
          playbackTriggered: playbackTriggeredRef.current,
          firstFrameRendered: firstFrameRenderedRef.current,
          lastMediaTimeSec: Number(lastMediaTimeRef.current.toFixed(2)),
        },
        reason === 'reduced_motion' ? 'log' : 'warn'
      );

      try {
        player.pause();
      } catch {}

      setVideoDetached(true);
      setShowStaticFallback(true);
      hideNativeSplashSafely(`fallback:${reason}`);

      const holdMs = reason === 'reduced_motion' ? REDUCED_MOTION_HOLD_MS : STATIC_FALLBACK_HOLD_MS;
      fallbackHoldTimerRef.current = setTimeout(() => {
        fallbackHoldTimerRef.current = null;
        completeAndUnmount(false, `fallback:${reason}`);
      }, holdMs);
    },
    [completeAndUnmount, hideNativeSplashSafely, logDiag, player]
  );

  const tryStartPlayback = useCallback((trigger: string) => {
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
      logDiag('playWaiting', {
        trigger,
        playerReady: playerReadyRef.current,
        surfaceReady: surfaceReadyRef.current,
      });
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
        logDiag('playTriggered', {
          trigger,
          muted: activePlayer.muted,
          volume: activePlayer.volume,
          status: activePlayer.status,
        });
        if (firstFrameTimerRef.current) clearTimeout(firstFrameTimerRef.current);
        firstFrameTimerRef.current = setTimeout(() => {
          if (!firstFrameRenderedRef.current && !fallbackActiveRef.current && !finishingRef.current) {
            activateStaticFallback('first_frame_timeout', `no_first_frame_after_${FIRST_FRAME_FALLBACK_MS}ms_post_play`);
          }
        }, FIRST_FRAME_FALLBACK_MS);
      } catch (err: any) {
        activateStaticFallback('play_exception', err?.message || String(err));
      }
    });
  }, [activateStaticFallback, forceSkip, logDiag, reducedMotion]);

  useEffect(() => {
    const win = Dimensions.get('window');
    logDiag('mounted', {
      platform: Platform.OS,
      osVersion: Platform.Version,
      window: `${Math.round(win.width)}x${Math.round(win.height)}`,
      reducedMotion,
      forceSkip,
      surfaceType: 'textureView',
      contentFit: 'contain',
      alreadyCompleted: hasCompletedLaunchAnimationThisProcess,
    });
    return () => {
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
      if (fallbackHoldTimerRef.current) clearTimeout(fallbackHoldTimerRef.current);
      try {
        player.pause();
      } catch {}
    };
  }, [forceSkip, logDiag, player, reducedMotion]);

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
      completeAndUnmount(true, 'force_skip');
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

    logDiag('initialPlayerStatus', { status: player.status, playing: player.playing });
    if (player.status === 'readyToPlay') {
      playerReadyRef.current = true;
      tryStartPlayback('initial_readyToPlay');
    } else if (player.status === 'error') {
      activateStaticFallback('player_error', 'initial_status_error');
      return;
    }

    const endSub = player.addListener('playToEnd', () => {
      logDiag('playToEnd', { durationSec: Number((player.duration || 0).toFixed(2)) });
      completeAndUnmount(false, 'playToEnd');
    });

    const playingSub = player.addListener('playingChange', ({ isPlaying, oldIsPlaying }) => {
      logDiag('playingChange', { oldIsPlaying: Boolean(oldIsPlaying), isPlaying });
      if (isPlaying) {
        lastProgressWallMsRef.current = Date.now();
      }
    });

    const statusSub = player.addListener('statusChange', ({ status, oldStatus, error }) => {
      logDiag(
        'statusChange',
        {
          oldStatus: oldStatus || null,
          status,
          error: error?.message || null,
        },
        status === 'error' ? 'warn' : 'log'
      );
      if (status === 'readyToPlay') {
        playerReadyRef.current = true;
        try {
          const activePlayer = playerRef.current;
          activePlayer.muted = true;
          activePlayer.volume = 0;
        } catch {}
        tryStartPlayback('statusChange_readyToPlay');
      } else if (status === 'error') {
        activateStaticFallback('player_error', error?.message || 'unknown_player_error');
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
        completeAndUnmount(true, 'app_backgrounded');
      }
    });

    // If player + surface never trigger playback within 4s (e.g. corrupt codec or stalled init),
    // show static branded fallback. Once play() triggers, tryStartPlayback enforces the 1.5s first-frame timer.
    const loadReadyFallbackTimer = setTimeout(() => {
      if (!playbackTriggeredRef.current && !firstFrameRenderedRef.current && !fallbackActiveRef.current && !finishingRef.current) {
        activateStaticFallback('load_ready_timeout', `not_ready_after_${LOAD_READY_TIMEOUT_MS}ms`);
      }
    }, LOAD_READY_TIMEOUT_MS);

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
      const stalledForMs = Date.now() - lastProgressWallMsRef.current;
      if (stalledForMs >= STALL_TIMEOUT_MS) {
        activateStaticFallback('playback_stall', `stalled_${stalledForMs}ms_at_${lastMediaTimeRef.current.toFixed(2)}s`);
      }
    }, STALL_POLL_INTERVAL_MS);

    // Hard safety cap (~5.0s video + startup/decode slack) so startup is never blocked
    const maxPlaybackWatchdog = setTimeout(() => {
      logDiag('maxPlaybackWatchdog', {
        firstFrameRendered: firstFrameRenderedRef.current,
        lastMediaTimeSec: Number(lastMediaTimeRef.current.toFixed(2)),
      }, 'warn');
      completeAndUnmount(false, 'max_watchdog');
    }, MAX_PLAYBACK_WATCHDOG_MS);

    return () => {
      endSub.remove();
      playingSub.remove();
      statusSub.remove();
      timeSub.remove();
      appStateSub.remove();
      clearTimeout(loadReadyFallbackTimer);
      if (firstFrameTimerRef.current) clearTimeout(firstFrameTimerRef.current);
      clearInterval(stallCheckInterval);
      clearTimeout(maxPlaybackWatchdog);
    };
  }, [
    player,
    dismissed,
    forceSkip,
    reducedMotion,
    logDiag,
    tryStartPlayback,
    activateStaticFallback,
    completeAndUnmount,
  ]);

  const handleVideoLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0 && !surfaceReadyRef.current) {
        surfaceReadyRef.current = true;
        logDiag('surfaceAttached', {
          width: Math.round(width),
          height: Math.round(height),
        });
        tryStartPlayback('surface_onLayout');
      }
    },
    [logDiag, tryStartPlayback]
  );

  const handleFirstFrameRender = useCallback(() => {
    if (fallbackActiveRef.current || finishingRef.current) return;
    firstFrameRenderedRef.current = true;
    lastProgressWallMsRef.current = Date.now();
    logDiag('firstFrameRendered', {
      status: playerRef.current.status,
      playing: playerRef.current.playing,
    });
    hideNativeSplashSafely('onFirstFrameRender');
  }, [hideNativeSplashSafely, logDiag]);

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
