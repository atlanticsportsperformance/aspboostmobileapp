/**
 * ArmCareHubScreen — landing page for ArmCare on the iOS app.
 *
 * Reached by tapping the "Arm Care" tile on PitchingHubScreen. Shows:
 *  1. Hero card: 4-test radar (last session's throwing-arm peaks) with the
 *     ArmScore in the center.
 *  2. "Start Exam" solid ice CTA → wizard flow.
 *  3. Quick-stat chips: ER:IR ratio, Total Strength, SVR.
 *  4. "View History" secondary action → ArmCareScreen (full history /
 *     trends / zones / recovery).
 *
 * Theme: steel kit (components/hitting/steel) — black ground, hairline
 * sections, ice (#9BDDFF) chrome. Zone colours only encode data.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  Animated,
  Easing,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import Svg, { Circle, Path, Line } from 'react-native-svg';
import { supabase } from '../lib/supabase';
import {
  armScoreZone,
  colorFor,
  erIrZone,
  peakZone,
  svrZone,
  totalStrengthZone,
  type Zone,
} from '../lib/armcare/zones';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { STEEL, ScreenHeader } from '../components/hitting/steel';

const ICE = STEEL.force;

// `testInstanceId` is optional and only present when the hub is opened
// from a coach-prescribed test card on the dashboard. We hold onto it
// here and forward it to the wizard when the athlete taps Start Exam, so
// the wizard can stamp `completed_session_id` back onto that row after
// saving.
type RouteParams = { athleteId?: string; testInstanceId?: string; coachActAs?: boolean };

interface ArmCareSession {
  id: string;
  exam_date: string;
  exam_time: string | null;
  arm_score: number | null;
  total_strength: number | null;
  weight_lbs: number | null;
  velo: number | null;
  svr: number | null;
  irtarm_max_lbs: number | null;
  ertarm_max_lbs: number | null;
  starm_max_lbs: number | null;
  gtarm_max_lbs: number | null;
  fresh_arm_feels: string | null;
}

export default function ArmCareHubScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const params = (route.params ?? {}) as RouteParams;
  const tabPad = useTabBarPadding();

  const [athleteId, setAthleteId] = useState<string | null>(params.athleteId ?? null);
  const testInstanceId = params.testInstanceId;
  const [recent, setRecent] = useState<ArmCareSession[]>([]);
  const last = recent[0] ?? null;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Only the athlete themselves, or a coach/admin acting on their behalf,
  // may start an exam. Parents/guardians (and anyone else) are read-only —
  // they can view the data but never see a "Start Exam" CTA. This mirrors
  // the DB: only those roles can INSERT armcare_sessions.
  const [canTakeExam, setCanTakeExam] = useState(false);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(20)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 420,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 420,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }),
    ]).start();
  }, []);

  useEffect(() => {
    if (athleteId) return;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from('athletes')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();
      if (data?.id) setAthleteId(data.id);
    })();
  }, [athleteId]);

  const loadRecent = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!athleteId) return;
      if (!opts?.silent) setLoading(true);
      // Pull up to the 10 most recent sessions: index 0 drives the hero,
      // the rest power the ArmScore sparkline below it.
      const { data } = await supabase
        .from('armcare_sessions')
        .select(
          'id, exam_date, exam_time, arm_score, total_strength, weight_lbs, velo, svr, irtarm_max_lbs, ertarm_max_lbs, starm_max_lbs, gtarm_max_lbs, fresh_arm_feels',
        )
        .eq('athlete_id', athleteId)
        .order('exam_date', { ascending: false })
        .order('exam_time', { ascending: false })
        .limit(10);
      setRecent((data ?? []) as ArmCareSession[]);
      if (!opts?.silent) setLoading(false);
    },
    [athleteId],
  );

  useEffect(() => {
    if (!athleteId) return;
    loadRecent();
  }, [athleteId, loadRecent]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadRecent({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }, [loadRecent]);

  // Determine whether the signed-in user may start an exam for this athlete.
  // Coach-act-as is always allowed. Otherwise the athleteId must be the
  // signed-in user's OWN athlete record (athletes.user_id = auth uid). A
  // parent viewing their kid's hub fails this check → no Start CTA.
  useEffect(() => {
    let active = true;
    (async () => {
      if (params.coachActAs === true) {
        if (active) setCanTakeExam(true);
        return;
      }
      if (!athleteId) {
        if (active) setCanTakeExam(false);
        return;
      }
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        if (active) setCanTakeExam(false);
        return;
      }
      const { data } = await supabase
        .from('athletes')
        .select('id')
        .eq('id', athleteId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (active) setCanTakeExam(!!data);
    })();
    return () => {
      active = false;
    };
  }, [athleteId, params.coachActAs]);

  const erIr = useMemo(() => {
    if (!last?.ertarm_max_lbs || !last?.irtarm_max_lbs) return null;
    return last.ertarm_max_lbs / last.irtarm_max_lbs;
  }, [last]);

  // Composite zone colors for everything on the hub. Bodyweight comes from
  // the saved session row (which the wizard set from the athlete profile).
  const zones = useMemo(() => {
    const bw = last?.weight_lbs ? Number(last.weight_lbs) : 0;
    const num = (n: number | null | undefined) => (n != null ? Number(n) : 0);
    return {
      armScore: armScoreZone(num(last?.arm_score)),
      total: totalStrengthZone(num(last?.total_strength), bw),
      svr: svrZone(num(last?.svr), true),
      erIr: erIrZone(erIr),
      ir: peakZone('ir', num(last?.irtarm_max_lbs), bw),
      er: peakZone('er', num(last?.ertarm_max_lbs), bw),
      scap: peakZone('scap', num(last?.starm_max_lbs), bw),
      grip: peakZone('grip', num(last?.gtarm_max_lbs), bw),
    };
  }, [last, erIr]);

  const subtitle =
    !loading && last
      ? `Last test · ${formatExamDate(last.exam_date)}${
          last.weight_lbs != null
            ? ` · Bodyweight ${Math.round(Number(last.weight_lbs))} lbs`
            : ''
        }`
      : undefined;

  return (
    <SafeAreaView style={styles.safe} edges={tabPad ? ['top'] : ['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={[styles.scroll, !canTakeExam && tabPad]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={ICE} colors={[ICE]} progressBackgroundColor="#1A1A1A" />
        }
      >
        {/* Header — steel kit. Bleeds out of the scroll padding so its own
            16px inset lines up with the body. */}
        <View style={styles.headerBleed}>
          <ScreenHeader
            title="Arm Care"
            subtitle={subtitle}
            onBack={() => navigation.goBack()}
          />
        </View>

        <Animated.View
          style={{ opacity: fadeAnim, transform: [{ translateY: slideAnim }] }}
        >
          {/* Hero — borderless, sits on the canvas */}
          <Hero last={last} loading={loading} zones={zones} />

          {/* Quick stats — naked numbers in a row, no card, hairline above */}
          {last && (
            <>
              <View style={styles.sectionRule} />
              <View style={styles.statRow}>
                <StatNaked
                  label="ER : IR"
                  value={erIr != null ? erIr.toFixed(2) : '–'}
                  color={colorFor(zones.erIr)}
                />
                <StatNaked
                  label="Total"
                  value={
                    last.total_strength != null
                      ? `${Math.round(last.total_strength)}`
                      : '–'
                  }
                  unit="lbs"
                  color={colorFor(zones.total)}
                />
                <StatNaked
                  label="SVR"
                  value={last.svr != null ? last.svr.toFixed(2) : '–'}
                  color={colorFor(zones.svr)}
                />
              </View>
              <ZoneKey />
            </>
          )}

          {/* ArmScore sparkline — only renders when we have ≥2 sessions */}
          {recent.filter((s) => s.arm_score != null).length >= 2 && (
            <>
              <View style={styles.sectionRule} />
              <View style={styles.trendHeader}>
                <Text style={styles.trendEyebrow}>RECENT ARMSCORES</Text>
                <Text style={styles.trendCount}>
                  Last {recent.filter((s) => s.arm_score != null).length}
                </Text>
              </View>
              <ArmScoreSparkline sessions={recent} />
            </>
          )}

          {/* View history — naked row, hairline above */}
          <View style={styles.sectionRule} />
          <Pressable
            onPress={() =>
              athleteId && navigation.navigate('ArmCare', { athleteId })
            }
            android_ripple={{ color: 'rgba(255,255,255,0.04)' }}
          >
            {({ pressed }) => (
              <View
                style={[
                  styles.viewHistoryRow,
                  pressed && { opacity: 0.55 },
                ]}
              >
                <View style={styles.viewHistoryIcon}>
                  <Ionicons name="trending-up" size={17} color={ICE} />
                </View>
                <View style={styles.viewHistoryText}>
                  <Text style={styles.viewHistoryTitle}>View Full History</Text>
                  <Text style={styles.viewHistorySubtitle}>
                    Trends, recovery, ER/IR, SVR over time
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={STEEL.past} />
              </View>
            )}
          </Pressable>
        </Animated.View>

        <View style={{ height: 24 }} />
      </ScrollView>

      {/* Sticky footer: primary CTA + caption. Only rendered for users who
          may actually take the exam (athlete-self or coach acting) — parents
          and other viewers are read-only and never see this.
          The button is a solid ice pill; icon + label sit inline. */}
      {canTakeExam && (
      <View style={[styles.footer, tabPad]}>
        <Pressable
          onPress={() =>
            athleteId &&
            navigation.navigate('ArmCareWizard', {
              athleteId,
              coachActAs: params.coachActAs === true,
              ...(testInstanceId ? { testInstanceId } : {}),
            })
          }
          style={({ pressed }) => [
            styles.startBtnPress,
            pressed && { opacity: 0.88, transform: [{ scale: 0.985 }] },
          ]}
        >
          <View style={styles.startBtn}>
            <Ionicons name="play" size={14} color="#000" />
            <Text style={styles.startBtnText}>
              {last ? 'Start Exam' : 'Start Your First Exam'}
            </Text>
          </View>
        </Pressable>
        <Text style={styles.ctaCaption}>
          Connect your Activ5 sensor and run the 4 strength tests.
        </Text>
      </View>
      )}
    </SafeAreaView>
  );
}

// ─────────────────────────────────────────────────────────────
// Hero — borderless ArmScore ring + meta + 4 naked peak readouts.
// Sits on the page background (no card surface).
// ─────────────────────────────────────────────────────────────

function Hero({
  last,
  loading,
  zones,
}: {
  last: ArmCareSession | null;
  loading: boolean;
  zones: {
    armScore: Zone;
    ir: Zone;
    er: Zone;
    scap: Zone;
    grip: Zone;
  };
}) {
  if (loading) {
    return (
      <View style={styles.heroEmptyWrap}>
        <Text style={styles.heroEmpty}>Loading…</Text>
      </View>
    );
  }

  if (!last) {
    return (
      <View style={styles.heroEmptyWrap}>
        <View style={styles.iconWrap}>
          <MaterialCommunityIcons name="arm-flex" size={28} color={ICE} />
        </View>
        <Text style={styles.heroTitle}>No tests yet</Text>
        <Text style={styles.heroEmpty}>
          Run your first ArmCare exam to see your shoulder strength profile.
        </Text>
      </View>
    );
  }

  const peaks = {
    ir: Number(last.irtarm_max_lbs ?? 0),
    er: Number(last.ertarm_max_lbs ?? 0),
    scap: Number(last.starm_max_lbs ?? 0),
    grip: Number(last.gtarm_max_lbs ?? 0),
  };
  const armScore = Math.round(Number(last.arm_score ?? 0));

  return (
    <View style={styles.hero}>
      {/* Big ArmScore ring */}
      <ScoreRing armScore={armScore} ringColor={colorFor(zones.armScore)} />
      <Text style={styles.heroCenterCaption}>ARMSCORE</Text>

      {/* 4-test peaks — naked, evenly spaced */}
      <View style={styles.peakRow}>
        <PeakNaked label="IR" lbf={peaks.ir} color={colorFor(zones.ir)} />
        <PeakNaked label="ER" lbf={peaks.er} color={colorFor(zones.er)} />
        <PeakNaked label="SCAP" lbf={peaks.scap} color={colorFor(zones.scap)} />
        <PeakNaked label="GRIP" lbf={peaks.grip} color={colorFor(zones.grip)} />
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────
// ScoreRing — large ArmScore number wrapped in a thin zone-coloured ring
// ─────────────────────────────────────────────────────────────

function ScoreRing({
  armScore,
  ringColor,
}: {
  armScore: number;
  ringColor: string;
}) {
  const SIZE = 148;
  const STROKE = 4;
  const R = SIZE / 2 - STROKE;
  return (
    <View style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }}>
      <Svg
        width={SIZE}
        height={SIZE}
        style={{ position: 'absolute', top: 0, left: 0 }}
      >
        {/* Background ring */}
        <Circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={R}
          stroke="rgba(255,255,255,0.06)"
          strokeWidth={STROKE}
          fill="none"
        />
        {/* Active ring — color = zone */}
        <Circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={R}
          stroke={ringColor}
          strokeOpacity={0.9}
          strokeWidth={STROKE}
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
      <Text style={styles.scoreNumber}>{armScore}</Text>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────
// PeakNaked — naked per-test peak readout (no card / border).
// ─────────────────────────────────────────────────────────────

function PeakNaked({
  label,
  lbf,
  color,
}: {
  label: string;
  lbf: number;
  color: string;
}) {
  return (
    <View style={styles.peakNaked}>
      <Text style={styles.peakLabel}>{label}</Text>
      <Text style={[styles.peakValue, { color }]}>
        {lbf > 0 ? lbf.toFixed(0) : '–'}
      </Text>
      <Text style={styles.peakUnit}>lbs</Text>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────
// ArmScoreSparkline — tiny SVG line chart of recent ArmScores.
// Ice stroke, matching the steel kit chrome. Sessions are
// passed in newest-first; we reverse for the x-axis so time runs
// left → right.
// ─────────────────────────────────────────────────────────────

function ArmScoreSparkline({ sessions }: { sessions: ArmCareSession[] }) {
  // Filter out sessions without an arm_score so we don't plot zeros.
  const points = sessions
    .filter((s) => s.arm_score != null)
    .map((s) => Number(s.arm_score))
    .reverse(); // oldest → newest

  if (points.length < 2) return null;

  const W = 320;
  const H = 72;
  const PAD_X = 8;
  const PAD_Y = 10;
  const innerW = W - PAD_X * 2;
  const innerH = H - PAD_Y * 2;

  const minV = Math.min(...points);
  const maxV = Math.max(...points);
  // Add a small bottom/top buffer so the line never sits exactly on
  // the chart edges (looks pinched otherwise).
  const range = Math.max(1, maxV - minV);
  const yMin = minV - range * 0.15;
  const yMax = maxV + range * 0.15;
  const yRange = Math.max(1, yMax - yMin);

  const xFor = (i: number) =>
    PAD_X + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const yFor = (v: number) => PAD_Y + innerH - ((v - yMin) / yRange) * innerH;

  // Cubic-ish smooth path using midpoint method (no external lib).
  let d = `M ${xFor(0)} ${yFor(points[0])}`;
  for (let i = 1; i < points.length; i++) {
    const x0 = xFor(i - 1);
    const y0 = yFor(points[i - 1]);
    const x1 = xFor(i);
    const y1 = yFor(points[i]);
    const cx = (x0 + x1) / 2;
    d += ` C ${cx} ${y0}, ${cx} ${y1}, ${x1} ${y1}`;
  }

  const lastIdx = points.length - 1;

  return (
    <View style={styles.sparklineWrap}>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {/* Hairline mid-rule for visual reference */}
        <Line
          x1={PAD_X}
          y1={H / 2}
          x2={W - PAD_X}
          y2={H / 2}
          stroke="rgba(255,255,255,0.05)"
          strokeWidth={1}
        />
        {/* Trend line */}
        <Path d={d} stroke={ICE} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {/* Per-session dots */}
        {points.map((v, i) => (
          <Circle
            key={i}
            cx={xFor(i)}
            cy={yFor(v)}
            r={i === lastIdx ? 3.5 : 2}
            fill={i === lastIdx ? ICE : STEEL.bg}
            stroke={ICE}
            strokeWidth={i === lastIdx ? 0 : 1.5}
          />
        ))}
      </Svg>
      <View style={styles.sparklineMetaRow}>
        <Text style={styles.sparklineMeta}>min {Math.round(minV)}</Text>
        <Text style={styles.sparklineMeta}>max {Math.round(maxV)}</Text>
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────
// ZoneKey — small legend so green/amber/red don't read as decoration
// ─────────────────────────────────────────────────────────────

function ZoneKey() {
  return (
    <View style={styles.zoneKey}>
      <View style={styles.zoneKeyItem}>
        <View style={[styles.zoneKeyDot, { backgroundColor: '#34D399' }]} />
        <Text style={styles.zoneKeyLabel}>Normal</Text>
      </View>
      <View style={styles.zoneKeyItem}>
        <View style={[styles.zoneKeyDot, { backgroundColor: '#FBBF24' }]} />
        <Text style={styles.zoneKeyLabel}>Watch</Text>
      </View>
      <View style={styles.zoneKeyItem}>
        <View style={[styles.zoneKeyDot, { backgroundColor: '#F87171' }]} />
        <Text style={styles.zoneKeyLabel}>Warning</Text>
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────
// StatNaked — flex column on the canvas (no card / border).
// ─────────────────────────────────────────────────────────────

function StatNaked({
  label,
  value,
  unit,
  color,
}: {
  label: string;
  value: string;
  unit?: string;
  color?: string;
}) {
  return (
    <View style={styles.statNaked}>
      <Text style={styles.statLabel}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
        <Text style={[styles.statValue, color ? { color } : null]}>
          {value}
        </Text>
        {unit && <Text style={styles.statUnit}>{unit}</Text>}
      </View>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────
// helpers
// ─────────────────────────────────────────────────────────────

function formatExamDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round(
    (today.getTime() - target.getTime()) / (24 * 60 * 60 * 1000),
  );
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: STEEL.bg },
  scroll: { paddingHorizontal: 16, paddingTop: 0, paddingBottom: 16 },
  headerBleed: { marginHorizontal: -16 },

  // Hero sits naked on the canvas — no fill, no border.
  hero: {
    marginTop: 12,
    alignItems: 'center',
  },
  heroEmptyWrap: {
    marginTop: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  heroTitle: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '700',
    marginTop: 16,
    marginBottom: 6,
  },
  heroEmpty: {
    color: '#9ca3af',
    fontSize: 13,
    textAlign: 'center',
    paddingHorizontal: 30,
  },
  heroCenterCaption: {
    color: '#9ca3af',
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 2,
    fontWeight: '800',
    marginTop: 10,
  },
  scoreNumber: {
    color: '#fff',
    fontSize: 48,
    fontWeight: '800',
    letterSpacing: -2,
    lineHeight: 52,
  },
  peakRow: {
    flexDirection: 'row',
    width: '100%',
    paddingHorizontal: 4,
    gap: 8,
    marginTop: 18,
  },
  peakNaked: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 2,
  },
  peakLabel: {
    color: '#6b7280',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginBottom: 3,
  },
  peakValue: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  peakUnit: {
    color: '#6b7280',
    fontSize: 9,
    fontWeight: '600',
    marginTop: 1,
  },

  // Hairline used between sections instead of card boundaries.
  sectionRule: {
    height: 1,
    backgroundColor: STEEL.hair,
    marginTop: 18,
    marginBottom: 18,
  },

  iconWrap: {
    width: 54,
    height: 54,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: STEEL.hair,
    backgroundColor: 'transparent',
  },

  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: STEEL.bg,
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  // Start Exam — solid ice pill, black label.
  startBtnPress: { alignSelf: 'stretch' },
  startBtn: {
    alignSelf: 'stretch',
    height: 52,
    borderRadius: 26,
    backgroundColor: ICE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
  },
  startBtnText: {
    color: '#000',
    fontSize: 15.5,
    fontWeight: '800',
  },
  ctaCaption: {
    color: STEEL.mute,
    fontSize: 11.5,
    textAlign: 'center',
    marginTop: 8,
  },

  statRow: {
    flexDirection: 'row',
    gap: 10,
  },
  statNaked: {
    flex: 1,
  },
  statLabel: {
    color: '#6b7280',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  statValue: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  statUnit: {
    color: '#6b7280',
    fontSize: 11,
    fontWeight: '600',
  },

  trendHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  trendEyebrow: {
    color: '#e5e7eb',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
  },
  trendCount: {
    color: '#6b7280',
    fontSize: 11,
    fontWeight: '600',
  },
  sparklineWrap: {
    width: '100%',
  },
  sparklineMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginTop: 4,
  },
  sparklineMeta: {
    color: '#6b7280',
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.5,
  },

  zoneKey: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
    marginTop: 12,
  },
  zoneKeyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  zoneKeyDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  zoneKeyLabel: {
    color: '#9ca3af',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },

  viewHistoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    gap: 12,
  },
  viewHistoryIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#1b2430',
    borderWidth: 1,
    borderColor: '#2a3442',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewHistoryText: { flex: 1, minWidth: 0 },
  viewHistoryTitle: { color: '#fff', fontSize: 14.5, fontWeight: '700' },
  viewHistorySubtitle: { color: STEEL.mute, fontSize: 12, marginTop: 2 },
});
