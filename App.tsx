import 'react-native-url-polyfill/auto';
import './global.css';
import React, { useEffect, useState, useRef, useCallback } from 'react';
import { View, StyleSheet, Text, TextInput, Keyboard, Platform } from 'react-native';

// Disable font scaling completely to prevent iOS accessibility large fonts from breaking layouts.
Text.defaultProps = Text.defaultProps || {};
// @ts-ignore
Text.defaultProps.maxFontSizeMultiplier = 1;
// @ts-ignore
Text.defaultProps.allowFontScaling = false;

// @ts-ignore
TextInput.defaultProps = TextInput.defaultProps || {};
// @ts-ignore
TextInput.defaultProps.maxFontSizeMultiplier = 1;
// @ts-ignore
TextInput.defaultProps.allowFontScaling = false;

import { NavigationContainer, NavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { AthleteProvider } from './contexts/AthleteContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AthleteTabsProvider, useAthleteTabs } from './contexts/AthleteTabsContext';
import AthleteTabBar, { showsAthleteTabBar } from './components/AthleteTabBar';
import StaffTabBar from './components/StaffTabBar';
import { goStaff, showsStaffBar, STAFF_HOME, staffWebPage } from './lib/staffNav';
import { SCHEDULE_PATH } from './lib/staffWeb';
import LaunchSplash from './components/LaunchSplash';
import { useSharedValue, withTiming } from 'react-native-reanimated';
import {
  setupNotificationListeners,
  getLastNotificationResponse,
  parseNotificationData,
  setupPushNotifications,
} from './lib/pushNotifications';

// Keep the native splash up until the launch clip's first frame (LaunchSplash hides it).
SplashScreen.preventAutoHideAsync();

// Entry screens stay eagerly imported (shown immediately on launch / after auth).
import LoginScreen from './screens/LoginScreen';
import UpdatePasswordScreen from './screens/UpdatePasswordScreen';
import DashboardScreen from './screens/DashboardScreen';
import ParentDashboardScreen from './screens/ParentDashboardScreen';
import CoachDashboardScreen from './screens/CoachDashboardScreen';
import LoadingScreen from './screens/LoadingScreen';
// All other (deep) screens are lazy-loaded via `getComponent` on their
// Stack.Screen below — react-navigation requires the module on first navigation,
// so ~37 large screen modules no longer evaluate during app startup.
import { StatusBar } from 'expo-status-bar';
import { useOutboxForegroundSync } from './hooks/useOutboxForegroundSync';
import { readRackDevice, subscribeRackDevice, type RackDevice } from './lib/rack/device';
import { applyBootOrientation, isRackRoute, setRackDeviceHint, syncOrientationForRoute } from './lib/rack/orientation';

// Phone: portrait everywhere. iPad: Rack screens unlocked, others portrait;
// never portrait-locked at boot (lib/rack/orientation).
applyBootOrientation();

const Stack = createNativeStackNavigator();

function AppContent() {
  const { session, initializing, isParentAccount, isStaff, rolesResolved } = useAuth();
  // Logger outbox: sync queued sets on start / foreground, app-wide.
  useOutboxForegroundSync(!!session);
  const navigationRef = useRef<NavigationContainerRef<any>>(null);
  // Launch animation: fresh launch only, never shown again this session.
  const [showSplash, setShowSplash] = useState(true);
  const [navReady, setNavReady] = useState(false);
  // Root-stack route names + the focused one, for the athlete tab bar.
  const [stackRoutes, setStackRoutes] = useState<{ names: string[]; current: string }>({ names: [], current: '' });
  const trackRoutes = useCallback(() => {
    const st = navigationRef.current?.getRootState();
    if (!st) return;
    const names = st.routes.map((r) => r.name);
    const current = st.routes[st.index]?.name ?? '';
    setStackRoutes((prev) =>
      prev.current === current && prev.names.join('|') === names.join('|') ? prev : { names, current },
    );
  }, []);
  useEffect(() => {
    if (!navReady || !navigationRef.current) return;
    return navigationRef.current.addListener('state', trackRoutes);
  }, [navReady, trackRoutes]);

  // Rack mode: this iPad's stored rack id (rack_device_v1). undefined = not read yet.
  const [rackDevice, setRackDevice] = useState<RackDevice | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    readRackDevice().then((d) => {
      setRackDeviceHint(!!d);
      if (alive) setRackDevice(d);
      syncOrientationForRoute(navigationRef.current?.getCurrentRoute()?.name);
    });
    const off = subscribeRackDevice((d) => {
      setRackDeviceHint(!!d);
      setRackDevice(d);
    });
    return () => { alive = false; off(); };
  }, []);

  // Boot to rack: a stored rack id AND a staff session → straight into Rack
  // mode. No session or a non-staff login → normal routing, rack id kept.
  const bootedRackRef = useRef<string | null>(null);
  useEffect(() => {
    if (!session || rackDevice === null) { bootedRackRef.current = null; return; }
    if (!navReady || !rolesResolved || !isStaff || !rackDevice) return;
    const key = `${session.user.id}:${rackDevice.rackId}`;
    if (bootedRackRef.current === key) return;
    bootedRackRef.current = key;
    const nav = navigationRef.current;
    if (!nav || isRackRoute(nav.getCurrentRoute()?.name)) return;
    nav.reset({ index: 0, routes: [{ name: 'RackMode' }] });
  }, [session, navReady, rolesResolved, isStaff, rackDevice]);

  // A notification tap that arrives before auth has resolved (the cold-start
  // replay below fires on a 500ms timer, which routinely beats session
  // restore) used to be dropped on the floor by the `!session` bail below —
  // the app just opened on the dashboard. Park the payload here instead and
  // let the effect further down replay it the moment a session exists.
  const pendingNotificationRef = useRef<{ type?: string; id?: string; screen?: string; conversationId?: string } | null>(null);

  // Handle notification tap navigation
  const handleNotificationNavigation = useCallback((data: { type?: string; id?: string; screen?: string; conversationId?: string }) => {
    if (!session) {
      pendingNotificationRef.current = data;
      return;
    }
    if (!navigationRef.current) {
      pendingNotificationRef.current = data;
      return;
    }

    const nav = navigationRef.current as any;
    // Rack mode is locked down: notification taps never navigate out of it.
    if (isRackRoute(nav.getCurrentRoute?.()?.name)) return;

    // ...and never navigate into it (Rack mode is reached only by staff setup / boot).
    if (data.screen && isRackRoute(data.screen)) return;

    if (isStaff && !data.screen) {
      // Staff screens sit above the web screen, which must stay mounted.
      if (data.type === 'message' || data.type === 'new_message') {
        goStaff(nav, 'Messages', data.conversationId ? { conversationId: data.conversationId } : undefined);
      } else if (data.type) {
        if (data.type === 'booking') staffWebPage.open(SCHEDULE_PATH);
        goStaff(nav, STAFF_HOME);
      }
      return;
    }

    if (data.screen) {
      nav.navigate(data.screen, data.id ? { id: data.id } : undefined);
    } else if (data.type) {
      switch (data.type) {
        case 'workout':
          // Notification payload only carries `data.id`; WorkoutLogger requires
          // both workoutInstanceId and athleteId. Fall through to Dashboard so
          // the user can tap their workout card with the auth context intact.
          nav.navigate('Dashboard');
          break;
        case 'message':
        case 'new_message': {
          // The server sends type 'new_message'; only 'message' was matched
          // before, so every message notification fell through to the
          // dashboard. Both are accepted so older queued pushes still route.
          // conversationId already carries the id/conversation_id fallback
          // chain from parseNotificationData.
          const conversationId = data.conversationId;
          nav.navigate('Messages', conversationId ? { conversationId } : undefined);
          break;
        }
        case 'booking':
          nav.navigate('Booking');
          break;
        default:
          nav.navigate(isParentAccount ? 'ParentDashboard' : 'Dashboard');
      }
    }
  }, [session, isParentAccount, isStaff]);

  // Set up notification listeners
  useEffect(() => {
    const cleanup = setupNotificationListeners(
      (notification) => {
        console.log('Notification received in foreground:', notification.request.content.title);
      },
      (response) => {
        const data = parseNotificationData(response.notification);
        handleNotificationNavigation(data);
      }
    );

    getLastNotificationResponse().then((response) => {
      if (response) {
        const data = parseNotificationData(response.notification);
        setTimeout(() => handleNotificationNavigation(data), 500);
      }
    });

    return cleanup;
  }, [handleNotificationNavigation]);

  // Replay a notification tap that landed before the session was ready.
  // Cleared before navigating so a later re-render can't route twice.
  useEffect(() => {
    if (!session) return;
    const pending = pendingNotificationRef.current;
    if (!pending) return;
    pendingNotificationRef.current = null;
    if (navigationRef.current) {
      handleNotificationNavigation(pending);
      return;
    }
    // Session resolved before the navigator mounted — give it a tick.
    const timer = setTimeout(() => handleNotificationNavigation(pending), 300);
    return () => clearTimeout(timer);
  }, [session, handleNotificationNavigation]);

  // Set up push notifications when authenticated
  useEffect(() => {
    if (session) {
      setupPushNotifications().catch((err) => {
        console.log('[App] Push notification setup failed:', err);
      });
    }
  }, [session]);

  // Athlete accounts only: their stack is rooted at Dashboard (parents at ParentDashboard,
  // staff at CoachDashboard/CoachOverview), so the same data screens opened by a parent
  // or coach never get the bar. The role check also covers a stale Dashboard left under
  // Login after an athlete signs out and a coach/parent signs in on the same phone.
  const athleteTabsShown =
    !!session && rolesResolved && !isStaff && !isParentAccount && stackRoutes.names.includes('Dashboard');
  // The bar steps aside while the keyboard is up, so text fields (chat composer,
  // forms) sit right on the keyboard instead of above an empty gap.
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(showEvt, () => setKeyboardUp(true));
    const b = Keyboard.addListener(hideEvt, () => setKeyboardUp(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  const { setTabsActive, barHidden } = useAthleteTabs();
  // Staff: their stack is rooted at the web screen.
  const staffBarOn = !!session && rolesResolved && isStaff && stackRoutes.names.includes(STAFF_HOME) && showsStaffBar(stackRoutes.current);
  const showStaffBar = navReady && staffBarOn && !keyboardUp && !barHidden;
  const showAthleteTabBar =
    navReady && athleteTabsShown && !keyboardUp && !barHidden && showsAthleteTabBar(stackRoutes.current);

  // Shrink-on-scroll: 0 = full bar, 1 = slim icons-only pill. Driven by which way the
  // finger drags anywhere on screen, so every screen gets it without its own scroll hook.
  const barCompact = useSharedValue(0);
  const setCompact = useCallback(
    (on: boolean) => {
      barCompact.value = withTiming(on ? 1 : 0, { duration: 240 });
    },
    [barCompact],
  );
  const drag = useRef({ y: 0, x: 0, acc: 0 });
  const onRootTouchStart = useCallback((e: any) => {
    const t = e.nativeEvent;
    drag.current = { y: t.pageY, x: t.pageX, acc: 0 };
  }, []);
  const onRootTouchMove = useCallback(
    (e: any) => {
      if (!showAthleteTabBar) return;
      const t = e.nativeEvent;
      const d = drag.current;
      const dy = t.pageY - d.y;
      const dx = t.pageX - d.x;
      d.y = t.pageY;
      d.x = t.pageX;
      if (Math.abs(dx) > Math.abs(dy)) return; // sideways swipes (carousels, back gesture) don't count
      d.acc += dy;
      if (d.acc < -24) {
        setCompact(true); // finger up = content scrolls down
        d.acc = 0;
      } else if (d.acc > 24) {
        setCompact(false);
        d.acc = 0;
      }
    },
    [showAthleteTabBar, setCompact],
  );
  // A new screen always starts with the full bar.
  useEffect(() => setCompact(false), [stackRoutes.current, setCompact]);
  const bottomInset = initialWindowMetrics?.insets.bottom ?? 0;
  useEffect(() => setTabsActive(athleteTabsShown || staffBarOn), [athleteTabsShown, staffBarOn, setTabsActive]);

  return (
    <View style={styles.container} onTouchStart={onRootTouchStart} onTouchMove={onRootTouchMove}>
      <SafeAreaProvider>
        <NavigationContainer
          ref={navigationRef}
          onReady={() => {
            setNavReady(true);
            syncOrientationForRoute(navigationRef.current?.getCurrentRoute()?.name);
            trackRoutes();
          }}
          onStateChange={() => syncOrientationForRoute(navigationRef.current?.getCurrentRoute()?.name)}
        >
          <StatusBar style="light" />
          <Stack.Navigator
            screenOptions={() => ({
              headerShown: false,
              contentStyle: {
                backgroundColor: '#0A0A0A',
                // Screens run full height under the glass tab bar; each screen's scroll
                // content pads its own bottom (useTabBarPadding) so nothing ends up hidden.
              },
            })}
            initialRouteName="Loading"
          >
            {/* Eager entry screens */}
            <Stack.Screen name="Loading" component={LoadingScreen} />
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="UpdatePassword" component={UpdatePasswordScreen} />
            <Stack.Screen name="Dashboard" component={DashboardScreen} />
            <Stack.Screen name="ParentDashboard" component={ParentDashboardScreen} />
            <Stack.Screen name="CoachDashboard" component={CoachDashboardScreen} />
            {/* Lazy screens — module is required on first navigation, not at startup */}
            <Stack.Screen name="WorkoutLogger" getComponent={() => require('./screens/WorkoutLoggerScreen').default} />
            <Stack.Screen name="CompletedWorkout" getComponent={() => require('./screens/CompletedWorkoutScreen').default} />
            <Stack.Screen name="Workload" getComponent={() => require('./screens/WorkloadScreen').default} />
            <Stack.Screen name="Messages" getComponent={() => require('./screens/MessagesScreen').default} />
            <Stack.Screen name="Leaderboard" getComponent={() => require('./screens/LeaderboardScreen').default} />
            <Stack.Screen name="HittingPerformance" getComponent={() => require('./screens/HittingPerformanceScreen').default} />
            <Stack.Screen name="HittingSession" getComponent={() => require('./screens/HittingSessionScreen').default} />
            <Stack.Screen name="HittingTrends" getComponent={() => require('./screens/HittingTrendsScreen').default} />
            <Stack.Screen name="BattedBallTrends" getComponent={() => require('./screens/BattedBallTrendsScreen').default} />
            <Stack.Screen name="PairedDataTrends" getComponent={() => require('./screens/PairedDataTrendsScreen').default} />
            <Stack.Screen name="PitchingHub" getComponent={() => require('./screens/PitchingHubScreen').default} />
            <Stack.Screen name="PitchingPerformance" getComponent={() => require('./screens/PitchingScreen').default} />
            <Stack.Screen name="PitchingSession" getComponent={() => require('./screens/PitchingSessionScreen').default} />
            <Stack.Screen name="PitchingTrends" getComponent={() => require('./screens/PitchingTrendsScreen').default} />
            <Stack.Screen name="MocapSessions" getComponent={() => require('./screens/MocapSessionsScreen').default} />
            <Stack.Screen name="MocapPitchDetail" getComponent={() => require('./screens/MocapPitchDetailScreen').default} />
            <Stack.Screen name="ArmCare" getComponent={() => require('./screens/ArmCareScreen').default} />
            <Stack.Screen name="ArmCareHub" getComponent={() => require('./screens/ArmCareHubScreen').default} />
            <Stack.Screen name="ArmCareWizard" getComponent={() => require('./screens/ArmCareWizardScreen').default} />
            <Stack.Screen name="ForceProfile" getComponent={() => require('./screens/ForceProfileScreen').default} />
            <Stack.Screen name="TestDetail" getComponent={() => require('./screens/TestDetailScreen').default} />
            <Stack.Screen name="Resources" getComponent={() => require('./screens/ResourcesScreen').default} />
            <Stack.Screen name="Performance" getComponent={() => require('./screens/PerformanceScreen').default} />
            <Stack.Screen name="Profile" getComponent={() => require('./screens/ProfileScreen').default} />
            <Stack.Screen name="More" getComponent={() => require('./screens/MoreScreen').default} />
            <Stack.Screen name="NotificationSettings" getComponent={() => require('./screens/NotificationSettingsScreen').default} />
            <Stack.Screen name="Booking" getComponent={() => require('./screens/BookingScreen').default} />
            <Stack.Screen name="MembershipsPackages" getComponent={() => require('./screens/MembershipsPackagesScreen').default} />
            <Stack.Screen name="Billing" getComponent={() => require('./screens/BillingScreen').default} />
            <Stack.Screen name="Waivers" getComponent={() => require('./screens/WaiversScreen').default} />
            <Stack.Screen name="StaffWeb" options={{ gestureEnabled: false }} getComponent={() => require('./screens/StaffWebScreen').default} />
            <Stack.Screen name="StaffTools" getComponent={() => require('./screens/StaffToolsScreen').default} />
            <Stack.Screen name="StaffSettings" getComponent={() => require('./screens/StaffSettingsScreen').default} />
            <Stack.Screen name="CoachTools" getComponent={() => require('./screens/CoachToolsScreen').default} />
            <Stack.Screen name="DirectDeposit" getComponent={() => require('./screens/DirectDepositScreen').default} />
            <Stack.Screen name="CoachArmCareSearch" getComponent={() => require('./screens/CoachArmCareSearchScreen').default} />
            <Stack.Screen name="CoachOverview" getComponent={() => require('./screens/CoachOverviewScreen').default} />
            <Stack.Screen name="CoachRoster" getComponent={() => require('./screens/CoachRosterScreen').default} />
            <Stack.Screen name="AthleteProgram" getComponent={() => require('./screens/AthleteProgramScreen').default} />
            <Stack.Screen name="CoachCoverage" getComponent={() => require('./screens/CoachCoverageScreen').default} />
            {/* Rack mode (staff, iPad only) — unlocked orientation on iPad via lib/rack/orientation */}
            <Stack.Screen name="RackSetup" getComponent={() => require('./screens/rack/RackSetupScreen').default} />
            <Stack.Screen name="RackMode" options={{ gestureEnabled: false }} getComponent={() => require('./screens/rack/RackModeScreen').default} />
            <Stack.Screen name="RackPinExit" getComponent={() => require('./screens/rack/RackPinExit').default} />
          </Stack.Navigator>
          {showStaffBar && <StaffTabBar navigationRef={navigationRef} currentRoute={stackRoutes.current} bottomInset={bottomInset} />}
          {showAthleteTabBar && (
            <AthleteTabBar
              navigationRef={navigationRef}
              currentRoute={stackRoutes.current}
              bottomInset={bottomInset}
              compact={barCompact}
              onExpand={() => setCompact(false)}
            />
          )}
        </NavigationContainer>
      </SafeAreaProvider>

      {/* Launch animation - only on a fresh app open; hands off once auth has resolved */}
      {showSplash && <LaunchSplash ready={!initializing} onDone={() => setShowSplash(false)} />}
    </View>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AthleteProvider>
        <AthleteTabsProvider>
          <AppContent />
        </AthleteTabsProvider>
      </AthleteProvider>
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
});
