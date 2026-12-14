/**
 * One way to read any athlete metric, whatever device measured it.
 * Mirror of the web lib/metrics/athlete-metrics.ts: every read goes through the
 * athlete_metric_values view, which unions every device under shared metric names.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type MetricName =
  | 'exit_velo' | 'launch_angle' | 'distance' | 'spray_angle'
  | 'bat_speed' | 'attack_angle' | 'hand_speed' | 'on_plane_efficiency'
  | 'early_connection' | 'connection_at_impact'
  | 'contact_out_front' | 'contact_height'
  | 'pitch_velo' | 'spin_rate' | 'stuff_plus'
  | 'jump_height' | 'body_weight'
  | (string & {});

export interface MetricPoint {
  value: number;
  recorded_on: string;          // YYYY-MM-DD (America/New_York)
  source: string;
  session_id: string | null;
  source_row_id: string;
  detail: string | null;
}

export interface MetricBest {
  value: number;
  date: string;
  source: string;
}

const VIEW = 'athlete_metric_values';
const PAGE = 1000;
const COLS = 'value, recorded_on, source, session_id, source_row_id, detail';

function toPoint(r: any): MetricPoint {
  return {
    value: Number(r.value),
    recorded_on: r.recorded_on,
    source: r.source,
    session_id: r.session_id ?? null,
    source_row_id: r.source_row_id,
    detail: r.detail ?? null,
  };
}

/** Highest value ever (or lowest, for lower-is-better metrics). */
export async function getMetricBest(
  supabase: SupabaseClient,
  athleteId: string,
  metric: MetricName,
  opts: { lowerIsBetter?: boolean } = {},
): Promise<MetricBest | null> {
  const { data, error } = await supabase
    .from(VIEW)
    .select('value, recorded_on, source')
    .eq('athlete_id', athleteId)
    .eq('metric', metric)
    .order('value', { ascending: !!opts.lowerIsBetter })
    .order('recorded_on', { ascending: false })
    .limit(1);
  if (error) {
    console.error(`[athlete-metrics] best ${metric}:`, error.message);
    return null;
  }
  const r = data?.[0];
  return r ? { value: Number(r.value), date: r.recorded_on, source: r.source } : null;
}

/** Best value on the most recent day the metric was recorded. */
export async function getMetricLatest(
  supabase: SupabaseClient,
  athleteId: string,
  metric: MetricName,
): Promise<MetricBest | null> {
  const { data, error } = await supabase
    .from(VIEW)
    .select('value, recorded_on, source')
    .eq('athlete_id', athleteId)
    .eq('metric', metric)
    .order('recorded_on', { ascending: false })
    .order('value', { ascending: false })
    .limit(1);
  if (error) {
    console.error(`[athlete-metrics] latest ${metric}:`, error.message);
    return null;
  }
  const r = data?.[0];
  return r ? { value: Number(r.value), date: r.recorded_on, source: r.source } : null;
}

/** Every value in a date range, oldest first. Pages past the 1,000-row cap. */
export async function getMetricValues(
  supabase: SupabaseClient,
  athleteId: string,
  metric: MetricName,
  opts: { since?: string; until?: string; detailIn?: string[]; detailLike?: string; source?: string } = {},
): Promise<MetricPoint[]> {
  const out: MetricPoint[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase
      .from(VIEW)
      .select(COLS)
      .eq('athlete_id', athleteId)
      .eq('metric', metric);
    if (opts.since) q = q.gte('recorded_on', opts.since);
    if (opts.until) q = q.lte('recorded_on', opts.until);
    if (opts.detailIn?.length) q = q.in('detail', opts.detailIn);
    if (opts.detailLike) q = q.ilike('detail', `%${opts.detailLike}%`);
    if (opts.source) q = q.eq('source', opts.source);
    const { data, error } = await q
      .order('recorded_on', { ascending: true })
      .order('source_row_id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error(`[athlete-metrics] values ${metric}:`, error.message);
      break;
    }
    out.push(...(data ?? []).map(toPoint));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

export interface MetricSummary {
  avg: number | null;
  max: number | null;
  min: number | null;
  count: number;
}

export function summarizeMetric(points: MetricPoint[]): MetricSummary {
  if (points.length === 0) return { avg: null, max: null, min: null, count: 0 };
  let sum = 0;
  let max = -Infinity;
  let min = Infinity;
  for (const p of points) {
    sum += p.value;
    if (p.value > max) max = p.value;
    if (p.value < min) min = p.value;
  }
  return { avg: sum / points.length, max, min, count: points.length };
}

export interface MetricDay {
  date: string;
  avg: number;
  max: number;
  min: number;
  count: number;
}

/** One row per day, oldest first. */
export function metricByDay(points: MetricPoint[]): MetricDay[] {
  const days = new Map<string, MetricPoint[]>();
  for (const p of points) {
    const list = days.get(p.recorded_on);
    if (list) list.push(p);
    else days.set(p.recorded_on, [p]);
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const s = summarizeMetric(list);
      return { date, avg: s.avg!, max: s.max!, min: s.min!, count: s.count };
    });
}

/** YYYY-MM-DD for `days` ago, in the facility's time zone (matches recorded_on). */
export function daysAgoDate(days: number, now: Date = new Date()): string {
  const d = new Date(now.getTime() - days * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// ─── Leaderboard ────────────────────────────────────────────────────────────
// Cross-athlete rankings. Athletes and parents can't read other athletes' rows from the
// view (RLS), so ranking goes through the get_leaderboard() RPC (migration 20261213120000),
// which reads the same view (cached every 30 min) and returns only safe columns:
// initials for other athletes unless the caller is staff. No device names.

export type LeaderboardCategory = 'hitting' | 'mound' | 'jump';
export type LeaderboardBoard =
  | 'exit_velo' | 'bat_speed' | 'distance'
  | 'mound_velo'
  | 'jump_height' | 'peak_power' | 'power_per_lb';

export interface LeaderboardBoardInfo {
  board: LeaderboardBoard;
  category: LeaderboardCategory;
  label: string;          // chip label
  eyebrow: string;        // "EXIT VELO"
  unit: string;           // "mph"
  emptyHint: string;      // what puts you on the board
}

export const LEADERBOARD_BOARDS: LeaderboardBoardInfo[] = [
  { board: 'exit_velo', category: 'hitting', label: 'Exit velo', eyebrow: 'EXIT VELO', unit: 'mph', emptyHint: 'Your next tracked hitting session' },
  { board: 'bat_speed', category: 'hitting', label: 'Bat speed', eyebrow: 'BAT SPEED', unit: 'mph', emptyHint: 'Your next tracked hitting session' },
  { board: 'distance', category: 'hitting', label: 'Distance', eyebrow: 'DISTANCE', unit: 'ft', emptyHint: 'Your next tracked hitting session' },
  { board: 'mound_velo', category: 'mound', label: 'Mound velo', eyebrow: 'MOUND VELO', unit: 'mph', emptyHint: 'Your next tracked bullpen' },
  { board: 'jump_height', category: 'jump', label: 'Jump height', eyebrow: 'JUMP HEIGHT', unit: 'in', emptyHint: 'Your next jump test' },
  { board: 'peak_power', category: 'jump', label: 'Peak power', eyebrow: 'PEAK POWER', unit: 'W', emptyHint: 'Your next jump test' },
  { board: 'power_per_lb', category: 'jump', label: 'Power / lb', eyebrow: 'POWER / LB', unit: 'W/lb', emptyHint: 'Your next jump test' },
];

export const LEADERBOARD_CATEGORIES: { id: LeaderboardCategory; label: string }[] = [
  { id: 'hitting', label: 'Hitting' },
  { id: 'mound', label: 'Mound' },
  { id: 'jump', label: 'Jump' },
];

export interface LeaderboardRow {
  rank: number;
  athleteId: string | null;   // null for other athletes unless the caller is staff
  name: string;               // full name, or initials ("J. M.") for other athletes
  classYear: number | null;
  value: number;
  recordedOn: string;         // YYYY-MM-DD
  isMe: boolean;              // the caller's own athlete (or a parent's linked athlete)
}

export type LeaderboardWindow = 'all' | 'year' | '90d' | '30d';

/** First YYYY-MM-DD a window covers (null = all time). */
export function leaderboardSince(window: LeaderboardWindow, now: Date = new Date()): string | null {
  if (window === 'all') return null;
  if (window === '90d') return daysAgoDate(90, now);
  if (window === '30d') return daysAgoDate(30, now);
  return `${daysAgoDate(0, now).slice(0, 4)}-01-01`;
}

/** Class year: grad year, else from birth date (born Sep–Dec → one class later). Same rule as SQL athlete_class_year. */
export function athleteClassYear(gradYear: number | null | undefined, dob: string | null | undefined): number | null {
  if (gradYear) return gradYear;
  if (!dob) return null;
  const [y, m] = dob.split('-').map(Number);
  if (!y || !m) return null;
  return y + 18 + (m >= 9 ? 1 : 0);
}

/** The current high-school senior class (switches in July). */
export function seniorClassYear(now: Date = new Date()): number {
  const [y, m] = daysAgoDate(0, now).split('-').map(Number);
  return m >= 7 ? y + 1 : y;
}

/** Ranked board, best per athlete. classMax null with classMin set = "and later". */
export async function getLeaderboard(
  supabase: SupabaseClient,
  board: LeaderboardBoard,
  opts: { since?: string | null; classMin?: number | null; classMax?: number | null } = {},
): Promise<LeaderboardRow[]> {
  const { data, error } = await supabase.rpc('get_leaderboard', {
    p_board: board,
    p_since: opts.since ?? null,
    p_class_min: opts.classMin ?? null,
    p_class_max: opts.classMax ?? null,
  });
  if (error) {
    console.error(`[athleteMetrics] leaderboard ${board}:`, error.message);
    throw new Error(error.message);
  }
  return (data ?? []).map((r: any) => ({
    rank: Number(r.rank),
    athleteId: r.athlete_id ?? null,
    name: r.name ?? '',
    classYear: r.class_year ?? null,
    value: Number(r.value),
    recordedOn: r.recorded_on,
    isMe: !!r.is_me,
  }));
}
