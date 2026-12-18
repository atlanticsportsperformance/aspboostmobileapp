import { readFileSync } from 'fs';
import { join } from 'path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('athlete tab bar — Home · Data · Book · Mocap · More', () => {
  const S = read('components/AthleteTabBar.tsx');

  it('tabs are in the new order with Book in the middle', () => {
    const at = (id: string) => S.indexOf(`id: '${id}'`);
    const ids = ['home', 'data', 'book', 'mocap', 'more'];
    for (const id of ids) expect(at(id)).toBeGreaterThan(-1);
    const order = ids.map(at);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('More opens the More page and its badge counts waivers', () => {
    expect(S).toContain("goTab('More')");
    expect(S).toContain('moreBadgeCount(');
    expect(S).not.toContain('moreItems');
    expect(S).not.toContain('openSettingsRef');
    expect(S).toMatch(/MORE_ROUTES = new Set\(\[[^\]]*'More'/);
  });

  it('the Home settings popover is gone', () => {
    const D = read('screens/DashboardScreen.tsx');
    expect(D).not.toContain('settingsOpen');
    expect(D).not.toContain('openSettingsRef');
    expect(read('contexts/AthleteTabsContext.tsx')).not.toContain('openSettingsRef');
  });
});
