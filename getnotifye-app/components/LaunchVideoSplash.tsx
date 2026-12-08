import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Animated, Platform, StyleSheet } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as SplashScreen from 'expo-splash-screen';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';

const LAUNCH_VIDEO_SOURCE = require('../assets/launch-reveal.mp4');

// Guarantees the launch animation plays only once per cold app process launch.
let hasCompletedLaunchAnimationThisProcess = false;

export const hasLaunchAnimationFinished = () => hasCompletedLaunchAnimationThisProcess;

interface LaunchVideoSplashProps {
  /** Set true when cold-booting directly into an urgent incoming call so the user is never delayed. */
  forceSkip?: boolean;
  onFinish: () => void;
}

export const LaunchVideoSplash: React.FC<LaunchVideoSplashProps> = ({ forceSkip = false, onFinish }) => {
  const [dismissed, setDismissed] = useState(hasCompletedLaunchAnimationThisProcess);
  const [isFadingOut, setIsFadingOut] = useState(false);

  const opacity = useRef(new Animated.Value(1)).current;
  const firstFrameRenderedRef = useRef(false);
  const finishingRef = useRef(false);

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

  const completeAndUnmount = useCallback((immediate = false) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    hasCompletedLaunchAnimationThisProcess = true;

    hideNativeSplashSafely();
    restoreSystemBars();

    if (immediate) {
      setDismissed(true);
      onFinish();
      return;
    }

    setIsFadingOut(true);
    Animated.timing(opacity, {
      toValue: 0,
      duration: 340,
      useNativeDriver: true,
    }).start(() => {
      setDismissed(true);
      onFinish();
    });
  }, [hideNativeSplashSafely, onFinish, opacity, restoreSystemBars]);

  const player = useVideoPlayer(LAUNCH_VIDEO_SOURCE, (instance) => {
    instance.loop = false;
    instance.audioMixingMode = 'mixWithOthers';
    if (!hasCompletedLaunchAnimationThisProcess && !forceSkip) {
      instance.play();
    }
  });

  // Hide Android navigation bar cleanly during fullscreen launch animation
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

  // Immediate bypass when a cold-boot incoming call wakes the app
  useEffect(() => {
    if (forceSkip && !finishingRef.current) {
      try {
        player.pause();
      } catch {}
      completeAndUnmount(true);
    }
  }, [forceSkip, player, completeAndUnmount]);

  // Listen to player lifecycle: natural completion, errors, and watchdogs
  useEffect(() => {
    if (dismissed || forceSkip) return;

    const endSub = player.addListener('playToEnd', () => {
      completeAndUnmount(false);
    });

    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') {
        completeAndUnmount(true);
      }
    });

    // If first frame doesn't render within 2.5s on a constrained device, fail gracefully to existing UI
    const firstFrameWatchdog = setTimeout(() => {
      if (!firstFrameRenderedRef.current) {
        completeAndUnmount(false);
      }
    }, 2500);

    // Hard safety cap (~7s video + startup slack) in case playToEnd doesn't fire on an OEM ROM
    const maxPlaybackWatchdog = setTimeout(() => {
      completeAndUnmount(false);
    }, 10500);

    return () => {
      endSub.remove();
      statusSub.remove();
      clearTimeout(firstFrameWatchdog);
      clearTimeout(maxPlaybackWatchdog);
    };
  }, [player, dismissed, forceSkip, completeAndUnmount]);

  const handleFirstFrameRender = useCallback(() => {
    if (firstFrameRenderedRef.current) return;
    firstFrameRenderedRef.current = true;
    hideNativeSplashSafely();
  }, [hideNativeSplashSafely]);

  if (dismissed || hasCompletedLaunchAnimationThisProcess) {
    return null;
  }

  return (
    <Animated.View
      style={[styles.overlay, { opacity }]}
      pointerEvents={isFadingOut ? 'none' : 'auto'}
    >
      <StatusBar hidden={true} style="light" />
      <VideoView
        player={player}
        style={styles.video}
        contentFit="contain"
        nativeControls={false}
        allowsPictureInPicture={false}
        startsPictureInPictureAutomatically={false}
        useExoShutter={false}
        surfaceType="textureView"
        onFirstFrameRender={handleFirstFrameRender}
      />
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
  video: {
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
  },
});
