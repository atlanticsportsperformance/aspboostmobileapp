import { readFileSync } from 'fs';
import { join } from 'path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('More screen — every old More / Settings item has a home', () => {
  it('App registers the More route', () => {
    expect(read('App.tsx')).toContain('name="More"');
  });

  it('MoreScreen links every destination', () => {
    const S = read('screens/MoreScreen.tsx');
    for (const route of [
      "'Messages'", "'Workload'", "'ArmCareHub'", "'Resources'", "'Leaderboard'", "'Waivers'",
      "'MembershipsPackages'", "'Billing'", "'Profile'", "'NotificationSettings'",
    ]) {
      expect(S).toContain(route);
    }
    for (const sym of ['BluetoothStatusRow', 'performLogout', 'summarizePlan', 'useTabBarPadding']) {
      expect(S).toContain(sym);
    }
  });

  it('MoreScreen uses no warm colors (they read brown on black)', () => {
    const S = read('screens/MoreScreen.tsx');
    expect(S).not.toMatch(/#F59E0B|#FBBF24|#F5A96B|#fb923c|#EAB308|#F97316|STEEL\.warn|STEEL\.hitting/i);
  });
});
