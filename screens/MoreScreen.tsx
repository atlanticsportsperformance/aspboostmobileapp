import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import Constants from 'expo-constants';
import { supabase } from '../lib/supabase';
import { getAthleteWaivers } from '../lib/waiverApi';
import { performLogout } from '../lib/logout';
import { onBluetoothStateChange, openBluetoothSettings, type BluetoothPermissionState } from '../lib/ble/permissions';
import { BluetoothStatusRow } from '../components/BluetoothStatusRow';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { useAthleteTabs } from '../contexts/AthleteTabsContext';
import { STEEL } from '../components/hitting/steel';
import { summarizePlan, type PlanSummary } from '../lib/moreScreen';

/**
 * Athlete More page: profile, plan, training tools, account and app settings
 * in one screen. Replaces the More pop-up and the Home settings popover.
 * Spec: docs/superpowers/specs/2026-12-17-ios-nav-more-page-design.md
 */

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://aspboostapp.vercel.app';
const ICE = '#9BDDFF';

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

type Tile = {
  id: string;
  label: string;
  icon: string;
  family?: 'mci';
  sub?: string;
  badge?: number;
  onPress: () => void;
};

export default function MoreScreen() {
  const navigation = useNavigation<any>();
  const pad = useTabBarPadding();
  const { info, setInfo } = useAthleteTabs();
  const { athleteId, userId } = info;

  const [plan, setPlan] = useState<PlanSummary | undefined>(undefined);
  const [btState, setBtState] = useState<BluetoothPermissionState>('unknown');

  const loadPlan = useCallback(async () => {
    if (!athleteId) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = session?.access_token
        ? { Authorization: `Bearer ${session.access_token}` }
        : {};
      const [mRes, pRes] = await Promise.all([
        fetch(`${API_URL}/api/athletes/${athleteId}/memberships`, { headers }),
        fetch(`${API_URL}/api/athletes/${athleteId}/packages`, { headers }),
      ]);
      const memberships = mRes.ok ? (await mRes.json()).memberships ?? [] : [];
      const packages = pRes.ok ? (await pRes.json()).packages ?? [] : [];
      setPlan(summarizePlan(memberships, packages, fmtDate));
    } catch (e) {
      console.error('More: plan load failed', e);
      setPlan(null);
    }
  }, [athleteId]);

  const loadWaivers = useCallback(async () => {
    if (!athleteId) return;
    try {
      const res = await getAthleteWaivers(athleteId);
      const count = res.pending_waivers.length;
      setInfo((prev) => ({ ...prev, unsignedWaivers: count }));
    } catch {
      // The page still works without it; the badge just leaves waivers out.
      setInfo((prev) => ({ ...prev, unsignedWaivers: 0 }));
    }
  }, [athleteId, setInfo]);

  useFocusEffect(
    useCallback(() => {
      loadPlan();
      loadWaivers();
    }, [loadPlan, loadWaivers]),
  );

  // Starting Bluetooth can raise the iOS permission prompt, so it waits for a
  // tap on the row; after that the row shows live status while More is open.
  const [btChecked, setBtChecked] = useState(false);
  useEffect(() => {
    if (!btChecked) return;
    return onBluetoothStateChange(setBtState, true);
  }, [btChecked]);

  const go = (route: string, params?: object) => navigation.navigate(route, params);

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You can sign back in any time.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await performLogout();
          navigation.reset({ index: 0, routes: [{ name: 'Login', params: { skipAutoLogin: true } }] });
        },
      },
    ]);

  const tiles: Tile[] = [
    { id: 'messages', label: 'Messages', icon: 'chatbubble-outline', badge: info.unreadMessages, onPress: () => go('Messages') },
    ...(info.isMember
      ? [{ id: 'workload', label: 'Workload', icon: 'chart-bell-curve-cumulative', family: 'mci' as const, onPress: () => go('Workload') }]
      : []),
    ...(info.hasArmCareData || info.isMember
      ? [{ id: 'armcare', label: 'Arm Care', icon: 'arm-flex-outline', family: 'mci' as const, onPress: () => go('ArmCareHub', { athleteId }) }]
      : []),
    { id: 'resources', label: 'Resources', icon: 'document-text-outline', badge: info.newResources, onPress: () => go('Resources', { athleteId, userId }) },
    { id: 'leaderboard', label: 'Leaderboard', icon: 'trophy-outline', onPress: () => go('Leaderboard') },
    {
      id: 'waivers',
      label: 'Waivers',
      icon: 'document-lock-outline',
      sub: info.unsignedWaivers > 0 ? `${info.unsignedWaivers} to sign` : undefined,
      onPress: () => go('Waivers'),
    },
  ];

  const openPlans = () => go('MembershipsPackages', { athleteId });

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={[styles.content, pad]} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>More</Text>

        {/* Profile */}
        <TouchableOpacity style={[styles.card, styles.profile]} onPress={() => go('Profile')} activeOpacity={0.7}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(info.athleteName)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name} numberOfLines={1}>{info.athleteName || 'Your profile'}</Text>
            {info.positionLine ? <Text style={styles.subText} numberOfLines={1}>{info.positionLine}</Text> : null}
          </View>
          <Text style={styles.link}>Profile</Text>
          <Ionicons name="chevron-forward" size={16} color={STEEL.mute} />
        </TouchableOpacity>

        {/* My plan */}
        <Text style={styles.eyebrow}>MY PLAN</Text>
        <View style={[styles.card, plan ? styles.planOn : null, { padding: 16 }]}>
          {plan === undefined ? (
            <Text style={styles.subText}>Loading…</Text>
          ) : plan === null ? (
            <>
              <Text style={styles.subText}>No active membership or package.</Text>
              <TouchableOpacity style={[styles.btn, styles.btnPrimary, { marginTop: 12 }]} onPress={openPlans}>
                <Text style={styles.btnPrimaryText}>See plans & packages</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.planTitle}>{plan.title}</Text>
              <Text style={[styles.subText, { marginTop: 3 }]}>{plan.line}</Text>
              {plan.packages.map((p) => (
                <View key={p.name} style={styles.packRow}>
                  <Text style={styles.packName} numberOfLines={1}>{p.name}</Text>
                  <Text style={styles.packLeft}>{p.left}</Text>
                </View>
              ))}
              <View style={styles.btnRow}>
                <TouchableOpacity style={[styles.btn, styles.btnGhost]} onPress={openPlans}>
                  <Text style={styles.btnGhostText}>Manage plan</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btn, styles.btnPrimary]} onPress={openPlans}>
                  <Text style={styles.btnPrimaryText}>Plans & packages</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>

        {/* Training */}
        <Text style={styles.eyebrow}>TRAINING</Text>
        <View style={styles.tiles}>
          {tiles.map((t) => (
            <TouchableOpacity key={t.id} style={[styles.card, styles.tile]} onPress={t.onPress} activeOpacity={0.7}>
              {t.family === 'mci' ? (
                <MaterialCommunityIcons name={t.icon as any} size={22} color={STEEL.text} />
              ) : (
                <Ionicons name={t.icon as any} size={22} color={STEEL.text} />
              )}
              <Text style={styles.tileLabel} numberOfLines={1}>{t.label}</Text>
              {t.sub ? <Text style={styles.tileSub}>{t.sub}</Text> : null}
              {t.badge ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{t.badge > 99 ? '99+' : t.badge}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          ))}
        </View>

        {/* Account */}
        <Text style={styles.eyebrow}>ACCOUNT</Text>
        <View style={styles.card}>
          <Row icon="pricetags-outline" label="Plans & Packages" onPress={openPlans} />
          <Row icon="card-outline" label="Billing & Payments" onPress={() => go('Billing')} />
          <Row icon="person-circle-outline" label="Profile & password" onPress={() => go('Profile')} last />
        </View>

        {/* App */}
        <Text style={styles.eyebrow}>APP</Text>
        <View style={styles.card}>
          <Row icon="notifications-outline" label="Notifications" onPress={() => go('NotificationSettings')} />
          {btChecked ? (
            <BluetoothStatusRow state={btState} onOpenSettings={openBluetoothSettings} />
          ) : (
            <Row icon="bluetooth-outline" label="Bluetooth" onPress={() => setBtChecked(true)} last />
          )}
        </View>

        <TouchableOpacity style={[styles.card, styles.signOut]} onPress={confirmSignOut} activeOpacity={0.7}>
          <Text style={styles.signOutText}>Sign out</Text>
        </TouchableOpacity>

        <Text style={styles.version}>ASP Boost {Constants.expoConfig?.version ?? ''}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ icon, label, onPress, last }: { icon: string; label: string; onPress: () => void; last?: boolean }) {
  return (
    <TouchableOpacity style={[styles.row, !last && styles.rowRule]} onPress={onPress} activeOpacity={0.7}>
      <Ionicons name={icon as any} size={20} color={STEEL.sub} />
      <Text style={styles.rowLabel}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={STEEL.mute} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: STEEL.bg },
  content: { paddingHorizontal: 18, paddingTop: 8 },
  title: { color: STEEL.text, fontSize: 34, fontWeight: '800', letterSpacing: -0.6, marginBottom: 16 },
  eyebrow: { color: STEEL.sub, fontSize: 12, fontWeight: '800', letterSpacing: 2.4, marginTop: 26, marginBottom: 10 },
  card: { backgroundColor: STEEL.card, borderRadius: 16, borderWidth: 1, borderColor: STEEL.rule, overflow: 'hidden' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  avatar: {
    width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(155,221,255,0.12)', borderWidth: 1, borderColor: 'rgba(155,221,255,0.35)',
  },
  avatarText: { color: ICE, fontSize: 17, fontWeight: '800' },
  name: { color: STEEL.text, fontSize: 18, fontWeight: '700' },
  subText: { color: STEEL.sub, fontSize: 13 },
  link: { color: STEEL.sub, fontSize: 13, fontWeight: '600' },
  planOn: { borderColor: 'rgba(155,221,255,0.28)' },
  planTitle: { color: STEEL.text, fontSize: 19, fontWeight: '800' },
  packRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: STEEL.rule,
  },
  packName: { color: STEEL.day, fontSize: 14, fontWeight: '600', flex: 1, marginRight: 10 },
  packLeft: { color: ICE, fontSize: 14, fontWeight: '700' },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  btn: { flex: 1, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: ICE },
  btnPrimaryText: { color: '#000', fontSize: 14, fontWeight: '800' },
  btnGhost: { borderWidth: 1, borderColor: STEEL.hair },
  btnGhostText: { color: STEEL.text, fontSize: 14, fontWeight: '700' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '31.5%', paddingVertical: 16, paddingHorizontal: 12, gap: 8, minHeight: 92 },
  tileLabel: { color: STEEL.text, fontSize: 14, fontWeight: '700' },
  tileSub: { color: ICE, fontSize: 11, fontWeight: '700', marginTop: -4 },
  badge: {
    position: 'absolute', top: 10, right: 10, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5,
    backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 15 },
  rowRule: { borderBottomWidth: 1, borderBottomColor: STEEL.rule },
  rowLabel: { color: STEEL.text, fontSize: 16, fontWeight: '600', flex: 1 },
  signOut: { marginTop: 26, paddingVertical: 15, alignItems: 'center' },
  signOutText: { color: '#EF4444', fontSize: 16, fontWeight: '700' },
  version: { color: STEEL.mute, fontSize: 12, textAlign: 'center', marginTop: 16, marginBottom: 8 },
});
