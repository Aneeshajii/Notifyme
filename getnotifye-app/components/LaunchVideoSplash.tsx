import React, { useEffect, useRef, useState, useCallback } from 'react';
import { AppState, DeviceEventEmitter, Platform, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as SplashScreen from 'expo-splash-screen';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';

const LAUNCH_VIDEO_SOURCE = require('../assets/launch-reveal.mp4');

// Guarantees the intro reveal plays only once per cold process launch.
let hasCompletedLaunchAnimationThisProcess = false;

export const hasLaunchAnimationFinished = () => hasCompletedLaunchAnimationThisProcess;

interface LaunchVideoSplashProps {
  /** Set true when cold-booting directly into an urgent incoming call so the user is never delayed. */
  forceSkip?: boolean;
  onFinish: () => void;
}

export const LaunchVideoSplash: React.FC<LaunchVideoSplashProps> = ({ forceSkip = false, onFinish }) => {
  const [dismissed, setDismissed] = useState(hasCompletedLaunchAnimationThisProcess);
  const [videoDetached, setVideoDetached] = useState(false);
  const [isFadingOut, setIsFadingOut] = useState(false);

  const opacity = useSharedValue(1);
  const playbackStartedRef = useRef(false);
  const finishingRef = useRef(false);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

    hideNativeSplashSafely();
    restoreSystemBars();

    if (immediate) {
      setVideoDetached(true);
      setDismissed(true);
      notifyFinished();
      return;
    }

    // Detach VideoView surface onto pure #000000 backdrop right before fade-out so Android
    // SurfaceView overlays never punch a hole or flicker over the hydrated home screen below.
    setVideoDetached(true);
    setIsFadingOut(true);

    requestAnimationFrame(() => {
      opacity.set(withTiming(0, { duration: 460, easing: Easing.out(Easing.cubic) }));
      fadeTimerRef.current = setTimeout(() => {
        setDismissed(true);
        notifyFinished();
      }, 470);
    });
  }, [hideNativeSplashSafely, notifyFinished, opacity, restoreSystemBars]);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
    };
  }, []);

  const player = useVideoPlayer(LAUNCH_VIDEO_SOURCE, (instance) => {
    instance.loop = false;
    instance.muted = false;
    instance.volume = 1;
    instance.audioMixingMode = 'mixWithOthers';
    if (!hasCompletedLaunchAnimationThisProcess && !forceSkip) {
      instance.play();
    }
  });

  // Hide Android system navigation bar cleanly during fullscreen launch video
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

  // Manage playback completion, app background transitions, and error watchdogs
  useEffect(() => {
    if (dismissed || forceSkip) return;

    const revealTimer = setTimeout(() => {
      hideNativeSplashSafely();
    }, 150);

    const endSub = player.addListener('playToEnd', () => {
      completeAndUnmount(false);
    });

    const playingSub = player.addListener('playingChange', ({ isPlaying }) => {
      if (isPlaying) {
        playbackStartedRef.current = true;
        hideNativeSplashSafely();
      }
    });

    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') {
        try {
          if (!player.playing && !finishingRef.current) {
            player.play();
          }
        } catch {}
        hideNativeSplashSafely();
      } else if (status === 'error') {
        completeAndUnmount(true);
      }
    });

    // Resume or cleanly finish if user backgrounds & reopens mid-intro
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' && playbackStartedRef.current && !finishingRef.current) {
        try {
          player.pause();
        } catch {}
        completeAndUnmount(true);
      }
    });

    // If video playback never starts after 3.5s (corrupted decoder / constrained ROM), fail open gracefully
    const startupWatchdog = setTimeout(() => {
      if (!playbackStartedRef.current && !player.playing) {
        completeAndUnmount(true);
      }
    }, 3500);

    // Hard safety cap (~5.04s video + decoding slack) so playToEnd is never cut short
    const maxPlaybackWatchdog = setTimeout(() => {
      completeAndUnmount(false);
    }, 8500);

    return () => {
      clearTimeout(revealTimer);
      endSub.remove();
      playingSub.remove();
      statusSub.remove();
      appStateSub.remove();
      clearTimeout(startupWatchdog);
      clearTimeout(maxPlaybackWatchdog);
    };
  }, [player, dismissed, forceSkip, completeAndUnmount, hideNativeSplashSafely]);

  const handleFirstFrameRender = useCallback(() => {
    playbackStartedRef.current = true;
    hideNativeSplashSafely();
  }, [hideNativeSplashSafely]);

  if (dismissed || hasCompletedLaunchAnimationThisProcess) {
    return null;
  }

  return (
    <Animated.View
      style={[styles.overlay, overlayAnimStyle]}
      pointerEvents={isFadingOut ? 'none' : 'auto'}
    >
      <StatusBar hidden={true} style="light" />
      {!videoDetached && (
        <View style={styles.videoAspectStage}>
          <VideoView
            player={player}
            style={styles.video}
            contentFit="contain"
            nativeControls={false}
            allowsPictureInPicture={false}
            startsPictureInPictureAutomatically={false}
            useExoShutter={true}
            surfaceType="surfaceView"
            onFirstFrameRender={handleFirstFrameRender}
          />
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
    backgroundColor: '#000000',
    zIndex: 9999,
    elevation: 9999,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // Matches the native 9:16 (720x1280) portrait reveal video proportionally without cropping or distortion.
  videoAspectStage: {
    aspectRatio: 9 / 16,
    maxWidth: '100%',
    maxHeight: '100%',
    height: '100%',
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  video: {
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
  },
});
