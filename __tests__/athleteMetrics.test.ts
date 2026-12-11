import { summarizeMetric, metricByDay, daysAgoDate, type MetricPoint } from '../lib/athleteMetrics';

const p = (value: number, recorded_on: string): MetricPoint => ({
  value, recorded_on, source: 'X', session_id: null, source_row_id: String(value), detail: null,
});

describe('athlete-metrics', () => {
  it('summarizes', () => {
    expect(summarizeMetric([])).toEqual({ avg: null, max: null, min: null, count: 0 });
    expect(summarizeMetric([p(80, '2026-01-01'), p(90, '2026-01-02')])).toEqual({ avg: 85, max: 90, min: 80, count: 2 });
  });

  it('groups by day, oldest first', () => {
    const days = metricByDay([p(90, '2026-01-02'), p(70, '2026-01-01'), p(80, '2026-01-02')]);
    expect(days).toEqual([
      { date: '2026-01-01', avg: 70, max: 70, min: 70, count: 1 },
      { date: '2026-01-02', avg: 85, max: 90, min: 80, count: 2 },
    ]);
  });

  it('dates in New York time', () => {
    // 03:00 UTC on Jan 2 is still Jan 1 in New York
    expect(daysAgoDate(0, new Date('2026-01-02T03:00:00Z'))).toBe('2026-01-01');
    expect(daysAgoDate(30, new Date('2026-01-31T17:00:00Z'))).toBe('2026-01-01');
  });
});
