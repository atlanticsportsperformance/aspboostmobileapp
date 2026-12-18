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

describe('Book is a normal tab; detail screens hide the bar', () => {
  const S = read('components/AthleteTabBar.tsx');

  it('Book has no raised circle', () => {
    expect(S).not.toContain('bookCircle');
    expect(S).not.toContain('bookLift');
    expect(S).not.toContain("t.id === 'book'");
  });

  it('drill-down detail screens with their own back button hide the bar', () => {
    const { showsAthleteTabBar } = require('../lib/athleteTabRoutes');
    for (const r of ['MocapPitchDetail', 'PitchingSession', 'PitchingTrends', 'HittingSession', 'HittingTrends',
      'BattedBallTrends', 'PairedDataTrends', 'TestDetail', 'CompletedWorkout', 'ArmCare']) {
      expect(showsAthleteTabBar(r)).toBe(false);
    }
    for (const r of ['Dashboard', 'Booking', 'MocapSessions', 'More', 'Performance', 'PitchingHub',
      'HittingPerformance', 'ForceProfile', 'Messages', 'Billing', 'Profile']) {
      expect(showsAthleteTabBar(r)).toBe(true);
    }
  });

  it('screens only pad for the bar where it shows', () => {
    expect(S).toMatch(/useTabBarPadding[\s\S]{0,400}showsAthleteTabBar\(/);
  });
});
