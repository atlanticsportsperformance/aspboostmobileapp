import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  TextInput,
  Modal,
  FlatList,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Rect, Line, Circle, Text as SvgText } from 'react-native-svg';
import { supabase } from '../lib/supabase';
import { STEEL, ScreenHeader } from '../components/hitting/steel';
import { cohortConfidence, cohortNote, type CohortConfidence } from '../lib/percentile-display';
import { useTabBarPadding } from '../components/AthleteTabBar';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Test descriptions for educational purposes
const TEST_DESCRIPTIONS: Record<string, { title: string; description: string; whatItMeasures: string; whyItMatters: string }> = {
  cmj: {
    title: 'Countermovement Jump (CMJ)',
    description: 'A vertical jump test where you start from a standing position, quickly dip down, and explode upward. This is the most commonly used jump test for assessing lower body power.',
    whatItMeasures: 'CMJ measures your ability to use the stretch-shortening cycle (SSC) - the elastic energy stored during the downward phase. Key metrics include jump height, peak power, RSI-modified (reactive strength), and force production.',
    whyItMatters: 'CMJ performance is highly correlated with athletic ability in sports requiring explosive movements like sprinting, changing direction, and jumping. It\'s excellent for tracking neuromuscular fatigue and training adaptations over time.',
  },
  sj: {
    title: 'Squat Jump (SJ)',
    description: 'A vertical jump starting from a static squat position (typically 90° knee angle) without any countermovement. You hold the squat for 2-3 seconds, then explode upward as powerfully as possible.',
    whatItMeasures: 'SJ isolates concentric power production by removing the stretch-shortening cycle. It measures peak power, peak force, and your ability to generate force from a static position. Comparing SJ to CMJ reveals how well you utilize elastic energy.',
    whyItMatters: 'SJ is crucial for sports requiring acceleration from static positions (like linemen in football, track starts). Lower SJ compared to CMJ may indicate poor concentric strength, while similar scores suggest excellent elastic utilization.',
  },
  hj: {
    title: 'Hop Jump (HJ)',
    description: 'A single-leg hopping test where you perform repeated hops on one leg, emphasizing minimal ground contact time and maximal height. This tests fast stretch-shortening cycle capabilities.',
    whatItMeasures: 'HJ primarily measures reactive strength index (RSI) - the ratio of jump height to ground contact time. It assesses your ability to rapidly produce force with minimal ground contact, testing tendon stiffness and neural efficiency.',
    whyItMatters: 'HJ is critical for running speed, agility, and change of direction. High RSI indicates excellent tendon stiffness and reactive strength - key for sprinters, basketball players, and soccer athletes. It\'s also useful for return-to-play assessments after lower limb injuries.',
  },
  ppu: {
    title: 'Plyo Push-Up (PPU)',
    description: 'An explosive plyometric push-up test performed on force plates where you push explosively off the ground. This measures upper body power and explosiveness.',
    whatItMeasures: 'PPU measures peak takeoff force, peak power output, and rate of force development during explosive pushing movements. It assesses your ability to generate force rapidly through the chest, shoulders, and triceps.',
    whyItMatters: 'PPU is critical for sports requiring explosive upper body movements like boxing, MMA, football (blocking/tackling), basketball (posting up), and volleyball (attacking). It complements pressing strength and identifies power deficits.',
  },
  imtp: {
    title: 'Isometric Mid-Thigh Pull (IMTP)',
    description: 'A maximal isometric test where you pull against an immovable barbell set at mid-thigh height. You pull as hard as possible for 3-5 seconds while force is measured.',
    whatItMeasures: 'IMTP measures net peak force (maximum force produced), relative strength (force per kg body weight), RFD (rate of force development), and time to peak force. It assesses your absolute strength and ability to produce force quickly.',
    whyItMatters: 'IMTP is the gold standard for measuring lower body strength without technical skill confounds. High IMTP correlates with 1RM squat/deadlift, sprint speed, and jump performance. It\'s excellent for tracking strength gains.',
  },
};

interface TestMetric {
  metric_name: string;
  display_name: string;
  test_date: string;
  value: number;
  /** Null when the cohort behind it is too small to rank against. */
  percentile: number | null;
  sample_size?: number;
  confidence: CohortConfidence;
}

type TimeRange = '1m' | '3m' | '6m' | '1y' | 'all';

// Zone helpers
// Neutral grey when there is no rank — a suppressed metric must not read as "red / bad".
const getZoneColor = (percentile: number | null | undefined) => {
  if (percentile == null) return '#6B7280';
  if (percentile >= 75) return '#4ADE80';
  if (percentile >= 50) return '#9BDDFF';
  if (percentile >= 25) return '#FCD34D';
  return '#EF4444';
};

const getZoneLabel = (percentile: number | null | undefined) => {
  if (percentile == null) return 'NO BASELINE';
  if (percentile >= 75) return 'ELITE';
  if (percentile >= 50) return 'OPTIMIZE';
  if (percentile >= 25) return 'SHARPEN';
  return 'BUILD';
};

// Composite score metrics per test type (these get priority/anchored left)
const COMPOSITE_METRICS: Record<string, string[]> = {
  imtp: ['net_peak_vertical_force_trial_value', 'relative_strength_trial_value'],
  sj: ['peak_takeoff_power_trial_value'],
  cmj: ['bodymass_relative_takeoff_power_trial_value'],
  ppu: ['peak_takeoff_force_trial_value'],
  hj: ['hop_mean_rsi_trial_value'],
};

export default function TestDetailScreen({ route, navigation }: any) {
  const { athleteId, testType } = route.params;
  const testTypeLower = testType?.toLowerCase() || '';

  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<TestMetric[]>([]);
  const [selectedMetric, setSelectedMetric] = useState<string | null>(null);
  const [timeRange, setTimeRange] = useState<TimeRange>('all');
  const [athleteName, setAthleteName] = useState('');
  const [playLevel, setPlayLevel] = useState('');
  const [compositeMetrics, setCompositeMetrics] = useState<string[]>([]);
  const [searchModalVisible, setSearchModalVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const tabPad = useTabBarPadding();

  useEffect(() => {
    fetchTestHistory();
  }, [athleteId, testType]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchTestHistory({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }, [athleteId, testType]);

  async function fetchTestHistory(opts?: { silent?: boolean }) {
    try {
      if (!opts?.silent) setLoading(true);

      // Get athlete info
      const { data: athlete } = await supabase
        .from('athletes')
        .select('first_name, last_name, play_level, org_id')
        .eq('id', athleteId)
        .single();

      if (athlete) {
        setAthleteName(`${athlete.first_name} ${athlete.last_name}`);
        setPlayLevel(athlete.play_level || '');
      }

      // Get composite config to know which metrics are "primary"
      let primaryMetrics = COMPOSITE_METRICS[testTypeLower] || [];

      if (athlete?.org_id) {
        const { data: config } = await supabase
          .from('composite_score_configs')
          .select('metrics')
          .eq('org_id', athlete.org_id)
          .eq('is_default', true)
          .maybeSingle();

        if (config?.metrics) {
          // Extract metrics for this test type from the config
          const configMetrics = config.metrics
            .filter((m: any) => m.test_type === testTypeLower)
            .map((m: any) => m.metric);
          if (configMetrics.length > 0) {
            primaryMetrics = configMetrics;
          }
        }
      }

      setCompositeMetrics(primaryMetrics);

      // Get all percentile snapshots for this test type (only the columns used
      // below — was select('*') on a wide snapshot row).
      const { data: snapshots, error: snapshotsError } = await supabase
        .from('force_plate_percentiles')
        .select('test_id, test_date, percentiles, sample_sizes')
        .eq('athlete_id', athleteId)
        .eq('test_type', testTypeLower)
        .order('test_date', { ascending: true });

      if (snapshotsError || !snapshots || snapshots.length === 0) {
        setMetrics([]);
        setLoading(false);
        return;
      }

      // Get all unique metric keys
      const allMetricKeys = new Set<string>();
      snapshots.forEach(snapshot => {
        Object.keys(snapshot.percentiles || {}).forEach(key => allMetricKeys.add(key));
      });

      // Fetch raw values from original test table
      const testTableName = `${testTypeLower}_tests`;
      const testIds = snapshots.map(s => s.test_id);

      const { data: testData } = await supabase
        .from(testTableName)
        .select('*')
        .in('test_id', testIds);

      // Create lookup map
      const testDataMap = new Map();
      (testData || []).forEach(test => {
        testDataMap.set(test.test_id, test);
      });

      // Build metrics array
      const transformedMetrics: TestMetric[] = [];

      for (const metricKey of Array.from(allMetricKeys)) {
        for (const snapshot of snapshots) {
          const percentile = snapshot.percentiles[metricKey];
          const sampleSize = snapshot.sample_sizes?.[metricKey];
          const test = testDataMap.get(snapshot.test_id);
          const rawValue = test?.[metricKey];

          if (typeof percentile === 'number') {
            const confidence = cohortConfidence(sampleSize);
            transformedMetrics.push({
              metric_name: metricKey,
              display_name: formatMetricName(metricKey),
              test_date: snapshot.test_date,
              value: rawValue || 0,
              // Keep the value and the trend; withhold only the rank.
              percentile: confidence === 'insufficient' ? null : percentile,
              sample_size: sampleSize,
              confidence,
            });
          }
        }
      }

      setMetrics(transformedMetrics);

      // Set first primary metric as selected, or first metric if no primary
      const firstPrimary = primaryMetrics.find(pm =>
        transformedMetrics.some(m => m.metric_name === pm)
      );
      if (firstPrimary) {
        setSelectedMetric(firstPrimary);
      } else if (transformedMetrics.length > 0) {
        setSelectedMetric(transformedMetrics[0].metric_name);
      }
    } catch (err) {
      console.error('Error fetching test history:', err);
    } finally {
      setLoading(false);
    }
  }

  function formatMetricName(metricKey: string): string {
    return metricKey
      .replace(/_trial_value/g, '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, l => l.toUpperCase());
  }

  // Get unique metric names
  const uniqueMetrics = Array.from(new Set(metrics.map(m => m.metric_name)));

  // Pre-compute sorted metrics list (primary first, then alphabetical)
  const sortedMetricsList = useMemo(() => {
    return uniqueMetrics.sort((a, b) => {
      const aIsPrimary = compositeMetrics.includes(a);
      const bIsPrimary = compositeMetrics.includes(b);
      if (aIsPrimary && !bIsPrimary) return -1;
      if (!aIsPrimary && bIsPrimary) return 1;
      const aName = metrics.find(m => m.metric_name === a)?.display_name || a;
      const bName = metrics.find(m => m.metric_name === b)?.display_name || b;
      return aName.localeCompare(bName);
    });
  }, [uniqueMetrics, compositeMetrics, metrics]);

  // Filter metrics based on search query
  const filteredMetricsList = useMemo(() => {
    if (!searchQuery.trim()) return sortedMetricsList;
    const query = searchQuery.toLowerCase();
    return sortedMetricsList.filter(m => {
      const displayName = metrics.find(mt => mt.metric_name === m)?.display_name || m;
      return displayName.toLowerCase().includes(query);
    });
  }, [sortedMetricsList, searchQuery, metrics]);

  // Get tests for selected metric
  let selectedMetricData = metrics
    .filter(m => m.metric_name === selectedMetric)
    .sort((a, b) => new Date(a.test_date).getTime() - new Date(b.test_date).getTime());

  // Apply time range filter
  if (timeRange !== 'all') {
    const now = new Date();
    let cutoffDate = new Date();

    switch (timeRange) {
      case '1m':
        cutoffDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case '3m':
        cutoffDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        break;
      case '6m':
        cutoffDate = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
        break;
      case '1y':
        cutoffDate = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
        break;
    }

    selectedMetricData = selectedMetricData.filter(m => new Date(m.test_date) >= cutoffDate);
  }

  const testInfo = TEST_DESCRIPTIONS[testTypeLower] || {
    title: testType?.toUpperCase() || 'Test',
    description: '',
    whatItMeasures: '',
    whyItMatters: '',
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={STEEL.force} />
          <Text style={styles.loadingText}>Loading {testType?.toUpperCase()} data...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // Calculate stats
  const latestTest = selectedMetricData[selectedMetricData.length - 1];
  const previousTest = selectedMetricData.length > 1 ? selectedMetricData[selectedMetricData.length - 2] : null;
  // Only a change between two shown percentiles is meaningful — a suppressed one
  // would otherwise read as a drop to zero.
  const percentileChange =
    latestTest?.percentile != null && previousTest?.percentile != null
      ? latestTest.percentile - previousTest.percentile
      : null;
  const valueChange = (previousTest && latestTest?.value != null && previousTest.value != null && previousTest.value !== 0)
    ? ((latestTest.value - previousTest.value) / previousTest.value) * 100
    : 0;

  const changeColor =
    percentileChange == null ? STEEL.sub : percentileChange > 0 ? STEEL.good : percentileChange < 0 ? STEEL.bad : STEEL.sub;

  return (
    <SafeAreaView style={styles.container} edges={tabPad ? ['top', 'left', 'right'] : undefined}>
      <ScreenHeader title={testInfo.title} subtitle={athleteName || undefined} onBack={() => navigation.goBack()} />

      <ScrollView
        style={styles.content}
        contentContainerStyle={tabPad ?? undefined}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={STEEL.force} colors={[STEEL.force]} progressBackgroundColor={STEEL.card} />
        }
      >
        {metrics.length === 0 ? (
          <View style={styles.noDataContainer}>
            <Ionicons name="analytics-outline" size={40} color={STEEL.mute} />
            <Text style={styles.noDataTitle}>No {testType?.toUpperCase()} Data</Text>
            <Text style={styles.noDataText}>Complete a {testInfo.title} test to see your results here.</Text>
          </View>
        ) : (
          <>
            {/* Metric Dropdown Selector */}
            {(() => {
              const currentMetricData = metrics.find(m => m.metric_name === selectedMetric);
              const isPrimaryMetric = compositeMetrics.includes(selectedMetric || '');
              const latestMetricSample = metrics
                .filter(m => m.metric_name === selectedMetric)
                .sort((a, b) => new Date(b.test_date).getTime() - new Date(a.test_date).getTime())[0];

              return (
                <TouchableOpacity
                  style={styles.metricDropdown}
                  onPress={() => setSearchModalVisible(true)}
                >
                  <View style={styles.metricDropdownLeft}>
                    {isPrimaryMetric && (
                      <View style={styles.starBadge}>
                        <Ionicons name="star" size={11} color={STEEL.force} />
                      </View>
                    )}
                    <View style={styles.metricDropdownTextContainer}>
                      <Text style={styles.metricDropdownLabel}>METRIC</Text>
                      <Text style={styles.metricDropdownValue} numberOfLines={1}>
                        {currentMetricData?.display_name || 'Select Metric'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.metricDropdownRight}>
                    {latestMetricSample?.sample_size !== undefined && (
                      <View style={styles.sampleSizeBadge}>
                        <Text style={[
                          styles.sampleSizeBadgeText,
                          latestMetricSample.confidence === 'insufficient' && styles.sampleSizeBadgeTextWeak,
                        ]}>
                          n={latestMetricSample.sample_size.toLocaleString()}
                        </Text>
                      </View>
                    )}
                    <View style={styles.metricCountBadge}>
                      <Text style={styles.metricCountText}>{uniqueMetrics.length}</Text>
                    </View>
                    <Ionicons name="chevron-down" size={18} color={STEEL.mute} />
                  </View>
                </TouchableOpacity>
              );
            })()}

            {/* Metric Selection Modal */}
            <Modal
              visible={searchModalVisible}
              animationType="slide"
              transparent={true}
              onRequestClose={() => {
                Keyboard.dismiss();
                setSearchModalVisible(false);
                setSearchQuery('');
              }}
            >
              <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                style={styles.modalOverlay}
              >
                <TouchableOpacity
                  style={styles.modalDismissArea}
                  activeOpacity={1}
                  onPress={() => {
                    Keyboard.dismiss();
                    setSearchModalVisible(false);
                    setSearchQuery('');
                  }}
                />
                <View style={styles.modalContent}>
                  {/* Modal Header */}
                  <View style={styles.modalHeader}>
                    <Text style={styles.modalTitle}>Select Metric</Text>
                    <Text style={styles.modalSubtitle}>{filteredMetricsList.length} of {sortedMetricsList.length} metrics</Text>
                    <TouchableOpacity
                      onPress={() => {
                        Keyboard.dismiss();
                        setSearchModalVisible(false);
                        setSearchQuery('');
                      }}
                      style={styles.modalClose}
                    >
                      <Ionicons name="close" size={24} color={STEEL.sub} />
                    </TouchableOpacity>
                  </View>

                  {/* Search Input */}
                  <View style={styles.searchInputContainer}>
                    <Ionicons name="search" size={18} color={STEEL.mute} />
                    <TextInput
                      style={styles.searchInput}
                      placeholder="Filter metrics..."
                      placeholderTextColor={STEEL.mute}
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      autoCorrect={false}
                      autoCapitalize="none"
                      returnKeyType="done"
                      clearButtonMode="while-editing"
                    />
                    {searchQuery.length > 0 && (
                      <TouchableOpacity onPress={() => setSearchQuery('')}>
                        <Ionicons name="close-circle" size={18} color={STEEL.mute} />
                      </TouchableOpacity>
                    )}
                  </View>

                  {/* Primary Metrics Section Header */}
                  {searchQuery.length === 0 && compositeMetrics.filter(cm => uniqueMetrics.includes(cm)).length > 0 && (
                    <View style={styles.sectionHeader}>
                      <Ionicons name="star" size={11} color={STEEL.force} />
                      <Text style={styles.sectionHeaderText}>COMPOSITE SCORE METRICS</Text>
                    </View>
                  )}

                  {/* Metrics List - All pre-loaded */}
                  <FlatList
                    data={filteredMetricsList}
                    extraData={searchQuery}
                    keyExtractor={(item) => item}
                    keyboardShouldPersistTaps="always"
                    keyboardDismissMode="on-drag"
                    showsVerticalScrollIndicator={true}
                    initialNumToRender={20}
                    maxToRenderPerBatch={30}
                    windowSize={10}
                    renderItem={({ item: metricName, index }) => {
                      const isSelected = metricName === selectedMetric;
                      const isPrimary = compositeMetrics.includes(metricName);
                      const metricData = metrics.find(m => m.metric_name === metricName);
                      const latestMetricData = metrics
                        .filter(m => m.metric_name === metricName)
                        .sort((a, b) => new Date(b.test_date).getTime() - new Date(a.test_date).getTime())[0];
                      const sampleSize = latestMetricData?.sample_size;

                      // Show section divider between primary and other metrics
                      const prevMetric = index > 0 ? filteredMetricsList[index - 1] : null;
                      const showDivider = prevMetric && compositeMetrics.includes(prevMetric) && !isPrimary && searchQuery.length === 0;

                      return (
                        <>
                          {showDivider && (
                            <View style={[styles.sectionHeader, styles.sectionHeaderRule]}>
                              <Ionicons name="apps-outline" size={11} color={STEEL.mute} />
                              <Text style={styles.sectionHeaderTextOther}>ALL METRICS</Text>
                            </View>
                          )}
                          <TouchableOpacity
                            style={[
                              styles.metricListItem,
                              isSelected && styles.metricListItemSelected,
                            ]}
                            onPress={() => {
                              Keyboard.dismiss();
                              setSelectedMetric(metricName);
                              setSearchModalVisible(false);
                              setSearchQuery('');
                            }}
                          >
                            <View style={styles.metricListItemContent}>
                              {isPrimary && (
                                <View style={[styles.starBadge, styles.listStarBadge]}>
                                  <Ionicons name="star" size={10} color={STEEL.force} />
                                </View>
                              )}
                              <View style={styles.metricListItemTextContainer}>
                                <Text style={[
                                  styles.metricListItemText,
                                  isSelected && styles.metricListItemTextSelected,
                                ]}>
                                  {metricData?.display_name || metricName}
                                </Text>
                                {sampleSize !== undefined && (
                                  <Text style={[
                                    styles.sampleSizeText,
                                    latestMetricData?.confidence === 'insufficient' && styles.sampleSizeTextWeak,
                                  ]}>
                                    {latestMetricData?.confidence === 'insufficient'
                                      ? `n=${sampleSize.toLocaleString()} · no rank yet`
                                      : `n=${sampleSize.toLocaleString()} athletes`}
                                  </Text>
                                )}
                              </View>
                            </View>
                            {isSelected && (
                              <Ionicons name="checkmark-circle" size={20} color={STEEL.force} />
                            )}
                          </TouchableOpacity>
                        </>
                      );
                    }}
                    style={styles.metricsList}
                    ListEmptyComponent={
                      <View style={styles.noResultsContainer}>
                        <Ionicons name="search-outline" size={32} color={STEEL.mute} />
                        <Text style={styles.noResultsText}>No metrics match "{searchQuery}"</Text>
                      </View>
                    }
                  />
                </View>
              </KeyboardAvoidingView>
            </Modal>

            {/* Time Range Filters */}
            <View style={styles.timeRangeContainer}>
              {(['1m', '3m', '6m', '1y', 'all'] as TimeRange[]).map((range) => (
                <TouchableOpacity
                  key={range}
                  onPress={() => setTimeRange(range)}
                  style={[
                    styles.timeButton,
                    timeRange === range && styles.timeButtonSelected,
                  ]}
                >
                  <Text style={[
                    styles.timeButtonText,
                    timeRange === range && styles.timeButtonTextSelected,
                  ]}>
                    {range === 'all' ? 'All Time' : range.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {selectedMetricData.length === 0 ? (
              <View style={styles.noRangeData}>
                <Text style={styles.noRangeDataText}>No data available for this time range</Text>
              </View>
            ) : (
              <>
                {/* KPI row */}
                <View style={styles.kpiSection}>
                  <View style={styles.kpiRow}>
                    {/* Latest Result */}
                    <View style={styles.kpi}>
                      <Text style={styles.kLabel}>LATEST</Text>
                      <Text style={styles.kVal}>
                        {latestTest?.value != null ? latestTest.value.toFixed(1) : 'N/A'}
                      </Text>
                      <Text style={styles.kSub}>
                        {latestTest ? new Date(latestTest.test_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' }) : ''}
                      </Text>
                    </View>

                    {/* Percentile Rank */}
                    <View style={styles.kpi}>
                      <Text style={styles.kLabel}>PERCENTILE</Text>
                      <Text style={[styles.kVal, { color: latestTest?.percentile != null ? getZoneColor(latestTest.percentile) : STEEL.mute }]}>
                        {latestTest?.percentile != null ? `${Math.round(latestTest.percentile)}th` : '—'}
                      </Text>
                      <Text style={styles.kSub}>
                        {latestTest?.percentile != null
                          ? `vs ${playLevel} athletes`
                          : cohortNote(latestTest?.sample_size) || 'Not enough comparisons yet'}
                      </Text>
                    </View>

                    {/* Change */}
                    {previousTest && percentileChange !== null && (
                      <View style={styles.kpi}>
                        <Text style={styles.kLabel}>CHANGE</Text>
                        <View style={styles.changeRow}>
                          <Ionicons
                            name={percentileChange > 0 ? 'arrow-up' : percentileChange < 0 ? 'arrow-down' : 'remove'}
                            size={18}
                            color={changeColor}
                          />
                          <Text style={[styles.kVal, styles.kValInline, { color: changeColor }]}>
                            {Math.abs(percentileChange).toFixed(0)}
                          </Text>
                        </View>
                        <Text style={[styles.kSub, { color: valueChange > 0 ? STEEL.good : valueChange < 0 ? STEEL.bad : STEEL.mute }]}>
                          {valueChange > 0 ? '+' : ''}{valueChange.toFixed(1)}% value
                        </Text>
                      </View>
                    )}
                  </View>
                </View>

                {/* Test History Chart */}
                <View style={styles.section}>
                  <View style={styles.eyebrowRow}>
                    <Text style={styles.eyebrow}>TEST HISTORY</Text>
                    <Text style={styles.eyebrowNote} numberOfLines={1}>{latestTest?.display_name || ''}</Text>
                  </View>
                  <TestHistoryChart data={selectedMetricData} />
                </View>
              </>
            )}

            {/* Educational Section */}
            <View style={styles.section}>
              <Text style={styles.eyebrow}>ABOUT THIS TEST</Text>

              {/* What Is It */}
              {!!testInfo.description && (
                <>
                  <Text style={styles.eduHeading}>WHAT IS IT?</Text>
                  <Text style={styles.eduText}>{testInfo.description}</Text>
                </>
              )}

              {/* What It Measures */}
              {!!testInfo.whatItMeasures && (
                <>
                  <Text style={styles.eduHeading}>WHAT IT MEASURES</Text>
                  <Text style={styles.eduText}>{testInfo.whatItMeasures}</Text>
                </>
              )}

              {/* Why It Matters */}
              {!!testInfo.whyItMatters && (
                <>
                  <Text style={styles.eduHeading}>WHY IT MATTERS</Text>
                  <Text style={styles.eduText}>{testInfo.whyItMatters}</Text>
                </>
              )}
            </View>

            {/* Percentile Context */}
            <View style={[styles.section, styles.lastSection]}>
              <View style={styles.eyebrowRow}>
                <Text style={styles.eyebrow}>UNDERSTANDING YOUR PERCENTILE</Text>
              </View>

              <View style={[styles.zoneRow, styles.zoneRowFirst]}>
                <View style={[styles.zonePill, { borderColor: 'rgba(74,222,128,0.45)' }]}>
                  <Text style={[styles.zonePillText, { color: '#4ADE80' }]}>75+ ELITE</Text>
                </View>
                <Text style={styles.zoneDescription}>Top 25% of {playLevel || 'peer'} athletes</Text>
              </View>

              <View style={styles.zoneRow}>
                <View style={[styles.zonePill, { borderColor: 'rgba(155,221,255,0.45)' }]}>
                  <Text style={[styles.zonePillText, { color: '#9BDDFF' }]}>50+ OPTIMIZE</Text>
                </View>
                <Text style={styles.zoneDescription}>Above average - continue training to reach elite</Text>
              </View>

              <View style={styles.zoneRow}>
                <View style={[styles.zonePill, { borderColor: '#FCD34D' }]}>
                  <Text style={[styles.zonePillText, { color: '#FCD34D' }]}>25+ SHARPEN</Text>
                </View>
                <Text style={styles.zoneDescription}>Below average - focus area for improvement</Text>
              </View>

              <View style={styles.zoneRow}>
                <View style={[styles.zonePill, { borderColor: '#EF4444' }]}>
                  <Text style={[styles.zonePillText, { color: '#EF4444' }]}>&lt;25 BUILD</Text>
                </View>
                <Text style={styles.zoneDescription}>Priority area - requires dedicated training</Text>
              </View>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// Test History Chart Component using SVG
function TestHistoryChart({ data }: { data: TestMetric[] }) {
  if (data.length === 0) return null;

  const chartWidth = SCREEN_WIDTH - 32;
  const chartHeight = 240;
  const padding = { top: 14, right: 4, bottom: 26, left: 40 };
  const innerWidth = chartWidth - padding.left - padding.right;
  const innerHeight = chartHeight - padding.top - padding.bottom;

  // Calculate min/max values
  const values = data.map(d => d.value);
  let maxValue = Math.max(...values);
  let minValue = Math.min(...values, 0);

  // Add padding
  const valueRange = maxValue - minValue;
  const paddingVal = valueRange * 0.1;
  maxValue = maxValue + paddingVal;
  minValue = Math.max(0, minValue - paddingVal);
  const finalRange = maxValue - minValue;

  // Calculate bar dimensions
  const barCount = data.length;
  const totalBarWidth = innerWidth / barCount;
  const barWidth = Math.min(totalBarWidth * 0.6, 30);

  // Helper functions
  const getY = (value: number) => {
    const normalized = (value - minValue) / (finalRange || 1);
    return padding.top + innerHeight - normalized * innerHeight;
  };

  const getX = (index: number) => {
    return padding.left + index * totalBarWidth + totalBarWidth / 2;
  };

  // Generate grid lines
  const gridLines = 5;
  const gridLinesData = Array.from({ length: gridLines + 1 }, (_, i) => {
    const y = padding.top + (innerHeight / gridLines) * i;
    const value = maxValue - (finalRange / gridLines) * i;
    return { y, value };
  });

  return (
    <View style={styles.chartContainer}>
      <Svg width={chartWidth} height={chartHeight}>
        {/* Grid lines */}
        {gridLinesData.map((line, i) => (
          <React.Fragment key={`grid-${i}`}>
            <Line
              x1={padding.left}
              y1={line.y}
              x2={chartWidth - padding.right}
              y2={line.y}
              stroke="rgba(255,255,255,0.05)"
              strokeWidth={1}
            />
            <SvgText
              x={padding.left - 6}
              y={line.y + 3}
              fill={STEEL.mute}
              fontSize={9.5}
              fontWeight="600"
              textAnchor="end"
            >
              {line.value.toFixed(0)}
            </SvgText>
          </React.Fragment>
        ))}

        {/* Bars: neutral fill + solid zone-colour cap */}
        {data.map((point, index) => {
          const x = getX(index);
          const y = getY(point.value);
          const barHeight = Math.max(1, padding.top + innerHeight - y);
          const color = getZoneColor(point.percentile);

          return (
            <React.Fragment key={`bar-${index}`}>
              <Rect
                x={x - barWidth / 2}
                y={y}
                width={barWidth}
                height={barHeight}
                fill="rgba(255,255,255,0.06)"
                rx={4}
              />
              <Rect
                x={x - barWidth / 2}
                y={y}
                width={barWidth}
                height={Math.min(3, barHeight)}
                fill={color}
                rx={1.5}
              />
            </React.Fragment>
          );
        })}

        {/* Connecting line */}
        {data.length > 1 && (
          <Line
            x1={getX(0)}
            y1={getY(data[0].value)}
            x2={getX(data.length - 1)}
            y2={getY(data[data.length - 1].value)}
            stroke="rgba(229,231,235,0.3)"
            strokeWidth={1}
            strokeDasharray="4,4"
          />
        )}

        {/* Data points */}
        {data.map((point, index) => {
          const x = getX(index);
          const y = getY(point.value);
          const color = getZoneColor(point.percentile);

          return (
            <Circle
              key={`point-${index}`}
              cx={x}
              cy={y}
              r={4}
              fill={color}
              stroke="#000"
              strokeWidth={1.5}
            />
          );
        })}

        {/* X-axis labels (dates) */}
        {data.map((point, index) => {
          const x = getX(index);
          const date = new Date(point.test_date);
          const dateStr = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

          return (
            <SvgText
              key={`label-${index}`}
              x={x}
              y={chartHeight - 8}
              fill={STEEL.mute}
              fontSize={9.5}
              fontWeight="600"
              textAnchor="middle"
            >
              {dateStr}
            </SvgText>
          );
        })}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: STEEL.bg },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { color: STEEL.sub, marginTop: 12, fontSize: 14 },
  content: { flex: 1, paddingHorizontal: 16 },

  // Empty states — neutral hairline boxes
  noDataContainer: { alignItems: 'center', padding: 36, marginTop: 14, borderRadius: 12, borderWidth: 1, borderColor: STEEL.hair },
  noDataTitle: { fontSize: 16, fontWeight: '800', color: '#fff', marginTop: 14 },
  noDataText: { fontSize: 13, color: STEEL.mute, textAlign: 'center', marginTop: 6 },
  noRangeData: { padding: 28, marginTop: 16, alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: STEEL.hair },
  noRangeDataText: { fontSize: 13, color: STEEL.mute },

  // Metric picker (Performance-style)
  metricDropdown: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: STEEL.card, borderRadius: 12, height: 46, paddingHorizontal: 12, borderWidth: 1, borderColor: STEEL.rule, marginTop: 14 },
  metricDropdownLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 8 },
  starBadge: { width: 20, height: 20, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(155,221,255,0.45)', justifyContent: 'center', alignItems: 'center' },
  metricDropdownTextContainer: { flex: 1 },
  metricDropdownLabel: { fontSize: 10, color: STEEL.mute, fontWeight: '800', letterSpacing: 1.2 },
  metricDropdownValue: { fontSize: 14, color: '#fff', fontWeight: '700', marginTop: 1 },
  metricDropdownRight: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 8 },
  sampleSizeBadge: { borderWidth: 1, borderColor: STEEL.hair, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
  sampleSizeBadgeText: { fontSize: 11.5, color: STEEL.sub, fontWeight: '800', fontVariant: ['tabular-nums'] },
  sampleSizeBadgeTextWeak: { color: '#FCD34D' },
  metricCountBadge: { backgroundColor: '#1b2430', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  metricCountText: { fontSize: 11.5, color: '#fff', fontWeight: '800', fontVariant: ['tabular-nums'] },

  // Bottom-sheet metric list
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'flex-end' },
  modalDismissArea: { flex: 1 },
  modalContent: { backgroundColor: STEEL.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTopWidth: 1, borderColor: STEEL.rule, maxHeight: '70%', minHeight: '50%', paddingBottom: 40 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderBottomColor: STEEL.rule },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#fff', letterSpacing: -0.3 },
  modalSubtitle: { fontSize: 12, color: STEEL.mute, flex: 1, marginLeft: 8 },
  modalClose: { padding: 4 },
  searchInputContainer: { flexDirection: 'row', alignItems: 'center', backgroundColor: STEEL.bg, margin: 16, marginTop: 12, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, gap: 10, borderWidth: 1, borderColor: STEEL.rule },
  searchInput: { flex: 1, fontSize: 15, color: '#fff' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  sectionHeaderRule: { borderTopWidth: 1, borderTopColor: STEEL.hair },
  sectionHeaderText: { fontSize: 10, color: STEEL.force, fontWeight: '800', letterSpacing: 1.3 },
  sectionHeaderTextOther: { fontSize: 10, color: STEEL.mute, fontWeight: '800', letterSpacing: 1.3 },
  metricsList: { flex: 1 },
  metricListItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: STEEL.rule },
  metricListItemSelected: { backgroundColor: '#1b2430' },
  metricListItemContent: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  listStarBadge: { marginRight: 10 },
  metricListItemTextContainer: { flex: 1 },
  metricListItemText: { fontSize: 14, color: STEEL.day },
  metricListItemTextSelected: { color: '#fff', fontWeight: '700' },
  sampleSizeText: { fontSize: 11, color: STEEL.mute, marginTop: 2 },
  sampleSizeTextWeak: { color: '#FCD34D' },
  noResultsContainer: { padding: 40, alignItems: 'center', gap: 8 },
  noResultsText: { fontSize: 14, color: STEEL.mute },

  // Range chips (steel)
  timeRangeContainer: { flexDirection: 'row', gap: 8, marginTop: 12 },
  timeButton: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: STEEL.card, borderWidth: 1, borderColor: STEEL.rule },
  timeButtonSelected: { backgroundColor: '#1b2430', borderColor: '#2a3442' },
  timeButtonText: { fontSize: 12.5, fontWeight: '700', color: STEEL.sub },
  timeButtonTextSelected: { color: '#fff' },

  // KPI row (no cards)
  kpiSection: { paddingTop: 16, paddingBottom: 18 },
  kpiRow: { flexDirection: 'row', gap: 12 },
  kpi: { flex: 1 },
  kLabel: { color: STEEL.mute, fontSize: 10, fontWeight: '800', letterSpacing: 1.3 },
  kVal: { color: '#fff', fontSize: 24, lineHeight: 27, fontWeight: '800', letterSpacing: -0.5, fontVariant: ['tabular-nums'], marginTop: 4 },
  kValInline: { marginTop: 0 },
  kSub: { color: STEEL.mute, fontSize: 10.5, fontWeight: '600', marginTop: 3 },
  changeRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 4 },

  // Hairline sections
  section: { paddingVertical: 18, borderTopWidth: 1, borderTopColor: STEEL.hair },
  lastSection: { paddingBottom: 40 },
  eyebrowRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14, gap: 12 },
  eyebrow: { color: '#e5e7eb', fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  eyebrowNote: { color: STEEL.mute, fontSize: 11, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  chartContainer: { alignItems: 'center' },

  // About this test
  eduHeading: { color: STEEL.mute, fontSize: 10, fontWeight: '800', letterSpacing: 1.3, marginTop: 14, marginBottom: 4 },
  eduText: { color: STEEL.sub, fontSize: 13, lineHeight: 19 },

  // Percentile guide
  zoneRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderTopWidth: 1, borderTopColor: STEEL.rule },
  zoneRowFirst: { borderTopWidth: 0, paddingTop: 0 },
  zonePill: { width: 104, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, alignItems: 'center' },
  zonePillText: { fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  zoneDescription: { flex: 1, color: STEEL.sub, fontSize: 12 },
});
