import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { CommonActions, useNavigation } from '@react-navigation/native';
import * as LocalAuthentication from 'expo-local-authentication';
import { useAuth } from '../contexts/AuthContext';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { performLogout } from '../lib/logout';
import { staffWebPage } from '../lib/staffNav';
import { changePassword, faceIdIsOn, loadMyAccount, saveMyAccount, turnFaceIdOff, turnFaceIdOn, type MyAccount } from '../lib/staffAccount';

type Panel = 'details' | 'password' | 'faceId' | null;
const NO_PASSWORDS = { current: '', next: '', again: '' };

export default function StaffSettingsScreen() {
  const navigation = useNavigation<any>();
  const tabPad = useTabBarPadding();
  const { user } = useAuth();
  const [me, setMe] = useState<MyAccount | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<MyAccount | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [pw, setPw] = useState(NO_PASSWORDS);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [faceId, setFaceId] = useState<{ available: boolean; on: boolean }>({ available: false, on: false });

  const load = useCallback(async () => {
    if (!user) return;
    setLoadFailed(false);
    try { setMe(await loadMyAccount(user.id)); } catch { setLoadFailed(true); }
  }, [user?.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    (async () => {
      const available = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      setFaceId({ available, on: await faceIdIsOn() });
    })().catch(() => {});
  }, []);

  const toggle = (p: Exclude<Panel, null>) => {
    setNote(null); setPw(NO_PASSWORDS); setDraft(me);
    setPanel(panel === p ? null : p);
  };
  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true); setNote(null);
    try { await work(); setPanel(null); setPw(NO_PASSWORDS); setNote({ ok: true, text: done }); }
    catch (e) { setNote({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong. Try again.' }); }
    finally { setBusy(false); }
  };
  // The sign-in email is what the password belongs to.
  const email = user?.email ?? '';

  const onFaceId = (on: boolean) => {
    if (on) return toggle('faceId');
    setPanel(null);
    void run(async () => { await turnFaceIdOff(); setFaceId((f) => ({ ...f, on: false })); }, 'Face ID sign-in is off.');
  };

  const signOut = () => Alert.alert('Sign out?', undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: async () => {
      setBusy(true);
      await performLogout();
      staffWebPage.reset();
      // Reset, not replace: the signed-in web pages must not stay open underneath.
      navigation.dispatch(CommonActions.reset({ index: 0, routes: [{ name: 'Login', params: { skipAutoLogin: true } }] }));
    } },
  ]);

  const field = (label: string, value: string, onChange: (v: string) => void, extra: object = {}) => (
    <View style={st.field} key={label}>
      <Text style={st.label}>{label}</Text>
      <TextInput style={st.input} value={value} onChangeText={onChange} accessibilityLabel={label} placeholderTextColor="#6B7280" {...extra} />
    </View>
  );
  const secret = { secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false };
  const save = (label: string, onPress: () => void) => (
    <TouchableOpacity style={[st.save, busy && { opacity: 0.5 }]} disabled={busy} onPress={onPress} accessibilityRole="button">
      <Text style={st.saveText}>{busy ? 'Saving…' : label}</Text>
    </TouchableOpacity>
  );
  const row = (icon: string, label: string, value: string, onPress: () => void, open?: boolean) => (
    <TouchableOpacity style={st.row} onPress={onPress} accessibilityRole="button">
      <Ionicons name={icon as any} size={20} color="#9BDDFF" />
      <View style={{ flex: 1 }}>
        <Text style={st.rowLabel}>{label}</Text>
        {value ? <Text style={st.rowValue} numberOfLines={1}>{value}</Text> : null}
      </View>
      <Ionicons name={open === undefined ? 'chevron-forward' : open ? 'chevron-up' : 'chevron-down'} size={18} color="#6B7280" />
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={st.safe} edges={['top']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[st.pad, tabPad]} keyboardShouldPersistTaps="handled">
          <Text style={st.title}>Settings</Text>
          {note && <Text style={[st.note, { color: note.ok ? '#34d399' : '#f87171' }]}>{note.text}</Text>}

          {loadFailed ? (
            <TouchableOpacity style={[st.card, st.row]} onPress={() => void load()}><Text style={st.rowLabel}>Couldn't load your details. Tap to try again.</Text></TouchableOpacity>
          ) : !me ? <ActivityIndicator color="#9BDDFF" style={{ marginVertical: 24 }} /> : (
            <View style={st.card}>
              {row('person-outline', `${me.first_name} ${me.last_name}`.trim() || 'Your details', [email, me.phone].filter(Boolean).join(' · '), () => toggle('details'), panel === 'details')}
              {panel === 'details' && draft && (
                <View style={st.panel}>
                  {field('First name', draft.first_name, (v) => setDraft({ ...draft, first_name: v }), { textContentType: 'givenName' })}
                  {field('Last name', draft.last_name, (v) => setDraft({ ...draft, last_name: v }), { textContentType: 'familyName' })}
                  {field('Phone', draft.phone, (v) => setDraft({ ...draft, phone: v }), { keyboardType: 'phone-pad', textContentType: 'telephoneNumber' })}
                  {save('Save', () => void run(async () => { await saveMyAccount(draft); await load(); }, 'Your details are saved.'))}
                </View>
              )}
            </View>
          )}

          <View style={st.card}>
            {row('lock-closed-outline', 'Change password', '', () => toggle('password'), panel === 'password')}
            {panel === 'password' && (
              <View style={st.panel}>
                {field('Current password', pw.current, (v) => setPw({ ...pw, current: v }), { ...secret, textContentType: 'password' })}
                {field('New password', pw.next, (v) => setPw({ ...pw, next: v }), { ...secret, textContentType: 'newPassword' })}
                {field('New password again', pw.again, (v) => setPw({ ...pw, again: v }), { ...secret, textContentType: 'newPassword' })}
                {save('Change password', () => void run(() => changePassword(email, pw.current, pw.next, pw.again), 'Your password is changed.'))}
              </View>
            )}
            {faceId.available && (
              <>
                <View style={[st.row, st.line]}>
                  <Ionicons name="scan-outline" size={20} color="#9BDDFF" />
                  <Text style={[st.rowLabel, { flex: 1 }]}>{Platform.OS === 'ios' ? 'Sign in with Face ID' : 'Sign in with fingerprint or face'}</Text>
                  <Switch value={faceId.on || panel === 'faceId'} onValueChange={onFaceId} disabled={busy} trackColor={{ true: '#9BDDFF', false: '#374151' }} />
                </View>
                {panel === 'faceId' && (
                  <View style={st.panel}>
                    {field('Your password', pw.current, (v) => setPw({ ...pw, current: v }), { ...secret, textContentType: 'password' })}
                    {save('Turn on', () => void run(async () => { await turnFaceIdOn(email, pw.current); setFaceId((f) => ({ ...f, on: true })); }, 'Face ID sign-in is on.'))}
                  </View>
                )}
              </>
            )}
          </View>

          <View style={st.card}>{row('notifications-outline', 'Notifications', 'Push and email', () => navigation.navigate('NotificationSettings'))}</View>

          <TouchableOpacity style={[st.card, st.signOut]} onPress={signOut} disabled={busy} accessibilityRole="button">
            <Text style={st.signOutText}>Sign out</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0A0A0A' },
  pad: { padding: 16, gap: 12 },
  title: { color: '#fff', fontSize: 28, fontWeight: '800' },
  note: { fontSize: 14, fontWeight: '600' },
  card: { borderRadius: 16, backgroundColor: '#131317', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: 16, paddingVertical: 10 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.12)' },
  rowLabel: { color: '#fff', fontSize: 16, fontWeight: '600' },
  rowValue: { color: '#9CA3AF', fontSize: 13, marginTop: 2 },
  panel: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  field: { gap: 6 },
  label: { color: '#9CA3AF', fontSize: 13 },
  input: { minHeight: 48, borderRadius: 12, paddingHorizontal: 14, color: '#fff', fontSize: 16, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  save: { minHeight: 48, borderRadius: 12, backgroundColor: '#9BDDFF', alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#001119', fontSize: 15, fontWeight: '700' },
  signOut: { minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  signOutText: { color: '#f87171', fontSize: 16, fontWeight: '700' },
});
