import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  Animated,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { supabase } from '../lib/supabase';
import { loadForceProfileMetrics } from '../lib/force-profile';
import { getOrgIdForAthlete } from '../lib/orgSecurity';
import { getUnreadMessagesCount } from '../lib/unreadMessages';
import { useAthlete } from '../contexts/AthleteContext';
import FABMenu from '../components/FABMenu';
import { useAthleteLifecycle } from '../lib/useAthleteLifecycle';
import { softStroke } from '../lib/warmSafe';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { STEEL, ScreenHeader } from '../components/hitting/steel';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

interface RadarDataPoint {
  name: string;
  displayName: string;
  unit: string;
  testType: string;
  current: {
    percentile: number;
    value: number;
    date: string;
  } | null;
  previous: {
    percentile: number;
    value: number;
    date: string;
  } | null;
}

interface PredictedVelocity {
  predicted_value: number;
  predicted_value_low?: number;
  predicted_value_high?: number;
}

// Metric display map
const METRIC_DISPLAY_MAP: Record<string, { displayName: string; unit: string }> = {
  'imtp|net_peak_vertical_force_trial_value': { displayName: 'IMTP Net Force', unit: 'N' },
  'imtp|relative_strength_trial_value': { displayName: 'IMTP Relative', unit: '' },
  'sj|peak_takeoff_power_trial_value': { displayName: 'SJ Power', unit: 'W' },
  'cmj|bodymass_relative_takeoff_power_trial_value': { displayName: 'CMJ Power/BW', unit: 'W/kg' },
  'ppu|peak_takeoff_force_trial_value': { displayName: 'PPU Force', unit: 'N' },
  'hj|hop_mean_rsi_trial_value': { displayName: 'HJ RSI', unit: '' },
};

// Zone helpers
const getZoneColor = (percentile: number) => {
  if (percentile >= 75) return '#4ADE80';
  if (percentile >= 50) return '#9BDDFF';
  if (percentile >= 25) return '#FCD34D';
  return '#EF4444';
};

const getZoneLabel = (percentile: number) => {
  if (percentile >= 75) return 'ELITE';
  if (percentile >= 50) return 'OPTIMIZE';
  if (percentile >= 25) return 'SHARPEN';
  return 'BUILD';
};

export default function ForceProfileScreen({ route, navigation }: any) {
  const { isParent, linkedAthletes } = useAthlete();
  const { athleteId } = route.params || {};
  const tabPad = useTabBarPadding();

  // Guard: If parent arrives without athleteId, go back (they should use FAB which passes athleteId)
  useEffect(() => {
    if (isParent && !athleteId && linkedAthletes.length > 0) {
      navigation.goBack();
    }
  }, [isParent, athleteId, linkedAthletes]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [radarData, setRadarData] = useState<RadarDataPoint[]>([]);
  const [compositeScore, setCompositeScore] = useState<number | null>(null);
  const [metricsInfo, setMetricsInfo] = useState<{ included: number; requested: number }>({ included: 0, requested: 6 });
  // Metrics the athlete has tested but that have too small a cohort to rank against.
  const [suppressedCount, setSuppressedCount] = useState(0);
  const [latestPrediction, setLatestPrediction] = useState<PredictedVelocity | null>(null);
  const [athleteName, setAthleteName] = useState('');
  const [playLevel, setPlayLevel] = useState('');

  // FAB state and data presence (matching DashboardScreen exactly)
  const [fabOpen, setFabOpen] = useState(false);
  const { isMember } = useAthleteLifecycle();
  const [hasHittingData, setHasHittingData] = useState(false);
  const [hasPitchingData, setHasPitchingData] = useState(false);
  const [hasArmCareData, setHasArmCareData] = useState(false);
  const [hasMocapData, setHasMocapData] = useState(false);
  const [hasResourcesData, setHasResourcesData] = useState(false);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [newResourcesCount, setNewResourcesCount] = useState(0);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    fetchForceProfileData();
    fetchFabData();
  }, [athleteId]);

  // Fetch data for FAB menu (matching DashboardScreen exactly)
  async function fetchFabData() {
    try {
      // Get user session
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);

      // Get org_id for security filtering
      const orgId = await getOrgIdForAthlete(athleteId);
      if (!orgId) {
        console.error('[ForceProfileScreen] No org_id found for athlete');
        return;
      }

      // Check for hitting data (Blast + HitTrax)
      const [blastSwings, hittraxSessions] = await Promise.all([
        supabase.from('blast_swings').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteId),
        supabase.from('hittrax_sessions').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteId),
      ]);
      setHasHittingData((blastSwings.count || 0) > 0 || (hittraxSessions.count || 0) > 0);

      // Check for pitching data (TrackMan + Command)
      const [trackmanPitches, commandSessions] = await Promise.all([
        supabase.from('trackman_pitch_data').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteId),
        supabase.from('command_training_sessions').select('id', { count: 'exact', head: true }).eq('athlete_id', athleteId),
      ]);
      setHasPitchingData((trackmanPitches.count || 0) > 0 || (commandSessions.count || 0) > 0);

      // Check for arm care data
      const { count: armCareCount } = await supabase
        .from('armcare_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('athlete_id', athleteId);
      setHasArmCareData((armCareCount || 0) > 0);

      // Check for mocap data
      const { count: mocapCount } = await supabase
        .from('mocap_pitches')
        .select('id', { count: 'exact', head: true })
        .eq('athlete_id', athleteId)
        .not('r2_uploaded_at', 'is', null);
      setHasMocapData((mocapCount || 0) > 0);

      // Check for resources data
      const { count: resourcesCount } = await supabase
        .from('resources')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .eq('athlete_id', user.id);
      setHasResourcesData((resourcesCount || 0) > 0);

      // Count NEW resources (created after last viewed)
      const { data: athleteWithLastViewed } = await supabase
        .from('athletes')
        .select('last_viewed_resources_at')
        .eq('id', athleteId)
        .single();

      if (athleteWithLastViewed?.last_viewed_resources_at) {
        const { count: newCount } = await supabase
          .from('resources')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', orgId)
          .eq('athlete_id', user.id)
          .gt('created_at', athleteWithLastViewed.last_viewed_resources_at);
        setNewResourcesCount(newCount || 0);
      } else {
        setNewResourcesCount(resourcesCount || 0);
      }

      // Count unread messages
      setUnreadMessagesCount(await getUnreadMessagesCount(user.id));
    } catch (err) {
      console.error('Error fetching FAB data:', err);
    }
  }

  function getMetricDisplayName(testType: string, metric: string): string {
    const displayMap: Record<string, string> = {
      'imtp|net_peak_vertical_force_trial_value': 'IMTP Net Force',
      'imtp|relative_strength_trial_value': 'IMTP Relative',
      'sj|peak_takeoff_power_trial_value': 'SJ Power',
      'cmj|bodymass_relative_takeoff_power_trial_value': 'CMJ Power/BW',
      'ppu|peak_takeoff_force_trial_value': 'PPU Force',
      'hj|hop_mean_rsi_trial_value': 'HJ RSI',
    };
    return displayMap[`${testType}|${metric}`] || metric.replace('_trial_value', '').replace(/_/g, ' ');
  }

  async function fetchForceProfileData(opts?: { silent?: boolean }) {
    const silent = !!opts?.silent;
    try {
      if (!silent) setLoading(true);

      const { data: athlete } = await supabase
        .from('athletes')
        .select('first_name, last_name, org_id, play_level')
        .eq('id', athleteId)
        .single();

      if (athlete) {
        setAthleteName(`${athlete.first_name} ${athlete.last_name}`);
        setPlayLevel(athlete.play_level || '');
      }

      if (!athlete?.org_id) {
        if (!silent) setLoading(false);
        return;
      }

      // Shared force-profile loader (config + batched percentiles + raw values).
      // includePrevious: this screen renders the previous snapshot on the radar.
      const { metrics: percentiles, requestedCount, suppressed } = await loadForceProfileMetrics(
        supabase,
        athleteId,
        athlete.org_id,
        { includePrevious: true },
      );

      setSuppressedCount(suppressed.length);

      if (percentiles.length === 0) {
        setRadarData([]);
        setCompositeScore(null);
        if (!silent) setLoading(false);
        return;
      }

      const data: RadarDataPoint[] = percentiles.map((p) => ({
        name: p.metric,
        displayName: getMetricDisplayName(p.test_type, p.metric),
        unit: METRIC_DISPLAY_MAP[`${p.test_type}|${p.metric}`]?.unit || '',
        testType: p.test_type,
        current: { percentile: p.percentile, value: p.value, date: p.date },
        previous: p.previous || null,
      }));

      setRadarData(data);
      setMetricsInfo({ included: percentiles.length, requested: requestedCount });

      const avgPercentile = Math.round(
        (percentiles.reduce((sum, p) => sum + p.percentile, 0) / percentiles.length) * 10
      ) / 10;
      setCompositeScore(avgPercentile);

      // Get prediction
      const { data: prediction } = await supabase
        .from('predictions')
        .select('predicted_value, predicted_value_low, predicted_value_high')
        .eq('athlete_id', athleteId)
        .order('predicted_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (prediction) {
        setLatestPrediction(prediction);
      }
    } catch (err) {
      console.error('Error fetching force profile:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  }

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchForceProfileData({ silent: true }), fetchFabData()]);
    } finally {
      setRefreshing(false);
    }
  };

  const availableMetrics = radarData.filter((m) => m.current !== null);
  const hasFullComposite = metricsInfo.included === metricsInfo.requested;

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={STEEL.force} />
          <Text style={styles.loadingText}>Loading force profile...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={tabPad ? ['top', 'left', 'right'] : undefined}>
      <ScreenHeader title="Force Profile" subtitle={athleteName} onBack={() => navigation.goBack()} />

      <ScrollView
        style={styles.content}
        contentContainerStyle={[styles.contentInner, tabPad]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={STEEL.force} colors={[STEEL.force]} progressBackgroundColor={STEEL.card} />
        }
      >
        {availableMetrics.length === 0 ? (
          <View style={styles.noDataContainer}>
            <Ionicons name="warning" size={40} color={STEEL.sub} />
            <Text style={styles.noDataTitle}>No Force Profile Data</Text>
            <Text style={styles.noDataText}>
              Complete force plate tests (SJ, HJ, PPU, IMTP) to view your Force Profile.
            </Text>
          </View>
        ) : (
          <>
            {/* Partial Metrics Banner */}
            {!hasFullComposite && (
              <View style={styles.partialBanner}>
                <Ionicons name="information-circle" size={18} color={STEEL.sub} />
                <View style={styles.partialBannerText}>
                  <Text style={styles.partialTitle}>
                    Partial Composite ({metricsInfo.included} of {metricsInfo.requested} metrics)
                  </Text>
                  <Text style={styles.partialSubtitle}>
                    {suppressedCount > 0
                      ? `${suppressedCount} ${suppressedCount === 1 ? 'metric is' : 'metrics are'} still building a baseline — we need more athletes tested before ranking ${suppressedCount === 1 ? 'it' : 'them'}`
                      : 'Complete more tests to get your full score'}
                  </Text>
                </View>
              </View>
            )}

            {/* Zone Badge Header */}
            {compositeScore !== null && hasFullComposite && (
              <View style={styles.zoneHeader}>
                <View style={[styles.zonePill, { borderColor: softStroke(getZoneColor(compositeScore), '73') }]}>
                  <Text style={[styles.zonePillText, { color: getZoneColor(compositeScore) }]}>
                    {getZoneLabel(compositeScore)}
                  </Text>
                </View>
                <Text style={styles.zoneDescription}>
                  Force production analysis vs {playLevel || 'peer'} athletes
                </Text>
              </View>
            )}

            {/* Main Radar Section — no container box */}
            {compositeScore !== null && availableMetrics.length >= 3 && (
              <View style={styles.radarSection}>
                {/* KPI row above chart */}
                <View style={styles.kpiRow}>
                  {/* Predicted Velocity */}
                  {latestPrediction ? (
                    <View style={styles.kpi}>
                      <View style={styles.kLabelRow}>
                        <Text style={styles.kLabel}>PREDICTED VELO</Text>
                        <View style={styles.betaTag}>
                          <Text style={styles.betaTagText}>BETA</Text>
                        </View>
                      </View>
                      <Text style={styles.kVal}>
                        {latestPrediction.predicted_value.toFixed(1)}
                        <Text style={styles.kUnit}> MPH</Text>
                      </Text>
                      {latestPrediction.predicted_value_low && latestPrediction.predicted_value_high && (
                        <Text style={styles.kNote}>
                          Range {latestPrediction.predicted_value_low.toFixed(1)}–{latestPrediction.predicted_value_high.toFixed(1)} mph
                        </Text>
                      )}
                    </View>
                  ) : <View style={styles.kpi} />}

                  {/* Composite Score */}
                  <View style={[styles.kpi, { alignItems: 'flex-end' }]}>
                    <Text style={styles.kLabel}>COMPOSITE</Text>
                    <Text style={[styles.kVal, { color: getZoneColor(compositeScore) }]}>
                      {Math.round(compositeScore)}
                    </Text>
                    <Text style={styles.kNote}>percentile</Text>
                  </View>
                </View>

                {/* Radar Chart — floats on background */}
                <RadarChart data={availableMetrics} />

                {/* Legend */}
                <View style={styles.radarLegend}>
                  <View style={styles.legendItem}>
                    <View style={styles.legendLineCurrent} />
                    <Text style={styles.legendText}>Current</Text>
                  </View>
                  {availableMetrics.some((m) => m.previous) && (
                    <View style={styles.legendItem}>
                      <Svg width={12} height={2}>
                        <Line x1={0} y1={1} x2={12} y2={1} stroke={STEEL.mute} strokeWidth={2} strokeDasharray="3,2" />
                      </Svg>
                      <Text style={styles.legendText}>Previous</Text>
                    </View>
                  )}
                </View>
              </View>
            )}

            {/* Individual Metrics */}
            <View style={styles.metricsSection}>
              <View style={styles.eyebrowRow}>
                <Text style={styles.eyebrow}>INDIVIDUAL METRICS</Text>
                <Text style={styles.eyebrowNote}>
                  {availableMetrics.length} {availableMetrics.length === 1 ? 'metric' : 'metrics'}
                </Text>
              </View>
              {availableMetrics.map((metric, index) => (
                <MetricRow
                  key={metric.name}
                  metric={metric}
                  first={index === 0}
                  delay={index * 120}
                  onPress={() => {
                    navigation.navigate('TestDetail', { athleteId, testType: metric.testType });
                  }}
                />
              ))}
            </View>
          </>
        )}
      </ScrollView>

      {/* FAB Menu */}
      <FABMenu
        isOpen={fabOpen}
        onToggle={() => setFabOpen(!fabOpen)}
        totalBadgeCount={unreadMessagesCount + newResourcesCount}
        items={[
          { id: 'home', label: 'Home', icon: 'home', onPress: () => navigation.navigate(isParent ? 'ParentDashboard' : 'Dashboard') },
          { id: 'messages', label: 'Messages', icon: 'chatbubble', badge: unreadMessagesCount, onPress: () => navigation.navigate('Messages') },
          { id: 'performance', label: 'Performance', icon: 'stats-chart', onPress: () => navigation.navigate('Performance', { athleteId }) },
          ...(hasHittingData ? [{ id: 'hitting', label: 'Hitting', icon: 'baseball-bat', iconFamily: 'material-community' as const, onPress: () => navigation.navigate('HittingPerformance', { athleteId }) }] : []),
          ...(hasPitchingData || hasArmCareData || isMember ? [{ id: 'pitching', label: 'Pitching', icon: 'baseball', iconFamily: 'material-community' as const, onPress: () => navigation.navigate('PitchingHub', { athleteId }) }] : []),
          ...(hasMocapData ? [{ id: 'mocap', label: 'Motion Capture', icon: 'body', onPress: () => navigation.navigate('MocapSessions', { athleteId }) }] : []),
          { id: 'force', label: 'Force Profile', icon: 'lightning-bolt', iconFamily: 'material-community' as const, isActive: true, onPress: () => setFabOpen(false) },
          { id: 'resources', label: 'Notes/Resources', icon: 'document-text', badge: newResourcesCount, onPress: () => navigation.navigate('Resources', { athleteId }) },
          { id: 'book', label: 'Book a Class', icon: 'calendar', isBookButton: true, onPress: () => navigation.navigate('Booking') },
        ]}
      />
    </SafeAreaView>
  );
}

// Radar Chart Component — mocap-style layered animation
function RadarChart({ data }: { data: RadarDataPoint[] }) {
  const [selectedPoint, setSelectedPoint] = useState<number | null>(null);
  const size = SCREEN_WIDTH - 48;
  const center = size / 2;
  const padding = 45;
  const maxRadius = (size / 2) - padding;

  const angleStep = (2 * Math.PI) / data.length;

  // Animation values — staggered reveal from center outward
  const gridScale = useRef(new Animated.Value(0)).current;
  const axisOpacity = useRef(new Animated.Value(0)).current;
  const polygonScale = useRef(new Animated.Value(0)).current;
  const dotsOpacity = useRef(new Animated.Value(0)).current;
  const labelsOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(gridScale, { toValue: 1, duration: 600, delay: 100, useNativeDriver: true }).start();
    Animated.timing(axisOpacity, { toValue: 1, duration: 400, delay: 300, useNativeDriver: true }).start();
    Animated.timing(polygonScale, { toValue: 1, duration: 500, delay: 500, useNativeDriver: true }).start();
    Animated.timing(dotsOpacity, { toValue: 1, duration: 400, delay: 700, useNativeDriver: true }).start();
    Animated.timing(labelsOpacity, { toValue: 1, duration: 500, delay: 800, useNativeDriver: true }).start();
  }, []);

  // Build path strings
  const currentPath = data
    .map((d, i) => {
      const angle = angleStep * i - Math.PI / 2;
      const radius = ((d.current?.percentile || 0) / 100) * maxRadius;
      const x = center + radius * Math.cos(angle);
      const y = center + radius * Math.sin(angle);
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ') + ' Z';

  const previousPath = data.some(d => d.previous)
    ? data
        .map((d, i) => {
          const angle = angleStep * i - Math.PI / 2;
          const radius = ((d.previous?.percentile || 0) / 100) * maxRadius;
          const x = center + radius * Math.cos(angle);
          const y = center + radius * Math.sin(angle);
          return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ') + ' Z'
    : null;

  // Point positions for touch targets + tooltip
  const pointPositions = data.map((d, i) => {
    if (!d.current) return null;
    const angle = angleStep * i - Math.PI / 2;
    const radius = (d.current.percentile / 100) * maxRadius;
    return {
      x: center + radius * Math.cos(angle),
      y: center + radius * Math.sin(angle),
    };
  });

  const selectedData = selectedPoint !== null ? data[selectedPoint] : null;
  const selectedPosition = selectedPoint !== null ? pointPositions[selectedPoint] : null;

  const vb = `0 0 ${size} ${size}`;

  const changeColor = (cur: number, prev: number) =>
    cur > prev ? STEEL.good : cur < prev ? STEEL.bad : STEEL.sub;

  return (
    <View style={[styles.radarChartContainer, { width: size, height: size }]}>
      {/* Layer 1 — Grid rings (scale from center) */}
      <Animated.View style={[styles.radarSvgLayer, { transform: [{ scale: gridScale }] }]}>
        <Svg width={size} height={size} viewBox={vb}>
          {[25, 50, 75, 100].map(p => {
            const r = (p / 100) * maxRadius;
            return (
              <Circle
                key={`grid-${p}`}
                cx={center}
                cy={center}
                r={r}
                fill="none"
                stroke={p === 50 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.10)'}
                strokeWidth={1}
                strokeDasharray={p === 100 ? '3 4' : undefined}
              />
            );
          })}
        </Svg>
      </Animated.View>

      {/* Layer 2 — Axis lines (fade in) */}
      <Animated.View style={[styles.radarSvgLayer, { opacity: axisOpacity }]}>
        <Svg width={size} height={size} viewBox={vb}>
          {data.map((_, i) => {
            const angle = angleStep * i - Math.PI / 2;
            return (
              <Line
                key={`axis-${i}`}
                x1={center}
                y1={center}
                x2={center + maxRadius * 1.05 * Math.cos(angle)}
                y2={center + maxRadius * 1.05 * Math.sin(angle)}
                stroke="rgba(255,255,255,0.10)"
                strokeWidth={1}
              />
            );
          })}
        </Svg>
      </Animated.View>

      {/* Layer 3 — Polygons (scale from center) */}
      <Animated.View style={[styles.radarSvgLayer, { transform: [{ scale: polygonScale }] }]}>
        <Svg width={size} height={size} viewBox={vb}>
          {/* Previous polygon (dashed) */}
          {previousPath && (
            <Path
              d={previousPath}
              fill="none"
              stroke={STEEL.mute}
              strokeWidth={1.5}
              strokeDasharray="4,4"
            />
          )}
          {/* Current polygon */}
          <Path
            d={currentPath}
            fill="rgba(155,221,255,0.14)"
            stroke={STEEL.force}
            strokeWidth={2}
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>

      {/* Layer 4 — Point dots in zone colour (scale with polygon, fade with dots) */}
      <Animated.View style={[styles.radarSvgLayer, { opacity: dotsOpacity, transform: [{ scale: polygonScale }] }]}>
        <Svg width={size} height={size} viewBox={vb}>
          {pointPositions.map((pos, i) => {
            const pct = data[i].current?.percentile;
            if (!pos || pct == null) return null;
            return (
              <Circle
                key={`dot-${i}`}
                cx={pos.x}
                cy={pos.y}
                r={4}
                fill={getZoneColor(pct)}
                stroke="#000"
                strokeWidth={1.5}
              />
            );
          })}
        </Svg>
      </Animated.View>

      {/* Layer 5 — Labels (fade in) */}
      <Animated.View style={[styles.radarSvgLayer, { opacity: labelsOpacity }]}>
        <Svg width={size} height={size} viewBox={vb}>
          {data.map((d, i) => {
            const angle = angleStep * i - Math.PI / 2;
            const labelRadius = maxRadius + 25;
            const x = center + labelRadius * Math.cos(angle);
            const y = center + labelRadius * Math.sin(angle);
            return (
              <SvgText
                key={`label-${i}`}
                x={x}
                y={y}
                fill={STEEL.sub}
                fontSize={10.5}
                fontWeight="700"
                textAnchor="middle"
                alignmentBaseline="middle"
              >
                {d.displayName}
              </SvgText>
            );
          })}
        </Svg>
      </Animated.View>

      {/* Touch targets for data points */}
      <Animated.View style={[styles.radarSvgLayer, { opacity: dotsOpacity }]}>
        {pointPositions.map((pos, i) => {
          if (!pos) return null;
          return (
            <TouchableOpacity
              key={`touch-${i}`}
              style={{
                position: 'absolute',
                left: pos.x - 20,
                top: pos.y - 20,
                width: 40,
                height: 40,
                borderRadius: 20,
              }}
              onPress={() => setSelectedPoint(selectedPoint === i ? null : i)}
              activeOpacity={0.7}
            />
          );
        })}
      </Animated.View>

      {/* Tooltip */}
      {selectedData && selectedPosition && selectedData.current && (
        <View
          style={[
            styles.radarTooltip,
            {
              left: Math.min(Math.max(selectedPosition.x - 80, 10), size - 170),
              top: selectedPosition.y > center ? selectedPosition.y - 95 : selectedPosition.y + 20,
            },
          ]}
        >
          <View
            style={[
              styles.radarTooltipArrow,
              selectedPosition.y > center
                ? { bottom: -6, top: 'auto' as any, transform: [{ rotate: '180deg' }] }
                : { top: -6 },
              { left: Math.min(Math.max(selectedPosition.x - (Math.min(Math.max(selectedPosition.x - 80, 10), size - 170)) - 6, 10), 140) },
            ]}
          />
          <View style={styles.radarTooltipHeader}>
            <Text style={styles.radarTooltipTitle}>{selectedData.displayName}</Text>
            <TouchableOpacity onPress={() => setSelectedPoint(null)} style={styles.radarTooltipClose}>
              <Ionicons name="close" size={14} color={STEEL.sub} />
            </TouchableOpacity>
          </View>
          <View style={styles.radarTooltipRow}>
            <View style={styles.radarTooltipCol}>
              <Text style={styles.radarTooltipLabel}>Percentile</Text>
              <Text style={[styles.radarTooltipValue, { color: getZoneColor(selectedData.current.percentile) }]}>
                {selectedData.current.percentile}th
              </Text>
            </View>
            <View style={styles.radarTooltipCol}>
              <Text style={styles.radarTooltipLabel}>Raw Value</Text>
              <Text style={styles.radarTooltipValue}>
                {selectedData.current.value.toFixed(1)}{selectedData.unit ? ` ${selectedData.unit}` : ''}
              </Text>
            </View>
          </View>
          <View style={[styles.radarTooltipZoneBadge, { borderColor: softStroke(getZoneColor(selectedData.current.percentile), '73') }]}>
            <Text style={[styles.radarTooltipZoneText, { color: getZoneColor(selectedData.current.percentile) }]}>
              {getZoneLabel(selectedData.current.percentile)}
            </Text>
          </View>
          {selectedData.previous && (
            <View style={styles.radarTooltipChange}>
              <Ionicons
                name={selectedData.current.percentile > selectedData.previous.percentile ? 'arrow-up' : selectedData.current.percentile < selectedData.previous.percentile ? 'arrow-down' : 'remove'}
                size={12}
                color={changeColor(selectedData.current.percentile, selectedData.previous.percentile)}
              />
              <Text style={[
                styles.radarTooltipChangeText,
                { color: changeColor(selectedData.current.percentile, selectedData.previous.percentile) }
              ]}>
                {Math.abs(selectedData.current.percentile - selectedData.previous.percentile)} pts from previous
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Tap hint */}
      <Animated.View style={[styles.radarSvgLayer, { opacity: labelsOpacity, bottom: -20, top: undefined }]}>
        {selectedPoint === null && (
          <Text style={styles.radarTapHint}>Tap a data point for details</Text>
        )}
      </Animated.View>
    </View>
  );
}

// Metric Row — hairline row with animated NOW bar
function MetricRow({ metric, delay, onPress, first }: { metric: RadarDataPoint; delay: number; onPress?: () => void; first?: boolean }) {
  const { current, previous, displayName, unit } = metric;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(20)).current;
  const barAnim = useRef(new Animated.Value(0)).current;

  if (!current) return null;

  const color = getZoneColor(current.percentile);
  const zone = getZoneLabel(current.percentile);
  const change = previous ? current.percentile - previous.percentile : 0;

  const getDescription = (name: string) => {
    const lower = name.toLowerCase();
    if (lower.includes('sj') && lower.includes('power')) return 'Explosive strength';
    if (lower.includes('hj') && lower.includes('rsi')) return 'Reactive power';
    if (lower.includes('ppu') && lower.includes('force')) return 'Plyo push power';
    if (lower.includes('imtp') && lower.includes('force')) return 'Raw strength';
    if (lower.includes('cmj') && lower.includes('power')) return 'Dynamic power';
    if (lower.includes('relative')) return 'Strength/BW';
    return 'Force metric';
  };

  useEffect(() => {
    const t = setTimeout(() => {
      Animated.parallel([
        Animated.spring(fadeAnim, { toValue: 1, damping: 20, stiffness: 90, useNativeDriver: true }),
        Animated.spring(slideAnim, { toValue: 0, damping: 20, stiffness: 90, useNativeDriver: true }),
      ]).start();
      setTimeout(() => {
        Animated.spring(barAnim, { toValue: Math.max(current.percentile, 2), damping: 14, stiffness: 50, useNativeDriver: false }).start();
      }, 200);
    }, delay);
    return () => clearTimeout(t);
  }, [delay, current.percentile]);

  const barWidth = barAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] });

  return (
    <TouchableOpacity activeOpacity={0.7} onPress={onPress}>
      <Animated.View style={[styles.metricRow, first && styles.metricRowFirst, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
        {/* Top line: name + description/zone pill · percentile + raw value */}
        <View style={styles.metricTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.metricName}>{displayName}</Text>
            <View style={styles.metricDescRow}>
              <Text style={styles.metricDesc}>{getDescription(displayName)} · </Text>
              <View style={[styles.metricZonePill, { borderColor: color }]}>
                <Text style={[styles.metricZonePillText, { color }]}>{zone}</Text>
              </View>
            </View>
          </View>
          <View style={styles.metricPct}>
            <Text style={[styles.metricPctValue, { color }]}>{Math.round(current.percentile)}</Text>
            <Text style={styles.metricRaw}>
              {current.value.toFixed(1)}{unit ? ` ${unit}` : ''}
            </Text>
          </View>
        </View>

        {/* Current bar with P50 tick */}
        <View style={styles.metricBarRow}>
          <Text style={styles.metricBarLabel}>NOW</Text>
          <View style={styles.metricBarTrack}>
            <Animated.View style={[styles.metricBarFill, { width: barWidth, backgroundColor: color }]} />
            <View style={styles.metricBarP50} />
          </View>
          <Text style={styles.metricBarValue}>{Math.round(current.percentile)}%</Text>
        </View>

        {/* Previous bar */}
        {previous && (
          <View style={[styles.metricBarRow, styles.metricBarRowPrev]}>
            <Text style={styles.metricBarLabel}>PREV</Text>
            <View style={styles.metricBarTrack}>
              <View style={[styles.metricBarFill, styles.metricBarFillPrev, { width: `${previous.percentile}%` }]} />
              <View style={styles.metricBarP50} />
            </View>
            <Text style={styles.metricBarValue}>{Math.round(previous.percentile)}%</Text>
          </View>
        )}

        {/* Footer: change indicator · View History */}
        <View style={styles.metricFoot}>
          {previous && change !== 0 ? (
            <Text style={[styles.metricFootText, { color: change > 0 ? STEEL.good : STEEL.bad }]}>
              {change > 0 ? '↑' : '↓'} {Math.round(Math.abs(change))} pts
            </Text>
          ) : <View />}
          <Text style={[styles.metricFootText, { color: STEEL.mute }]}>View History ›</Text>
        </View>
      </Animated.View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: STEEL.bg },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { color: STEEL.sub, marginTop: 12, fontSize: 14 },
  content: { flex: 1 },
  contentInner: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16 },

  // Neutral hairline boxes
  noDataContainer: { borderRadius: 12, borderWidth: 1, borderColor: STEEL.hair, padding: 24, alignItems: 'center' },
  noDataTitle: { fontSize: 16, fontWeight: '800', color: '#fff', marginTop: 12 },
  noDataText: { fontSize: 13, color: STEEL.sub, textAlign: 'center', marginTop: 6, lineHeight: 18 },
  partialBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderWidth: 1, borderColor: STEEL.hair, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 12 },
  partialBannerText: { flex: 1 },
  partialTitle: { fontSize: 12.5, fontWeight: '800', color: '#fff' },
  partialSubtitle: { fontSize: 11.5, color: STEEL.sub, marginTop: 2, lineHeight: 16 },

  // Zone header
  zoneHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  zonePill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  zonePillText: { fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  zoneDescription: { flex: 1, fontSize: 12, fontWeight: '600', color: STEEL.mute },

  // Radar section + KPI row
  radarSection: { paddingTop: 16, paddingBottom: 18 },
  kpiRow: { flexDirection: 'row', gap: 12 },
  kpi: { flex: 1 },
  kLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  kLabel: { color: STEEL.mute, fontSize: 10, fontWeight: '800', letterSpacing: 1.3 },
  betaTag: { borderWidth: 1, borderColor: STEEL.hair, borderRadius: 6, paddingHorizontal: 4 },
  betaTagText: { color: STEEL.sub, fontSize: 8.5, fontWeight: '800', letterSpacing: 0.6 },
  kVal: { color: '#fff', fontSize: 24, lineHeight: 27, fontWeight: '800', letterSpacing: -0.5, fontVariant: ['tabular-nums'], marginTop: 4 },
  kUnit: { color: STEEL.mute, fontSize: 11, fontWeight: '700', letterSpacing: 0 },
  kNote: { color: STEEL.mute, fontSize: 10.5, fontWeight: '600', marginTop: 3 },

  // Radar chart
  radarChartContainer: { alignSelf: 'center', marginTop: 6 },
  radarSvgLayer: { position: 'absolute', top: 0, left: 0, right: 0 },
  radarTapHint: { fontSize: 11, fontWeight: '600', color: STEEL.mute, marginTop: 8, textAlign: 'center' },
  radarTooltip: {
    position: 'absolute',
    backgroundColor: STEEL.card,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: STEEL.hair,
    minWidth: 160,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 10,
    zIndex: 100,
  },
  radarTooltipArrow: {
    position: 'absolute',
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: STEEL.hair,
  },
  radarTooltipHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  radarTooltipTitle: { fontSize: 12.5, fontWeight: '800', color: '#fff' },
  radarTooltipClose: { padding: 2 },
  radarTooltipRow: { flexDirection: 'row', gap: 12, marginBottom: 8 },
  radarTooltipCol: { flex: 1 },
  radarTooltipLabel: { fontSize: 9.5, fontWeight: '800', letterSpacing: 1, color: STEEL.mute, marginBottom: 2 },
  radarTooltipValue: { fontSize: 14, fontWeight: '800', color: '#fff', fontVariant: ['tabular-nums'] },
  radarTooltipZoneBadge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, marginBottom: 6 },
  radarTooltipZoneText: { fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  radarTooltipChange: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 6, borderTopWidth: 1, borderTopColor: STEEL.rule },
  radarTooltipChangeText: { fontSize: 10.5, fontWeight: '700' },
  radarLegend: { flexDirection: 'row', justifyContent: 'center', gap: 18, marginTop: 28 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendLineCurrent: { width: 12, height: 2, backgroundColor: STEEL.force },
  legendText: { fontSize: 11.5, fontWeight: '700', color: STEEL.mute },

  // Individual metrics section
  metricsSection: { paddingTop: 18, paddingBottom: 18, borderTopWidth: 1, borderTopColor: STEEL.hair },
  eyebrowRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14 },
  eyebrow: { color: '#e5e7eb', fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  eyebrowNote: { color: STEEL.mute, fontSize: 11, fontWeight: '600' },

  // Metric rows — hairline
  metricRow: { paddingVertical: 14, borderTopWidth: 1, borderTopColor: STEEL.rule },
  metricRowFirst: { borderTopWidth: 0, paddingTop: 0 },
  metricTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  metricName: { fontSize: 15, fontWeight: '700', color: '#fff' },
  metricDescRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 2 },
  metricDesc: { fontSize: 11.5, color: STEEL.mute },
  metricZonePill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  metricZonePillText: { fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  metricPct: { alignItems: 'flex-end' },
  metricPctValue: { fontSize: 26, lineHeight: 28, fontWeight: '800', letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  metricRaw: { fontSize: 11, fontWeight: '700', color: STEEL.mute, marginTop: 3, fontVariant: ['tabular-nums'] },
  metricBarRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  metricBarRowPrev: { marginTop: 5 },
  metricBarLabel: { width: 34, fontSize: 9.5, fontWeight: '800', letterSpacing: 1, color: STEEL.mute },
  metricBarTrack: { flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.08)', position: 'relative' as const },
  metricBarFill: { position: 'absolute' as const, top: 0, left: 0, bottom: 0, borderRadius: 2 },
  metricBarFillPrev: { backgroundColor: 'rgba(255,255,255,0.22)' },
  metricBarP50: { position: 'absolute' as const, left: '50%', top: -3, bottom: -3, width: 1, backgroundColor: 'rgba(255,255,255,0.35)' },
  metricBarValue: { width: 34, textAlign: 'right', fontSize: 11, fontWeight: '700', color: STEEL.sub, fontVariant: ['tabular-nums'] },
  metricFoot: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  metricFootText: { fontSize: 11.5, fontWeight: '700' },
});
