// The staff website, running inside the app. One version of every staff screen
// to keep, and the website decides what each person may see, exactly as it does
// in a browser. It is the bottom of the staff stack and stays mounted, so going
// to Messages and back doesn't lose the page or a half-filled form.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Linking, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { useAuth } from '../contexts/AuthContext';
import { athleteTabBarSpace } from '../components/AthleteTabBar';
import { webSignInToken } from '../lib/staffAccount';
import { staffWebPage } from '../lib/staffNav';
import {
  ADMIN_PATH, isLandscape, isOurPage, isWebTheme, openPageScript, PAGE_HELPER, PHONE_APP_MARK, signedInUrl, staffPagePath, themeScript, whereTo, type PageMessage, type WebTheme,
} from '../lib/staffWeb';

/** Sent back to the login page again this soon means signing in isn't working. */
const SIGN_IN_AGAIN_AFTER_MS = 20000;
const THEME_KEY = 'staffWebTheme';

export default function StaffWebScreen() {
  const { user } = useAuth();
  // A different person never sees the last one's pages: new user, new screen.
  return user ? <StaffWeb key={user.id} /> : <View style={styles.root} />;
}

function StaffWeb() {
  const navigation = useNavigation<any>();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const web = useRef<WebView>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'refused'>('loading');
  // Dark matches the rest of the app until this person picks light on the site.
  const theme = useRef<WebTheme>('dark');
  const canGoBack = useRef(false);
  const signedInAt = useRef(0);
  const signingIn = useRef(false);
  const page = useRef(staffWebPage.get());
  const stateRef = useRef(state);
  stateRef.current = state;

  const signIn = useCallback(async (next: string) => {
    page.current = next;
    if (signingIn.current) return;
    signingIn.current = true;
    // The old address holds a used token, so it must not load again.
    setUrl(null);
    setState('loading');
    const [res, saved] = await Promise.all([webSignInToken(), AsyncStorage.getItem(THEME_KEY).catch(() => null)]);
    if (isWebTheme(saved)) theme.current = saved;
    signingIn.current = false;
    if (!('token' in res)) return setState(res.refused ? 'refused' : 'failed');
    signedInAt.current = Date.now();
    setUrl(signedInUrl(res.token, page.current));
  }, []);

  useEffect(() => { void signIn(page.current); }, [signIn]);

  const signInAgain = useCallback((next: string) => {
    if (signingIn.current) return;
    if (Date.now() - signedInAt.current < SIGN_IN_AGAIN_AFTER_MS) return setState('failed');
    void signIn(next);
  }, [signIn]);

  const openPage = useCallback((path: string) => {
    if (stateRef.current !== 'ready') return void signIn(path);
    page.current = path;
    web.current?.injectJavaScript(openPageScript(path));
  }, [signIn]);
  useEffect(() => staffWebPage.attach(openPage), [openPage]);

  // Android's back button goes back a page before leaving the app.
  useEffect(() => {
    if (!focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!canGoBack.current) return false;
      web.current?.goBack();
      return true;
    });
    return () => sub.remove();
  }, [focused]);

  /** True when the page may load here. Anything else is dealt with on the way. */
  const allow = useCallback((to: string): boolean => {
    const where = whereTo(to);
    if (where.go === 'signIn') signInAgain(where.next);
    if (where.go === 'native') navigation.navigate(where.screen, where.params);
    if (where.go === 'computer') Alert.alert('Connect this from a computer', "Its login page doesn't work inside the app.");
    if (where.go === 'outside') Linking.openURL(to).catch(() => Alert.alert("Couldn't open that link"));
    if (where.go === 'download') web.current?.injectJavaScript(`window.__aspDownload && window.__aspDownload(${JSON.stringify(to)}); true;`);
    return where.go === 'stay';
  }, [navigation, signInAgain]);

  // The site changes pages without loading, so those moves are only seen after
  // the fact: open the app's screen and put the web page back where it was.
  const handedOver = useRef(false);
  const onMoved = (to: string, back: boolean) => {
    canGoBack.current = back;
    const where = whereTo(to);
    if (where.go === 'native') {
      if (handedOver.current) return;
      handedOver.current = true;
      navigation.navigate(where.screen, where.params);
      if (back) web.current?.goBack();
      else web.current?.injectJavaScript(openPageScript(ADMIN_PATH));
      return;
    }
    handedOver.current = false;
    if (where.go === 'signIn') return void allow(to);
    const path = staffPagePath(to);
    if (path) { page.current = path; staffWebPage.report(path); }
  };

  const onMessage = async (from: string, raw: string) => {
    if (!isOurPage(from)) return;
    let m: PageMessage;
    try { m = JSON.parse(raw); } catch { return; }
    try {
      if (m.kind === 'open') {
        if (allow(m.url)) web.current?.injectJavaScript(`location.assign(${JSON.stringify(m.url)}); true;`);
      } else if (m.kind === 'theme') {
        if (!isWebTheme(m.value)) return;
        theme.current = m.value;
        await AsyncStorage.setItem(THEME_KEY, m.value);
      } else if (m.kind === 'print') {
        const orientation = isLandscape(m.html) ? Print.Orientation.landscape : Print.Orientation.portrait;
        await Print.printAsync({ html: m.html, orientation, margins: { top: 36, right: 36, bottom: 36, left: 36 } });
      } else if (m.kind === 'file') {
        const file = new File(Paths.cache, m.name.replace(/[^\w.-]+/g, '-').slice(-80) || 'download');
        file.create({ overwrite: true });
        file.write(m.data, { encoding: 'base64' });
        await Sharing.shareAsync(file.uri, { mimeType: m.type.split(';')[0] || undefined });
        // Family names and numbers: don't leave them behind. Android is still
        // reading the file when this returns, so there the next save replaces it.
        if (Platform.OS === 'ios') file.delete();
      } else if (m.kind === 'fileFailed') {
        Alert.alert("Couldn't download that", 'Check your connection and try again.');
      }
    } catch (e) {
      // Closing the print screen counts as an error on iOS.
      if (m.kind === 'file') Alert.alert("Couldn't save that file", e instanceof Error ? e.message : undefined);
    }
  };

  return (
    // Below the clock on every page: some, like Money, have their own top bar and don't leave room for it.
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: athleteTabBarSpace(insets.bottom) }]}>
      <View style={styles.page}>
        {url !== null && state !== 'failed' && state !== 'refused' && (
          <WebView
            ref={web}
            source={{ uri: url }}
            // Keeps no login on the phone. Every opening signs in fresh, so the
            // next person to use this phone can never land in someone else's pages.
            incognito
            style={styles.web}
            containerStyle={styles.web}
            applicationNameForUserAgent={PHONE_APP_MARK}
            injectedJavaScriptBeforeContentLoaded={themeScript(theme.current) + PAGE_HELPER}
            injectedJavaScript={PAGE_HELPER} // Android can miss the early one; it only runs once
            onMessage={(e) => void onMessage(e.nativeEvent.url, e.nativeEvent.data)}
            // A frame inside a page, like a video, isn't the page leaving.
            onShouldStartLoadWithRequest={(r) => r.isTopFrame === false || allow(r.url)}
            onOpenWindow={(e) => { const to = e.nativeEvent.targetUrl; if (allow(to)) web.current?.injectJavaScript(`location.assign(${JSON.stringify(to)}); true;`); }}
            onNavigationStateChange={(n) => onMoved(n.url, n.canGoBack)}
            onLoadEnd={(e) => {
              if (!staffPagePath(e.nativeEvent.url)) return;
              // This also runs after an error, which must stay on screen.
              setState((s) => (s === 'loading' ? 'ready' : s));
            }}
            onError={() => setState('failed')}
            onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500 && isOurPage(e.nativeEvent.url)) setState('failed'); }}
            onContentProcessDidTerminate={() => web.current?.reload()}
            onRenderProcessGone={() => setState('failed')}
            originWhitelist={['*']}
            allowsBackForwardNavigationGestures
            allowsInlineMediaPlayback
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            bounces={false}
            overScrollMode="never"
            allowsLinkPreview={false}
            dataDetectorTypes="none"
            textZoom={100}
          />
        )}
        {state === 'loading' && (
          <View style={styles.cover}><ActivityIndicator size="large" color="#9BDDFF" /></View>
        )}
        {(state === 'failed' || state === 'refused') && (
          <View style={styles.cover}>
            <Text style={styles.title}>{state === 'refused' ? 'No access to staff pages' : "Couldn't load this page"}</Text>
            <Text style={styles.sub}>{state === 'refused' ? 'Ask the office to check your staff account.' : 'Check your connection and try again.'}</Text>
            <TouchableOpacity style={styles.retry} onPress={() => void signIn(page.current)} accessibilityRole="button">
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0A' },
  page: { flex: 1 },
  web: { flex: 1, backgroundColor: '#0A0A0A' },
  cover: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0A0A0A', padding: 24 },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' },
  sub: { color: '#9CA3AF', fontSize: 14, marginTop: 6, textAlign: 'center' },
  retry: { marginTop: 18, minHeight: 48, paddingHorizontal: 24, borderRadius: 12, backgroundColor: '#9BDDFF', justifyContent: 'center' },
  retryText: { color: '#001119', fontSize: 15, fontWeight: '700' },
});
