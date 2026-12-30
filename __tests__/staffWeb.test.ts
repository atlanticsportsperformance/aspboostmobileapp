jest.mock('@react-navigation/native', () => ({ CommonActions: { reset: (p: any) => ({ type: 'RESET', payload: p }) } }));
import { isLandscape, signedInUrl, staffPagePath, themeScript, whereTo, PAGE_HELPER, openPageScript } from '../lib/staffWeb';
import { goStaff, showsStaffBar, staffTabFor, staffWebPage } from '../lib/staffNav';

const S = 'https://aspboostapp.vercel.app';

describe('whereTo', () => {
  it.each(['/dashboard', '/dashboard/schedule?day=1', '/auth/app?token_hash=x', '/team?asCoach=1'])('%s stays', (p) => {
    expect(whereTo(S + p)).toEqual({ go: 'stay' });
  });
  it('the login page signs in again and comes back', () => {
    expect(whereTo(`${S}/sign-in?redirect=%2Fdashboard%2Fgroups`)).toEqual({ go: 'signIn', next: '/dashboard/groups' });
    expect(whereTo(`${S}/sign-in?redirect=https%3A%2F%2Fevil.test`)).toEqual({ go: 'signIn', next: '/dashboard' });
    expect(whereTo(`${S}/sign-in`)).toEqual({ go: 'signIn', next: '/dashboard' });
  });
  it('messages and direct deposit open the app screens', () => {
    expect(whereTo(`${S}/dashboard/messages?conversation=abc`)).toEqual({ go: 'native', screen: 'Messages', params: { conversationId: 'abc' } });
    expect(whereTo(`${S}/dashboard/messages`)).toEqual({ go: 'native', screen: 'Messages' });
    expect(whereTo(`${S}/dashboard/direct-deposit`)).toEqual({ go: 'native', screen: 'DirectDeposit' });
  });
  it('sorts downloads, connections, other sites and unsafe links', () => {
    expect(whereTo(`${S}/api/x.pdf`).go).toBe('download');
    expect(whereTo(`${S}/api/admin/integrations/qbo/oauth/start`).go).toBe('computer');
    for (const u of ['https://meet.google.com/a', 'tel:1', 'mailto:a@b.c', 'https://aspboostapp.vercel.app.evil.test/dashboard']) expect(whereTo(u).go).toBe('outside');
    for (const u of ['javascript:alert(1)', 'file:///etc/passwd']) expect(whereTo(u).go).toBe('nowhere');
  });
});

it('only staff pages count as staff pages', () => {
  expect(staffPagePath(`${S}/dashboard/groups?x=1`)).toBe('/dashboard/groups?x=1');
  expect(staffPagePath(`${S}/dashboards`)).toBeNull();
  expect(staffPagePath('https://evil.test/dashboard')).toBeNull();
});
it('builds the one-time address safely', () => {
  expect(signedInUrl('a&b', '/dashboard?x=1&y=2')).toBe(`${S}/auth/app?token_hash=a%26b&next=%2Fdashboard%3Fx%3D1%26y%3D2`);
});
describe('themeScript', () => {
  const run = (saved: Record<string, string>) => {
    const sent: string[] = [];
    class Storage { getItem(k: string) { return saved[k] ?? null; } setItem(k: string, v: string) { saved[k] = v; } }
    const localStorage = new Storage();
    const window = { ReactNativeWebView: { postMessage: (m: string) => sent.push(m) } };
    new Function('window', 'localStorage', 'Storage', themeScript('dark'))(window, localStorage, Storage);
    return { sent, localStorage };
  };
  it('starts with the remembered theme and reports a change', () => {
    const saved: Record<string, string> = {};
    const { sent, localStorage } = run(saved);
    expect(saved['boost-theme']).toBe('dark');
    localStorage.setItem('other', 'x');
    expect(sent).toEqual([]);
    localStorage.setItem('boost-theme', 'light');
    expect(sent.map((m) => JSON.parse(m))).toEqual([{ kind: 'theme', value: 'light' }]);
  });
  it('leaves a choice made during this opening alone', () => {
    const saved = { 'boost-theme': 'light' };
    run(saved);
    expect(saved['boost-theme']).toBe('light');
  });
});
it('page scripts are valid code', () => {
  expect(() => new Function(PAGE_HELPER)).not.toThrow();
  expect(() => new Function(openPageScript('/dashboard/"x'))).not.toThrow();
  expect(isLandscape('<style>@page { size: landscape }</style>')).toBe(true);
});

describe('staff bar', () => {
  it('shows on its own screens only', () => {
    expect(['StaffWeb', 'Messages', 'StaffTools', 'StaffSettings'].every(showsStaffBar)).toBe(true);
    expect(['ArmCareHub', 'ArmCareWizard', 'RackMode', 'RackSetup', 'Login', 'DirectDeposit'].some(showsStaffBar)).toBe(false);
  });
  it('lights the right button', () => {
    expect(staffTabFor('StaffWeb', '/dashboard/schedule?d=1')).toBe('schedule');
    expect(staffTabFor('StaffWeb', '/dashboard/groups')).toBe('admin');
    expect(staffTabFor('Messages', '/dashboard')).toBe('messages');
  });
  it('keeps the web screen mounted and never piles screens up', () => {
    const dispatch = jest.fn();
    const web = { name: 'StaffWeb', key: 'k1' };
    goStaff({ getRootState: () => ({ index: 1, routes: [web, { name: 'StaffTools', key: 'k2' }] }), dispatch }, 'Messages', { conversationId: 'c' });
    expect(dispatch.mock.calls[0][0].payload).toEqual({ index: 1, routes: [web, { name: 'Messages', params: { conversationId: 'c' } }] });
    goStaff({ getRootState: () => ({ index: 0, routes: [web] }), dispatch }, 'StaffWeb');
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('Admin returns to the last admin page, and home on a second tap', () => {
    staffWebPage.report('/dashboard/groups');
    staffWebPage.report('/dashboard/schedule');
    expect(staffWebPage.adminTarget(false)).toBe('/dashboard/groups');
    expect(staffWebPage.adminTarget(true)).toBe('/dashboard');
    staffWebPage.reset();
    expect(staffWebPage.adminTarget(false)).toBe('/dashboard');
  });
});
