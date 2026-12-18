import { sessionSummary } from '../lib/mocap/sessionSummary';

const take = (over: any = {}) => ({
  id: 't', pitch_number: 1, pitch_type: 'Fastball', velocity_mph: null, bat_speed_mph: null, exit_velo_mph: null,
  r2_video_key: null, r2_c3d_key: null, r2_uploaded_at: null, is_session_highlight: false, ...over,
});
const session = (over: any = {}) => ({
  id: 's', session_date: '2026-11-05', started_at: '', ended_at: null, category: 'baseball_pitching',
  athlete_throws: 'R', mocap_pitches: take({ velocity_mph: 54 }), ...over,
});

describe('sessionSummary', () => {
  it('pitching: best velo across every take', () => {
    const s = session({ takes: [take({ velocity_mph: 52.1 }), take({ velocity_mph: 54.6 }), take({ velocity_mph: 53 })] });
    expect(sessionSummary(s as any)).toEqual({ best: 54.6, unit: 'BEST MPH', count: '3 throws' });
  });
  it('hitting: best bat speed, counts swings', () => {
    const s = session({ category: 'softball_hitting', mocap_pitches: take(), takes: [take({ bat_speed_mph: 68.2 }), take({ bat_speed_mph: 70.1 })] });
    expect(sessionSummary(s as any)).toEqual({ best: 70.1, unit: 'BEST BAT MPH', count: '2 swings' });
  });
  it('one take reads singular', () => {
    expect(sessionSummary(session({ takes: [take({ velocity_mph: 80 })] }) as any).count).toBe('1 throw');
  });
  it('no speed anywhere says so instead of a blank number', () => {
    const s = session({ mocap_pitches: take(), takes: [take(), take()] });
    expect(sessionSummary(s as any)).toEqual({ best: null, unit: '', count: '2 throws · speed not measured' });
  });
  it('older API without takes falls back to the highlight and no count', () => {
    expect(sessionSummary(session() as any)).toEqual({ best: 54, unit: 'BEST MPH', count: '' });
  });
});
