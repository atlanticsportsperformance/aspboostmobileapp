import { readFileSync } from 'fs';
import { join } from 'path';

const S = readFileSync(join(__dirname, '..', 'screens/MocapSessionsScreen.tsx'), 'utf8');

describe('Mocap sessions list — one clear row per session', () => {
  it('drops the duplicate latest card, the video pills and the throw-number wording', () => {
    expect(S).not.toContain('LATEST ASSESSMENT');
    expect(S).not.toContain('▶ VIDEO');
    expect(S).not.toMatch(/'SWING' : 'THROW'\} #/);
  });
  it('rows use the shared summary and open the session (take switching lives in the detail screen)', () => {
    expect(S).toContain('sessionSummary(');
    expect(S).toContain('onPress={() => openSession(session)}');
    expect(S).toContain('takes: session.takes ?? []');
  });
  it('no warm colors (they read brown on black)', () => {
    expect(S).not.toMatch(/#FBBF24|#FFD58A|#fb923c|#F5A96B|STEEL\.warn|STEEL\.hitting|softStroke|softFill/i);
  });
});
