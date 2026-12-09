import React, { useMemo } from 'react';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import type { StrictRowData } from '../../../lib/mocap/percentiles';
import { fmtN, ZONES, zoneOf, type Tier } from './model';
import { glowColor, glowOpacity } from '../../../lib/warmSafe';

const PC = [1, 3, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 97, 99];
const W = 354, TOP = 24, H = 52, BASE = TOP + H, TH = BASE + 34, N = 90;

type Cut = [number, number, Tier];
const CUTS_HIGHER: Cut[] = [[1, 25, ZONES.foundation], [25, 50, ZONES.developing], [50, 75, ZONES.proficient], [75, 99, ZONES.elite]];
const CUTS_MID: Cut[] = [
  [1, 12.5, ZONES.foundation], [12.5, 25, ZONES.developing], [25, 37.5, ZONES.proficient], [37.5, 62.5, ZONES.elite],
  [62.5, 75, ZONES.proficient], [75, 87.5, ZONES.developing], [87.5, 99, ZONES.foundation],
];

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Cohort value at a percentile, interpolated between the stored percentile columns. */
export function valueAt(p: number, T: Record<string, number>): number {
  const ks = PC.filter((k) => T[String(k)] != null);
  if (!ks.length) return NaN;
  if (p <= ks[0]) return T[String(ks[0])];
  for (let i = 0; i < ks.length - 1; i++) {
    const a = ks[i], b = ks[i + 1];
    if (p <= b) return T[String(a)] + ((p - a) / (b - a)) * (T[String(b)] - T[String(a)]);
  }
  return T[String(ks[ks.length - 1])];
}

/**
 * The value range the curve is drawn over. A few stray takes can put P1 or P99
 * far from everyone else and squash the curve into a corner, so each end stops
 * two interquartile ranges past the quartile when the cohort's own end is farther.
 */
export function axisRange(T: Record<string, number>): [number, number] {
  const q1 = valueAt(25, T), q3 = valueAt(75, T), iqr = Math.abs(q3 - q1);
  if (!(iqr > 0)) return [T['1'], T['99']];
  return [Math.max(T['1'], Math.min(q1, q3) - 2 * iqr), Math.min(T['99'], Math.max(q1, q3) + 2 * iqr)];
}

/** True when the row can draw a curve (cohort columns and a value). */
export function canDraw(r: StrictRowData): boolean {
  const T = r.percentiles;
  return !!T && r.raw != null && r.pct != null && r.score != null && T['1'] != null && T['99'] != null && T['99'] > T['1'];
}

/**
 * Smooth cohort distribution for one metric with the athlete's marker.
 * Percentile-scored metrics fill the curve up to the marker; metrics scored by
 * distance from the median shade the cohort's middle 50% instead. The strip
 * under the curve shows where each tier sits on this metric's own scale.
 */
export function MetricCurve({ r, id }: { r: StrictRowData; id: string }) {
  const T = r.percentiles!;
  const mid = r.scoring === 'goldilocks';
  const z = zoneOf(r.score!);
  const c = z.color;
  const g = useMemo(() => {
    const [v0, v1] = axisRange(T), rg = v1 - v0 || 1, bw = rg * 0.08;
    const vals = PC.map((p) => T[String(p)]).filter((v) => v != null && Number.isFinite(v));
    let mx = 0.001;
    const d: number[] = [];
    for (let b = 0; b < N; b++) {
      const x = v0 + (b / (N - 1)) * rg;
      let s = 0;
      for (const v of vals) { const q = (x - v) / bw; s += Math.exp(-0.5 * q * q); }
      d.push(s);
      if (s > mx) mx = s;
    }
    const P = d.map((s, b) => [(b / (N - 1)) * W, BASE - (s / mx) * (H - 4)] as [number, number]);
    const yAt = (x: number) => {
      const f = (x / W) * (N - 1), i = Math.max(0, Math.min(N - 2, Math.floor(f)));
      return P[i][1] + (P[i + 1][1] - P[i][1]) * (f - i);
    };
    const X = (v: number) => Math.max(0, Math.min(W, ((v - v0) / rg) * W));
    const area = (x0: number, x1: number) => {
      let s = `M${x0.toFixed(1)} ${BASE} L${x0.toFixed(1)} ${yAt(x0).toFixed(1)}`;
      for (const p of P) if (p[0] > x0 && p[0] < x1) s += ` L${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
      return `${s} L${x1.toFixed(1)} ${yAt(x1).toFixed(1)} L${x1.toFixed(1)} ${BASE} Z`;
    };
    const line = 'M' + P.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L');
    return { yAt, X, area, line };
  }, [T]);

  // An inverted metric ranks lower values higher, so its percentile scale runs right to left.
  const Xp = (p: number) => g.X(valueAt(r.invert ? 100 - p : p, T));
  const x = g.X(r.raw!), y = g.yAt(x);
  const a25 = Math.min(Xp(25), Xp(75)), a75 = Math.max(Xp(25), Xp(75)), m50 = Xp(50);
  const fill = mid ? g.area(a25, a75) : r.invert ? g.area(x, W) : g.area(0, x);
  const pw = 44, px = Math.max(pw / 2, Math.min(W - pw / 2, x));
  const ay = BASE + 24;
  const [ax0, ax1] = axisRange(T);
  const lo = Math.min(valueAt(25, T), valueAt(75, T)), hi = Math.max(valueAt(25, T), valueAt(75, T));
  const midText = mid ? `middle 50%: ${fmtN(lo)} to ${fmtN(hi)}` : `median ${fmtN(T['50'])}`;
  const midX = Math.max(70, Math.min(W - 70, mid ? (a25 + a75) / 2 : m50));
  const dash = 'rgba(255,255,255,0.28)';

  return (
    <Svg width="100%" viewBox={`0 0 ${W} ${TH}`} style={{ aspectRatio: W / TH, marginTop: 6 }}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={glowColor(c)} stopOpacity={glowOpacity(c, 0.55)} />
          <Stop offset="1" stopColor={glowColor(c)} stopOpacity={glowOpacity(c, 0.06)} />
        </LinearGradient>
      </Defs>
      <Path d={g.area(0, W)} fill="rgba(255,255,255,0.045)" />
      <Path d={fill} fill={`url(#${id})`} />
      {mid ? (
        <>
          <Line x1={a25} x2={a25} y1={g.yAt(a25)} y2={BASE} stroke={dash} strokeDasharray="2 3" />
          <Line x1={a75} x2={a75} y1={g.yAt(a75)} y2={BASE} stroke={dash} strokeDasharray="2 3" />
        </>
      ) : (
        <Line x1={m50} x2={m50} y1={g.yAt(m50)} y2={BASE} stroke={dash} strokeDasharray="2 3" />
      )}
      <Path d={g.line} fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth={1.3} strokeLinejoin="round" />
      {(mid ? CUTS_MID : CUTS_HIGHER).map(([p0, p1, t], i) => {
        const a = Math.min(Xp(p0), Xp(p1)), b = Math.max(Xp(p0), Xp(p1));
        return <Rect key={i} x={a + 1} y={BASE + 5} width={Math.max(1, b - a - 2)} height={3} rx={1.5} fill={t.color} opacity={t.key === z.key ? 0.95 : 0.28} />;
      })}
      <Line x1={x} x2={x} y1={18} y2={BASE + 8} stroke={c} strokeWidth={2} />
      <Circle cx={x} cy={y} r={5} fill={c} stroke="#000" strokeWidth={2} />
      <Rect x={px - pw / 2} y={0} width={pw} height={19} rx={9.5} fill={c} />
      <SvgText x={px} y={13.5} textAnchor="middle" fontSize={11} fontWeight="800" fill="#000">{ordinal(Math.round(r.pct!))}</SvgText>
      <SvgText x={0} y={ay} fontSize={9.5} fontWeight="700" fill="#4b5563">{(ax0 > T['1'] ? '≤ ' : '') + fmtN(ax0)}</SvgText>
      <SvgText x={W} y={ay} textAnchor="end" fontSize={9.5} fontWeight="700" fill="#4b5563">{(ax1 < T['99'] ? '≥ ' : '') + fmtN(ax1)}</SvgText>
      <SvgText x={midX} y={ay} textAnchor="middle" fontSize={9.5} fontWeight="700" fill="#9ca3af">{midText}</SvgText>
    </Svg>
  );
}
