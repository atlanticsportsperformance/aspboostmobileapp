/**
 * One way to read any athlete metric, whatever device measured it.
 * Mirror of the web lib/metrics/athlete-metrics.ts: every read goes through the
 * database's one metric list, which unions every device under shared metric names.
 *
 * NEVER query the view from here with .from(). Reads go through the SECURITY
 * DEFINER doors in migration 20261215050000: athlete_metric_best / _latest /
 * _points / _summary. The view unions 21 tables carrying ~150 RLS policies, and
 * one cached plan for a direct read costs ~12.3 MB inside each of PostgREST's 40
 * pooled backends (vs ~0.45 MB through a door). The trends screens fire six reads
 * at once with different device filters; on 2026-12-14 that filled the database
 * host's RAM and swap and froze the whole instance twice.
 *
 * Always pass EVERY RPC argument, null when unused: one fixed shape per door.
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

const PAGE = 1000;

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
  opts: { lowerIsBetter?: boolean; source?: string } = {},
): Promise<MetricBest | null> {
  const { data, error } = await supabase.rpc('athlete_metric_best', {
    p_athlete_id: athleteId,
    p_metric: metric,
    p_source: opts.source ?? null,
    p_lower_is_better: !!opts.lowerIsBetter,
  });
  if (error) {
    console.error(`[athlete-metrics] best ${metric}:`, error.message);
    return null;
  }
  const r = (data ?? [])[0];
  return r ? { value: Number(r.value), date: r.recorded_on, source: r.source } : null;
}

/** Best value on the most recent day the metric was recorded. */
export async function getMetricLatest(
  supabase: SupabaseClient,
  athleteId: string,
  metric: MetricName,
  opts: { source?: string } = {},
): Promise<MetricBest | null> {
  const { data, error } = await supabase.rpc('athlete_metric_latest', {
    p_athlete_id: athleteId,
    p_metric: metric,
    p_source: opts.source ?? null,
  });
  if (error) {
    console.error(`[athlete-metrics] latest ${metric}:`, error.message);
    return null;
  }
  const r = (data ?? [])[0];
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
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.rpc('athlete_metric_points', {
      p_athlete_id: athleteId,
      p_metrics: [metric],
      p_since: opts.since ?? null,
      p_until: opts.until ?? null,
      p_details: opts.detailIn?.length ? opts.detailIn : null,
      p_detail_like: opts.detailLike ?? null,
      p_source: opts.source ?? null,
      p_limit: PAGE,
      p_offset: offset,
    });
    if (error) {
      console.error(`[athlete-metrics] values ${metric}:`, error.message);
      break;
    }
    out.push(...(data ?? []).map(toPoint));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

// ─── Summary: every best and latest in one request ──────────────────────────
// Prefer this to a handful of getMetricBest / getMetricLatest calls. The home screen
// used to fire nine (best + latest for pitch_velo, exit_velo, bat_speed and distance,
// plus body_weight), and every one of them asked the metric list its own question.
// One summary call returns the same numbers: measured 3 ms for five metrics.

/** One row of athlete_metric_summary(). by_source=false rows are across all sources. */
export interface MetricSummaryRow {
  metric: string;
  by_source: boolean;
  kind: 'best' | 'latest';
  source: string;
  value: number;
  recorded_on: string;
  unit?: string | null;
}

export interface AthleteMetricSummary {
  /** Highest value. Same number getMetricBest gives (higher-is-better metrics). */
  best(metric: MetricName, source?: string): MetricBest | null;
  /** Best value on the most recent day. Same number getMetricLatest gives. */
  latest(metric: MetricName, source?: string): MetricBest | null;
}

const summaryKey = (kind: 'best' | 'latest', metric: string, source?: string) =>
  `${kind}|${metric}|${source === undefined ? '*' : `=${source}`}`;

export function toMetricSummary(rows: MetricSummaryRow[]): AthleteMetricSummary {
  const byKey = new Map<string, MetricBest>();
  for (const r of rows) {
    byKey.set(summaryKey(r.kind, r.metric, r.by_source ? r.source : undefined), {
      value: Number(r.value),
      date: r.recorded_on,
      source: r.source,
    });
  }
  const get = (kind: 'best' | 'latest', metric: string, source?: string) =>
    byKey.get(summaryKey(kind, metric, source)) ?? null;
  return {
    best: (metric, source) => get('best', metric, source),
    latest: (metric, source) => get('latest', metric, source),
  };
}

/** Every best and latest for `metrics`, by source and across sources, in ONE request. */
export async function getMetricSummary(
  supabase: SupabaseClient,
  athleteId: string,
  metrics: readonly MetricName[],
): Promise<AthleteMetricSummary> {
  const { data, error } = await supabase.rpc('athlete_metric_summary', {
    p_athlete_id: athleteId,
    p_metrics: [...metrics],
  });
  if (error) {
    console.error('[athlete-metrics] summary:', error.message);
    return toMetricSummary([]);
  }
  return toMetricSummary((data ?? []) as MetricSummaryRow[]);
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
