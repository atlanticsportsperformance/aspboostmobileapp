import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Text as SvgText } from 'react-native-svg';
import type { StrictRowData } from '../../../lib/mocap/percentiles';
import { Kpi, KpiRow, Section, STEEL, fmt } from '../../hitting/steel';
import type { SwingContactResponse } from '../../../lib/mocap/api';
import { canDraw, MetricCurve, valueAt } from './MetricCurve';
import { MetricSheet } from './MetricSheet';
import { RadarHero, RadarKey } from './RadarHero';
import { cap, fmtN, LEGEND, mean, SHORT, velocityOpportunities, zN, ZONES, zoneOf, type ReportDetail, type Tier } from './model';
import { useReportModel } from './useMocapScores';

export function ReportTab({
  detail, accent, onSelectEvent, contact, onOpenTake,
}: {
  detail: ReportDetail;
  accent: string;
  onSelectEvent?: (eventKey: string) => void;
  /** Hitting: bat-and-ball summary of this swing and its session (absent while loading / when untracked). */
  contact?: SwingContactResponse | null;
  onOpenTake?: (pitchId: string) => void;
}) {
  const { model, cohort } = useReportModel(detail);
  const [gsel, setGsel] = useState(-1);
  const [tsel, setTsel] = useState<Tier['key'] | null>(null);
  const [open, setOpen] = useState<{ r: StrictRowData; gi: number } | null>(null);
  const hitting = model.sport === 'hitting';
  const opps = useMemo(() => (hitting ? [] : velocityOpportunities(model.values)), [model.values, hitting]);
  const oppTotal = opps.reduce((s, o) => s + o.mph, 0);
  const CZ = model.tier;
  const scored = useMemo(() => model.rows.flat().filter((r) => r.score != null), [model.rows]);
  const above = scored.filter((r) => r.score! >= 50).length;

  return (
    <View>
      {/* ── Four groups: hero radar + ring gauges ── */}
      <Section first title="FOUR GROUPS" right="avg metric score · rings = tiers">
        {cohort.loading ? (
          <View style={s.loading}><ActivityIndicator color={STEEL.mute} /></View>
        ) : (
          <RadarHero
            scores={model.groupScores}
            p50={model.p50Group}
            short={SHORT[model.sport]}
            accent={accent}
            noCohortN={cohort.sampleSize}
            onSelect={setGsel}
          />
        )}
        {model.groupScores.some((v) => v != null) && <RadarKey accent={accent} noun={hitting ? 'swing' : 'pitch'} />}
        <Text style={[s.note, { textAlign: 'center', marginTop: 6 }]}>Tap a vertex to open that group's metrics</Text>
        <View style={s.gtiles}>
          {model.groups.map((g, i) => (
            <RingTile key={g.title} title={g.title} value={model.groupScores[i]} onPress={() => setGsel(i)} />
          ))}
        </View>
      </Section>

      {/* ── Composite ── */}
      <Section title={hitting ? 'SWING SCORE' : 'DELIVERY SCORE'} right={cohort.label}>
        <View style={s.hero}>
          <CompositeRing value={model.composite} color={CZ ? CZ.color : '#333'} />
          <View style={{ minWidth: 0, flex: 1 }}>
            <View style={[s.tierpill, { backgroundColor: CZ ? CZ.bg : '#141b24' }]}>
              <Text style={[s.tierpillText, { color: CZ ? CZ.color : STEEL.sub }]}>{CZ ? CZ.label : cohort.loading ? '…' : 'NO COHORT'}</Text>
            </View>
            <Text style={s.tierNote}>
              {CZ
                ? `${CZ.note}. Average of ${model.scoredCount} metric scores vs the research cohort.`
                : cohort.loading
                  ? ''
                  : cohort.skipped
                    ? 'Softball pitching has no percentile cohort yet, so no percentiles or tiers. Values below are this pitch\'s own numbers.'
                    : hitting
                      ? `The hitting cohort query (category baseball_hitting, velocity_min 0${detail.pitch.sex ? `, sex ${detail.pitch.sex}` : ''}) returns ${cohort.sampleSize ?? 0} swings: no hitting swing has stored scalar_metrics yet, so no percentiles or tiers. Values below are this swing's own numbers.`
                      : `No cohort percentiles available (${cohort.label}). Values below are this pitch's own numbers.`}
            </Text>
            <View style={s.legend}>
              {LEGEND.map(([z, b]) => (
                <View key={z.key} style={s.li}><View style={[s.ldot, { backgroundColor: z.color }]} /><Text style={s.lt}>{`${cap(z.label)} ${b}`}</Text></View>
              ))}
            </View>
          </View>
        </View>
      </Section>

      {/* ── Velocity opportunity (pitching only) ── */}
      {!hitting && (
        <Section title="VELOCITY OPPORTUNITY" right="drivers below elite median">
          {opps.length ? (
            <>
              {opps.map((o, i) => (
                <View key={o.key} style={[s.opp, i === 0 && { borderTopWidth: 0 }]}>
                  <View style={s.oppT}>
                    <Text style={s.oppNm}>{o.label}</Text>
                    <Text style={[s.oppMph, { color: accent }]}>+{o.mph.toFixed(1)} mph</Text>
                  </View>
                  <Text style={s.oppD}>{`${fmtN(o.value)} → ${fmtN(o.target)} ${o.unit} elite median`}</Text>
                  <View style={s.oppBar}><View style={{ width: `${(o.mph / 3) * 100}%`, height: '100%', backgroundColor: accent, borderRadius: 2 }} /></View>
                </View>
              ))}
              <View style={[s.opp, s.oppT, { alignItems: 'center' }]}>
                <Text style={s.klabel}>TOP THREE COMBINED</Text>
                <Text style={[s.oppMph, { color: accent, fontSize: 18 }]}>+{oppTotal.toFixed(1)} mph</Text>
              </View>
            </>
          ) : (
            <Text style={s.note}>Every driver metric is at or above the elite median.</Text>
          )}
          <Text style={[s.note, { marginTop: 10 }]}>mph available = gap to the elite median ÷ the metric's change per +1 mph, capped at 3 mph each.</Text>
        </Section>
      )}

      {/* ── Bat & ball (hitting, from the tracked bat and ball) ── */}
      {hitting && contact?.swing && <BatBall detail={detail} contact={contact} accent={accent} onOpenTake={onOpenTake} />}

      {/* ── Metrics ── */}
      <Section title="METRICS" right={scored.length ? cohort.label : 'tap for detail'}>
        {scored.length > 0 && (
          <>
            <View style={s.sum}>
              <View>
                <Text style={s.sumBig}>{above}<Text style={s.sumOf}> / {scored.length}</Text></Text>
                <Text style={[s.klabel, { marginTop: 4 }]}>PROFICIENT OR ELITE</Text>
              </View>
              <Text style={s.sumP}>{`${above} of ${scored.length} metrics score 50 or higher against the cohort. Tap a tier to filter.`}</Text>
            </View>
            <View style={s.stack}>
              {TIER_ORDER.map((t) => {
                const n = scored.filter((r) => zoneOf(r.score!).key === t.key).length;
                if (!n) return null;
                const on = tsel === t.key;
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => setTsel(on ? null : t.key)}
                    style={[s.stackSeg, { flex: n, backgroundColor: t.color, opacity: tsel && !on ? 0.22 : 1 }]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${cap(t.label)} ${n}`}
                  >
                    <Text style={s.stackN}>{n}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={s.stackL}>
              {TIER_ORDER.map((t) => (
                <View key={t.key} style={s.li}><View style={[s.ldot, { backgroundColor: t.color, width: 7, height: 7 }]} /><Text style={s.stackLt}>{cap(t.label)}</Text></View>
              ))}
            </View>
          </>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips} style={scored.length ? { marginTop: 16 } : undefined}>
          {['All', ...model.groups.map((g) => g.title)].map((t, i) => {
            const on = i - 1 === gsel;
            return (
              <Pressable key={t} onPress={() => setGsel(i - 1)} style={[s.chip, on && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                <Text style={[s.chipText, on && { color: '#fff' }]}>{t}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View style={{ marginTop: 4 }}>
          {model.rows.map((d, gi) => {
            if (gsel >= 0 && gi !== gsel) return null;
            const rows = tsel ? d.filter((r) => r.score != null && zoneOf(r.score).key === tsel) : d;
            if (!rows.length) return null;
            const gs = mean(d.map((r) => r.score));
            return (
              <View key={model.groups[gi].title}>
                <View style={s.gh}>
                  <Text style={s.klabel}>{model.groups[gi].title.toUpperCase()}</Text>
                  {gs != null && (
                    <View style={s.ghR}>
                      {d.map((r) => (r.score == null ? null : <View key={r.key} style={[s.ghDot, { backgroundColor: zoneOf(r.score).color }]} />))}
                      <Text style={[s.ghN, { color: zoneOf(gs).color }]}>{Math.round(gs)}</Text>
                    </View>
                  )}
                </View>
                {rows.map((r, ri) => (
                  <MetricRow key={r.key} r={r} first={ri === 0} onPress={() => setOpen({ r, gi })} />
                ))}
              </View>
            );
          })}
          {tsel != null && !model.rows.some((d, gi) => (gsel < 0 || gi === gsel) && d.some((r) => r.score != null && zoneOf(r.score).key === tsel)) && (
            <Text style={[s.note, { marginTop: 18 }]}>No metrics in this tier for this group.</Text>
          )}
        </View>
        {scored.length > 0 && (
          <View style={s.key}>
            <Text style={s.keyT}>Filled area: {hitting ? 'swings' : 'pitches'} this one is ahead of, or the cohort's middle 50%.</Text>
            <Text style={s.keyT}>Dashed line: cohort median or the middle 50%. Strip: tiers on this metric's scale.</Text>
          </View>
        )}
      </Section>

      <MetricSheet
        row={open?.r ?? null}
        groupTitle={open ? model.groups[open.gi].title : ''}
        cohortText={cohort.label}
        accent={accent}
        onClose={() => setOpen(null)}
        onSelectEvent={onSelectEvent}
      />
    </View>
  );
}

function BatBall({ detail, contact, accent, onOpenTake }: {
  detail: ReportDetail; contact: SwingContactResponse; accent: string; onOpenTake?: (pitchId: string) => void;
}) {
  const k = contact.swing!;
  const all = contact.session;
  const et = detail.pitch.eventTimes || {};
  const ttc = et.contact != null && et.fm != null && et.contact > et.fm ? et.contact - et.fm : null;
  const evs = all.map((x) => x.exitMph).filter((v): v is number => v != null);
  const maxEv = evs.length ? Math.max(...evs) : null;
  const avgEv = evs.length ? evs.reduce((a, b) => a + b, 0) / evs.length : null;
  const scored = all.filter((x) => x.squaredUpPct != null);
  const pct = (n: number, d: number) => (d ? fmt((n / d) * 100, 0) : '—');
  return (
    <>
      <Section title="BAT & BALL" right="this swing">
        <KpiRow>
          <Kpi label="Bat speed" value={fmt(k.batPeakMph, 1)} unit="mph" note="peak through contact" />
          <Kpi label="Exit velo" value={fmt(k.exitMph, 1)} unit="mph" color={accent} note="off the bat" />
          <Kpi label="Smash" value={k.exitMph != null && k.batPeakMph > 0 ? fmt(k.exitMph / k.batPeakMph, 2) : '—'} note="EV ÷ bat speed" />
        </KpiRow>
        <KpiRow style={{ marginTop: 14 }}>
          <Kpi label="Launch" value={fmt(k.launchDeg, 0)} unit="°" note="sweet spot 8–32°" />
          <Kpi label="Attack angle" value={fmt(k.attackDeg, 0)} unit="°" note="bat path at contact" />
          <Kpi label="Time to contact" value={fmt(ttc, 2)} unit="s" note="first move → contact" />
        </KpiRow>
      </Section>

      {all.length > 1 && (
        <Section title="SESSION CONTACT" right={`${all.length} swings`}>
          <KpiRow>
            <Kpi label="Squared-up" value={pct(scored.filter((x) => x.squaredUpPct! >= 80).length, scored.length)} unit="%" color={accent} />
            <Kpi label="Sweet spot" value={pct(all.filter((x) => x.barrelSpotIn >= 4 && x.barrelSpotIn <= 8).length, all.length)} unit="%" />
            <Kpi label="Avg / max EV" value={fmt(avgEv, 1)} unit={maxEv != null ? `/ ${fmt(maxEv, 1)}` : undefined} />
          </KpiRow>
        </Section>
      )}

    </>
  );
}

function CompositeRing({ value, color }: { value: number | null; color: string }) {
  const C = 2 * Math.PI * 50;
  const sc = value || 0;
  return (
    <View style={s.ring}>
      <Svg width={118} height={118} viewBox="0 0 118 118">
        <Circle cx={59} cy={59} r={50} fill="none" stroke="#141b24" strokeWidth={10} />
        <Circle cx={59} cy={59} r={50} fill="none" stroke={color} strokeWidth={10} strokeLinecap="round" strokeDasharray={`${(C * sc) / 100} ${C}`} transform="rotate(-90 59 59)" />
      </Svg>
      <View style={s.ringN} pointerEvents="none">
        <Text style={[s.ringB, value != null && { color }]}>{value == null ? '—' : Math.round(value)}</Text>
        <Text style={s.ringS}>OF 100</Text>
      </View>
    </View>
  );
}

function RingTile({ title, value, onPress }: { title: string; value: number | null; onPress: () => void }) {
  const z = zN(value);
  const R = 27, C = 2 * Math.PI * R;
  const f = value == null ? 0 : Math.max(0, Math.min(100, value)) / 100;
  const short = title.split(/ & | /)[0];
  return (
    <Pressable style={s.gt} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title} ${value == null ? 'no score' : Math.round(value)}`}>
      <Svg width={70} height={70} viewBox="0 0 70 70">
        <Circle cx={35} cy={35} r={R} fill="none" stroke="#141b24" strokeWidth={5} />
        {value != null && (
          <Circle cx={35} cy={35} r={R} fill="none" stroke={z.color} strokeWidth={5} strokeLinecap="round" strokeDasharray={`${(C * f).toFixed(1)} ${C.toFixed(1)}`} transform="rotate(-90 35 35)" />
        )}
        <SvgText x={35} y={41} textAnchor="middle" fill="#fff" fontSize={19} fontWeight="800">{value == null ? '—' : String(Math.round(value))}</SvgText>
      </Svg>
      <Text style={s.gl}>{short.toUpperCase()}</Text>
      <Text style={s.gz}>{cap(z.label)}</Text>
    </Pressable>
  );
}

const TIER_ORDER = [ZONES.elite, ZONES.proficient, ZONES.developing, ZONES.foundation];

/** One line of plain fact about where the value sits in the cohort. */
function standing(r: StrictRowData): string {
  if (r.scoring !== 'goldilocks') return `ahead of ${Math.round(r.pct!)}%`;
  const T = r.percentiles!;
  const lo = Math.min(valueAt(25, T), valueAt(75, T)), hi = Math.max(valueAt(25, T), valueAt(75, T));
  if (r.raw! < lo) return `${fmtN(lo - r.raw!)} ${r.unit} below middle 50%`;
  if (r.raw! > hi) return `${fmtN(r.raw! - hi)} ${r.unit} above middle 50%`;
  return 'inside middle 50%';
}

function MetricRow({ r, first, onPress }: { r: StrictRowData; first: boolean; onPress: () => void }) {
  const draw = canDraw(r);
  const z = draw ? zoneOf(r.score!) : null;
  return (
    <Pressable onPress={onPress} style={[s.mrow, first && { borderTopWidth: 0 }]} accessibilityRole="button">
      <View style={s.mrowT}>
        <View style={{ minWidth: 0, flex: 1 }}>
          <Text style={s.mNm}>{r.axisLabel}</Text>
          <Text style={s.mTm}>{r.timing || ''}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[s.mV, z && { color: z.color }]}>
            {r.raw == null ? '—' : fmtN(r.raw)}
            {r.raw != null ? <Text style={s.mVs}> {r.unit}</Text> : null}
          </Text>
          {z && (
            <Text style={s.mSay} numberOfLines={1}>
              <Text style={{ color: z.color, fontWeight: '800' }}>{cap(z.label)}</Text>{` · ${standing(r)}`}
            </Text>
          )}
        </View>
      </View>
      {draw && <MetricCurve r={r} id={`mc-${r.key}`} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  loading: { height: 220, alignItems: 'center', justifyContent: 'center' },
  note: { color: STEEL.mute, fontSize: 11, lineHeight: 16 },
  klabel: { color: STEEL.mute, fontSize: 10, fontWeight: '800', letterSpacing: 1.3 },
  gtiles: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 10, marginBottom: 2 },
  gt: { flex: 1, alignItems: 'center', gap: 6 },
  gl: { fontSize: 10, fontWeight: '800', letterSpacing: 1.3, color: '#9ca3af' },
  gz: { fontSize: 10, fontWeight: '700', color: '#6b7280', marginTop: -3 },
  hero: { flexDirection: 'row', gap: 18, alignItems: 'center' },
  ring: { width: 118, height: 118 },
  ringN: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  ringB: { color: '#fff', fontSize: 40, lineHeight: 42, fontWeight: '800', letterSpacing: -1.6, fontVariant: ['tabular-nums'] },
  ringS: { fontSize: 9.5, fontWeight: '800', letterSpacing: 1.4, color: STEEL.mute, marginTop: 4 },
  tierpill: { alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999 },
  tierpillText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 1.4 },
  tierNote: { fontSize: 13, color: STEEL.day, lineHeight: 19.5, marginTop: 10 },
  legend: { flexDirection: 'row', gap: 12, flexWrap: 'wrap', marginTop: 12 },
  li: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  ldot: { width: 8, height: 8, borderRadius: 4 },
  lt: { fontSize: 10, fontWeight: '800', letterSpacing: 1, color: STEEL.mute },
  opp: { paddingVertical: 10, borderTopWidth: 1, borderTopColor: STEEL.rule },
  oppT: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  oppNm: { color: '#fff', fontSize: 14, fontWeight: '700', flexShrink: 1 },
  oppMph: { fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  oppD: { color: STEEL.sub, fontSize: 12, marginTop: 3, fontVariant: ['tabular-nums'] },
  oppBar: { height: 4, borderRadius: 2, backgroundColor: '#1b2430', marginTop: 8, overflow: 'hidden' },
  chips: { gap: 8, paddingVertical: 2 },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: STEEL.card, borderWidth: 1, borderColor: STEEL.rule },
  chipOn: { backgroundColor: '#1b2430', borderColor: '#2a3442' },
  chipText: { color: STEEL.sub, fontSize: 12.5, fontWeight: '700' },
  sum: { flexDirection: 'row', alignItems: 'flex-end', gap: 14 },
  sumBig: { color: '#fff', fontSize: 40, lineHeight: 42, fontWeight: '800', letterSpacing: -1.6, fontVariant: ['tabular-nums'] },
  sumOf: { fontSize: 18, color: STEEL.mute, letterSpacing: 0 },
  sumP: { flex: 1, color: STEEL.day, fontSize: 13, lineHeight: 19 },
  stack: { flexDirection: 'row', gap: 3, marginTop: 14, height: 32 },
  stackSeg: { minWidth: 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  stackN: { color: '#000', fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  stackL: { flexDirection: 'row', gap: 12, marginTop: 8, flexWrap: 'wrap' },
  stackLt: { fontSize: 10, fontWeight: '700', color: STEEL.mute },
  gh: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 22, marginBottom: 2 },
  ghR: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  ghDot: { width: 6, height: 6, borderRadius: 3 },
  ghN: { fontSize: 11, fontWeight: '800', marginLeft: 5, fontVariant: ['tabular-nums'] },
  mrow: { paddingTop: 14, paddingBottom: 12, borderTopWidth: 1, borderTopColor: STEEL.rule },
  mrowT: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  mNm: { fontSize: 14.5, fontWeight: '700', color: '#fff' },
  mTm: { fontSize: 10.5, color: STEEL.mute, fontWeight: '600', marginTop: 3 },
  mV: { color: '#fff', fontSize: 19, lineHeight: 21, fontWeight: '800', letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  mVs: { fontSize: 11, color: STEEL.mute, fontWeight: '700', letterSpacing: 0 },
  mSay: { fontSize: 10.5, fontWeight: '600', color: STEEL.mute, marginTop: 4 },
  key: { marginTop: 14, gap: 3 },
  keyT: { fontSize: 10.5, color: STEEL.mute, lineHeight: 15 },
});
