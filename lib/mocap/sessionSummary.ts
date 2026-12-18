import type { MocapSession } from './api';

/**
 * What a Mocap sessions-list row shows on the right and under the date:
 * the session's best speed (velo for pitching, bat speed for hitting) across
 * every take, and how many throws or swings it has.
 */
export function sessionSummary(s: MocapSession): { best: number | null; unit: string; count: string } {
  const hitting = (s.category ?? '').endsWith('_hitting');
  const speedOf = (t: { velocity_mph: number | null; bat_speed_mph: number | null } | null | undefined) =>
    (hitting ? t?.bat_speed_mph : t?.velocity_mph) ?? null;

  const takes = s.takes ?? [];
  const pool = takes.length ? takes : s.mocap_pitches ? [s.mocap_pitches] : [];
  const speeds = pool.map(speedOf).filter((v): v is number => v != null && Number.isFinite(v));
  const best = speeds.length ? Math.max(...speeds) : null;

  const word = hitting ? 'swing' : 'throw';
  let count = takes.length ? `${takes.length} ${word}${takes.length === 1 ? '' : 's'}` : '';
  if (best == null) count = count ? `${count} · speed not measured` : 'Speed not measured';

  return { best, unit: best == null ? '' : hitting ? 'BEST BAT MPH' : 'BEST MPH', count };
}
