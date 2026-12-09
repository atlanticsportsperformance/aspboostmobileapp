/**
 * LaunchSplash — the cold-start animation (mockup: docs/mockups/boost-data/launch.html).
 *
 * A coin flip picks one of two pre-rendered clips: Lincoln Beliveau's swing
 * smashing the logo back at you, or a pitcher throwing it. Both are real lab
 * captures drawn with the mocap viewer's bone models (rendered from the mockup
 * to assets/launch/*.mp4, 786×1704 @ 60 fps, no audio). Each clip ends on the
 * logo resting at the centre of the frame.
 *
 * After the clip: the ice ring fills around the logo; if the app is still
 * loading (auth not resolved) the ring keeps spinning until it is. Then the
 * logo swells and the whole overlay fades away to whatever screen is behind.
 * A tap skips straight to that hand-off. Shown on a fresh launch only (App
 * mounts it once), and it owns hiding the native splash so the two meet on the
 * same logo.
 */

import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as SplashScreen from 'expo-splash-screen';
import Svg, { Circle } from 'react-native-svg';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

const CLIPS = {
  hit: require('../assets/launch/launch-hit.mp4'),
  pit: require('../assets/launch/launch-pit.mp4'),
};

/** The clips' frame, in points (the mockup phone). The logo rests at its centre. */
const FRAME_W = 393;
const FRAME_H = 852;
const LOGO = 200;
const RING_R = 110;
const BG = '#0A0A0A';
const ICE = '#9BDDFF';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

type Phase = 'play' | 'ring' | 'out';

export default function LaunchSplash({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  // Same fit as the video (contain): the clip's frame scaled to the screen, centred.
  const s = Math.min(width / FRAME_W, height / FRAME_H);
  const ringR = RING_R * s;
  const circ = 2 * Math.PI * ringR;

  const [kind] = useState<'hit' | 'pit'>(() => (Math.random() < 0.5 ? 'hit' : 'pit'));
  const [phase, setPhase] = useState<Phase>('play');
  const [ringFilled, setRingFilled] = useState(false);
  const splashHidden = useRef(false);

  const player = useVideoPlayer(CLIPS[kind], (p) => {
    p.muted = true;
    p.loop = false;
    p.audioMixingMode = 'mixWithOthers'; // never pause the athlete's music
    p.play();
  });

  const hideNativeSplash = () => {
    if (splashHidden.current) return;
    splashHidden.current = true;
    SplashScreen.hideAsync().catch(() => {});
  };

  // Clip finished (or failed) → ring.
  useEffect(() => {
    const end = player.addListener('playToEnd', () => setPhase((p) => (p === 'play' ? 'ring' : p)));
    const status = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') {
        hideNativeSplash();
        setPhase((p) => (p === 'play' ? 'ring' : p));
      }
    });
    // Never leave the native splash up if the first frame is slow to arrive.
    const t = setTimeout(hideNativeSplash, 1500);
    // Never leave the overlay stuck if the clip stalls without ending (clips run ~2.7s).
    const stall = setTimeout(() => setPhase((p) => (p === 'play' ? 'ring' : p)), 5500);
    return () => { end.remove(); status.remove(); clearTimeout(t); clearTimeout(stall); };
  }, [player]);

  // Reduce Motion: no clip, straight to the resting logo.
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (!on) return;
      try { player.pause(); } catch {}
      hideNativeSplash();
      setPhase((p) => (p === 'play' ? 'ring' : p));
    }).catch(() => {});
  }, [player]);

  // Ring: fill once around the logo, then spin while the app is still loading.
  const fill = useSharedValue(0);
  const spin = useSharedValue(0);
  useEffect(() => {
    if (phase !== 'ring') return;
    fill.value = withTiming(1, { duration: 450, easing: Easing.inOut(Easing.cubic) }, (done) => {
      if (done) runOnJS(setRingFilled)(true);
    });
  }, [phase]);
  const waiting = phase === 'ring' && ringFilled && !ready;
  const waitSV = useSharedValue(0);
  useEffect(() => {
    waitSV.value = waiting ? 1 : 0;
    if (!waiting) { cancelAnimation(spin); return; }
    spin.value = 0;
    spin.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1, false);
  }, [waiting]);

  // Hand-off once the ring is round and the app is ready.
  useEffect(() => {
    if (phase === 'ring' && ringFilled && ready) setPhase('out');
  }, [phase, ringFilled, ready]);

  const out = useSharedValue(0);
  useEffect(() => {
    if (phase !== 'out') return;
    out.value = withTiming(1, { duration: 600, easing: Easing.inOut(Easing.cubic) }, (done) => {
      if (done) runOnJS(onDone)();
    });
  }, [phase]);

  const skip = () => {
    if (phase !== 'play') return;
    try {
      player.pause();
      player.currentTime = player.duration; // rest on the clip's last frame: the logo, centred
    } catch {}
    hideNativeSplash();
    fill.value = 1;
    setRingFilled(true);
    setPhase('ring');
  };

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: 1 - out.value,
    transform: [{ scale: 1 + 0.18 * out.value }],
  }));
  const arcProps = useAnimatedProps(() => {
    // Filling: arc grows from the top. Waiting: a short arc chases round.
    const len = waitSV.value ? 0.28 : fill.value;
    return { strokeDasharray: [circ * len, circ], strokeDashoffset: -circ * spin.value * waitSV.value };
  });

  const cx = width / 2;
  const cy = height / 2;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, overlayStyle]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={skip} accessibilityLabel="Skip intro">
        {/* Under the clip: the logo exactly where the clip starts and ends, so a
            slow first frame or a failed clip still shows it. */}
        <Image
          source={require('../assets/splash-logo.png')}
          style={{ position: 'absolute', width: LOGO * s, height: LOGO * s, left: cx - (LOGO * s) / 2, top: cy - (LOGO * s) / 2 }}
          resizeMode="contain"
        />
        <VideoView
          player={player}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'transparent' }]}
          contentFit="contain"
          nativeControls={false}
          allowsPictureInPicture={false}
          allowsVideoFrameAnalysis={false} // no Live Text button on the held last frame
          surfaceType="textureView"
          onFirstFrameRender={hideNativeSplash}
          pointerEvents="none"
        />
        {phase !== 'play' && (
          <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
            <Circle cx={cx} cy={cy} r={ringR} stroke="rgba(255,255,255,0.07)" strokeWidth={2} fill="none" />
            <AnimatedCircle
              cx={cx}
              cy={cy}
              r={ringR}
              stroke={ICE}
              strokeWidth={2}
              strokeLinecap="round"
              fill="none"
              rotation={-90}
              origin={`${cx}, ${cy}`}
              animatedProps={arcProps}
            />
          </Svg>
        )}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 999, backgroundColor: BG },
});
