/**
 * Leaderboard (owner-approved mockup: aspboostapp docs/mockups/boost-data/leaderboard-v2.html).
 * Same board as web /athlete-dashboard/leaderboard and /dashboard/leaderboard.
 * Every number comes from getLeaderboard() in lib/athleteMetrics.ts (get_leaderboard RPC).
 * Athletes and parents see other athletes as initials; staff see names and can open an athlete.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { STEEL, ScreenHeader, Segmented, steelStyles } from '../components/hitting/steel';
import { useTabBarPadding } from '../components/AthleteTabBar';
import {
  LEADERBOARD_BOARDS,
  LEADERBOARD_CATEGORIES,
  athleteClassYear,
  getLeaderboard,
  leaderboardSince,
  seniorClassYear,
  type LeaderboardBoard,
  type LeaderboardCategory,
  type LeaderboardRow,
  type LeaderboardWindow,
} from '../lib/athleteMetrics';

const ON = '#1b2430';
const ON_LINE = '#2a3442';
const HIT = '#FFB84D';
const ACCENT: Record<LeaderboardCategory, string> = { hitting: HIT, mound: STEEL.force, jump: STEEL.force };
const WINDOWS: { id: LeaderboardWindow; label: string; phrase: string }[] = [
  { id: 'all', label: 'All time', phrase: 'yet' },
  { id: 'year', label: 'This year', phrase: 'this year' },
  { id: '90d', label: '90 days', phrase: 'in the last 90 days' },
  { id: '30d', label: '30 days', phrase: 'in the last 30 days' },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TOP_LIST = 10;

/** 'all' | a class year | `${year}+` */
type ClassPick = 'all' | number | `${number}+`;

function fmtDate(d: string) {
  const [, m, day] = d.split('-').map(Number);
  return `${MONTHS[m - 1]} ${day}`;
}
function fmtVal(v: number) {
  return v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1);
}
function shortClass(y: number | null) {
  return y ? `'${String(y).slice(2)}` : '';
}

function Chip({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[s.chip, on && s.chipOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
    >
      <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
      {children}
    </ScrollView>
  );
}

function Eyebrow({ left, right }: { left: string; right?: string }) {
  return (
    <View style={s.ebr}>
      <Text style={s.eb}>{left}</Text>
      {right ? <Text style={s.ebn}>{right}</Text> : null}
    </View>
  );
}

function Bar({ value, top }: { value: number; top: number }) {
  const pct = top ? Math.max(0, Math.min(100, (value / top) * 100)) : 0;
  return (
    <View style={s.bar}>
      <LinearGradient colors={['#5ce1ff', '#ffffff']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[s.barFill, { width: `${pct}%` }]} />
    </View>
  );
}

export default function LeaderboardScreen({ navigation }: any) {
  const tabPad = useTabBarPadding();
  const { isStaff, user } = useAuth();
  const senior = useMemo(() => seniorClassYear(), []);
  const classChips = useMemo<ClassPick[]>(
    () => ['all', senior, senior + 1, senior + 2, senior + 3, `${senior + 4}+` as const],
    [senior],
  );

  const [category, setCategory] = useState<LeaderboardCategory>('hitting');
  const [board, setBoard] = useState<LeaderboardBoard>('exit_velo');
  const [classPick, setClassPick] = useState<ClassPick>('all');
  const [win, setWin] = useState<LeaderboardWindow>('all');
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Athletes and parents open on their own class (parents: first linked athlete).
  useEffect(() => {
    if (isStaff || !user) return;
    (async () => {
      const { data: own } = await supabase.from('athletes').select('grad_year, date_of_birth').eq('user_id', user.id).limit(1);
      let row = own?.[0];
      if (!row) {
        const { data: links } = await supabase.from('athlete_guardians').select('athlete_id').eq('guardian_id', user.id);
        const ids = (links ?? []).map((l: any) => l.athlete_id);
        if (ids.length) {
          const { data: kids } = await supabase.from('athletes').select('grad_year, date_of_birth').in('user_id', ids).limit(1);
          row = kids?.[0];
        }
      }
      const cls = row ? athleteClassYear(row.grad_year, row.date_of_birth) : null;
      if (!cls || cls < senior) return;
      setClassPick(cls >= senior + 4 ? (`${senior + 4}+` as const) : cls);
    })();
  }, [isStaff, user, senior]);

  const load = useCallback(async () => {
    setError(null);
    const classMin = classPick === 'all' ? null : typeof classPick === 'number' ? classPick : parseInt(classPick, 10);
    const classMax = typeof classPick === 'number' ? classPick : null;
    try {
      setRows(await getLeaderboard(supabase, board, { since: leaderboardSince(win), classMin, classMax }));
    } catch {
      setError('Could not load the leaderboard.');
    }
  }, [board, classPick, win]);

  useEffect(() => {
    setRows(null);
    setShowAll(false);
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const info = LEADERBOARD_BOARDS.find((b) => b.board === board)!;
  const accent = ACCENT[category];
  const n = rows?.length ?? 0;
  const winInfo = WINDOWS.find((w) => w.id === win)!;
  const classLabel = classPick === 'all' ? 'All classes' : `Class of ${classPick}`;
  const subtitle = `${classLabel} · ${winInfo.label} · ${rows ? `${n} athlete${n === 1 ? '' : 's'}` : 'Loading'}`;
  const me = rows?.find((r) => r.isMe) ?? null;
  const top = rows?.[0]?.value ?? 0;
  const list = rows ? rows.slice(3, showAll ? undefined : TOP_LIST) : [];

  function pickCategory(c: LeaderboardCategory) {
    setCategory(c);
    setBoard(LEADERBOARD_BOARDS.find((b) => b.category === c)!.board);
  }
  function open(r: LeaderboardRow) {
    if (isStaff && r.athleteId) navigation.navigate('AthleteProgram', { athleteId: r.athleteId, athleteName: r.name });
  }

  const meStats = me && rows
    ? [
        (() => {
          const ahead = rows.filter((r) => r.value > me.value);
          const next = ahead[ahead.length - 1];
          return next ? { k: `TO PASS #${next.rank}`, v: `+${fmtVal(next.value - me.value)} ${info.unit}` } : { k: 'TO PASS', v: 'You lead' };
        })(),
        { k: 'AHEAD OF', v: `${n > 1 ? Math.round(((n - me.rank) / (n - 1)) * 100) : 0}% of ${classPick === 'all' ? 'athletes' : 'class'}` },
        { k: 'LEADER', v: `${fmtVal(top)} ${info.unit}` },
      ]
    : [];

  return (
    <SafeAreaView style={steelStyles.screen} edges={['top']}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={tabPad ?? { paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={STEEL.force} colors={[STEEL.force]} />}
      >
        <ScreenHeader title="Leaderboard" subtitle={subtitle} onBack={() => navigation.goBack()} />

        <View style={steelStyles.body}>
          <Segmented options={LEADERBOARD_CATEGORIES.map((c) => ({ key: c.id, label: c.label }))} value={category} onChange={pickCategory} />

          <View style={{ marginTop: 12 }}>
            <ChipRow>
              {LEADERBOARD_BOARDS.filter((b) => b.category === category).map((b) => (
                <Chip key={b.board} on={board === b.board} label={b.label} onPress={() => setBoard(b.board)} />
              ))}
            </ChipRow>
          </View>

          <View style={s.flt}>
            <View>
              <Text style={s.fltL}>CLASS</Text>
              <ChipRow>
                {classChips.map((c) => (
                  <Chip key={String(c)} on={classPick === c} label={c === 'all' ? 'All' : String(c)} onPress={() => setClassPick(c)} />
                ))}
              </ChipRow>
            </View>
            <View>
              <Text style={s.fltL}>WHEN</Text>
              <ChipRow>
                {WINDOWS.map((w) => (
                  <Chip key={w.id} on={win === w.id} label={w.label} onPress={() => setWin(w.id)} />
                ))}
              </ChipRow>
            </View>
          </View>

          {error ? (
            <Text style={s.status}>{error}</Text>
          ) : !rows ? (
            <View style={{ paddingVertical: 48 }}>
              <ActivityIndicator color={STEEL.force} />
            </View>
          ) : rows.length === 0 ? (
            <View style={s.empty}>
              <Text style={s.emT}>No one on this board yet</Text>
              <Text style={s.emS}>Try another class or a longer time window.</Text>
            </View>
          ) : null}

          {!isStaff && rows ? (
            <View style={s.sec}>
              <View style={s.hl} />
              <Eyebrow left="YOUR SPOT" right={me ? `Best on ${fmtDate(me.recordedOn)}` : undefined} />
              {me ? (
                <>
                  <View style={s.me}>
                    <Text style={s.meRk}>
                      #{me.rank}
                      <Text style={s.meOf}> of {n}</Text>
                    </Text>
                    <View style={s.meV}>
                      <Text style={[s.meVal, { color: accent }]}>{fmtVal(me.value)}</Text>
                      <Text style={s.meUnit}>{info.unit.toUpperCase()}</Text>
                    </View>
                  </View>
                  <View style={s.meGap}>
                    {meStats.map((st) => (
                      <View key={st.k} style={{ flex: 1 }}>
                        <Text style={s.meK}>{st.k}</Text>
                        <Text style={s.meKv}>{st.v}</Text>
                      </View>
                    ))}
                  </View>
                </>
              ) : (
                <Text style={s.emS2}>
                  No {info.label.toLowerCase()} for you {winInfo.phrase}. {info.emptyHint} puts you on the board.
                </Text>
              )}
            </View>
          ) : null}

          {rows && rows.length > 0 ? (
            <View style={[s.sec, !isStaff && { paddingTop: 0 }]}>
              <View style={s.hl} />
              <Eyebrow left="TOP 3" right={`${info.eyebrow} · ${info.unit.toUpperCase()}`} />
              <View style={s.pod}>
                {[1, 0, 2].map((i) => {
                  const r = rows[i];
                  if (!r) return <View key={i} style={{ flex: 1 }} />;
                  const first = i === 0;
                  return (
                    <Pressable key={i} style={s.pd} onPress={() => open(r)} disabled={!isStaff || !r.athleteId}>
                      <View style={[s.pdR, first && s.pdR1, first ? { borderColor: accent } : null]}>
                        <Text style={[s.pdRt, first && { fontSize: 18, color: accent }]}>{r.rank}</Text>
                      </View>
                      <Text style={[s.pdV, first && { fontSize: 28, lineHeight: 30, color: accent }]}>{fmtVal(r.value)}</Text>
                      <Text style={s.pdN} numberOfLines={1}>{r.name}</Text>
                      <Text style={s.pdC}>{shortClass(r.classYear)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {rows && rows.length > 3 ? (
            <View style={[s.sec, { paddingTop: 0 }]}>
              <View style={s.hl} />
              <Eyebrow left="EVERYONE" right={String(n)} />
              {list.map((r, idx) => (
                <Pressable
                  key={`${r.rank}-${r.name}-${r.recordedOn}`}
                  style={[s.lb, idx === list.length - 1 && { borderBottomWidth: 0 }]}
                  onPress={() => open(r)}
                  disabled={!isStaff || !r.athleteId}
                >
                  {r.isMe ? <View style={s.rail} /> : null}
                  <Text style={[s.rk, r.isMe && { color: STEEL.force }]}>{r.rank}</Text>
                  <View style={s.who}>
                    <View style={s.nmRow}>
                      <Text style={s.nm} numberOfLines={1}>{r.name}</Text>
                      {r.isMe && !isStaff ? (
                        <View style={s.tag}>
                          <Text style={s.tagT}>YOU</Text>
                        </View>
                      ) : null}
                    </View>
                    <View style={s.mt}>
                      <Text style={s.cls}>{shortClass(r.classYear)}</Text>
                      <Bar value={r.value} top={top} />
                    </View>
                  </View>
                  <View style={s.vl}>
                    <Text style={[s.vlB, r.isMe && { color: accent }]}>{fmtVal(r.value)}</Text>
                    <Text style={s.vlS}>{fmtDate(r.recordedOn)}</Text>
                  </View>
                </Pressable>
              ))}
              {n > TOP_LIST && !showAll ? (
                <Pressable onPress={() => setShowAll(true)} style={s.more}>
                  <Text style={s.moreT}>Show all {n}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const MONO = 'Menlo';

const s = StyleSheet.create({
  chips: { gap: 8, paddingVertical: 2 },
  chip: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999, backgroundColor: STEEL.card, borderWidth: 1, borderColor: STEEL.rule },
  chipOn: { backgroundColor: ON, borderColor: ON_LINE },
  chipText: { color: STEEL.sub, fontSize: 12.5, fontWeight: '700' },
  chipTextOn: { color: '#fff' },
  flt: { gap: 10, marginTop: 14 },
  fltL: { color: STEEL.mute, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.4, marginBottom: 6 },

  sec: { paddingVertical: 18 },
  hl: { height: 1, backgroundColor: STEEL.hair, marginBottom: 18 },
  ebr: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14 },
  eb: { color: '#e5e7eb', fontSize: 11, lineHeight: 13, fontWeight: '800', letterSpacing: 2 },
  ebn: { color: STEEL.mute, fontSize: 11, fontWeight: '600' },

  me: { flexDirection: 'row', alignItems: 'flex-end', gap: 16 },
  meRk: { color: '#fff', fontSize: 56, lineHeight: 56, fontWeight: '800', letterSpacing: -2, fontVariant: ['tabular-nums'] },
  meOf: { color: STEEL.mute, fontSize: 13, fontWeight: '700', letterSpacing: 0 },
  meV: { marginLeft: 'auto', alignItems: 'flex-end' },
  meVal: { fontSize: 26, lineHeight: 28, fontWeight: '800', letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  meUnit: { color: STEEL.mute, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  meGap: { flexDirection: 'row', gap: 18, marginTop: 14 },
  meK: { color: STEEL.mute, fontSize: 9.5, fontWeight: '800', letterSpacing: 1.3 },
  meKv: { color: '#fff', fontSize: 14, fontWeight: '700', marginTop: 3, fontVariant: ['tabular-nums'] },

  pod: { flexDirection: 'row', gap: 10, alignItems: 'flex-end' },
  pd: { flex: 1, alignItems: 'center', gap: 6, minWidth: 0 },
  pdR: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: STEEL.hair, alignItems: 'center', justifyContent: 'center' },
  pdR1: { width: 42, height: 42, borderRadius: 21 },
  pdRt: { color: '#fff', fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  pdV: { color: '#fff', fontSize: 22, lineHeight: 24, fontWeight: '800', letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  pdN: { color: '#fff', fontSize: 13, lineHeight: 16, fontWeight: '600', maxWidth: '100%' },
  pdC: { color: STEEL.mute, fontSize: 10.5, fontFamily: MONO },

  lb: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8, paddingLeft: 12,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  rail: { position: 'absolute', left: 0, top: 12, bottom: 12, width: 2.5, borderRadius: 2, backgroundColor: STEEL.force },
  rk: { width: 28, color: STEEL.mute, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  who: { flex: 1, minWidth: 0 },
  nmRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  nm: { color: '#fff', fontSize: 15, lineHeight: 18, fontWeight: '600', flexShrink: 1 },
  tag: { borderWidth: 1, borderColor: STEEL.force, borderRadius: 999, paddingHorizontal: 6 },
  tagT: { color: STEEL.force, fontSize: 9, lineHeight: 14, fontWeight: '800', letterSpacing: 1 },
  mt: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  cls: { color: STEEL.mute, fontSize: 10.5, fontFamily: MONO },
  bar: { flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.06)', overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 2 },
  vl: { alignItems: 'flex-end', minWidth: 64 },
  vlB: { color: '#fff', fontSize: 20, lineHeight: 22, fontWeight: '800', letterSpacing: -0.4, fontVariant: ['tabular-nums'] },
  vlS: { color: STEEL.mute, fontSize: 10, fontFamily: MONO },
  more: { paddingTop: 14, paddingBottom: 4, alignItems: 'center' },
  moreT: { color: STEEL.sub, fontSize: 13, fontWeight: '700' },

  status: { color: STEEL.sub, fontSize: 13.5, fontWeight: '500', textAlign: 'center', paddingVertical: 40 },
  empty: { alignItems: 'center', paddingTop: 40, paddingHorizontal: 24, paddingBottom: 8, gap: 10 },
  emT: { color: '#fff', fontSize: 15, fontWeight: '700' },
  emS: { color: STEEL.sub, fontSize: 13.5, lineHeight: 19, fontWeight: '500', textAlign: 'center', maxWidth: 270 },
  emS2: { color: STEEL.sub, fontSize: 13.5, lineHeight: 19, fontWeight: '500' },
});
