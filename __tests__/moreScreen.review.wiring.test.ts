import { readFileSync } from 'fs';
import { join } from 'path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('More page review fixes', () => {
  it('More updates only the waiver count, from the latest state, and zeroes it on error', () => {
    const S = read('screens/MoreScreen.tsx');
    expect(S).not.toContain('...info,');
    expect(S).toMatch(/setInfo\(\(prev\) => \(\{ \.\.\.prev, unsignedWaivers: count \}\)\)/);
    expect(S).toMatch(/catch[\s\S]{0,120}unsignedWaivers: 0/);
  });

  it('Home merges into the latest state and loads the waiver count itself', () => {
    const D = read('screens/DashboardScreen.tsx');
    expect(D).not.toContain('unsignedWaiversRef');
    expect(D).toMatch(/setTabsInfo\(\(prev\) => \(\{\s*\.\.\.prev,/);
    expect(D).toContain('getAthleteWaivers(');
    expect(read('contexts/AthleteTabsContext.tsx')).toContain('React.Dispatch<React.SetStateAction<AthleteTabsInfo>>');
  });

  it('opening More never starts Bluetooth (that triggers the iOS prompt) until the row is tapped', () => {
    const S = read('screens/MoreScreen.tsx');
    expect(S).toContain('if (!btChecked) return');
  });
});
