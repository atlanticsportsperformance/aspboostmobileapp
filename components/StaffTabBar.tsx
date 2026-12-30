import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Ionicons } from '@expo/vector-icons';
import type { NavigationContainerRef } from '@react-navigation/native';
import { BAR_HEIGHT, BarGlass, barBottom, tabBarStyles as s } from './AthleteTabBar';
import { getUnreadSummary } from '../lib/coachOverviewApi';
import { goStaff, STAFF_HOME, staffTabFor, staffWebPage, type StaffTab } from '../lib/staffNav';
import { SCHEDULE_PATH } from '../lib/staffWeb';

/** Staff bar: Schedule · Messages · Admin · Tools · Settings. Same look as the athlete bar. */
export default function StaffTabBar({ navigationRef, currentRoute, bottomInset }: {
  navigationRef: React.RefObject<NavigationContainerRef<any> | null>;
  currentRoute: string;
  bottomInset: number;
}) {
  const webPath = useSyncExternalStore(staffWebPage.subscribe, staffWebPage.get);
  const active = staffTabFor(currentRoute, webPath);

  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => { getUnreadSummary().then((u) => setUnread(u.messages)).catch(() => {}); }, []);
  // On opening, on every screen change, when the app comes back, and when a push arrives.
  useEffect(refresh, [currentRoute, refresh]);
  useEffect(() => {
    const app = AppState.addEventListener('change', (st) => { if (st === 'active') refresh(); });
    const push = Notifications.addNotificationReceivedListener(refresh);
    return () => { app.remove(); push.remove(); };
  }, [refresh]);

  const web = (path: string) => {
    staffWebPage.open(path);
    goStaff(navigationRef.current, STAFF_HOME);
  };
  const tabs: { id: StaffTab; label: string; icon: string; onPress: () => void; badge?: number }[] = [
    { id: 'schedule', label: 'Schedule', icon: 'calendar', onPress: () => {
      if (active === 'schedule') return;
      if (staffTabFor(STAFF_HOME, webPath) === 'schedule') goStaff(navigationRef.current, STAFF_HOME);
      else web(SCHEDULE_PATH);
    } },
    { id: 'messages', label: 'Messages', icon: 'chatbubble', badge: unread, onPress: () => goStaff(navigationRef.current, 'Messages') },
    { id: 'admin', label: 'Admin', icon: 'grid', onPress: () => {
      // Coming back to an admin page that is still open must not reload it.
      if (active !== 'admin' && staffTabFor(STAFF_HOME, webPath) === 'admin') goStaff(navigationRef.current, STAFF_HOME);
      else web(staffWebPage.adminTarget(active === 'admin'));
    } },
    { id: 'tools', label: 'Tools', icon: 'construct', onPress: () => goStaff(navigationRef.current, 'StaffTools') },
    { id: 'settings', label: 'Settings', icon: 'settings', onPress: () => goStaff(navigationRef.current, 'StaffSettings') },
  ];

  return (
    <View style={[s.bar, { height: BAR_HEIGHT, bottom: barBottom(bottomInset) }]} accessibilityRole="tablist">
      <View style={[StyleSheet.absoluteFill, s.glassClip, { borderRadius: 32 }]} pointerEvents="none"><BarGlass /></View>
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <TouchableOpacity key={t.id} style={[s.tab, on && s.tabOn]} onPress={t.onPress} activeOpacity={0.7}
            accessibilityRole="tab" accessibilityState={{ selected: on }}
            accessibilityLabel={t.badge ? `${t.label}, ${t.badge} unread` : t.label}>
            <Ionicons name={(on ? t.icon : `${t.icon}-outline`) as any} size={22} color={on ? '#9BDDFF' : '#6B7280'} style={[s.icon, { marginBottom: 3 }]} />
            <Text numberOfLines={1} style={[s.label, on && s.labelOn]}>{t.label}</Text>
            {t.badge ? <View style={s.badge}><Text style={s.badgeText}>{t.badge > 99 ? '99+' : t.badge}</Text></View> : null}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}
