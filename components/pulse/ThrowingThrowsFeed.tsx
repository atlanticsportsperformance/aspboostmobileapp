/**
 * ThrowingThrowsFeed — DB-backed live-updating list of today's pulse throws
 * for the current athlete, mounted BELOW the workout logger on throwing
 * workouts. Source of truth is `pulse_throws`; we subscribe to realtime
 * INSERT + UPDATE events so live + sync commits stream in and soft-deleted
 * throws disappear without a manual refetch.
 *
 * Delete is a soft-delete (is_valid=false + excluded metadata) matching the
 * web pattern. The AFTER trigger on pulse_throws recomputes
 * pulse_daily_workload so the monitor's gauge updates on its next read.
 *
 * Dynamic polish:
 *  - Entering throws slide + fade in with stagger
 *  - Delete swipe-style: long-press → Alert confirm → optimistic remove with
 *    layout animation
 *  - Each row has a soft glow border colored by torque intensity
 *  - Header counter spring-counts up as rows stream in
 */

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Alert,
  ActivityIndicator,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
// No reanimated imports — per-row press feedback is handled by Pressable's
// {pressed} callback, which is dramatically cheaper than allocating a
// shared-value + animated-style per row at mount. On day switches this saves
// ~8ms/row of reanimated bridge work.
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { pulseEvents } from '../../lib/pulse/ble/pulse-events';
import { queuedFetch } from '../../lib/pulse/fetch-queue';
import { dpsToRpm } from '../../lib/pulse/units';
import { glowShadow, softStroke } from '../../lib/warmSafe';

export interface Throw {
  id: string;
  thrown_at: string;
  training_date?: string;
  torque_nm: number | null;
  arm_speed_dps: number | null;
  arm_slot_deg: number | null;
  workload: number | null;
  source: string | null;
  is_valid: boolean | null;
}

interface Props {
  athleteId: string;
  /** ISO date (YYYY-MM-DD) of the workout being viewed. Defaults to today. */
  scheduledDate?: string;
  /**
   * External mode: when `throws` is provided, this component is fully
   * controlled — no self-fetch, no loading spinner sourced internally.
   * Parent owns the data (used by WorkloadScreen's pre-fetch architecture).
   */
  throws?: Throw[];
  throwsLoading?: boolean;
  /** Called after a successful soft-delete so the parent can drop the row. */
  onThrowDeleted?: (id: string) => void;
}

function toISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Torque intensity → color band (subtle, not alarming)
function torqueHex(tq: number | null): string {
  if (tq == null) return '#4b5563';
  if (tq < 40) return '#60a5fa'; // blue — light
  if (tq < 55) return '#9BDDFF'; // cyan — moderate
  if (tq < 68) return '#34d399'; // emerald — productive
  if (tq < 78) return '#facc15'; // yellow — high
  return '#f87171';              // red — peak
}

export function ThrowingThrowsFeed({
  athleteId,
  scheduledDate,
  throws: externalThrows,
  throwsLoading: externalLoading,
  onThrowDeleted,
}: Props) {
  const external = externalThrows !== undefined;

  const { session } = useAuth();
  const token = session?.access_token ?? null;
  const [internalThrows, setInternalThrows] = useState<Throw[]>([]);
  const [internalLoading, setInternalLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  // Only meaningful in internal (self-fetch) mode — external mode can't
  // re-query the deleted rows here.
  const [showDeleted, setShowDeleted] = useState(false);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clean up any pending undo-dismiss timer on unmount.
  useEffect(() => {
    return () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    };
  }, []);

  const throws = external ? (externalThrows as Throw[]) : internalThrows;
  const loading = external ? (externalLoading ?? false) : internalLoading;
  const displayCount = throws.length;

  // Self-fetch path — only runs when parent doesn't provide `throws`. Used
  // by WorkoutLoggerScreen where we don't have a rapid day-switcher.
  // WorkloadScreen uses external mode and filters a pre-fetched 35-day
  // window client-side.
  useEffect(() => {
    if (external) return;

    const anchorIso = scheduledDate ?? toISO(new Date());
    if (!athleteId) {
      setInternalLoading(false);
      return;
    }

    let cancelled = false;

    const run = async () => {
      setInternalLoading(true);
      let tk = token;
      if (!tk) {
        try {
          const res = await Promise.race([
            supabase.auth.getSession(),
            new Promise<any>((_, rej) => setTimeout(() => rej(new Error('session timeout')), 2000)),
          ]);
          tk = res?.data?.session?.access_token ?? null;
        } catch {
          tk = null;
        }
      }
      if (cancelled) return;
      if (!tk) {
        setInternalThrows([]);
        setInternalLoading(false);
        return;
      }

      try {
        const url =
          `${process.env.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/pulse_throws?` +
          `select=id,thrown_at,training_date,torque_nm,arm_speed_dps,arm_slot_deg,workload,source,is_valid` +
          `&athlete_id=eq.${athleteId}` +
          `&is_valid=eq.${showDeleted ? 'false' : 'true'}` +
          `&training_date=eq.${anchorIso}` +
          `&order=thrown_at.desc` +
          `&limit=50`;
        const res = await queuedFetch('feed', url, {
          headers: {
            apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!,
            Authorization: `Bearer ${tk}`,
          },
        });
        const body = await res.json();
        if (cancelled) return;
        setInternalThrows(res.ok && Array.isArray(body) ? (body as Throw[]) : []);
      } catch {
        if (!cancelled) setInternalThrows([]);
      } finally {
        if (!cancelled) setInternalLoading(false);
      }
    };

    run();

    const unsubscribe = pulseEvents.onThrowsCommitted(() => {
      run();
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [external, athleteId, scheduledDate, token, showDeleted]);

  // Soft-delete directly (no confirm dialog). The undo snackbar is the safety
  // net \u2014 set after a successful delete and auto-dismissed after 5s.
  const onDelete = useCallback(
    async (id: string) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setDeletingId(id);
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        const { error } = await supabase
          .from('pulse_throws')
          .update({
            is_valid: false,
            excluded_reason: 1,
            excluded_by: user?.id ?? null,
            excluded_at: new Date().toISOString(),
          })
          .eq('id', id);
        if (error) throw error;
        if (external) {
          onThrowDeleted?.(id);
        } else {
          setInternalThrows((prev) => prev.filter((t) => t.id !== id));
        }
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});
        setUndoId(id);
        if (undoTimer.current) clearTimeout(undoTimer.current);
        undoTimer.current = setTimeout(() => setUndoId(null), 5000);
      } catch (err: any) {
        Alert.alert('Delete failed', err?.message ?? 'Unknown error');
      } finally {
        setDeletingId(null);
      }
    },
    [external, onThrowDeleted],
  );

  // Restore a soft-deleted throw. Clears the excluded metadata and re-pulls
  // the feed. Internal mode re-runs its own fetch via the pulseEvents emitter
  // it already subscribes to; external mode (WorkloadScreen) has no parent
  // un-delete hook, so the restored throw reappears on the parent's next
  // fetch \u2014 emitting the committed event is harmless there.
  const onUndo = useCallback(async (id: string) => {
    try {
      await supabase
        .from('pulse_throws')
        .update({
          is_valid: true,
          excluded_reason: null,
          excluded_by: null,
          excluded_at: null,
        })
        .eq('id', id);
    } catch {}
    setUndoId(null);
    if (undoTimer.current) clearTimeout(undoTimer.current);
    pulseEvents.emitThrowsCommitted();
  }, []);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons name="flash" size={14} color="#9BDDFF" />
          <Text style={styles.headerLabel}>
            {scheduledDate && scheduledDate !== toISO(new Date())
              ? `THROWS · ${new Date(`${scheduledDate}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()}`
              : "TODAY'S THROWS"}
          </Text>
        </View>
        {displayCount > 0 && (
          <Text style={styles.headerCount}>{displayCount} total</Text>
        )}
      </View>

      {!external && (
        <View style={styles.filterRow}>
          <TouchableOpacity onPress={() => setShowDeleted(false)} style={[styles.filterChip, !showDeleted && styles.filterChipOn]}>
            <Text style={[styles.filterChipText, !showDeleted && styles.filterChipTextOn]}>All</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setShowDeleted(true)} style={[styles.filterChip, showDeleted && styles.filterChipOn]}>
            <Text style={[styles.filterChipText, showDeleted && styles.filterChipTextOn]}>Deleted</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <View style={styles.emptyBlock}>
          <ActivityIndicator size="small" color="#6b7280" />
          <Text style={styles.emptyText}>Loading…</Text>
        </View>
      ) : throws.length === 0 ? (
        <View style={styles.emptyBlock}>
          <Text style={styles.emptyText}>
            {showDeleted
              ? 'No deleted throws.'
              : `No throws logged yet.\nConnect Pulse → Start live or Sync throws.`}
          </Text>
        </View>
      ) : (
        // Capped vertical area with its own scroll so a long throws log
        // doesn't push the workout below it off the screen. ~5 rows
        // visible before the user has to scroll inside the list.
        <ScrollView
          style={styles.listScroll}
          contentContainerStyle={styles.list}
          nestedScrollEnabled
          showsVerticalScrollIndicator
        >
          {throws.map((t, i) => (
            <ThrowRow
              key={t.id}
              t={t}
              index={i}
              deleting={deletingId === t.id}
              onDelete={onDelete}
              showDeleted={showDeleted}
              onRestore={onUndo}
            />
          ))}
        </ScrollView>
      )}

      {undoId && (
        <View style={styles.undoToast}>
          <Text style={styles.undoText}>Throw deleted</Text>
          <TouchableOpacity onPress={() => onUndo(undoId)}>
            <Text style={styles.undoBtn}>UNDO</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

// ─────────────────────────────────────────────────────────────
// Individual throw row with long-press delete.
//
// Entering / exiting animations were removed: switching days unmounted N
// rows and mounted M rows, triggering N+M simultaneous reanimated entering/
// exiting operations — the single biggest source of day-switch jank. The
// press-scale feedback animation is kept because it's per-interaction, not
// per-mount.
// ─────────────────────────────────────────────────────────────

function ThrowRowInner({
  t,
  deleting,
  onDelete,
  showDeleted,
  onRestore,
}: {
  t: Throw;
  index: number;
  deleting: boolean;
  onDelete: (id: string) => void;
  showDeleted: boolean;
  onRestore: (id: string) => void;
}) {
  const hex = torqueHex(t.torque_nm);
  const time = useMemo(() => {
    if (!t.thrown_at) return '—';
    return new Date(t.thrown_at).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
  }, [t.thrown_at]);

  const handlePress = useCallback(() => {
    onDelete(t.id);
  }, [onDelete, t.id]);

  return (
    <View
      style={[
        styles.row,
        {
          borderColor: softStroke(hex, '33'),
          shadowColor: glowShadow(hex),
        },
      ]}
    >
      <View style={[styles.rowAccent, { backgroundColor: hex }]} />
      <Text style={styles.rowTime}>{time}</Text>
      <View style={styles.rowMetric}>
        <Text style={[styles.rowNum, { color: hex, textShadowColor: glowShadow(hex) }]}>
          {t.torque_nm != null ? Math.round(t.torque_nm) : '—'}
        </Text>
        <Text style={styles.rowUnit}>Nm</Text>
      </View>
      <View style={styles.rowMetric}>
        <Text style={styles.rowNumMid}>
          {t.arm_speed_dps != null ? dpsToRpm(t.arm_speed_dps) : '—'}
        </Text>
        <Text style={styles.rowUnit}>RPM</Text>
      </View>
      <View style={styles.rowMetric}>
        <Text style={styles.rowNumMid}>
          {t.arm_slot_deg != null ? Math.round(t.arm_slot_deg) : '—'}
        </Text>
        <Text style={styles.rowUnit}>°</Text>
      </View>
      <View style={{ flex: 1 }} />
      {t.source && <Text style={styles.rowSource}>{t.source}</Text>}
      {/* Workload per throw — right-aligned audit value next to the trash */}
      <View style={styles.rowWorkload}>
        <Text style={[styles.rowWorkloadNum, { color: hex }]}>
          {t.workload != null ? t.workload.toFixed(2) : '—'}
        </Text>
        <Text style={styles.rowWorkloadUnit}>W</Text>
      </View>
      {showDeleted ? (
        <TouchableOpacity onPress={() => onRestore(t.id)} style={styles.restoreBtn}>
          <Ionicons name="arrow-undo" size={13} color="#9BDDFF" />
          <Text style={styles.restoreText}>Restore</Text>
        </TouchableOpacity>
      ) : (
        <Pressable
          onPress={handlePress}
          hitSlop={16}
          style={({ pressed }) => [styles.trashBtn, pressed && { opacity: 0.6 }]}
        >
          {deleting ? (
            <ActivityIndicator size="small" color="#9ca3af" />
          ) : (
            <Ionicons name="trash-outline" size={18} color="#9ca3af" />
          )}
        </Pressable>
      )}
    </View>
  );
}

// Memoize per-row: when the parent re-renders (e.g. day switch or delete),
// rows whose props are unchanged skip re-render entirely. Props are all
// primitives/stable (onDelete is stabilized via useCallback at the parent)
// so React.memo's default shallow compare is correct.
const ThrowRow = React.memo(ThrowRowInner);

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 16,
    marginTop: 20,
    marginBottom: 140,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingBottom: 12,
    borderBottomColor: 'rgba(255,255,255,0.06)',
    borderBottomWidth: 1,
    marginBottom: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerLabel: {
    color: '#9ca3af',
    fontSize: 10,
    letterSpacing: 2,
    fontWeight: '700',
  },
  headerCount: {
    color: '#9ca3af',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  emptyBlock: {
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  emptyText: {
    // Bumped from #4b5563 — was unreadable. Empty-state copy is the only
    // thing the user sees when no throws exist; needs full legibility.
    color: '#9ca3af',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  // Throws feed lives in its own tab inside the workout logger now, so
  // it can use whatever vertical space the tab body provides — no cap
  // needed. The flex:1 lets the inner ScrollView fill that space.
  listScroll: {
    flexGrow: 0,
  },
  list: {
    paddingBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomColor: 'rgba(255,255,255,0.04)',
    borderBottomWidth: 1,
    overflow: 'hidden',
  },
  rowAccent: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 2,
    opacity: 0.7,
  },
  rowTime: {
    color: '#9ca3af',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    width: 52,
    fontWeight: '600',
  },
  rowMetric: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 2,
  },
  rowNum: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    textShadowRadius: 10,
    textShadowOffset: { width: 0, height: 0 },
  },
  rowNumMid: {
    color: '#e5e7eb',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  rowUnit: {
    color: '#9ca3af',
    fontSize: 10,
    fontWeight: '600',
  },
  rowSource: {
    color: '#9ca3af',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },
  rowWorkload: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 2,
    marginLeft: 8,
  },
  rowWorkloadNum: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    textShadowRadius: 6,
    textShadowOffset: { width: 0, height: 0 },
  },
  rowWorkloadUnit: {
    color: '#9ca3af',
    fontSize: 9,
    fontWeight: '700',
  },
  trashBtn: {
    padding: 10,
    marginLeft: 4,
  },
  filterRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 8 },
  filterChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  filterChipOn: { backgroundColor: 'rgba(155,221,255,0.12)', borderColor: 'rgba(155,221,255,0.5)' },
  filterChipText: { fontSize: 11, fontWeight: '700', color: 'rgba(255,255,255,0.4)' },
  filterChipTextOn: { color: '#9BDDFF' },
  restoreBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: 'rgba(155,221,255,0.1)' },
  restoreText: { color: '#9BDDFF', fontSize: 11, fontWeight: '700' },
  undoToast: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1c1c22',
    borderColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderRadius: 13,
    paddingVertical: 13,
    paddingHorizontal: 16,
    marginTop: 12,
  },
  undoText: {
    color: '#e5e7eb',
    fontSize: 13,
  },
  undoBtn: {
    color: '#9BDDFF',
    fontWeight: '800',
    fontSize: 13,
  },
});
