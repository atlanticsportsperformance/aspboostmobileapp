import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Dimensions,
  BackHandler,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { getAthleteWaivers, formatSignatureType, formatWaiverDate } from '../lib/waiverApi';
import { SignedWaiver, PendingWaiver } from '../types/waiver';
import WaiverSigningSheet from '../components/booking/WaiverSigningSheet';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { STEEL, ScreenHeader, Section } from '../components/hitting/steel';

const SCREEN_HEIGHT = Dimensions.get('window').height;

// Steel look: ice is the only accent; warm colours appear only as strokes/text.
const ICE = STEEL.force;
const CHIP_ON = '#1b2430';
const CHIP_ON_BORDER = '#2a3442';
const GOOD_STROKE = 'rgba(52,211,153,0.45)';

export default function WaiversScreen({ navigation, route }: any) {
  // blocking mode kept as an optional flag — triggered when mobile booking
  // flow detects pending waivers and routes here. Athletes reaching this
  // screen from the profile menu get the normal (non-blocking) experience.
  const blocking: boolean = route?.params?.blocking === true;
  const tabPad = useTabBarPadding();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [athleteId, setAthleteId] = useState<string | null>(null);
  const [athleteDob, setAthleteDob] = useState<string | null>(null);
  const [athleteIsMinor, setAthleteIsMinor] = useState(true); // fail closed by default
  const [signedWaivers, setSignedWaivers] = useState<SignedWaiver[]>([]);
  const [pendingWaivers, setPendingWaivers] = useState<PendingWaiver[]>([]);

  // Detail modal state
  const [selectedWaiver, setSelectedWaiver] = useState<SignedWaiver | null>(null);

  // Signing sheet state
  const [showSigningSheet, setShowSigningSheet] = useState(false);
  const [waiversToSign, setWaiversToSign] = useState<PendingWaiver[]>([]);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadError(false);

      // Get current user
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Get athlete ID + DOB for local minor check
      const { data: athlete } = await supabase
        .from('athletes')
        .select('id, date_of_birth')
        .eq('user_id', user.id)
        .single();

      if (!athlete) {
        console.log('No athlete found for user');
        setLoading(false);
        return;
      }

      setAthleteId(athlete.id);
      setAthleteDob(athlete.date_of_birth ?? null);
      // FIX 2a: fail CLOSED on unknown DOB — treat null as minor so a
      // guardian-required waiver always demands the guardian form rather
      // than silently allowing a self-sign when age is unknown.
      // WaiverSigningSheet also receives athleteDob and recomputes per-waiver
      // using minorAgeThreshold, so this flag is a fallback for when DOB is
      // unavailable.
      if (athlete.date_of_birth) {
        const dob = new Date(athlete.date_of_birth);
        const now = new Date();
        let age = now.getFullYear() - dob.getFullYear();
        const m = now.getMonth() - dob.getMonth();
        if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age -= 1;
        setAthleteIsMinor(age < 18);
      } else {
        // Unknown age → treat as minor (fail closed).
        setAthleteIsMinor(true);
      }

      // Load waivers
      const waiverData = await getAthleteWaivers(athlete.id);
      setSignedWaivers(waiverData.signed_waivers);
      setPendingWaivers(waiverData.pending_waivers);
    } catch (error) {
      console.error('Error loading waivers:', error);
      // FIX 3a: surface a distinct error state so blocking mode can show
      // a Retry button rather than leaving the user on a header-only screen.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, []);

  const handleSignWaiver = (waiver: PendingWaiver) => {
    setWaiversToSign([waiver]);
    setShowSigningSheet(true);
  };

  const navigateToDashboard = async () => {
    const { data: userData } = await supabase.auth.getUser();
    const isParent = userData?.user
      ? (
          await supabase
            .from('profiles')
            .select('account_type')
            .eq('id', userData.user.id)
            .maybeSingle()
        ).data?.account_type === 'parent'
      : false;
    navigation.reset({
      index: 0,
      routes: [{ name: isParent ? 'ParentDashboard' : 'Dashboard' }],
    });
  };

  const handleSigningComplete = async () => {
    setShowSigningSheet(false);
    setWaiversToSign([]);
    // FIX 1: loadData() refreshes pendingWaivers from /api/athletes/[id]/waivers.
    // We then gate the blocking-clear off the real refreshed list.
    await loadData();
    if (blocking) {
      // pendingWaivers is set synchronously by setPendingWaivers inside
      // loadData; read the ref via a functional form isn't available here,
      // but since loadData awaits before returning, React will have flushed
      // the state batch. We use a local re-fetch to read the authoritative
      // value without depending on closure-captured stale state.
      const freshData = athleteId ? await getAthleteWaivers(athleteId) : null;
      const remaining = freshData?.pending_waivers ?? [];
      if (remaining.length === 0) {
        await navigateToDashboard();
      }
    }
  };

  const renderWaiverContent = (html: string) => {
    // Basic HTML to text conversion
    const text = html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<\/li>/gi, '\n')
      .replace(/<li>/gi, '• ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();

    return text;
  };

  // "1 to sign · 1 signed" — built from the loaded lists.
  const headerSubtitle = [
    pendingWaivers.length > 0 ? `${pendingWaivers.length} to sign` : null,
    `${signedWaivers.length} signed`,
  ]
    .filter(Boolean)
    .join(' · ');

  // Steel header. Blocking mode has no way back, so it drops the Back link
  // but keeps the same title/subtitle type.
  const renderHeader = (subtitle?: string) =>
    blocking ? (
      <View style={styles.blockingHeader}>
        <Text style={styles.blockingHeaderTitle}>Waivers</Text>
        {subtitle ? <Text style={styles.blockingHeaderSubtitle}>{subtitle}</Text> : null}
      </View>
    ) : (
      <ScreenHeader title="Waivers" subtitle={subtitle} onBack={() => navigation.goBack()} />
    );

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={ICE} />
        </View>
      </SafeAreaView>
    );
  }

  // FIX 3: error state — transient network/auth failure. Show Retry so the
  // user isn't trapped on a header-only screen in blocking mode.
  if (loadError) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        {renderHeader()}
        <View style={styles.loadingContainer}>
          <Ionicons name="cloud-offline-outline" size={48} color={STEEL.past} />
          <Text style={styles.errorText}>
            Could not load your waivers. Check your connection and try again.
          </Text>
          <TouchableOpacity style={styles.retryButton} onPress={() => loadData()}>
            <Text style={styles.retryButtonText}>Retry</Text>
          </TouchableOpacity>
          {blocking && (
            <TouchableOpacity
              style={styles.dashboardLink}
              onPress={() => navigateToDashboard()}
            >
              <Ionicons name="home-outline" size={14} color={STEEL.sub} />
              <Text style={styles.dashboardLinkText}>Back to dashboard</Text>
            </TouchableOpacity>
          )}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScrollView
        style={styles.content}
        contentContainerStyle={[styles.contentInner, tabPad]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={ICE} colors={[ICE]} progressBackgroundColor="#1A1A1A"
          />
        }
      >
        {/* Header — bleeds out of the scroll padding so its own 16px inset
            lines up with the body. */}
        <View style={styles.headerBleed}>{renderHeader(headerSubtitle)}</View>

        {blocking && pendingWaivers.length > 0 && (
          <View style={styles.blockingBanner}>
            <Ionicons name="lock-closed-outline" size={18} color={STEEL.bad} style={{ marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.blockingBannerTitle}>
                Sign required waivers to continue
              </Text>
              <Text style={styles.blockingBannerText}>
                You have {pendingWaivers.length} required waiver
                {pendingWaivers.length === 1 ? '' : 's'} to sign before you can
                use ASP Boost. Booking, logging workouts, and other features are
                blocked until every required waiver is signed.
              </Text>
            </View>
          </View>
        )}

        {/* Pending Waivers Section */}
        {pendingWaivers.length > 0 && (
          <Section first title="NEEDS SIGNATURE" right={`${pendingWaivers.length}`}>
            {pendingWaivers.map((waiver, i) => (
              <TouchableOpacity
                key={waiver.id}
                style={[styles.listRow, i === 0 && styles.listRowFirst]}
                onPress={() => handleSignWaiver(waiver)}
                activeOpacity={0.7}
              >
                <View style={styles.iconCircle}>
                  <Ionicons name="create-outline" size={16} color={ICE} />
                </View>
                <View style={styles.listRowMid}>
                  <Text style={styles.listRowTitle} numberOfLines={1}>{waiver.name}</Text>
                  <Text style={styles.listRowSub} numberOfLines={1}>
                    {waiver.description || 'Tap to sign'}
                  </Text>
                </View>
                <View style={styles.signPill}>
                  <Text style={styles.signPillText}>Sign</Text>
                </View>
              </TouchableOpacity>
            ))}
          </Section>
        )}

        {/* Signed Waivers Section */}
        <Section
          first={pendingWaivers.length === 0}
          title="SIGNED"
          right={signedWaivers.length > 0 ? `${signedWaivers.length}` : undefined}
        >
          {signedWaivers.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>No signed waivers yet</Text>
            </View>
          ) : (
            signedWaivers.map((waiver, i) => (
              <TouchableOpacity
                key={waiver.id}
                style={[styles.listRow, i === 0 && styles.listRowFirst]}
                onPress={() => setSelectedWaiver(waiver)}
                activeOpacity={0.7}
              >
                <View
                  style={[
                    styles.outlineCircle,
                    { borderColor: waiver.needsResigning ? STEEL.warn : GOOD_STROKE },
                  ]}
                >
                  <Ionicons
                    name={waiver.needsResigning ? 'alert' : 'checkmark'}
                    size={16}
                    color={waiver.needsResigning ? STEEL.warn : STEEL.good}
                  />
                </View>
                <View style={styles.listRowMid}>
                  <Text style={styles.listRowTitle} numberOfLines={1}>{waiver.waiver.name}</Text>
                  <Text style={styles.listRowSub} numberOfLines={1}>
                    Signed {formatWaiverDate(waiver.signedAt)} · {formatSignatureType(waiver.signatureType)}
                  </Text>
                  {waiver.needsResigning && (
                    <Text style={styles.resiginingLabel}>New version available</Text>
                  )}
                </View>
                <Ionicons name="chevron-forward" size={18} color={STEEL.past} />
              </TouchableOpacity>
            ))
          )}
        </Section>

        <View style={styles.footer} />
      </ScrollView>

      {/* Signed Waiver Detail Modal */}
      <Modal
        visible={!!selectedWaiver}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setSelectedWaiver(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>WAIVER DETAILS</Text>
              <TouchableOpacity
                style={styles.modalCloseButton}
                onPress={() => setSelectedWaiver(null)}
              >
                <Ionicons name="close" size={18} color={STEEL.sub} />
              </TouchableOpacity>
            </View>

            {selectedWaiver && (
              <ScrollView style={styles.modalContent} showsVerticalScrollIndicator={false}>
                <Text style={styles.modalWaiverName}>{selectedWaiver.waiver.name}</Text>

                {/* Signature Info */}
                <View style={styles.signatureInfo}>
                  <View style={[styles.signatureInfoRow, styles.signatureInfoRowFirst]}>
                    <Text style={styles.signatureInfoLabel}>SIGNED ON</Text>
                    <Text style={styles.signatureInfoValue}>
                      {formatWaiverDate(selectedWaiver.signedAt)}
                    </Text>
                  </View>
                  <View style={styles.signatureInfoRow}>
                    <Text style={styles.signatureInfoLabel}>METHOD</Text>
                    <Text style={styles.signatureInfoValue}>
                      {formatSignatureType(selectedWaiver.signatureType)}
                    </Text>
                  </View>
                  <View style={styles.signatureInfoRow}>
                    <Text style={styles.signatureInfoLabel}>VERSION</Text>
                    <Text style={styles.signatureInfoValue}>
                      v{selectedWaiver.waiverVersion}
                      {selectedWaiver.needsResigning && (
                        <Text style={styles.newVersionText}> (New: v{selectedWaiver.waiver.version})</Text>
                      )}
                    </Text>
                  </View>
                  {selectedWaiver.signedByRelationship && (
                    <View style={styles.signatureInfoRow}>
                      <Text style={styles.signatureInfoLabel}>SIGNED BY</Text>
                      <Text style={styles.signatureInfoValue}>
                        {selectedWaiver.signedByRelationship}
                      </Text>
                    </View>
                  )}
                </View>

                {/* Waiver Content */}
                <Text style={styles.contentLabel}>WAIVER CONTENT</Text>
                <Text style={styles.contentText}>
                  {renderWaiverContent(selectedWaiver.waiver.content)}
                </Text>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Waiver Signing Sheet.
          FIX 3b: pass onBackToDashboard in blocking mode so a transient
          failure (or a user choosing not to sign right now) can never
          permanently trap someone on this screen. */}
      {athleteId && (
        <WaiverSigningSheet
          visible={showSigningSheet}
          waivers={waiversToSign}
          athleteId={athleteId}
          athleteIsMinor={athleteIsMinor}
          athleteDob={athleteDob}
          onClose={() => {
            setShowSigningSheet(false);
            setWaiversToSign([]);
          }}
          onComplete={handleSigningComplete}
          {...(blocking ? { onBackToDashboard: () => navigateToDashboard() } : {})}
        />
      )}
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
  headerBleed: { marginHorizontal: -16 },
  // Blocking-mode header: same type as ScreenHeader, no Back link.
  blockingHeader: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6, gap: 4 },
  blockingHeaderTitle: { color: STEEL.text, fontSize: 32, fontWeight: '800', letterSpacing: -0.6 },
  blockingHeaderSubtitle: { color: STEEL.sub, fontSize: 13.5, fontWeight: '500' },
  errorText: {
    color: STEEL.sub,
    fontSize: 14,
    marginTop: 16,
    marginBottom: 24,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
  retryButton: {
    height: 44,
    paddingHorizontal: 28,
    borderRadius: 22,
    backgroundColor: ICE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    color: '#000',
    fontWeight: '800',
    fontSize: 15,
  },
  dashboardLink: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dashboardLinkText: {
    color: STEEL.sub,
    fontSize: 13,
    fontWeight: '600',
  },
  content: {
    flex: 1,
  },
  contentInner: {
    paddingHorizontal: 16,
  },
  blockingBanner: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STEEL.bad,
    flexDirection: 'row',
    gap: 10,
  },
  blockingBannerTitle: {
    color: STEEL.text,
    fontWeight: '800',
    fontSize: 13.5,
  },
  blockingBannerText: {
    color: STEEL.sub,
    fontSize: 12,
    marginTop: 3,
    lineHeight: 17,
  },

  // Hairline list rows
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
  // Signed: outlined circle on black (green check, or amber when a new
  // version needs re-signing) — stroke only, no tinted fill.
  outlineCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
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
  resiginingLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: STEEL.warn,
    marginTop: 3,
  },
  signPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: ICE,
  },
  signPillText: {
    color: '#000',
    fontSize: 12,
    fontWeight: '800',
  },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 22,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: STEEL.hair,
  },
  emptyText: {
    fontSize: 13,
    color: STEEL.mute,
  },
  footer: {
    height: 40,
  },
  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: STEEL.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: STEEL.hair,
    maxHeight: SCREEN_HEIGHT * 0.85,
    paddingBottom: 34,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: STEEL.rule,
  },
  modalTitle: {
    color: '#e5e7eb',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
  },
  modalCloseButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: STEEL.rule,
    backgroundColor: STEEL.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalContent: {
    paddingHorizontal: 20,
    paddingTop: 18,
  },
  modalWaiverName: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: STEEL.text,
    marginBottom: 14,
  },
  signatureInfo: {
    marginBottom: 20,
  },
  signatureInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  signatureInfoRowFirst: {
    borderTopWidth: 0,
    paddingTop: 0,
  },
  signatureInfoLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    color: STEEL.mute,
  },
  signatureInfoValue: {
    fontSize: 14,
    fontWeight: '700',
    color: STEEL.text,
  },
  newVersionText: {
    color: STEEL.warn,
    fontWeight: '700',
  },
  contentLabel: {
    color: '#e5e7eb',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
    paddingTop: 18,
    borderTopWidth: 1,
    borderTopColor: STEEL.hair,
    marginBottom: 10,
  },
  contentText: {
    fontSize: 13,
    color: STEEL.sub,
    lineHeight: 20,
    marginBottom: 20,
  },
});
