/**
 * The Motion tab is one HTML string run inside a WebView, so a typo in it
 * only shows up on a phone. These checks catch the cheap failures: the page
 * script must parse, the spliced picture sections must be present, and it
 * must not reach for elements the layout no longer has.
 */
import { Script } from 'node:vm';
import { buildMotionStageHtml, type MotionStageConfig } from '../lib/mocap/motionStageHtml';

const base: MotionStageConfig = {
  mode: 'pitching', accent: '#a78bfa', c3dUrl: 'https://x/c3d', videoUrl: 'https://x/v.mp4',
  eventTimes: { pkh: 0.3, fp: 1, mer: 1.06, br: 1.09 }, curves: null, handedness: 'R',
  scalarMetrics: { hipShoulderSep: 19 }, batSpeed: null,
  cameras: [{ index: 1, url: 'https://x/cam1.mp4' }, { index: 2, url: 'https://x/cam2.mp4?a=$&b=1' }], defaultCamera: 2,
};

function pageScript(html: string): string {
  const m = html.match(/<script>\n'use strict';[\s\S]*?<\/script>/);
  if (!m) throw new Error('page script not found');
  return m[0].replace(/<\/?script>/g, '');
}

describe.each(['pitching', 'hitting'] as const)('motion stage html (%s)', (mode) => {
  const html = buildMotionStageHtml({ ...base, mode });
  const js = pageScript(html);

  it('parses as JavaScript', () => {
    expect(() => new Script(js)).not.toThrow();
  });

  it('has every placeholder filled in', () => {
    expect(html).not.toMatch(/__CFG__|__PICS_CSS__|__PICS_JS__/);
    expect(js).toContain('window.__setContact');
    expect(js).toContain('window.__setTiers');
  });

  it('carries the camera angles through untouched', () => {
    expect(js).toContain('"url":"https://x/cam2.mp4?a=$&b=1"');
    expect(js).toContain('"defaultCamera":2');
  });

  it('only looks up elements that exist in the page', () => {
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    const used = [...js.matchAll(/\$\('([A-Za-z0-9_]+)'\)/g)].map((m) => m[1]);
    // Picture ids are created at runtime by the picture sections themselves.
    const runtime = new Set(['kp', 'g3path', 'g3plate']);
    expect(used.filter((id) => !ids.has(id) && !runtime.has(id))).toEqual([]);
  });
});
