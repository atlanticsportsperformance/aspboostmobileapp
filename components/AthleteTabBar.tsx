import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Ionicons } from '@expo/vector-icons';
import { CommonActions, type NavigationContainerRef } from '@react-navigation/native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { FABSheet, type FABMenuItem } from './FABMenu';
import { useAthleteTabs } from '../contexts/AthleteTabsContext';
import { moreBadgeCount } from '../lib/moreScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Athlete tab bar: Home · Data · Book (raised center) · Mocap · More.
 * More opens the full More page (spec docs/superpowers/specs/2026-12-17-ios-nav-more-page-design.md).
 *
 * It floats over the root stack instead of being a tab navigator, so every
 * route name, push-notification target and back gesture stays as it was.
 * A tab tap resets the stack to [Dashboard, target]; Dashboard keeps its key,
 * so the home feed stays mounted and does not reload.
 */

/**
 * The bar shows on every athlete screen except these: before sign-in, and the
 * focused flows where leaving mid-way would lose work (live workout logging,
 * the Activ5 arm care exam, rack mode).
 */
const NO_TAB_BAR_ROUTES = new Set([
  'Loading',
  'Login',
  'UpdatePassword',
  'WorkoutLogger',
  'ArmCareWizard',
  'RackSetup',
  'RackMode',
  'RackPinExit',
]);

export function showsAthleteTabBar(routeName: string) {
  return !!routeName && !NO_TAB_BAR_ROUTES.has(routeName);
}

const DATA_ROUTES = new Set([
  'Performance', 'PitchingHub', 'PitchingPerformance', 'PitchingSession', 'PitchingTrends',
  'HittingPerformance', 'HittingSession', 'HittingTrends', 'BattedBallTrends', 'PairedDataTrends',
  'ForceProfile', 'TestDetail',
]);
const MORE_ROUTES = new Set([
  'Messages', 'Workload', 'ArmCareHub', 'ArmCare', 'ArmCareWizard', 'Resources', 'Leaderboard',
  'Profile', 'NotificationSettings', 'MembershipsPackages', 'Billing', 'Waivers', 'CompletedWorkout', 'More',
]);

/**
 * Bottom padding for a screen's main scroll content, so its last row can scroll up
 * clear of the floating bar while the rest of the screen runs underneath it.
 * Null (no change) for coaches and parents, who never get the bar.
 */
export function useTabBarPadding(): { paddingBottom: number } | null {
  const { tabsActive } = useAthleteTabs();
  const insets = useSafeAreaInsets();
  return tabsActive ? { paddingBottom: athleteTabBarSpace(insets.bottom) + 8 } : null;
}

/** Space a screen must leave at the bottom so the bar never covers it. */
export function athleteTabBarSpace(bottomInset: number) {
  return BAR_HEIGHT + barBottom(bottomInset) + 12;
}

const BAR_HEIGHT = 64;
const LIQUID_GLASS = Platform.OS === 'ios' && isLiquidGlassAvailable();

/**
 * What the bar is made of: Apple's liquid glass on iOS 26+, a dark blur on older iOS,
 * and a dense dark fill on Android (where live blur is unreliable). Screens run full
 * height underneath, so the content shows through.
 */
function BarGlass() {
  if (LIQUID_GLASS) {
    return <GlassView style={StyleSheet.absoluteFill} glassEffectStyle="regular" colorScheme="dark" />;
  }
  if (Platform.OS === 'ios') {
    return (
      <>
        <BlurView style={StyleSheet.absoluteFill} tint="dark" intensity={60} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(18,20,24,0.45)' }]} />
      </>
    );
  }
  return <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(18,20,24,0.94)' }]} />;
}
const AnimatedTouchable = Animated.createAnimatedComponent(TouchableOpacity);
const barBottom = (bottomInset: number) => (bottomInset > 0 ? Math.max(bottomInset - 10, 12) : 12);

type TabId = 'home' | 'book' | 'data' | 'mocap' | 'more';

function tabForRoute(name: string): TabId {
  if (name === 'Booking') return 'book';
  if (name === 'MocapSessions' || name === 'MocapPitchDetail') return 'mocap';
  if (DATA_ROUTES.has(name)) return 'data';
  if (MORE_ROUTES.has(name)) return 'more';
  return 'home';
}

export default function AthleteTabBar({
  navigationRef,
  currentRoute,
  bottomInset,
  compact,
  onExpand,
}: {
  navigationRef: React.RefObject<NavigationContainerRef<any> | null>;
  currentRoute: string;
  bottomInset: number;
  /** 0 = full bar, 1 = slim icons-only pill (shrinks while scrolling down). */
  compact: SharedValue<number>;
  onExpand: () => void;
}) {
  const { info } = useAthleteTabs();
  const [menu, setMenu] = useState<'data' | null>(null);

  const bottom = barBottom(bottomInset);
  const barAnim = useAnimatedStyle(() => {
    const p = compact.value;
    return {
      left: 14 + 56 * p,
      right: 14 + 56 * p,
      height: BAR_HEIGHT - 18 * p,
      borderRadius: 32 - 9 * p,
      bottom: bottom - 4 * p,
    };
  });
  const radiusAnim = useAnimatedStyle(() => ({ borderRadius: 32 - 9 * compact.value }));
  const tabAnim = useAnimatedStyle(() => ({
    minWidth: 58 - 18 * compact.value,
    paddingVertical: 6 - compact.value,
  }));
  const iconAnim = useAnimatedStyle(() => ({
    marginBottom: 3 * (1 - compact.value),
    transform: [{ scale: 1 - 0.09 * compact.value }],
  }));
  // Book sits raised above the bar; it settles flat into the slim pill while scrolling.
  const bookLift = useAnimatedStyle(() => ({
    transform: [{ translateY: -16 * (1 - compact.value) }, { scale: 1 - 0.3 * compact.value }],
  }));
  const labelAnim = useAnimatedStyle(() => ({
    height: 13 * (1 - compact.value),
    opacity: interpolate(compact.value, [0, 0.6], [1, 0], 'clamp'),
  }));

  /** Make `name` the screen right above Dashboard (or Dashboard itself). */
  const goTab = (name: string, params?: object) => {
    const nav = navigationRef.current;
    if (!nav) return;
    const state = nav.getRootState();
    const homeIndex = state.routes.findIndex((r) => r.name === 'Dashboard');
    if (homeIndex < 0) return;
    const base = state.routes.slice(0, homeIndex + 1);
    const routes = name === 'Dashboard' ? base : [...base, { name, params }];
    const current = state.routes[state.index];
    if (current.name === name && state.index === routes.length - 1) return;
    nav.dispatch(CommonActions.reset({ index: routes.length - 1, routes } as any));
  };

  const { athleteId, userId } = info;

  const dataItems: FABMenuItem[] = [
    { id: 'performance', label: 'Performance', icon: 'stats-chart', onPress: () => goTab('Performance', { athleteId }) },
    ...(info.hasPitchingData || info.hasArmCareData || info.isMember
      ? [{ id: 'pitching', label: 'Pitching', icon: 'baseball', iconFamily: 'material-community' as const, onPress: () => goTab('PitchingHub', { athleteId }) }]
      : []),
    ...(info.hasHittingData
      ? [{ id: 'hitting', label: 'Hitting', icon: 'baseball-bat', iconFamily: 'material-community' as const, onPress: () => goTab('HittingPerformance', { athleteId }) }]
      : []),
    ...(info.hasForceData
      ? [{ id: 'forceprofile', label: 'Force Profile', icon: 'trending-up', onPress: () => goTab('ForceProfile', { athleteId }) }]
      : []),
  ];

  const moreBadge = moreBadgeCount(info.unreadMessages, info.newResources, info.unsignedWaivers);
  const routeTab = tabForRoute(currentRoute);
  const active: TabId = menu ?? routeTab;

  const tabs: { id: TabId; label: string; on: string; off: string; onPress: () => void; badge?: number }[] = [
    { id: 'home', label: 'Home', on: 'home', off: 'home-outline', onPress: () => goTab('Dashboard') },
    { id: 'data', label: 'Data', on: 'stats-chart', off: 'stats-chart-outline', onPress: () => setMenu('data') },
    { id: 'book', label: 'Book', on: 'calendar', off: 'calendar', onPress: () => goTab('Booking') },
    ...(info.hasMocapData
      ? [{ id: 'mocap' as const, label: 'Mocap', on: 'body', off: 'body-outline', onPress: () => goTab('MocapSessions', { athleteId }) }]
      : []),
    { id: 'more', label: 'More', on: 'ellipsis-horizontal', off: 'ellipsis-horizontal', onPress: () => goTab('More'), badge: moreBadge },
  ];

  // Hold the bar until Home has loaded the athlete, so no menu opens with an empty id.
  if (!athleteId) return null;

  return (
    <>
      <Animated.View style={[styles.bar, barAnim]} accessibilityRole="tablist" onTouchEnd={onExpand}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.glassClip, radiusAnim]} pointerEvents="none">
          <BarGlass />
        </Animated.View>
        {tabs.map((t) => {
          const isOn = t.id === active;
          if (t.id === 'book') {
            return (
              <AnimatedTouchable
                key={t.id}
                style={[styles.tab, tabAnim]}
                onPress={() => {
                  onExpand();
                  t.onPress();
                }}
                activeOpacity={0.8}
                accessibilityRole="tab"
                accessibilityState={{ selected: isOn }}
                accessibilityLabel={t.label}
              >
                <Animated.View style={[styles.bookCircle, isOn && styles.bookCircleOn, bookLift]}>
                  <Ionicons name="calendar" size={24} color="#000" />
                </Animated.View>
                <Animated.Text numberOfLines={1} style={[styles.label, styles.bookLabel, labelAnim]}>
                  {t.label}
                </Animated.Text>
              </AnimatedTouchable>
            );
          }
          return (
            <AnimatedTouchable
              key={t.id}
              style={[styles.tab, isOn && styles.tabOn, tabAnim]}
              onPress={() => {
                onExpand();
                t.onPress();
              }}
              activeOpacity={0.7}
              accessibilityRole="tab"
              accessibilityState={{ selected: isOn }}
              accessibilityLabel={t.label}
            >
              <Animated.View style={iconAnim}>
                <Ionicons name={(isOn ? t.on : t.off) as any} size={22} color={isOn ? '#9BDDFF' : '#6B7280'} style={styles.icon} />
              </Animated.View>
              <Animated.Text numberOfLines={1} style={[styles.label, isOn && styles.labelOn, labelAnim]}>
                {t.label}
              </Animated.Text>
              {t.badge ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{t.badge > 99 ? '99+' : t.badge}</Text>
                </View>
              ) : null}
            </AnimatedTouchable>
          );
        })}
      </Animated.View>
      <FABSheet isOpen={menu === 'data'} onClose={() => setMenu(null)} items={dataItems} align="center" />
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 14,
    right: 14,
    height: BAR_HEIGHT,
    borderRadius: 32,
    borderWidth: LIQUID_GLASS ? 0 : 1,
    borderColor: 'rgba(255,255,255,0.09)',
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingHorizontal: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 15,
    elevation: 12,
  },
  glassClip: { overflow: 'hidden' },
  tab: {
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 22,
    minWidth: 58,
  },
  tabOn: { backgroundColor: 'rgba(155,221,255,0.13)' },
  bookCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    marginTop: -14,
    marginBottom: -12,
    backgroundColor: '#9BDDFF',
    borderWidth: 3,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#9BDDFF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  bookCircleOn: { backgroundColor: '#C9EEFF' },
  bookLabel: { color: '#9BDDFF' },
  icon: { height: 24, lineHeight: 24 },
  label: { fontSize: 10, fontWeight: '600', color: '#6B7280' },
  labelOn: { color: '#9BDDFF' },
  badge: {
    position: 'absolute',
    top: 0,
    right: 11,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '800', lineHeight: 14 },
});
