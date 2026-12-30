// The staff side: one web screen that stays mounted, with app screens above it.
import { CommonActions } from '@react-navigation/native';
import { ADMIN_PATH, isSchedulePath, SCHEDULE_PATH } from './staffWeb';

export type StaffTab = 'schedule' | 'messages' | 'admin' | 'tools' | 'settings';
export const STAFF_HOME = 'StaffWeb';

/** Screens that show the staff bar. Everything else (tests, setup, details) hides it. */
const BAR_ROUTES: Record<string, StaffTab | 'web'> = {
  [STAFF_HOME]: 'web', Messages: 'messages', StaffTools: 'tools', StaffSettings: 'settings',
};
export const showsStaffBar = (route: string) => route in BAR_ROUTES;

export function staffTabFor(route: string, webPath: string): StaffTab {
  const t = BAR_ROUTES[route] ?? 'web';
  return t === 'web' ? (isSchedulePath(webPath) ? 'schedule' : 'admin') : t;
}

/** Stack that puts `name` right above the web screen, which keeps its key so it never reloads. */
export function staffRoutes(routes: { name: string; key?: string; params?: any }[], name: string, params?: object) {
  const home = routes.find((r) => r.name === STAFF_HOME) ?? { name: STAFF_HOME };
  return name === STAFF_HOME ? [home] : [home, { name, params }];
}

export function goStaff(nav: any, name: string, params?: object) {
  const state = nav?.getRootState?.() ?? nav?.getState?.();
  if (!state) return;
  const top = state.routes[state.index];
  if (top?.name === name && !params) return;
  const routes = staffRoutes(state.routes, name, params);
  nav.dispatch(CommonActions.reset({ index: routes.length - 1, routes } as any));
}

// What the web screen is showing, and a way to tell it where to go.
let path = SCHEDULE_PATH;
let adminPath = ADMIN_PATH;
let open: ((p: string) => void) | null = null;
const listeners = new Set<() => void>();

export const staffWebPage = {
  get: () => path,
  subscribe: (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; },
  /** Called by the web screen as pages change. */
  report: (p: string) => {
    if (!isSchedulePath(p)) adminPath = p;
    if (p === path) return;
    path = p;
    listeners.forEach((f) => f());
  },
  attach: (f: (p: string) => void) => { open = f; return () => { if (open === f) open = null; }; },
  open: (p: string) => { if (open) open(p); staffWebPage.report(p); },
  /** The Admin button: back to the last admin page, or home when already in admin. */
  adminTarget: (alreadyThere: boolean) => (alreadyThere ? ADMIN_PATH : adminPath),
  reset: () => { path = SCHEDULE_PATH; adminPath = ADMIN_PATH; listeners.forEach((f) => f()); },
};
