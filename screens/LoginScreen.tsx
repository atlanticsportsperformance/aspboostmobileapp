import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Animated,
  Alert,
  Image,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import Svg, { Defs, RadialGradient, Stop, Ellipse } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '../lib/supabase';
import { setupPushNotifications } from '../lib/pushNotifications';
import { useAuth } from '../contexts/AuthContext';

// Boost look (mockup: docs/mockups/boost-data/login.html): black, ice, the faint glow up top.
const C = {
  bg: '#0A0A0A',
  card: '#0c1016',
  hair: 'rgba(255,255,255,0.12)',
  ice: '#9BDDFF',
  sub: '#9ca3af',
  mute: '#6b7280',
  past: '#4b5563',
  bad: '#ef4444',
};

/** The faint ice glow behind the top of the screen (same as the new Home). */
function TopGlow() {
  const { width } = useWindowDimensions();
  const w = width + 160;
  const h = 330;
  return (
    <Svg width={w} height={h} style={{ position: 'absolute', left: -80, top: -170 }} pointerEvents="none">
      <Defs>
        <RadialGradient id="g1" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#9BDDFF" stopOpacity={0.22} />
          <Stop offset="0.72" stopColor="#9BDDFF" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="g2" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#5CE1FF" stopOpacity={0.1} />
          <Stop offset="0.7" stopColor="#5CE1FF" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse cx={0.32 * w} cy={0.5 * h} rx={0.52 * w} ry={0.5 * h} fill="url(#g1)" />
      <Ellipse cx={0.88 * w} cy={0.3 * h} rx={0.4 * w} ry={0.4 * h} fill="url(#g2)" />
    </Svg>
  );
}

export default function LoginScreen({ navigation, route }: any) {
  const { session, isParentAccount, isStaff, rolesResolved, signIn } = useAuth();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [enableFaceId, setEnableFaceId] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [hasSavedCredentials, setHasSavedCredentials] = useState(false);
  const [focused, setFocused] = useState<'email' | 'password' | null>(null);
  const shakeAnimation = useRef(new Animated.Value(0)).current;

  // Navigate when session becomes available — but WAIT until roles are
  // resolved so staff route to CoachDashboard instead of flashing the athlete
  // dashboard (which force-signs-out users with no athlete record).
  useEffect(() => {
    if (session && rolesResolved) {
      const target = isStaff ? 'CoachDashboard' : isParentAccount ? 'ParentDashboard' : 'Dashboard';
      console.log('[Login] Navigating. isStaff:', isStaff, 'isParent:', isParentAccount, '->', target);
      navigation.replace(target);
    }
  }, [session, rolesResolved, isStaff, isParentAccount, navigation]);

  useEffect(() => {
    checkBiometricSupport();
    checkSavedCredentials();
  }, []);

  async function checkBiometricSupport() {
    const compatible = await LocalAuthentication.hasHardwareAsync();
    const enrolled = await LocalAuthentication.isEnrolledAsync();
    setBiometricAvailable(compatible && enrolled);
  }

  async function checkSavedCredentials() {
    try {
      const savedEmail = await SecureStore.getItemAsync('userEmail');
      const savedPassword = await SecureStore.getItemAsync('userPassword');
      const faceIdEnabled = await SecureStore.getItemAsync('faceIdEnabled');

      if (savedEmail && savedPassword && faceIdEnabled === 'true') {
        setHasSavedCredentials(true);
        setEmail(savedEmail);
        setEnableFaceId(true);

        if (route?.params?.skipAutoLogin) return;

        const compatible = await LocalAuthentication.hasHardwareAsync();
        const enrolled = await LocalAuthentication.isEnrolledAsync();
        if (compatible && enrolled) {
          setTimeout(() => triggerBiometricLogin(savedEmail, savedPassword), 500);
        }
      }
    } catch (err) {
      console.error('Error checking saved credentials:', err);
    }
  }

  async function triggerBiometricLogin(savedEmail: string, savedPassword: string) {
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Sign in to ASP Boost',
        fallbackLabel: 'Use password',
        disableDeviceFallback: false,
      });

      if (result.success) {
        setLoading(true);
        setError('');
        const { error: authError } = await signIn(savedEmail, savedPassword);
        if (authError) {
          setError('Biometric login failed. Please use your password.');
        } else {
          setupPushNotifications().catch(console.error);
        }
        setLoading(false);
      }
    } catch (err) {
      console.error('Auto biometric auth error:', err);
      setLoading(false);
    }
  }

  async function handleBiometricLogin() {
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Sign in with Face ID',
        fallbackLabel: 'Use password',
        disableDeviceFallback: false,
      });

      if (result.success) {
        const savedEmail = await SecureStore.getItemAsync('userEmail');
        const savedPassword = await SecureStore.getItemAsync('userPassword');

        if (savedEmail && savedPassword) {
          setLoading(true);
          setError('');
          const { error: authError } = await signIn(savedEmail, savedPassword);
          if (authError) {
            setError('Biometric login failed. Please use your password.');
          } else {
            setupPushNotifications().catch(console.error);
          }
          setLoading(false);
        }
      }
    } catch (err) {
      console.error('Biometric auth error:', err);
      setError('Biometric authentication failed');
    }
  }

  useEffect(() => {
    if (error) {
      Animated.sequence([
        Animated.timing(shakeAnimation, { toValue: -4, duration: 50, useNativeDriver: true }),
        Animated.timing(shakeAnimation, { toValue: 4, duration: 50, useNativeDriver: true }),
        Animated.timing(shakeAnimation, { toValue: -4, duration: 50, useNativeDriver: true }),
        Animated.timing(shakeAnimation, { toValue: 4, duration: 50, useNativeDriver: true }),
        Animated.timing(shakeAnimation, { toValue: 0, duration: 50, useNativeDriver: true }),
      ]).start();
    }
  }, [error]);

  async function handleForgotPassword() {
    if (!email) {
      Alert.alert('Email Required', 'Please enter your email address first, then tap "Forgot password?"', [{ text: 'OK' }]);
      return;
    }

    Alert.alert('Reset Password', `Send a password reset link to ${email}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Send',
        onPress: async () => {
          setLoading(true);
          setError('');
          try {
            const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
              redirectTo: 'https://aspboostapp.vercel.app/auth/reset-password',
            });
            if (resetError) throw resetError;
            Alert.alert(
              'Check Your Email',
              'We\'ve sent a password reset link to your email. Open the link to reset your password, then return here to sign in with your new password.',
              [{ text: 'OK' }]
            );
          } catch (err: any) {
            setError(err.message || 'Failed to send reset email');
          } finally {
            setLoading(false);
          }
        },
      },
    ]);
  }

  async function handleLogin() {
    if (!email || !password) {
      setError('Please enter email and password');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const { error: authError } = await signIn(email.trim(), password);

      if (authError) {
        setError(authError.message || 'Failed to sign in');
        setLoading(false);
        return;
      }

      if (enableFaceId) {
        await SecureStore.setItemAsync('userEmail', email.trim());
        await SecureStore.setItemAsync('userPassword', password);
        await SecureStore.setItemAsync('faceIdEnabled', 'true');
      }

      setupPushNotifications().catch(console.error);
      setLoading(false);
    } catch (error: any) {
      setError(error.message || 'Failed to sign in');
      setLoading(false);
    }
  }

  const bioName = Platform.OS === 'ios' ? 'Face ID' : 'fingerprint';

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.container}>
      <TopGlow />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 34, paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brand}>
          <Image source={require('../assets/splash-logo.png')} style={styles.logo} accessibilityLabel="Atlantic Sports Performance logo" />
          <View>
            <Text style={styles.wordmark}>ASP Boost</Text>
            <Text style={styles.wordmarkSub}>Atlantic Sports Performance</Text>
          </View>
        </View>

        <View style={styles.head}>
          <Text style={styles.title}>{hasSavedCredentials ? 'Welcome back' : 'Sign in'}</Text>
          <Text style={styles.subtitle}>Your workouts, bookings and numbers in one place.</Text>
        </View>

        {error ? (
          <Animated.View style={[styles.error, { transform: [{ translateX: shakeAnimation }] }]}>
            <Ionicons name="alert-circle" size={17} color={C.bad} style={{ marginTop: 1 }} />
            <Text style={styles.errorText}>{error}</Text>
          </Animated.View>
        ) : null}

        <View style={styles.field}>
          <View style={styles.labelRow}><Text style={styles.eyebrow}>EMAIL</Text></View>
          <View style={[styles.input, focused === 'email' && styles.inputFocus]}>
            <Ionicons name="mail-outline" size={18} color={focused === 'email' ? C.ice : C.mute} />
            <TextInput
              style={styles.inputText}
              placeholder="you@example.com"
              placeholderTextColor={C.past}
              value={email}
              onChangeText={setEmail}
              onFocus={() => setFocused('email')}
              onBlur={() => setFocused((f) => (f === 'email' ? null : f))}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              returnKeyType="next"
              editable={!loading}
            />
          </View>
        </View>

        <View style={styles.field}>
          <View style={styles.labelRow}>
            <Text style={styles.eyebrow}>PASSWORD</Text>
            <TouchableOpacity onPress={handleForgotPassword} disabled={loading} hitSlop={8}>
              <Text style={[styles.forgot, loading && { opacity: 0.4 }]}>Forgot password?</Text>
            </TouchableOpacity>
          </View>
          <View style={[styles.input, focused === 'password' && styles.inputFocus]}>
            <Ionicons name="lock-closed-outline" size={18} color={focused === 'password' ? C.ice : C.mute} />
            <TextInput
              style={[styles.inputText, password ? styles.dots : null]}
              placeholder="••••••••"
              placeholderTextColor={C.past}
              value={password}
              onChangeText={setPassword}
              onFocus={() => setFocused('password')}
              onBlur={() => setFocused((f) => (f === 'password' ? null : f))}
              secureTextEntry
              textContentType="password"
              autoComplete="password"
              returnKeyType="go"
              onSubmitEditing={handleLogin}
              editable={!loading}
            />
            {biometricAvailable && hasSavedCredentials && (
              <TouchableOpacity onPress={handleBiometricLogin} disabled={loading} style={styles.faceId} activeOpacity={0.7} accessibilityLabel={`Sign in with ${bioName}`}>
                <Ionicons name="scan-outline" size={20} color={C.ice} />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {biometricAvailable && !hasSavedCredentials && (
          <TouchableOpacity onPress={() => setEnableFaceId(!enableFaceId)} style={styles.check} activeOpacity={0.7} disabled={loading}>
            <View style={[styles.box, enableFaceId && styles.boxOn]}>
              {enableFaceId && <Ionicons name="checkmark" size={14} color="#000" />}
            </View>
            <Text style={styles.checkLabel}>Use {bioName} next time</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity onPress={handleLogin} disabled={loading} style={[styles.button, loading && { opacity: 0.6 }]} activeOpacity={0.85}>
          {loading ? (
            <>
              <ActivityIndicator size="small" color="#000" />
              <Text style={styles.buttonText}>Signing in…</Text>
            </>
          ) : (
            <>
              <Text style={styles.buttonText}>Sign in</Text>
              <Ionicons name="arrow-forward" size={18} color="#000" />
            </>
          )}
        </TouchableOpacity>

        <View style={styles.foot}>
          <View style={styles.secure}>
            <Ionicons name="lock-closed-outline" size={13} color={C.mute} />
            <Text style={styles.secureText}>Secured with industry-standard encryption</Text>
          </View>
          <Text style={styles.copy}>© 2026 Atlantic Sports Performance</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, overflow: 'hidden' },
  scroll: { flexGrow: 1, paddingHorizontal: 24, maxWidth: 480, width: '100%', alignSelf: 'center' },

  brand: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logo: { width: 56, height: 56, borderRadius: 28, shadowColor: C.ice, shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: 8 } },
  wordmark: { color: '#fff', fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  wordmarkSub: { color: C.mute, fontSize: 12, fontWeight: '600', marginTop: 2 },

  head: { marginTop: 44 },
  title: { color: '#fff', fontSize: 32, fontWeight: '800', letterSpacing: -0.6, lineHeight: 36 },
  subtitle: { color: C.sub, fontSize: 13.5, lineHeight: 19.5, marginTop: 6 },

  error: {
    marginTop: 20, flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 12, paddingHorizontal: 14,
    borderRadius: 12, backgroundColor: C.card, borderWidth: 1, borderColor: '#ef4444', // neutral fill: a faint red tint reads brown on black
  },
  errorText: { flex: 1, color: '#fca5a5', fontSize: 13.5, fontWeight: '500', lineHeight: 19 },

  field: { marginTop: 22 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 },
  eyebrow: { color: C.mute, fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  forgot: { color: C.ice, fontSize: 13, fontWeight: '600' },
  input: {
    height: 54, borderRadius: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.hair,
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 9,
    shadowColor: C.ice, shadowOpacity: 0, shadowRadius: 4, shadowOffset: { width: 0, height: 0 },
  },
  // Shadow lives on the base style (opacity 0) and focus only changes values: adding
  // shadow props on focus re-creates the native view and blurs the field.
  inputFocus: { borderColor: 'rgba(155,221,255,0.55)', shadowOpacity: 0.18 },
  inputText: { flex: 1, alignSelf: 'stretch', color: '#fff', fontSize: 16, fontWeight: '500' },
  dots: { letterSpacing: 3 },
  faceId: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(155,221,255,0.12)' },

  check: { marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: C.hair, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: C.ice, borderColor: C.ice },
  checkLabel: { color: C.sub, fontSize: 14, fontWeight: '500' },

  button: { marginTop: 26, height: 54, borderRadius: 14, backgroundColor: C.ice, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  buttonText: { color: '#000', fontSize: 16, fontWeight: '700' },

  foot: { marginTop: 'auto', paddingTop: 32, alignItems: 'center' },
  secure: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  secureText: { color: C.mute, fontSize: 12, fontWeight: '500' },
  copy: { color: C.past, fontSize: 11, fontWeight: '500', marginTop: 8 },
});
