import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  RefreshControl,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '../lib/supabase';
import { unregisterPushToken } from '../lib/pushNotifications';
import { performLogout } from '../lib/logout';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { STEEL, ScreenHeader, Section } from '../components/hitting/steel';

// Steel look: ice is the only accent; selected/icon circles use the steel chip.
const ICE = STEEL.force;
const CHIP_ON = '#1b2430';
const CHIP_ON_BORDER = '#2a3442';

interface Athlete {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  date_of_birth: string | null;
  primary_position: string | null;
  secondary_position: string | null;
  grad_year: string | null;
  // Canonical numeric columns (per Supabase schema):
  //   athletes.height_inches  integer
  //   athletes.weight_lbs     numeric
  // The Pulse byte-exact decoder reads these directly via PulseProvider —
  // any drift from the schema breaks live + sync workload computation.
  height_inches: number | null;
  weight_lbs: number | null;
  play_level: string | null;
}

interface LinkedAthlete {
  id: string;
  athlete_id: string;
  first_name: string;
  last_name: string;
  email: string;
  date_of_birth: string | null;
  color: string;
}

interface LinkedGuardian {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  color: string;
}

const ATHLETE_COLORS = [
  '#9BDDFF',
  '#FFB84D',
  '#A78BFA',
  '#FB923C',
  '#34D399',
  '#F472B6',
];

const PLAY_LEVELS = ['Youth', 'High School', 'College', 'Pro'];

export default function ProfileScreen({ navigation, route }: any) {
  const tabPad = useTabBarPadding();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [athlete, setAthlete] = useState<Athlete | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [isParent, setIsParent] = useState(false);
  const [parentProfile, setParentProfile] = useState<{
    first_name: string | null;
    last_name: string | null;
    email: string | null;
  } | null>(null);
  const [linkedAthletes, setLinkedAthletes] = useState<LinkedAthlete[]>([]);
  const [linkedGuardians, setLinkedGuardians] = useState<LinkedGuardian[]>([]);

  // Profile form state
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [primaryPosition, setPrimaryPosition] = useState('');
  const [secondaryPosition, setSecondaryPosition] = useState('');
  const [gradYear, setGradYear] = useState('');
  // Height stored as a single integer `height_inches` on athletes; split the
  // input into feet + inches for UX but always write the total back. Mirrors
  // the web app at app/athlete-dashboard/profile/page.tsx.
  const [heightFeet, setHeightFeet] = useState('');
  const [heightInches, setHeightInches] = useState('');
  const [weightLbs, setWeightLbs] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  // Password change state
  const [showPasswordSection, setShowPasswordSection] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');

  // Play level state
  const [playLevel, setPlayLevel] = useState('');
  const [showPlayLevelPicker, setShowPlayLevelPicker] = useState(false);
  const [hasForceData, setHasForceData] = useState(false);
  const [showPlayLevelWarning, setShowPlayLevelWarning] = useState(false);
  const [pendingPlayLevel, setPendingPlayLevel] = useState('');

  // Track mounted state to prevent state updates after unmount
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    loadProfileData();
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  async function loadProfileData() {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        navigation.replace('Login');
        return;
      }

      // Check if user is a parent. Also fetch first_name/last_name/email so
      // we can render a parent profile view without touching the `athletes`
      // table (parents don't have an athletes row).
      const { data: profile } = await supabase
        .from('profiles')
        .select('account_type, first_name, last_name, email')
        .eq('id', user.id)
        .single();

      // Check if still mounted before updating state
      if (!isMountedRef.current) return;

      const parentAccount = profile?.account_type === 'parent';
      if (parentAccount) {
        setIsParent(true);
        setParentProfile({
          first_name: profile.first_name ?? null,
          last_name: profile.last_name ?? null,
          email: profile.email ?? null,
        });
        await loadLinkedAthletes(user.id);
        // Parents don't have an athletes row — render the parent view
        // (name, email, linked athletes) and skip the athletes fetch that
        // was causing "Failed to load profile" for parent logins.
        if (isMountedRef.current) setLoading(false);
        return;
      }

      // Athlete path: load linked guardians (parents) then own athlete row
      await loadLinkedGuardians(user.id);

      // Check if still mounted before continuing
      if (!isMountedRef.current) return;

      // Load athlete data
      const { data: athleteData, error } = await supabase
        .from('athletes')
        .select('*')
        .eq('user_id', user.id)
        .single();

      if (error || !athleteData) {
        console.error('Error loading athlete:', error);
        if (isMountedRef.current) setLoading(false);
        return;
      }

      // Check if still mounted before updating state
      if (!isMountedRef.current) return;

      setAthlete(athleteData);
      populateFormFields(athleteData);

      // Check for force plate data
      const [cmj, sj, hj, ppu, imtp] = await Promise.all([
        supabase.from('cmj_tests').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteData.id),
        supabase.from('sj_tests').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteData.id),
        supabase.from('hj_tests').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteData.id),
        supabase.from('ppu_tests').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteData.id),
        supabase.from('imtp_tests').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteData.id),
      ]);

      // Check if still mounted before updating state
      if (!isMountedRef.current) return;

      const hasData = (cmj.count || 0) > 0 || (sj.count || 0) > 0 || (hj.count || 0) > 0 || (ppu.count || 0) > 0 || (imtp.count || 0) > 0;
      setHasForceData(hasData);
    } catch (err) {
      console.error('Error:', err);
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  }

  async function loadLinkedAthletes(parentId: string) {
    try {
      const { data: guardianships } = await supabase
        .from('athlete_guardians')
        .select(`
          athlete:profiles!athlete_guardians_athlete_id_fkey(
            id,
            first_name,
            last_name,
            email
          )
        `)
        .eq('guardian_id', parentId);

      const athletesWithDetails = await Promise.all(
        (guardianships || [])
          .filter((g: any) => g.athlete)
          .map(async (g: any, index: number) => {
            const { data: athleteDetails } = await supabase
              .from('athletes')
              .select('id, date_of_birth')
              .eq('user_id', g.athlete.id)
              .maybeSingle();

            return {
              id: g.athlete.id,
              athlete_id: athleteDetails?.id || g.athlete.id,
              first_name: g.athlete.first_name,
              last_name: g.athlete.last_name,
              email: g.athlete.email,
              date_of_birth: athleteDetails?.date_of_birth || null,
              color: ATHLETE_COLORS[index % ATHLETE_COLORS.length],
            };
          })
      );

      setLinkedAthletes(athletesWithDetails);
    } catch (error) {
      console.error('Error fetching linked athletes:', error);
    }
  }

  async function loadLinkedGuardians(athleteUserId: string) {
    try {
      const { data: guardianships } = await supabase
        .from('athlete_guardians')
        .select(`
          guardian:profiles!athlete_guardians_guardian_id_fkey(
            id,
            first_name,
            last_name,
            email
          )
        `)
        .eq('athlete_id', athleteUserId);

      const guardians = (guardianships || [])
        .filter((g: any) => g.guardian)
        .map((g: any, index: number) => ({
          id: g.guardian.id,
          first_name: g.guardian.first_name,
          last_name: g.guardian.last_name,
          email: g.guardian.email,
          color: ATHLETE_COLORS[index % ATHLETE_COLORS.length],
        }));

      setLinkedGuardians(guardians);
    } catch (error) {
      console.error('Error fetching linked guardians:', error);
    }
  }

  function populateFormFields(data: Athlete) {
    setFirstName(data.first_name || '');
    setLastName(data.last_name || '');
    setPhone(data.phone || '');
    setDateOfBirth(data.date_of_birth || '');
    setPrimaryPosition(data.primary_position || '');
    setSecondaryPosition(data.secondary_position || '');
    setGradYear(data.grad_year || '');
    // Split height_inches into feet + inches for the two-input UX. The save
    // path joins them back with `feet * 12 + inches` before writing.
    if (data.height_inches != null && data.height_inches > 0) {
      setHeightFeet(String(Math.floor(data.height_inches / 12)));
      setHeightInches(String(data.height_inches % 12));
    } else {
      setHeightFeet('');
      setHeightInches('');
    }
    setWeightLbs(data.weight_lbs != null ? String(data.weight_lbs) : '');
    setPlayLevel(data.play_level || '');
  }

  async function handleRefresh() {
    setRefreshing(true);
    await loadProfileData();
    setRefreshing(false);
  }

  async function handleProfileUpdate() {
    setProfileError('');
    setProfileSuccess('');

    if (!firstName || !lastName) {
      setProfileError('First name and last name are required');
      return;
    }

    setSaving(true);

    try {
      // Validate + normalize height/weight to the canonical numeric columns.
      // height_inches = feet * 12 + inches (integer). weight_lbs = numeric.
      // Both nullable when blank — Pulse decoder gates on these via
      // PulseProvider.profileComplete; if either is null, sync/live both
      // refuse to start so workload math can't run on zeros.
      const feet = parseInt(heightFeet, 10);
      const inches = parseInt(heightInches, 10);
      const totalInches =
        Number.isFinite(feet) && feet >= 0 && Number.isFinite(inches) && inches >= 0
          ? feet * 12 + inches
          : null;
      const weightNum = parseFloat(weightLbs);
      const finalWeightLbs =
        Number.isFinite(weightNum) && weightNum > 0 ? weightNum : null;

      const { error } = await supabase
        .from('athletes')
        .update({
          first_name: firstName,
          last_name: lastName,
          phone: phone || null,
          date_of_birth: dateOfBirth || null,
          primary_position: primaryPosition || null,
          secondary_position: secondaryPosition || null,
          grad_year: gradYear || null,
          height_inches: totalInches,
          weight_lbs: finalWeightLbs,
        })
        .eq('id', athlete?.id);

      if (error) throw error;

      setAthlete({
        ...athlete!,
        first_name: firstName,
        last_name: lastName,
        phone,
        date_of_birth: dateOfBirth,
        primary_position: primaryPosition,
        secondary_position: secondaryPosition,
        grad_year: gradYear,
        height_inches: totalInches,
        weight_lbs: finalWeightLbs,
      });

      setProfileSuccess('Profile updated successfully!');
      setEditingProfile(false);
    } catch (error: any) {
      setProfileError(error.message || 'Failed to update profile');
    } finally {
      setSaving(false);
    }
  }

  async function handlePasswordChange() {
    setPasswordError('');
    setPasswordSuccess('');

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordError('All fields are required');
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match');
      return;
    }

    if (newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters');
      return;
    }

    setSaving(true);

    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword
      });

      if (error) throw error;

      setPasswordSuccess('Password updated successfully!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordSection(false);
    } catch (error: any) {
      setPasswordError(error.message || 'Failed to update password');
    } finally {
      setSaving(false);
    }
  }

  function handlePlayLevelSelect(level: string) {
    setShowPlayLevelPicker(false);
    if (level === athlete?.play_level) return;

    if (hasForceData) {
      setPendingPlayLevel(level);
      setShowPlayLevelWarning(true);
    } else {
      confirmPlayLevelChange(level);
    }
  }

  async function confirmPlayLevelChange(level: string) {
    setSaving(true);
    setShowPlayLevelWarning(false);

    try {
      const { error } = await supabase
        .from('athletes')
        .update({ play_level: level })
        .eq('id', athlete?.id);

      if (error) throw error;

      setPlayLevel(level);
      setAthlete({ ...athlete!, play_level: level });
      Alert.alert('Success', 'Play level updated successfully!');
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to update play level');
    } finally {
      setSaving(false);
      setPendingPlayLevel('');
    }
  }

  function calculateAge(dateOfBirth: string | null): string {
    if (!dateOfBirth) return 'N/A';
    const today = new Date();
    const birthDate = new Date(dateOfBirth);
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return `${age} years old`;
  }

  function formatDate(dateString: string | null): string {
    if (!dateString) return '';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={ICE} />
          <Text style={styles.loadingText}>Loading profile...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // Parents don't have an athletes row — fall through to the main render
  // which will hide athlete-only sections when `athlete` is null.
  if (!athlete && !isParent) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <Ionicons name="alert-circle-outline" size={48} color={STEEL.past} />
          <Text style={styles.loadingText}>Failed to load profile</Text>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
            <Text style={styles.backButtonText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // Height · weight line under the name (athlete only).
  const bodyLine = athlete
    ? [
        athlete.height_inches != null && athlete.height_inches > 0
          ? `${Math.floor(athlete.height_inches / 12)}'${athlete.height_inches % 12}"`
          : null,
        athlete.weight_lbs != null && athlete.weight_lbs > 0
          ? `${athlete.weight_lbs} lbs`
          : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <SafeAreaView style={styles.container} edges={tabPad ? ['top', 'left', 'right'] : undefined}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[styles.scrollContent, tabPad]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={ICE} colors={[ICE]} progressBackgroundColor="#1A1A1A"
            />
          }
        >
          {/* Header — steel kit. Bleeds out of the scroll padding so its own
              16px inset lines up with the body. */}
          <View style={styles.headerBleed}>
            <ScreenHeader
              title="Profile"
              subtitle="Manage your account and preferences"
              onBack={() => navigation.goBack()}
            />
          </View>

          {/* Identity — renders from athlete for athlete users, or from
              parentProfile for parent users (parents don't have an
              athletes row, so athlete is null for them). */}
          <View style={styles.identityRow}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {isParent
                  ? `${parentProfile?.first_name?.[0] ?? ''}${parentProfile?.last_name?.[0] ?? ''}`
                  : `${athlete?.first_name?.[0] ?? ''}${athlete?.last_name?.[0] ?? ''}`}
              </Text>
            </View>
            <View style={styles.profileInfo}>
              <Text style={styles.profileName} numberOfLines={1}>
                {isParent
                  ? `${parentProfile?.first_name ?? ''} ${parentProfile?.last_name ?? ''}`.trim() || 'Parent'
                  : `${athlete?.first_name ?? ''} ${athlete?.last_name ?? ''}`.trim()}
              </Text>
              <Text style={styles.profileEmail} numberOfLines={1}>
                {isParent ? parentProfile?.email ?? '' : athlete?.email ?? ''}
              </Text>
              {!isParent && !editingProfile && bodyLine ? (
                <Text style={styles.profileBody}>{bodyLine}</Text>
              ) : null}
            </View>
            {!isParent && athlete && (
              <TouchableOpacity
                onPress={() => {
                  if (editingProfile) {
                    populateFormFields(athlete);
                    setProfileError('');
                    setProfileSuccess('');
                  }
                  setEditingProfile(!editingProfile);
                }}
                style={[styles.editButton, editingProfile && styles.editButtonOn]}
              >
                <Ionicons
                  name={editingProfile ? 'close' : 'pencil'}
                  size={15}
                  color={editingProfile ? STEEL.text : STEEL.sub}
                />
              </TouchableOpacity>
            )}
          </View>

          {/* Athlete-only edit/display block. Parents don't have an athletes
              row so we skip this entirely — they see the name + linked
              athletes section below instead. */}
          {!isParent && athlete && (editingProfile ? (
            <View style={[styles.form, { marginTop: 18 }]}>
              {/* Name Fields */}
              <View style={styles.formRow}>
                <View style={styles.formFieldHalf}>
                  <Text style={styles.formLabel}>FIRST NAME *</Text>
                  <TextInput
                    style={styles.formInput}
                    value={firstName}
                    onChangeText={setFirstName}
                    placeholder="First name"
                    placeholderTextColor={STEEL.past}
                  />
                </View>
                <View style={styles.formFieldHalf}>
                  <Text style={styles.formLabel}>LAST NAME *</Text>
                  <TextInput
                    style={styles.formInput}
                    value={lastName}
                    onChangeText={setLastName}
                    placeholder="Last name"
                    placeholderTextColor={STEEL.past}
                  />
                </View>
              </View>

              {/* Phone */}
              <View style={styles.formField}>
                <Text style={styles.formLabel}>PHONE NUMBER</Text>
                <TextInput
                  style={styles.formInput}
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="(555) 123-4567"
                  placeholderTextColor={STEEL.past}
                  keyboardType="phone-pad"
                />
              </View>

              {/* Date of Birth */}
              <View style={styles.formField}>
                <Text style={styles.formLabel}>DATE OF BIRTH</Text>
                <TextInput
                  style={styles.formInput}
                  value={dateOfBirth}
                  onChangeText={setDateOfBirth}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={STEEL.past}
                />
              </View>

              {/* Positions */}
              <View style={styles.formRow}>
                <View style={styles.formFieldHalf}>
                  <Text style={styles.formLabel}>PRIMARY POSITION</Text>
                  <TextInput
                    style={styles.formInput}
                    value={primaryPosition}
                    onChangeText={setPrimaryPosition}
                    placeholder="e.g., Pitcher"
                    placeholderTextColor={STEEL.past}
                  />
                </View>
                <View style={styles.formFieldHalf}>
                  <Text style={styles.formLabel}>SECONDARY POSITION</Text>
                  <TextInput
                    style={styles.formInput}
                    value={secondaryPosition}
                    onChangeText={setSecondaryPosition}
                    placeholder="e.g., Outfield"
                    placeholderTextColor={STEEL.past}
                  />
                </View>
              </View>

              {/* Grad Year */}
              <View style={styles.formField}>
                <Text style={styles.formLabel}>GRADUATION YEAR</Text>
                <TextInput
                  style={styles.formInput}
                  value={gradYear}
                  onChangeText={setGradYear}
                  placeholder="e.g., 2025"
                  placeholderTextColor={STEEL.past}
                  keyboardType="number-pad"
                />
              </View>

              {/* Physical Stats — required for Pulse workload math.
                  Stored as integer height_inches + numeric weight_lbs in
                  Supabase; the byte-exact decoder reads these directly. */}
              <View style={styles.formRow}>
                <View style={styles.formFieldHalf}>
                  <Text style={styles.formLabel}>HEIGHT (FT)</Text>
                  <TextInput
                    style={styles.formInput}
                    value={heightFeet}
                    onChangeText={(t) => setHeightFeet(t.replace(/[^0-9]/g, ''))}
                    placeholder="e.g., 6"
                    placeholderTextColor={STEEL.past}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                </View>
                <View style={styles.formFieldHalf}>
                  <Text style={styles.formLabel}>HEIGHT (IN)</Text>
                  <TextInput
                    style={styles.formInput}
                    value={heightInches}
                    onChangeText={(t) => setHeightInches(t.replace(/[^0-9]/g, ''))}
                    placeholder="e.g., 2"
                    placeholderTextColor={STEEL.past}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                </View>
              </View>

              <View style={styles.formField}>
                <Text style={styles.formLabel}>WEIGHT (LBS)</Text>
                <TextInput
                  style={styles.formInput}
                  value={weightLbs}
                  onChangeText={(t) => setWeightLbs(t.replace(/[^0-9.]/g, ''))}
                  placeholder="e.g., 185"
                  placeholderTextColor={STEEL.past}
                  keyboardType="decimal-pad"
                  maxLength={6}
                />
              </View>

              {profileError ? (
                <View style={styles.errorContainer}>
                  <Text style={styles.errorText}>{profileError}</Text>
                </View>
              ) : null}

              {profileSuccess ? (
                <View style={styles.successContainer}>
                  <Text style={styles.successText}>{profileSuccess}</Text>
                </View>
              ) : null}

              <View style={styles.formButtons}>
                <TouchableOpacity
                  style={styles.cancelButton}
                  onPress={() => {
                    populateFormFields(athlete);
                    setEditingProfile(false);
                    setProfileError('');
                    setProfileSuccess('');
                  }}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.saveButton, saving && styles.saveButtonDisabled]}
                  onPress={handleProfileUpdate}
                  disabled={saving}
                >
                  <Text style={styles.saveButtonText}>
                    {saving ? 'Saving...' : 'Save Changes'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            (athlete.phone ||
              athlete.date_of_birth ||
              athlete.primary_position ||
              athlete.secondary_position ||
              athlete.grad_year) ? (
              <View style={styles.profileDetails}>
                {athlete.phone && (
                  <View style={styles.detailRow}>
                    <Ionicons name="call-outline" size={14} color={STEEL.mute} />
                    <Text style={styles.detailText}>{athlete.phone}</Text>
                  </View>
                )}
                {athlete.date_of_birth && (
                  <View style={styles.detailRow}>
                    <Ionicons name="calendar-outline" size={14} color={STEEL.mute} />
                    <Text style={styles.detailText}>{formatDate(athlete.date_of_birth)}</Text>
                  </View>
                )}
                {(athlete.primary_position || athlete.secondary_position) && (
                  <View style={styles.detailRow}>
                    <Ionicons name="person-outline" size={14} color={STEEL.mute} />
                    <Text style={styles.detailText}>
                      {[athlete.primary_position, athlete.secondary_position].filter(Boolean).join(', ')}
                    </Text>
                  </View>
                )}
                {athlete.grad_year && (
                  <View style={styles.detailRow}>
                    <Ionicons name="school-outline" size={14} color={STEEL.mute} />
                    <Text style={styles.detailText}>Class of {athlete.grad_year}</Text>
                  </View>
                )}
              </View>
            ) : null
          ))}

          {/* Play Level Section — athlete-only */}
          {!isParent && athlete && (
            <Section title="PLAY LEVEL" right="Sets your comparison group" style={{ marginTop: 4 }}>
              <TouchableOpacity
                style={styles.playLevelSelector}
                onPress={() => setShowPlayLevelPicker(true)}
              >
                <Text style={styles.pickerLabel}>LEVEL</Text>
                <Text style={playLevel ? styles.playLevelText : styles.playLevelPlaceholder}>
                  {playLevel || 'Select play level'}
                </Text>
                <Ionicons name="chevron-down" size={16} color={STEEL.mute} style={{ marginLeft: 'auto' }} />
              </TouchableOpacity>

              {playLevel && (
                <Text style={styles.playLevelHint}>
                  Current: <Text style={styles.playLevelHighlight}>{playLevel}</Text>
                </Text>
              )}
            </Section>
          )}

          {/* Account — billing, waivers, password */}
          <Section title="ACCOUNT" style={isParent || !athlete ? { marginTop: 4 } : undefined}>
            {/* Billing & Payments */}
            <TouchableOpacity
              style={[styles.listRow, styles.listRowFirst]}
              onPress={() => navigation.navigate('Billing')}
            >
              <View style={styles.iconCircle}>
                <Ionicons name="card-outline" size={16} color={ICE} />
              </View>
              <View style={styles.listRowMid}>
                <Text style={styles.listRowTitle}>Billing & Payments</Text>
                <Text style={styles.listRowSub} numberOfLines={1}>
                  Manage payment methods and view transaction history
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={STEEL.past} />
            </TouchableOpacity>

            {/* Waivers */}
            <TouchableOpacity
              style={styles.listRow}
              onPress={() => navigation.navigate('Waivers')}
            >
              <View style={styles.iconCircle}>
                <Ionicons name="create-outline" size={16} color={ICE} />
              </View>
              <View style={styles.listRowMid}>
                <Text style={styles.listRowTitle}>Waivers</Text>
                <Text style={styles.listRowSub} numberOfLines={1}>
                  View and sign required waivers
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={STEEL.past} />
            </TouchableOpacity>

            {/* Change Password */}
            <TouchableOpacity
              style={styles.listRow}
              onPress={() => setShowPasswordSection(!showPasswordSection)}
            >
              <View style={styles.iconCircle}>
                <Ionicons name="lock-closed-outline" size={16} color={ICE} />
              </View>
              <View style={styles.listRowMid}>
                <Text style={styles.listRowTitle}>Change Password</Text>
                <Text style={styles.listRowSub} numberOfLines={1}>
                  Update your sign-in password
                </Text>
              </View>
              <Ionicons
                name={showPasswordSection ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={STEEL.past}
              />
            </TouchableOpacity>

            {showPasswordSection && (
              <View style={[styles.form, { marginTop: 6 }]}>
                <View style={styles.formField}>
                  <Text style={styles.formLabel}>CURRENT PASSWORD</Text>
                  <View style={styles.passwordInputContainer}>
                    <TextInput
                      style={styles.passwordInput}
                      value={currentPassword}
                      onChangeText={setCurrentPassword}
                      placeholder="Enter current password"
                      placeholderTextColor={STEEL.past}
                      secureTextEntry={!showCurrentPassword}
                    />
                    <TouchableOpacity
                      onPress={() => setShowCurrentPassword(!showCurrentPassword)}
                      style={styles.passwordToggle}
                    >
                      <Ionicons
                        name={showCurrentPassword ? 'eye-off' : 'eye'}
                        size={18}
                        color={STEEL.mute}
                      />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.formField}>
                  <Text style={styles.formLabel}>NEW PASSWORD</Text>
                  <View style={styles.passwordInputContainer}>
                    <TextInput
                      style={styles.passwordInput}
                      value={newPassword}
                      onChangeText={setNewPassword}
                      placeholder="Enter new password (min 8 characters)"
                      placeholderTextColor={STEEL.past}
                      secureTextEntry={!showNewPassword}
                    />
                    <TouchableOpacity
                      onPress={() => setShowNewPassword(!showNewPassword)}
                      style={styles.passwordToggle}
                    >
                      <Ionicons
                        name={showNewPassword ? 'eye-off' : 'eye'}
                        size={18}
                        color={STEEL.mute}
                      />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.formField}>
                  <Text style={styles.formLabel}>CONFIRM PASSWORD</Text>
                  <TextInput
                    style={styles.formInput}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    placeholder="Confirm new password"
                    placeholderTextColor={STEEL.past}
                    secureTextEntry
                  />
                </View>

                {passwordError ? (
                  <View style={styles.errorContainer}>
                    <Text style={styles.errorText}>{passwordError}</Text>
                  </View>
                ) : null}

                {passwordSuccess ? (
                  <View style={styles.successContainer}>
                    <Text style={styles.successText}>{passwordSuccess}</Text>
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[styles.saveButton, styles.updatePasswordButton, saving && styles.saveButtonDisabled]}
                  onPress={handlePasswordChange}
                  disabled={saving}
                >
                  <Text style={styles.saveButtonText}>
                    {saving ? 'Updating...' : 'Update Password'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </Section>

          {/* Linked Accounts Section (Parents Only) */}
          {isParent && linkedAthletes.length > 0 && (
            <Section title="LINKED ATHLETES" right={`${linkedAthletes.length}`}>
              {linkedAthletes.map((linkedAthlete, i) => (
                <View
                  key={linkedAthlete.id}
                  style={[styles.listRow, i === 0 && styles.listRowFirst]}
                >
                  <View style={styles.linkedAvatar}>
                    <Text style={styles.linkedAvatarText}>
                      {linkedAthlete.first_name?.[0]}{linkedAthlete.last_name?.[0]}
                    </Text>
                  </View>
                  <View style={styles.listRowMid}>
                    <Text style={styles.listRowTitle} numberOfLines={1}>
                      {linkedAthlete.first_name} {linkedAthlete.last_name}
                    </Text>
                    <Text style={styles.listRowSub} numberOfLines={1}>
                      {[
                        linkedAthlete.date_of_birth ? calculateAge(linkedAthlete.date_of_birth) : null,
                        linkedAthlete.email,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  <View
                    style={[styles.colorIndicator, { backgroundColor: linkedAthlete.color }]}
                  />
                </View>
              ))}
              <Text style={styles.linkedAccountsInfoText}>
                Color indicators are used on the calendar for easy identification.
              </Text>
            </Section>
          )}

          {/* Linked Guardians Section (Athletes Only) */}
          {!isParent && linkedGuardians.length > 0 && (
            <Section title="LINKED GUARDIANS" right={`${linkedGuardians.length}`}>
              {linkedGuardians.map((guardian, i) => (
                <View
                  key={guardian.id}
                  style={[styles.listRow, i === 0 && styles.listRowFirst]}
                >
                  <View style={styles.linkedAvatar}>
                    <Text style={styles.linkedAvatarText}>
                      {guardian.first_name?.[0]}{guardian.last_name?.[0]}
                    </Text>
                  </View>
                  <View style={styles.listRowMid}>
                    <Text style={styles.listRowTitle} numberOfLines={1}>
                      {guardian.first_name} {guardian.last_name}
                    </Text>
                    <Text style={styles.listRowSub} numberOfLines={1}>
                      Parent/Guardian · {guardian.email}
                    </Text>
                  </View>
                  <View
                    style={[styles.colorIndicator, { backgroundColor: guardian.color }]}
                  />
                </View>
              ))}
              <Text style={styles.linkedAccountsInfoText}>
                These accounts have access to view your profile and data.
              </Text>
            </Section>
          )}

          {/* Logout Button — outlined red stroke, no fill */}
          <TouchableOpacity
            style={styles.logoutButton}
            onPress={() => {
              Alert.alert(
                'Sign Out',
                'Are you sure you want to sign out?',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Sign Out',
                    style: 'destructive',
                    onPress: async () => {
                      await performLogout();
                      navigation.replace('Login', { skipAutoLogin: true });
                    },
                  },
                ]
              );
            }}
          >
            <Ionicons name="log-out-outline" size={18} color={STEEL.bad} />
            <Text style={styles.logoutButtonText}>Sign Out</Text>
          </TouchableOpacity>

          <View style={{ height: 100 }} />
        </ScrollView>

        {/* Play Level Picker Modal */}
        <Modal
          visible={showPlayLevelPicker}
          transparent
          animationType="fade"
          onRequestClose={() => setShowPlayLevelPicker(false)}
        >
          <TouchableOpacity
            style={styles.modalOverlay}
            activeOpacity={1}
            onPress={() => setShowPlayLevelPicker(false)}
          >
            <View style={styles.pickerModal}>
              <Text style={styles.pickerTitle}>SELECT PLAY LEVEL</Text>
              {PLAY_LEVELS.map((level, i) => (
                <TouchableOpacity
                  key={level}
                  style={[
                    styles.pickerOption,
                    i > 0 && styles.pickerOptionRule,
                    playLevel === level && styles.pickerOptionSelected,
                  ]}
                  onPress={() => handlePlayLevelSelect(level)}
                >
                  <Text
                    style={[
                      styles.pickerOptionText,
                      playLevel === level && styles.pickerOptionTextSelected,
                    ]}
                  >
                    {level}
                  </Text>
                  {playLevel === level && (
                    <Ionicons name="checkmark" size={18} color={ICE} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          </TouchableOpacity>
        </Modal>

        {/* Play Level Warning Modal */}
        <Modal
          visible={showPlayLevelWarning}
          transparent
          animationType="fade"
          onRequestClose={() => setShowPlayLevelWarning(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.warningModal}>
              <View style={styles.warningHeader}>
                <Ionicons name="warning-outline" size={20} color={STEEL.warn} />
                <Text style={styles.warningTitle}>Force Profile Warning</Text>
              </View>
              <Text style={styles.warningText}>
                Changing your play level will recalculate all your Force Profile percentiles based on the new comparison group. This may significantly change your scores.
              </Text>
              <View style={styles.warningButtons}>
                <TouchableOpacity
                  style={styles.warningCancelButton}
                  onPress={() => {
                    setShowPlayLevelWarning(false);
                    setPendingPlayLevel('');
                  }}
                >
                  <Text style={styles.warningCancelButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.warningConfirmButton}
                  onPress={() => confirmPlayLevelChange(pendingPlayLevel)}
                >
                  <Text style={styles.warningConfirmButtonText}>
                    {saving ? 'Updating...' : 'Update Level'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </KeyboardAvoidingView>

      {/* FAB Back Button — solid ice, no gradient */}
      <TouchableOpacity style={styles.fab} onPress={() => navigation.goBack()}>
        <View style={styles.fabInner}>
          <Ionicons name="chevron-back" size={24} color="#000" />
        </View>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: STEEL.bg,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: STEEL.sub,
    fontSize: 14,
    marginTop: 16,
  },
  backButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: STEEL.hair,
  },
  backButtonText: {
    color: STEEL.text,
    fontSize: 14,
    fontWeight: '700',
  },
  headerBleed: { marginHorizontal: -16 },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
  },

  // Identity
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 16,
  },
  avatar: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    borderColor: 'rgba(155,221,255,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontSize: 19,
    fontWeight: '800',
    color: ICE,
  },
  profileInfo: {
    flex: 1,
    minWidth: 0,
  },
  profileName: {
    fontSize: 18,
    fontWeight: '800',
    color: STEEL.text,
  },
  profileEmail: {
    fontSize: 13,
    color: STEEL.mute,
    marginTop: 2,
  },
  profileBody: {
    fontSize: 12.5,
    fontWeight: '700',
    color: STEEL.sub,
    marginTop: 4,
  },
  editButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editButtonOn: {
    backgroundColor: CHIP_ON,
    borderColor: CHIP_ON_BORDER,
  },
  profileDetails: {
    gap: 8,
    marginTop: 14,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailText: {
    fontSize: 13,
    color: STEEL.sub,
  },

  // Forms
  form: {
    gap: 12,
  },
  formRow: {
    flexDirection: 'row',
    gap: 12,
  },
  formField: {
    gap: 6,
  },
  formFieldHalf: {
    flex: 1,
    gap: 6,
  },
  formLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    color: STEEL.mute,
  },
  formInput: {
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 15,
    color: STEEL.text,
  },
  passwordInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    borderRadius: 12,
    height: 44,
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 12,
    height: '100%',
    fontSize: 15,
    color: STEEL.text,
  },
  passwordToggle: {
    paddingHorizontal: 12,
    height: '100%',
    justifyContent: 'center',
  },
  formButtons: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
  },
  cancelButton: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: STEEL.hair,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: STEEL.text,
  },
  saveButton: {
    flex: 1,
    height: 44,
    backgroundColor: ICE,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updatePasswordButton: {
    flex: 0,
    marginTop: 4,
  },
  saveButtonDisabled: {
    opacity: 0.5,
  },
  saveButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#000',
  },
  errorContainer: {
    borderWidth: 1,
    borderColor: STEEL.bad,
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    color: STEEL.bad,
  },
  successContainer: {
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.45)',
    borderRadius: 12,
    padding: 12,
  },
  successText: {
    fontSize: 13,
    color: STEEL.good,
  },

  // Play level
  playLevelSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 46,
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  pickerLabel: {
    color: STEEL.mute,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  playLevelText: {
    fontSize: 14,
    fontWeight: '700',
    color: STEEL.text,
  },
  playLevelPlaceholder: {
    fontSize: 14,
    color: STEEL.past,
  },
  playLevelHint: {
    fontSize: 11.5,
    color: STEEL.mute,
    marginTop: 8,
  },
  playLevelHighlight: {
    color: ICE,
    fontWeight: '700',
  },

  // List rows (ice icon circle · title · sub · chevron)
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  listRowFirst: {
    borderTopWidth: 0,
    paddingTop: 0,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: CHIP_ON,
    borderWidth: 1,
    borderColor: CHIP_ON_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listRowMid: {
    flex: 1,
    minWidth: 0,
  },
  listRowTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: STEEL.text,
  },
  listRowSub: {
    fontSize: 12,
    color: STEEL.mute,
    marginTop: 2,
  },
  linkedAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: CHIP_ON,
    borderWidth: 1,
    borderColor: CHIP_ON_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkedAvatarText: {
    fontSize: 12,
    fontWeight: '800',
    color: ICE,
  },
  colorIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  linkedAccountsInfoText: {
    fontSize: 11,
    fontWeight: '600',
    color: STEEL.mute,
    marginTop: 10,
  },

  // Sign out — outlined red stroke
  logoutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: STEEL.bad,
    marginTop: 12,
  },
  logoutButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: STEEL.bad,
  },

  // Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  pickerModal: {
    backgroundColor: STEEL.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: STEEL.hair,
    width: '100%',
    maxWidth: 320,
    padding: 16,
  },
  pickerTitle: {
    color: '#e5e7eb',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 10,
    textAlign: 'center',
  },
  pickerOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  pickerOptionRule: {
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  pickerOptionSelected: {
    backgroundColor: CHIP_ON,
    borderTopColor: 'transparent',
  },
  pickerOptionText: {
    fontSize: 15,
    fontWeight: '600',
    color: STEEL.text,
  },
  pickerOptionTextSelected: {
    color: ICE,
    fontWeight: '800',
  },
  warningModal: {
    backgroundColor: STEEL.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: STEEL.hair,
    width: '100%',
    maxWidth: 360,
    padding: 20,
  },
  warningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  warningTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: STEEL.text,
  },
  warningText: {
    fontSize: 13.5,
    color: STEEL.sub,
    lineHeight: 20,
    marginBottom: 20,
  },
  warningButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  warningCancelButton: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: STEEL.hair,
    alignItems: 'center',
    justifyContent: 'center',
  },
  warningCancelButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: STEEL.text,
  },
  warningConfirmButton: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: ICE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  warningConfirmButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#000',
  },
  fab: {
    position: 'absolute',
    bottom: 24,
    right: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
  },
  fabInner: {
    width: '100%',
    height: '100%',
    borderRadius: 28,
    backgroundColor: ICE,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
