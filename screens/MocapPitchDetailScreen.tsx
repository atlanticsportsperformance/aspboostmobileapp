import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator, Alert, RefreshControl, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import {
  fetchMocapSessions, fetchPitchDetail, fetchSwingContact, isHittingDetail,
  type MocapPitch, type MocapPitchDetail, type SwingContactResponse,
} from '../lib/mocap/api';
import { STEEL, Segmented, fmt, steelStyles } from '../components/hitting/steel';
import MotionStage, { type MotionStageHandle } from '../components/mocap/MotionStage';
import { zoneOf } from '../components/mocap/report/model';
import { ReportTab, EnergyTab, useReportModel } from '../components/mocap/report';
import { useTabBarPadding } from '../components/AthleteTabBar';

type Tab = 'motion' | 'report' | 'energy';
const TABS: { key: Tab; label: string }[] = [
  { key: 'motion', label: 'Motion' },
  { key: 'report', label: 'Report' },
  { key: 'energy', label: 'Energy' },
];
const PITCH_ACCENT = STEEL.purple; // #a78bfa
const HIT_ACCENT = STEEL.hitting; // #fb923c

function capTier(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function backLabel(sessionDate?: string): string {
  if (!sessionDate) return 'Sessions';
  const d = new Date(sessionDate.length <= 10 ? `${sessionDate}T12:00:00` : sessionDate);
  if (isNaN(d.getTime())) return 'Sessions';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function MocapPitchDetailScreen({ navigation, route }: any) {
  // sessionDate / category / takes are optional nav params; the API doesn't return the date.
  const { athleteId, sessionDate } = route.params;
  const insets = useSafeAreaInsets();
  // The open take. Starts at the one navigated to; the header's take button swaps it in place.
  const [pitchId, setPitchId] = useState<string>(route.params.pitchId);
  const [takes, setTakes] = useState<MocapPitch[]>(route.params.takes ?? []);
  const [contact, setContact] = useState<{ pitchId: string; data: SwingContactResponse | null } | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detail, setDetail] = useState<MocapPitchDetail | null>(null);
  const [tab, setTab] = useState<Tab>('motion');
  const [scrollLocked, setScrollLocked] = useState(false);
  const stageRef = useRef<MotionStageHandle>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { navigation.replace('Login'); return; }
      const res = await fetchPitchDetail(athleteId, pitchId, session.access_token);
      if (!mounted.current) return;
      setDetail(res);
      if (isHittingDetail(res) || /hitting/.test(route.params?.category ?? '')) {
        // The pictures under the stage; a failed request just leaves them out.
        fetchSwingContact(athleteId, pitchId, session.access_token)
          .then((data) => { if (mounted.current) setContact({ pitchId, data }); })
          .catch((e) => { console.warn('[mocap] swing contact unavailable:', e); if (mounted.current) setContact({ pitchId, data: null }); });
      }
    } catch (error) {
      console.error('Error loading pitch detail:', error);
      Alert.alert('Error', 'Failed to load pitch data');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [athleteId, pitchId, navigation, route.params?.category]);

  useEffect(() => { load(); }, [load]);

  // Opened without the session's take list (deep link, older caller): look it up once.
  const sessionId: string | null = route.params.sessionId ?? detail?.sessionId ?? null;
  useEffect(() => {
    if (takes.length > 0 || !sessionId) return;
    let off = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const all = await fetchMocapSessions(athleteId, session.access_token);
        const mine = all.find((s) => s.id === sessionId)?.takes ?? [];
        if (!off && mounted.current && mine.length) setTakes(mine);
      } catch { /* the switcher just stays hidden */ }
    })();
    return () => { off = true; };
  }, [athleteId, sessionId, takes.length]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await load(); } finally { if (mounted.current) setRefreshing(false); }
  }, [load]);

  const hitting = isHittingDetail(detail) || /hitting/.test(route.params?.category ?? '');
  const accent = hitting ? HIT_ACCENT : PITCH_ACCENT;

  const onSelectEvent = useCallback((e: string) => {
    setTab('motion');
    stageRef.current?.jumpTo(e);
  }, []);

  if (loading || !detail) {
    return (
      <View style={[steelStyles.screen, styles.center, { paddingTop: insets.top }]}>
        {loading ? (
          <>
            <ActivityIndicator size="large" color={accent} />
            <Text style={styles.loadingText}>Loading biomechanics data...</Text>
          </>
        ) : (
          <Pressable onPress={() => navigation.goBack()}>
            <Text style={styles.loadingText}>Couldn't load this capture. ‹ Back</Text>
          </Pressable>
        )}
      </View>
    );
  }

  return (
    <DetailBody
      detail={detail}
      hitting={hitting}
      accent={accent}
      tab={tab}
      setTab={setTab}
      back={backLabel(sessionDate)}
      onBack={() => navigation.goBack()}
      topInset={insets.top}
      refreshing={refreshing}
      onRefresh={onRefresh}
      scrollLocked={scrollLocked}
      setScrollLocked={setScrollLocked}
      stageRef={stageRef}
      onSelectEvent={onSelectEvent}
      takes={takes}
      loadingTake={detail.pitch.id !== pitchId}
      onPickTake={setPitchId}
      contact={contact && contact.pitchId === detail.pitch.id ? contact.data : undefined}
    />
  );
}

/** Split out so useMocapScores always runs with a loaded detail. */
function DetailBody(props: {
  detail: MocapPitchDetail;
  hitting: boolean;
  accent: string;
  tab: Tab;
  setTab: (t: Tab) => void;
  back: string;
  onBack: () => void;
  topInset: number;
  refreshing: boolean;
  onRefresh: () => void;
  scrollLocked: boolean;
  setScrollLocked: (b: boolean) => void;
  stageRef: React.RefObject<MotionStageHandle | null>;
  onSelectEvent: (e: string) => void;
  takes: MocapPitch[];
  loadingTake: boolean;
  onPickTake: (pitchId: string) => void;
  contact: SwingContactResponse | null | undefined;
}) {
  const { detail, hitting, accent, takes } = props;
  const p = detail.pitch;
  const { model } = useReportModel(detail);
  const scores = { composite: model.composite, tier: model.tier };
  const [sheet, setSheet] = useState(false);
  const tabPad = useTabBarPadding();
  // Energy is drawn from the saved curves; with none there is nothing to show, so no tab.
  const tabs = useMemo(() => (p.curves && Object.keys(p.curves).length ? TABS : TABS.filter((t) => t.key !== 'energy')), [p.curves]);
  const tab = tabs.some((t) => t.key === props.tab) ? props.tab : 'motion';

  // Tier word per metric for the pitching key-position cards.
  const tiers = useMemo(() => {
    const out: Record<string, { label: string; color: string }> = {};
    for (const r of model.rows.flat()) {
      if (r.score == null) continue;
      const z = zoneOf(r.score);
      out[r.percKey] = { label: capTier(z.label), color: z.color };
    }
    return out;
  }, [model]);

  const noun = hitting ? 'Swing' : 'Pitch';
  const takeValue = (t: MocapPitch) => (hitting ? t.exit_velo_mph ?? t.bat_speed_mph : t.velocity_mph);
  const takeIdx = takes.findIndex((t) => t.id === p.id);
  const vals = takes.map(takeValue).filter((v): v is number => v != null);
  const best = vals.length ? Math.max(...vals) : null;
  const lo = vals.length ? Math.min(...vals) - 6 : 0;

  const title = hitting ? `Swing #${p.pitchNumber ?? ''}` : `${p.pitchType || 'Pitch'} #${p.pitchNumber ?? ''}`;
  const tierNode = scores?.tier && scores.composite != null ? (
    <Text style={{ fontWeight: '700', color: scores.tier.color }}>
      {capTier(scores.tier.label)} {Math.round(scores.composite)}
    </Text>
  ) : hitting ? (
    <Text style={{ fontWeight: '700', color: STEEL.mute }}>no cohort</Text>
  ) : (
    <Text>—</Text>
  );

  return (
    <View style={[steelStyles.screen, { paddingTop: props.topInset }]}>
      <ScrollView
        scrollEnabled={!(props.scrollLocked && tab === 'motion')}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[{ paddingBottom: 40 }, tabPad]}
        refreshControl={
          <RefreshControl refreshing={props.refreshing} onRefresh={props.onRefresh} tintColor={accent} colors={[accent]} />
        }
      >
        <View style={styles.hdr}>
          {takes.length > 1 && takeIdx >= 0 && (
            <Pressable onPress={() => setSheet(true)} hitSlop={8} style={styles.takeBtn}>
              {props.loadingTake ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.takeBtnText}>{takeIdx + 1} of {takes.length} ▾</Text>
              )}
            </Pressable>
          )}
          <Pressable onPress={props.onBack} hitSlop={10} style={styles.back}>
            <Text style={styles.backText}>‹ {props.back}</Text>
          </Pressable>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>
            {hitting ? (
              <>
                {fmt(p.batSpeed, 1)} mph bat · {fmt(p.exitVelo, 1)} mph EV · {tierNode}
              </>
            ) : (
              <>
                {fmt(p.velocity, 1)} mph · {tierNode}
                {p.cameraCount != null ? ` · ${p.cameraCount} cams` : ''}
              </>
            )}
          </Text>
        </View>

        <View style={styles.seg}>
          <Segmented options={tabs} value={tab} onChange={props.setTab} />
        </View>

        {/* Motion stays mounted so switching tabs doesn't reload the stage. */}
        <View style={tab === 'motion' ? null : styles.gone}>
          <MotionStage
            ref={props.stageRef}
            detail={detail}
            accent={accent}
            active={tab === 'motion'}
            onScrollLock={props.setScrollLocked}
            contact={props.contact}
            tiers={tiers}
          />
        </View>
        {tab === 'report' && (
          <View style={styles.tabBody}><ReportTab detail={detail} accent={accent} contact={props.contact} onOpenTake={props.onPickTake} /></View>
        )}
        {tab === 'energy' && <View style={styles.tabBody}><EnergyTab detail={detail} accent={accent} /></View>}
      </ScrollView>

      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)}>
        <Pressable style={styles.scrim} onPress={() => setSheet(false)} />
        <View style={styles.sheet}>
          <View style={styles.grab} />
          <Text style={styles.sheetTitle}>{hitting ? 'Swings' : 'Pitches'}</Text>
          <Text style={styles.sheetSub}>{takes.length} this session · ★ best {hitting ? 'EV' : 'velo'}</Text>
          <ScrollView style={{ marginTop: 18 }} showsVerticalScrollIndicator={false}>
            {takes.map((t, i) => {
              const v = takeValue(t);
              const cur = t.id === p.id;
              return (
                <Pressable
                  key={t.id}
                  style={[styles.opp, i === 0 && { borderTopWidth: 0 }]}
                  onPress={() => { setSheet(false); if (!cur) props.onPickTake(t.id); }}
                >
                  <View style={styles.oppTop}>
                    <Text style={[styles.oppName, cur && { color: accent }]}>
                      {v != null && v === best ? '★ ' : ''}{noun} #{t.pitch_number}
                    </Text>
                    <Text style={[styles.oppVal, { color: accent }]}>{fmt(v, 1)}</Text>
                  </View>
                  <View style={styles.oppBar}>
                    {v != null && best != null && (
                      <View style={{ height: 4, borderRadius: 2, backgroundColor: accent, width: `${Math.max(4, Math.round(((v - lo) / Math.max(1, best - lo)) * 100))}%` }} />
                    )}
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  tabBody: { paddingHorizontal: 16 },
  center: { justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { color: STEEL.mute, fontSize: 14 },
  hdr: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6, gap: 4 },
  back: { paddingVertical: 6, alignSelf: 'flex-start' },
  backText: { color: STEEL.sub, fontSize: 16, fontWeight: '600' },
  title: { color: '#fff', fontSize: 32, fontWeight: '800', letterSpacing: -0.6, lineHeight: 35 },
  subtitle: { color: STEEL.sub, fontSize: 13.5, fontWeight: '500' },
  seg: { marginTop: 12, marginHorizontal: 16 },
  gone: { height: 0, overflow: 'hidden' },
  takeBtn: {
    position: 'absolute', right: 16, bottom: 6, zIndex: 2, minWidth: 74, alignItems: 'center',
    paddingVertical: 7, paddingHorizontal: 13, borderRadius: 999,
    backgroundColor: STEEL.card, borderWidth: 1, borderColor: STEEL.sub,
  },
  takeBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '86%',
    backgroundColor: STEEL.card, borderTopLeftRadius: 22, borderTopRightRadius: 22,
    borderTopWidth: 1, borderTopColor: STEEL.hair, paddingTop: 10, paddingHorizontal: 18, paddingBottom: 34,
  },
  grab: { width: 38, height: 5, borderRadius: 3, backgroundColor: '#2a3442', alignSelf: 'center', marginBottom: 14 },
  sheetTitle: { color: '#fff', fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  sheetSub: { color: STEEL.sub, fontSize: 12.5, marginTop: 3 },
  opp: { paddingVertical: 10, borderTopWidth: 1, borderTopColor: STEEL.rule },
  oppTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  oppName: { color: '#fff', fontSize: 14, fontWeight: '700' },
  oppVal: { fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  oppBar: { height: 4, borderRadius: 2, backgroundColor: '#1b2430', marginTop: 7, overflow: 'hidden' },
});
