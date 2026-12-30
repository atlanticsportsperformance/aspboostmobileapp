// The signed-in staff member's own account, for Settings.
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { supabase } from './supabase';
import { SITE_URL } from './staffWeb';

export interface MyAccount { id: string; email: string; first_name: string; last_name: string; phone: string }

export async function loadMyAccount(userId: string): Promise<MyAccount> {
  const { data, error } = await supabase.from('profiles').select('id, email, first_name, last_name, phone').eq('id', userId).single();
  if (error || !data) throw new Error('Could not load your details.');
  const d = data as any;
  return { id: d.id, email: d.email ?? '', first_name: d.first_name ?? '', last_name: d.last_name ?? '', phone: d.phone ?? '' };
}

export async function saveMyAccount(a: MyAccount): Promise<void> {
  if (!a.first_name.trim() || !a.last_name.trim()) throw new Error('First and last name are required.');
  const { data, error } = await supabase.from('profiles')
    .update({ first_name: a.first_name.trim(), last_name: a.last_name.trim(), phone: a.phone.trim() || null })
    .eq('id', a.id).select('id');
  if (error || !data?.length) throw new Error('Could not save. Try again.');
}

/** Checks a password without touching the login this app is using. */
export async function passwordIsRight(email: string, password: string): Promise<boolean> {
  const probe = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'password-check' },
  });
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (!error) { await probe.auth.signOut({ scope: 'local' }).catch(() => {}); return true; }
  if (/invalid login credentials/i.test(error.message)) return false;
  throw new Error('Could not check your password. Try again.');
}

export async function changePassword(email: string, current: string, next: string, again: string): Promise<void> {
  if (next.length < 8) throw new Error('Use at least 8 characters.');
  if (next !== again) throw new Error("The new passwords don't match.");
  if (!(await passwordIsRight(email, current))) throw new Error('Your current password is not right.');
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) throw new Error(error.message);
  // Face ID signs in with the saved password, so it must be the new one.
  if (await faceIdIsOn()) await SecureStore.setItemAsync('userPassword', next);
}

export const faceIdIsOn = async () => (await SecureStore.getItemAsync('faceIdEnabled')) === 'true';

export async function turnFaceIdOn(email: string, password: string): Promise<void> {
  if (!(await passwordIsRight(email, password))) throw new Error('That password is not right.');
  await SecureStore.setItemAsync('userEmail', email);
  await SecureStore.setItemAsync('userPassword', password);
  await SecureStore.setItemAsync('faceIdEnabled', 'true');
}

export const turnFaceIdOff = () =>
  Promise.all(['faceIdEnabled', 'userEmail', 'userPassword'].map((k) => SecureStore.deleteItemAsync(k)));

/** A one-time token that signs the web screen in as this same person. */
export async function webSignInToken(): Promise<{ token: string } | { refused: boolean }> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { refused: false };
  const res = await fetch(`${SITE_URL}/api/auth/app-session`, {
    method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
  }).catch(() => null);
  if (!res) return { refused: false };
  const body = await res.json().catch(() => null);
  return res.ok && body?.token_hash ? { token: body.token_hash } : { refused: res.status === 403 };
}
