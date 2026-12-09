/**
 * LogoLoader — full-screen "still loading" state, drawn exactly like the launch
 * animation's resting frame (LaunchSplash): the logo at the centre with a faint ice
 * halo, a hairline track and a short ice arc chasing round it. Same size and centre
 * as the launch, so a cold start that is still loading hands off with no jump.
 */

import React, { useEffect } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

// Keep in step with LaunchSplash: the clips' frame in points, logo + ring sizes.
const FRAME_W = 393;
const FRAME_H = 852;
const LOGO = 200;
const RING_R = 110;
const ICE = '#9BDDFF';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export default function LogoLoader() {
  const { width, height } = useWindowDimensions();
  const s = Math.min(width / FRAME_W, height / FRAME_H);
  const ringR = RING_R * s;
  const circ = 2 * Math.PI * ringR;
  const cx = width / 2;
  const cy = height / 2;

  const spin = useSharedValue(0);
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.value = withTiming(1, { duration: 250, easing: Easing.out(Easing.cubic) });
    spin.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1, false);
  }, []);

  const fadeIn = useAnimatedStyle(() => ({ opacity: shown.value }));
  const arcProps = useAnimatedProps(() => ({
    strokeDasharray: [circ * 0.28, circ],
    strokeDashoffset: -circ * spin.value,
  }));

  return (
    <View style={styles.root} accessibilityRole="progressbar" accessibilityLabel="Loading">
      <Animated.View style={[StyleSheet.absoluteFill, fadeIn]}>
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <RadialGradient id="logoHalo" cx={cx} cy={cy} r={ringR * 2.6} gradientUnits="userSpaceOnUse">
              <Stop offset="0" stopColor={ICE} stopOpacity={0.1} />
              <Stop offset="1" stopColor={ICE} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={cx} cy={cy} r={ringR * 2.6} fill="url(#logoHalo)" />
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
        <Image
          source={require('../assets/splash-logo.png')}
          style={{ position: 'absolute', width: LOGO * s, height: LOGO * s, left: cx - (LOGO * s) / 2, top: cy - (LOGO * s) / 2 }}
          resizeMode="contain"
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0A' },
});
