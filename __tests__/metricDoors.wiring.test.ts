/**
 * The app must read athlete metrics only through the four SECURITY DEFINER doors
 * (athlete_metric_best / _latest / _points / _summary), always passing every argument.
 *
 * Mirror of the web app's lib/metrics/metric-doors.test.ts, but over every source
 * file in this repo, not a fixed list. A direct read of athlete_metric_values froze
 * the production database on 2026-12-14/15, and the old table and view are being
 * dropped: any direct read left in the app would then return nothing.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = join(__dirname, '..');
const SKIP = new Set(['node_modules', '.git', '.expo', 'ios', 'android', '__tests__', '__mocks__', 'docs', 'supabase']);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx|js|jsx)$/.test(name)) out.push(full);
  }
  return out;
}

const FILES = sourceFiles(ROOT).map((f) => relative(ROOT, f));
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');

const DOOR_ARGS: Record<string, string[]> = {
  athlete_metric_best: ['p_athlete_id', 'p_metric', 'p_source', 'p_lower_is_better'],
  athlete_metric_latest: ['p_athlete_id', 'p_metric', 'p_source'],
  athlete_metric_points: [
    'p_athlete_id', 'p_metrics', 'p_since', 'p_until',
    'p_details', 'p_detail_like', 'p_source', 'p_limit', 'p_offset',
  ],
  athlete_metric_summary: ['p_athlete_id', 'p_metrics'],
};

describe('wiring: athlete metrics are read only through the doors', () => {
  it('scans the app source', () => {
    expect(FILES).toContain('lib/athleteMetrics.ts');
    expect(FILES.length).toBeGreaterThan(50);
  });

  it('no file queries the old table or view with .from()', () => {
    const hits = FILES.filter((f) => /\.from\(\s*['"`]athlete_metric_values/.test(read(f)));
    expect(hits).toEqual([]);
  });

  it('no file holds the old table or view name in a string (constant, REST URL or SQL)', () => {
    const hits = FILES.filter((f) => /['"`][^'"`\n]*athlete_metric_values/.test(read(f)));
    expect(hits).toEqual([]);
  });

  it('every door call passes every argument', () => {
    for (const file of FILES) {
      const src = read(file);
      for (const [door, args] of Object.entries(DOOR_ARGS)) {
        for (let at = src.indexOf(`rpc('${door}'`); at !== -1; at = src.indexOf(`rpc('${door}'`, at + 1)) {
          const body = src.slice(at, src.indexOf('})', at));
          for (const arg of args) {
            expect(`${file} ${door} ${arg}: ${body.includes(`${arg}:`)}`)
              .toBe(`${file} ${door} ${arg}: true`);
          }
        }
      }
    }
  });

  it('the doors are called only from lib/athleteMetrics.ts', () => {
    const callers = FILES.filter((f) => /rpc\(\s*['"`]athlete_metric_/.test(read(f)));
    expect(callers).toEqual(['lib/athleteMetrics.ts']);
  });
});
