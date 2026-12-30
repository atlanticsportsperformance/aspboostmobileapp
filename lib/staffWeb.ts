// Rules for the staff website running inside the app (screens/StaffWebScreen).
// Pure: no React Native imports, so it is testable in node jest.
export const SITE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://aspboostapp.vercel.app';

/** The website looks for this in the browser name. Keep in step with lib/hooks/use-in-phone-app.ts there. */
export const PHONE_APP_MARK = 'ASPBoostApp';

export const SCHEDULE_PATH = '/dashboard/schedule';
export const ADMIN_PATH = '/dashboard';

const parse = (url: string) => { try { return new URL(url); } catch { return null; } };
const SITE = parse(SITE_URL)?.origin ?? '';
const isStaffPath = (path: string) => /^\/dashboard(\/|$)/.test(path);

export type Where =
  | { go: 'stay' }
  /** The web login ran out: sign in again and come back to this page. */
  | { go: 'signIn'; next: string }
  /** The app has its own screen for this page. */
  | { go: 'native'; screen: 'Messages' | 'DirectDeposit'; params?: { conversationId: string } }
  /** A download. The page fetches it, because it is the one that is signed in. */
  | { go: 'download' }
  /** Connecting QuickBooks: its login page refuses to run inside an app. */
  | { go: 'computer' }
  /** Another site: it belongs in the phone's browser, mail or phone app. */
  | { go: 'outside' }
  | { go: 'nowhere' };

export function whereTo(url: string): Where {
  const u = parse(url);
  if (!u || /^(about|blob|data):$/.test(u.protocol)) return { go: 'stay' };
  if (/^(javascript|file|intent|content):$/.test(u.protocol)) return { go: 'nowhere' };
  if (u.origin !== SITE) return { go: 'outside' };
  if (u.pathname === '/sign-in') {
    const next = u.searchParams.get('redirect') ?? '';
    return { go: 'signIn', next: isStaffPath(next.split('?')[0]) ? next : ADMIN_PATH };
  }
  if (u.pathname === '/dashboard/messages') {
    const conversationId = u.searchParams.get('conversation');
    return { go: 'native', screen: 'Messages', ...(conversationId ? { params: { conversationId } } : {}) };
  }
  if (u.pathname === '/dashboard/direct-deposit') return { go: 'native', screen: 'DirectDeposit' };
  if (/\/oauth\/(start|authorize)$/.test(u.pathname)) return { go: 'computer' };
  if (u.pathname.startsWith('/api/')) return { go: 'download' };
  return { go: 'stay' };
}

/** Opens the website already signed in, with a token that works once. */
export const signedInUrl = (tokenHash: string, next: string) =>
  `${SITE}/auth/app?token_hash=${encodeURIComponent(tokenHash)}&next=${encodeURIComponent(next)}`;

export const isOurPage = (url: string) => parse(url)?.origin === SITE;

/** "/dashboard/x?y=1" for a page of the staff website, else null. */
export function staffPagePath(url: string): string | null {
  const u = parse(url);
  return u && u.origin === SITE && isStaffPath(u.pathname) ? u.pathname + u.search : null;
}

export const isSchedulePath = (path: string) => /^\/dashboard\/schedule(\/|\?|$)/.test(path);

/** Sheets that ask for sideways paper. The print screen doesn't read that from the page. */
export const isLandscape = (html: string) => /@page[^}]*landscape/i.test(html);

export type PageMessage =
  | { kind: 'file'; name: string; type: string; data: string }
  | { kind: 'print'; html: string }
  | { kind: 'open'; url: string }
  | { kind: 'theme'; value: string }
  | { kind: 'fileFailed' };

/** Moves to a page without a full reload when the site's own menu links to it. */
export const openPageScript = (path: string) => `(function () {
  var p = ${JSON.stringify(path)};
  var a = Array.prototype.find.call(document.querySelectorAll('aside a[href]'), function (x) { return x.getAttribute('href') === p; });
  if (a) a.click(); else location.assign(p);
})(); true;`;

export type WebTheme = 'light' | 'dark';
export const isWebTheme = (v: unknown): v is WebTheme => v === 'light' || v === 'dark';

/**
 * The website keeps light or dark in browser storage, and this web view keeps
 * nothing between openings. So the app remembers it: puts the choice in before
 * the page draws, and hears when it changes. Key: lib/theme/staff-theme.ts there.
 */
export const themeScript = (theme: WebTheme) => `(function () {
  if (window.__aspTheme) return;
  window.__aspTheme = true;
  try {
    if (!localStorage.getItem('boost-theme')) localStorage.setItem('boost-theme', '${theme}');
    var set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      set.call(this, k, v);
      if (k === 'boost-theme') window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'theme', value: String(v) }));
    };
  } catch (e) {}
})(); true;`;

/**
 * A web view can't print, save files or open tabs. This hands those to the app.
 * Runs before the page's own code, in the main page only. Ported from Ghost's app.
 */
export const PAGE_HELPER = `(function () {
  if (window.__aspApp) return;
  window.__aspApp = true;
  var post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
  var blobs = {};
  var makeUrl = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function (b) {
    var u = makeUrl(b);
    if (b instanceof Blob) { blobs[u] = b; setTimeout(function () { delete blobs[u]; }, 60000); }
    return u;
  };
  var sendFile = function (blob, name) {
    var r = new FileReader();
    r.onload = function () { post({ kind: 'file', name: name || 'download', type: blob.type, data: String(r.result).split(',')[1] || '' }); };
    r.onerror = function () { post({ kind: 'fileFailed' }); };
    r.readAsDataURL(blob);
  };
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download') && blobs[this.href]) return sendFile(blobs[this.href], this.download);
    return click.call(this);
  };
  window.__aspDownload = function (url) {
    fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('refused');
      var m = /filename="?([^";]+)/.exec(r.headers.get('content-disposition') || '');
      return r.blob().then(function (b) { sendFile(b, m && m[1]); });
    }).catch(function () { post({ kind: 'fileFailed' }); });
  };
  var print = function (html) {
    var clean = html.replace(/<script[\\s\\S]*?<\\/script>/gi, '');
    var base = '<base href="' + location.origin + '/">';
    if (!/name=.?viewport/i.test(clean)) base += '<meta name="viewport" content="width=device-width, initial-scale=1">';
    post({ kind: 'print', html: /<head[^>]*>/i.test(clean) ? clean.replace(/<head[^>]*>/i, function (h) { return h + base; }) : base + clean });
  };
  window.print = function () { print('<!doctype html>' + document.documentElement.outerHTML); };
  window.open = function (url) {
    var html = '';
    if (url) { post({ kind: 'open', url: new URL(url, location.href).href }); return { closed: false, focus: function () {}, close: function () {} }; }
    // Some pages open an empty tab first and send it somewhere once a request finishes.
    var place = {};
    Object.defineProperty(place, 'href', { set: function (u) { post({ kind: 'open', url: new URL(u, location.href).href }); } });
    var w = {
      closed: false, focus: function () {}, close: function () {}, print: function () {},
      document: { open: function () { html = ''; }, write: function (h) { html += h; }, close: function () { print(html); } }
    };
    Object.defineProperty(w, 'location', { get: function () { return place; }, set: function (u) { place.href = u; } });
    return w;
  };
})(); true;`;
