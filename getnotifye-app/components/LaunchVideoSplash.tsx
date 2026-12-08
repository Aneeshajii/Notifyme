import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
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
  const [videoDetached, setVideoDetached] = useState(false);
  const [isFadingOut, setIsFadingOut] = useState(false);

  const opacity = useRef(new Animated.Value(1)).current;
  const playbackStartedRef = useRef(false);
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
      setVideoDetached(true);
      setDismissed(true);
      onFinish();
      return;
    }

    // Detach SurfaceView onto pure #000000 backdrop first so the Android hardware overlay
    // never punches a black hole or flickers during the smooth fade-out into the app.
    setVideoDetached(true);
    setIsFadingOut(true);

    requestAnimationFrame(() => {
      Animated.timing(opacity, {
        toValue: 0,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(() => {
        setDismissed(true);
        onFinish();
      });
    });
  }, [hideNativeSplashSafely, onFinish, opacity, restoreSystemBars]);

  const player = useVideoPlayer(LAUNCH_VIDEO_SOURCE, (instance) => {
    instance.loop = false;
    instance.muted = true;
    instance.volume = 0;
    instance.audioMixingMode = 'mixWithOthers';
    if (!hasCompletedLaunchAnimationThisProcess && !forceSkip) {
      instance.play();
    }
  });

  // Ensure sound stays strictly muted throughout playback
  useEffect(() => {
    try {
      player.muted = true;
      player.volume = 0;
    } catch {}
  }, [player]);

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
        player.muted = true;
        player.pause();
      } catch {}
      completeAndUnmount(true);
    }
  }, [forceSkip, player, completeAndUnmount]);

  // Promptly reveal the video container once mounted so Android SurfaceView renders cleanly
  useEffect(() => {
    if (dismissed || forceSkip) return;

    const revealTimer = setTimeout(() => {
      hideNativeSplashSafely();
    }, 180);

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
          player.muted = true;
          player.volume = 0;
          if (!player.playing && !finishingRef.current) {
            player.play();
          }
        } catch {}
        hideNativeSplashSafely();
      } else if (status === 'error') {
        completeAndUnmount(true);
      }
    });

    // If video playback never starts after 4.5s (corrupted decoder / constrained device), fall back cleanly
    const startupWatchdog = setTimeout(() => {
      if (!playbackStartedRef.current && !player.playing) {
        completeAndUnmount(false);
      }
    }, 4500);

    // Hard safety cap (~7s video + startup slack) in case playToEnd misses on an OEM ROM
    const maxPlaybackWatchdog = setTimeout(() => {
      completeAndUnmount(false);
    }, 10000);

    return () => {
      clearTimeout(revealTimer);
      endSub.remove();
      playingSub.remove();
      statusSub.remove();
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
      style={[styles.overlay, { opacity }]}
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
  // Matches the native 16:9 (1280x720) MP4 geometry so Android FirstFrameEventGenerator
  // validates aspect ratio accurately and never crops, stretches, or clips frames.
  videoAspectStage: {
    width: '100%',
    aspectRatio: 16 / 9,
    maxHeight: '100%',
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
