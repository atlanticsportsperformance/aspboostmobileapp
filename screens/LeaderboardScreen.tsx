import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  Dimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { STEEL, ScreenHeader, Segmented } from '../components/hitting/steel';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

interface LeaderboardEntry {
  rank: number;
  athlete_id: string;
  athlete_name: string;
  play_level: string;
  value: number;
  unit: string;
  date: string;
  percentile?: number;
}

interface LeaderboardData {
  technology: string;
  play_level: string;
  time_period: string;
  metric: string;
  leaderboard: LeaderboardEntry[];
}

interface Technology {
  id: string;
  name: string;
  hasDualColumns?: boolean;
  swingMetrics?: { value: string; label: string }[];
  battedBallMetrics?: { value: string; label: string }[];
  metrics?: { value: string; label: string }[];
}

const TECHNOLOGIES: Technology[] = [
  {
    id: 'hitting',
    name: 'Hitting',
    hasDualColumns: true,
    swingMetrics: [
      { value: 'bat_speed', label: 'Bat Speed' },
      { value: 'power', label: 'Power' },
      { value: 'on_plane_efficiency', label: 'On-Plane %' },
      { value: 'peak_hand_speed', label: 'Peak Hand Speed' },
      { value: 'attack_angle', label: 'Attack Angle' },
    ],
    battedBallMetrics: [
      { value: 'exit_velocity', label: 'Exit Velocity' },
      { value: 'distance', label: 'Distance' },
      { value: 'launch_angle', label: 'Launch Angle' },
      { value: 'hang_time', label: 'Hang Time' },
    ],
  },
  {
    id: 'pitching',
    name: 'Pitching',
    metrics: [
      { value: 'rel_speed', label: 'Velocity' },
      { value: 'stuff_plus', label: 'Stuff+' },
    ],
  },
  {
    id: 'force',
    name: 'Force',
    metrics: [
      { value: 'cmj_jump_height_trial_value', label: 'CMJ Jump Height' },
      { value: 'cmj_peak_takeoff_power_trial_value', label: 'CMJ Peak Power' },
      { value: 'sj_jump_height_trial_value', label: 'SJ Jump Height' },
      { value: 'sj_peak_takeoff_power_trial_value', label: 'SJ Peak Power' },
      { value: 'imtp_net_peak_vertical_force_trial_value', label: 'IMTP Net Peak Force' },
      { value: 'imtp_relative_strength_trial_value', label: 'IMTP Relative Strength' },
      { value: 'hj_hop_mean_rsi_trial_value', label: 'HJ Mean RSI' },
      { value: 'ppu_peak_takeoff_force_trial_value', label: 'PPU Takeoff Peak Force' },
    ],
  },
  {
    id: 'armcare',
    name: 'Arm Care',
    metrics: [
      { value: 'arm_score', label: 'Arm Score' },
      { value: 'total_strength', label: 'Total Strength' },
      { value: 'velo', label: 'Velocity' },
      { value: 'shoulder_balance', label: 'Shoulder Balance' },
      { value: 'trunk_balance', label: 'Trunk Balance' },
    ],
  },
];

const PLAY_LEVELS = [
  { value: '', label: 'All Levels' },
  { value: 'Youth', label: 'Youth' },
  { value: 'High School', label: 'High School' },
  { value: 'College', label: 'College' },
  { value: 'Pro', label: 'Pro' },
];

const TIME_PERIODS = [
  { value: 'all', label: 'All Time' },
  { value: 'year', label: 'This Year' },
  { value: 'month', label: 'This Month' },
  { value: 'week', label: 'This Week' },
  { value: 'day', label: 'Today' },
];

function FilterChips<T extends { value: string; label: string }>({
  label,
  items,
  selected,
  onSelect,
  first,
}: {
  label: string;
  items: T[];
  selected: string;
  onSelect: (v: string) => void;
  first?: boolean;
}) {
  return (
    <View>
      <Text style={[styles.kLabel, first && styles.kLabelFirst]}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {items.map((item) => {
          const on = selected === item.value;
          return (
            <TouchableOpacity
              key={item.value}
              style={[styles.chip, on && styles.chipOn]}
              onPress={() => onSelect(item.value)}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

export default function LeaderboardScreen({ navigation }: any) {
  const tabPad = useTabBarPadding();
  const [selectedTech, setSelectedTech] = useState('hitting');
  const [playLevel, setPlayLevel] = useState('');
  const [timePeriod, setTimePeriod] = useState('all');
  const [selectedSwingMetric, setSelectedSwingMetric] = useState('bat_speed');
  const [selectedBattedBallMetric, setSelectedBattedBallMetric] = useState('exit_velocity');
  const [selectedMetric, setSelectedMetric] = useState('rel_speed');
  const [swingData, setSwingData] = useState<LeaderboardData | null>(null);
  const [battedBallData, setBattedBallData] = useState<LeaderboardData | null>(null);
  const [data, setData] = useState<LeaderboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [athleteId, setAthleteId] = useState<string | null>(null);

  const currentTech = TECHNOLOGIES.find((t) => t.id === selectedTech)!;
  const currentLevel = PLAY_LEVELS.find((l) => l.value === playLevel) || PLAY_LEVELS[0];

  // Fetch user's org_id on mount
  useEffect(() => {
    async function loadUserData() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        // Get athlete data
        const { data: athlete } = await supabase
          .from('athletes')
          .select('id, org_id')
          .eq('user_id', user.id)
          .single();

        if (athlete) {
          setAthleteId(athlete.id);
          setOrgId(athlete.org_id);
        }
      }
    }
    loadUserData();
  }, []);

  // Reset metric when switching technologies
  useEffect(() => {
    if (!currentTech.hasDualColumns && currentTech.metrics && currentTech.metrics.length > 0) {
      setSelectedMetric(currentTech.metrics[0].value);
    }
  }, [selectedTech]);

  // Fetch leaderboard data
  useEffect(() => {
    if (currentTech.hasDualColumns || (currentTech.metrics && currentTech.metrics.some((m) => m.value === selectedMetric))) {
      fetchLeaderboard();
    }
  }, [selectedTech, playLevel, timePeriod, selectedSwingMetric, selectedBattedBallMetric, selectedMetric, orgId]);

  async function fetchLeaderboard() {
    setLoading(true);
    try {
      if (currentTech.hasDualColumns) {
        const [swingRes, battedBallRes] = await Promise.all([
          fetchSingleLeaderboard('hitting', selectedSwingMetric),
          fetchSingleLeaderboard('batted-ball', selectedBattedBallMetric),
        ]);
        setSwingData(swingRes);
        setBattedBallData(battedBallRes);
      } else {
        const result = await fetchSingleLeaderboard(selectedTech, selectedMetric);
        setData(result);
      }
    } catch (error) {
      console.error('Error fetching leaderboard:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  async function fetchSingleLeaderboard(technology: string, metric: string): Promise<LeaderboardData> {
    // Build the API query parameters
    const params = new URLSearchParams({
      technology,
      time_period: timePeriod,
      metric,
      limit: '10',
    });

    if (playLevel) {
      params.append('play_level', playLevel);
    }

    if (orgId) {
      params.append('org_id', orgId);
    }

    // For mobile, we need to call the API through a web URL or implement the logic directly
    // Since we can't call the Next.js API directly, we'll implement the Supabase queries directly
    return await fetchLeaderboardFromSupabase(technology, metric, playLevel, timePeriod, orgId);
  }

  async function fetchLeaderboardFromSupabase(
    technology: string,
    metric: string,
    playLevelFilter: string,
    timePeriodFilter: string,
    orgIdFilter: string | null
  ): Promise<LeaderboardData> {
    // Calculate date filter
    let startDate: Date | null = null;
    const now = new Date();

    switch (timePeriodFilter) {
      case 'day':
        startDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        break;
      case 'week':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case 'month':
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case 'year':
        startDate = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
        break;
    }

    let leaderboard: LeaderboardEntry[] = [];

    switch (technology) {
      case 'hitting':
        leaderboard = await getHittingLeaderboard(metric, playLevelFilter, startDate, orgIdFilter);
        break;
      case 'batted-ball':
        leaderboard = await getBattedBallLeaderboard(metric, playLevelFilter, startDate, orgIdFilter);
        break;
      case 'pitching':
        leaderboard = await getPitchingLeaderboard(metric, playLevelFilter, startDate, orgIdFilter);
        break;
      case 'force':
        leaderboard = await getForceLeaderboard(metric, playLevelFilter, startDate, orgIdFilter);
        break;
      case 'armcare':
        leaderboard = await getArmCareLeaderboard(metric, playLevelFilter, startDate, orgIdFilter);
        break;
    }

    return {
      technology,
      play_level: playLevelFilter || 'all',
      time_period: timePeriodFilter,
      metric,
      leaderboard,
    };
  }

  async function getHittingLeaderboard(
    metric: string,
    playLevelFilter: string,
    startDate: Date | null,
    orgIdFilter: string | null
  ): Promise<LeaderboardEntry[]> {
    // Fetch all swings with athlete data in a single query
    let query = supabase
      .from('blast_swings')
      .select(`
        ${metric},
        recorded_date,
        athlete_id,
        athletes!inner (
          id,
          first_name,
          last_name,
          play_level,
          org_id
        )
      `)
      .not(metric, 'is', null)
      .in('swing_details', ['front toss overhand', 'front toss underhand', 'live pitch', 'pitching machine', 'in game'])
      .order(metric, { ascending: false })
      .limit(1000);

    if (playLevelFilter) {
      query = query.eq('athletes.play_level', playLevelFilter);
    }
    if (orgIdFilter) {
      query = query.eq('athletes.org_id', orgIdFilter);
    }
    if (startDate) {
      query = query.gte('recorded_date', startDate.toISOString().split('T')[0]);
    }

    const { data } = await query;
    if (!data || data.length === 0) return [];

    // Get best value per athlete using a Map
    const athleteMap = new Map<string, any>();
    data.forEach((swing: any) => {
      const athleteId = swing.athlete_id;
      const existing = athleteMap.get(athleteId);
      if (!existing || swing[metric] > existing[metric]) {
        athleteMap.set(athleteId, swing);
      }
    });

    // Sort and return top 10
    const sorted = Array.from(athleteMap.values())
      .sort((a, b) => b[metric] - a[metric])
      .slice(0, 10);

    return sorted.map((entry, index) => ({
      rank: index + 1,
      athlete_id: entry.athlete_id,
      athlete_name: `${entry.athletes.first_name} ${entry.athletes.last_name}`,
      play_level: entry.athletes.play_level || '',
      value: entry[metric],
      unit: getMetricUnit(metric),
      date: entry.recorded_date,
    }));
  }

  async function getBattedBallLeaderboard(
    metric: string,
    playLevelFilter: string,
    startDate: Date | null,
    orgIdFilter: string | null
  ): Promise<LeaderboardEntry[]> {
    // Single query with joins through hittrax_sessions to get athlete info
    let query = supabase
      .from('hittrax_swings')
      .select(`
        ${metric},
        created_at,
        session_id,
        hittrax_sessions!inner (
          athlete_id,
          athletes!inner (
            id,
            first_name,
            last_name,
            play_level,
            org_id
          )
        )
      `)
      .not(metric, 'is', null)
      .order(metric, { ascending: false })
      .limit(1000);

    if (playLevelFilter) {
      query = query.eq('hittrax_sessions.athletes.play_level', playLevelFilter);
    }
    if (orgIdFilter) {
      query = query.eq('hittrax_sessions.athletes.org_id', orgIdFilter);
    }
    if (startDate) {
      query = query.gte('created_at', startDate.toISOString());
    }

    const { data } = await query;
    if (!data || data.length === 0) return [];

    // Get best value per athlete
    const athleteMap = new Map<string, any>();
    data.forEach((swing: any) => {
      const athleteId = swing.hittrax_sessions?.athlete_id;
      if (!athleteId) return;
      const existing = athleteMap.get(athleteId);
      if (!existing || swing[metric] > existing[metric]) {
        athleteMap.set(athleteId, swing);
      }
    });

    const sorted = Array.from(athleteMap.values())
      .sort((a, b) => b[metric] - a[metric])
      .slice(0, 10);

    return sorted.map((entry, index) => ({
      rank: index + 1,
      athlete_id: entry.hittrax_sessions.athlete_id,
      athlete_name: `${entry.hittrax_sessions.athletes.first_name} ${entry.hittrax_sessions.athletes.last_name}`,
      play_level: entry.hittrax_sessions.athletes.play_level || '',
      value: entry[metric],
      unit: getMetricUnit(metric),
      date: entry.created_at,
    }));
  }

  async function getPitchingLeaderboard(
    metric: string,
    playLevelFilter: string,
    startDate: Date | null,
    orgIdFilter: string | null
  ): Promise<LeaderboardEntry[]> {
    // Single query with athlete join
    let query = supabase
      .from('trackman_pitch_data')
      .select(`
        ${metric},
        created_at,
        athlete_id,
        athletes!inner (
          id,
          first_name,
          last_name,
          play_level,
          org_id
        )
      `)
      .not(metric, 'is', null)
      .order(metric, { ascending: false })
      .limit(500);

    if (playLevelFilter) {
      query = query.eq('athletes.play_level', playLevelFilter);
    }
    if (orgIdFilter) {
      query = query.eq('athletes.org_id', orgIdFilter);
    }
    if (startDate) {
      query = query.gte('created_at', startDate.toISOString());
    }

    const { data } = await query;
    if (!data || data.length === 0) return [];

    // Get best value per athlete
    const athleteMap = new Map<string, any>();
    data.forEach((pitch: any) => {
      const athleteId = pitch.athlete_id;
      const existing = athleteMap.get(athleteId);
      if (!existing || pitch[metric] > existing[metric]) {
        athleteMap.set(athleteId, pitch);
      }
    });

    const sorted = Array.from(athleteMap.values())
      .sort((a, b) => b[metric] - a[metric])
      .slice(0, 10);

    return sorted.map((entry, index) => ({
      rank: index + 1,
      athlete_id: entry.athlete_id,
      athlete_name: `${entry.athletes.first_name} ${entry.athletes.last_name}`,
      play_level: entry.athletes.play_level || '',
      value: entry[metric],
      unit: getMetricUnit(metric),
      date: entry.created_at,
    }));
  }

  async function getForceLeaderboard(
    metricKey: string,
    playLevelFilter: string,
    startDate: Date | null,
    orgIdFilter: string | null
  ): Promise<LeaderboardEntry[]> {
    const testType = metricKey.split('_')[0]; // e.g., cmj, sj, imtp
    const tableName = `${testType}_tests`;
    const metricName = metricKey.substring(testType.length + 1); // Remove prefix

    // Single query with athlete join
    let query = supabase
      .from(tableName)
      .select(`
        ${metricName},
        recorded_utc,
        athlete_id,
        athletes!inner (
          id,
          first_name,
          last_name,
          play_level,
          org_id
        )
      `)
      .not(metricName, 'is', null)
      .order(metricName, { ascending: false })
      .limit(500);

    if (playLevelFilter) {
      query = query.eq('athletes.play_level', playLevelFilter);
    }
    if (orgIdFilter) {
      query = query.eq('athletes.org_id', orgIdFilter);
    }
    if (startDate) {
      query = query.gte('recorded_utc', startDate.toISOString());
    }

    const { data } = await query;
    if (!data || data.length === 0) return [];

    // Get best value per athlete
    const athleteMap = new Map<string, any>();
    data.forEach((test: any) => {
      const athleteId = test.athlete_id;
      const existing = athleteMap.get(athleteId);
      if (!existing || test[metricName] > existing[metricName]) {
        athleteMap.set(athleteId, test);
      }
    });

    const sorted = Array.from(athleteMap.values())
      .sort((a, b) => b[metricName] - a[metricName])
      .slice(0, 10);

    return sorted.map((entry, index) => ({
      rank: index + 1,
      athlete_id: entry.athlete_id,
      athlete_name: `${entry.athletes.first_name} ${entry.athletes.last_name}`,
      play_level: entry.athletes.play_level || '',
      value: entry[metricName],
      unit: getMetricUnit(metricKey),
      date: entry.recorded_utc,
    }));
  }

  async function getArmCareLeaderboard(
    metric: string,
    playLevelFilter: string,
    startDate: Date | null,
    orgIdFilter: string | null
  ): Promise<LeaderboardEntry[]> {
    // Single query with athlete join - already optimized
    let query = supabase.from('armcare_sessions').select(`
        ${metric},
        exam_date,
        athlete_id,
        athletes!inner (
          first_name,
          last_name,
          play_level,
          org_id
        )
      `)
      .not(metric, 'is', null)
      .order(metric, { ascending: false })
      .limit(500);

    if (playLevelFilter) {
      query = query.eq('athletes.play_level', playLevelFilter);
    }

    if (orgIdFilter) {
      query = query.eq('athletes.org_id', orgIdFilter);
    }

    if (startDate) {
      query = query.gte('exam_date', startDate.toISOString());
    }

    const { data } = await query;
    if (!data || data.length === 0) return [];

    // Get best value per athlete
    const athleteMap = new Map<string, any>();
    data.forEach((session: any) => {
      const existing = athleteMap.get(session.athlete_id);
      if (!existing || session[metric] > existing[metric]) {
        athleteMap.set(session.athlete_id, session);
      }
    });

    const sorted = Array.from(athleteMap.values())
      .sort((a, b) => b[metric] - a[metric])
      .slice(0, 10);

    return sorted.map((entry, index) => ({
      rank: index + 1,
      athlete_id: entry.athlete_id,
      athlete_name: `${entry.athletes.first_name} ${entry.athletes.last_name}`,
      play_level: entry.athletes.play_level || '',
      value: entry[metric],
      unit: getMetricUnit(metric),
      date: entry.exam_date,
    }));
  }

  function getMetricUnit(metric: string): string {
    const units: Record<string, string> = {
      bat_speed: 'mph',
      power: 'kW',
      on_plane_efficiency: '%',
      attack_angle: '\u00B0',
      vertical_bat_angle: '\u00B0',
      peak_hand_speed: 'mph',
      time_to_contact: 'ms',
      exit_velocity: 'mph',
      launch_angle: '\u00B0',
      distance: 'ft',
      hang_time: 's',
      rel_speed: 'mph',
      stuff_plus: '',
      spin_rate: 'rpm',
      cmj_jump_height_trial_value: 'cm',
      cmj_peak_takeoff_power_trial_value: 'W',
      sj_jump_height_trial_value: 'cm',
      sj_peak_takeoff_power_trial_value: 'W',
      imtp_net_peak_vertical_force_trial_value: 'N',
      imtp_relative_strength_trial_value: 'N/kg',
      hj_hop_mean_rsi_trial_value: 'RSI',
      ppu_peak_takeoff_force_trial_value: 'N',
      arm_score: '',
      total_strength: 'lbs',
      velo: 'mph',
      shoulder_balance: '',
      trunk_balance: '',
    };
    return units[metric] || '';
  }

  function getRankDisplay(rank: number) {
    if (rank === 1) {
      return <Ionicons name="trophy" size={20} color="#FFB800" />;
    }
    if (rank === 2) {
      return <Ionicons name="medal" size={20} color="#D1D5DB" />;
    }
    if (rank === 3) {
      return <Ionicons name="medal" size={20} color="#FB923C" />;
    }
    return <Text style={styles.rankNumberText}>{rank}</Text>;
  }

  function getPlayLevelTag(level: string) {
    if (!level) return null;
    const levelConfig = PLAY_LEVELS.find((l) => l.value === level);
    if (!levelConfig) return null;

    return (
      <View style={styles.levelTag}>
        <Text style={styles.levelTagText}>{level.toUpperCase()}</Text>
      </View>
    );
  }

  function CompactCard({ entry, first }: { entry: LeaderboardEntry; first: boolean }) {
    return (
      <View style={[styles.row, first && styles.rowFirst]}>
        {/* Rank */}
        <View style={styles.rowRank}>{getRankDisplay(entry.rank)}</View>

        {/* Info */}
        <View style={styles.rowInfo}>
          <Text style={styles.rowName} numberOfLines={1}>
            {entry.athlete_name}
          </Text>
          <View style={styles.rowMeta}>
            {getPlayLevelTag(entry.play_level)}
            <Text style={styles.rowDate}>
              {new Date(entry.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </Text>
          </View>
        </View>

        {/* Value */}
        <View style={styles.rowValue}>
          <Text style={styles.rowValueText}>{entry.value.toFixed(1)}</Text>
          <Text style={styles.rowUnit}>{entry.unit}</Text>
        </View>
      </View>
    );
  }

  function EmptyState({ message }: { message: string }) {
    return (
      <View style={styles.emptyState}>
        <View style={styles.emptyStateIcon}>
          <Ionicons name="trophy-outline" size={28} color={STEEL.mute} />
        </View>
        <Text style={styles.emptyStateText}>{message}</Text>
      </View>
    );
  }

  function BoardSection({
    title,
    note,
    first,
    entries,
    keyPrefix,
    emptyMessage,
  }: {
    title: string;
    note: string;
    first: boolean;
    entries: LeaderboardEntry[] | undefined;
    keyPrefix?: string;
    emptyMessage: string;
  }) {
    return (
      <View style={[styles.section, !first && styles.sectionRuled]}>
        <View style={styles.eyebrowRow}>
          <Text style={styles.eyebrow}>{title}</Text>
          {note ? <Text style={styles.eyebrowNote}>{note}</Text> : null}
        </View>
        {entries && entries.length > 0 ? (
          entries.map((entry, index) => (
            <CompactCard
              key={keyPrefix ? `${keyPrefix}-${entry.athlete_id}-${index}` : entry.athlete_id}
              entry={entry}
              first={index === 0}
            />
          ))
        ) : (
          <EmptyState message={emptyMessage} />
        )}
      </View>
    );
  }

  const onRefresh = () => {
    setRefreshing(true);
    fetchLeaderboard();
  };

  const swingMetricLabel = currentTech.swingMetrics?.find((m) => m.value === selectedSwingMetric)?.label ?? '';
  const battedBallMetricLabel =
    currentTech.battedBallMetrics?.find((m) => m.value === selectedBattedBallMetric)?.label ?? '';
  const singleMetricLabel = currentTech.metrics?.find((m) => m.value === selectedMetric)?.label ?? '';
  const topNote = (label: string) => (label ? `${label} · top 10` : '');

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <View style={styles.headerTitle}>
            <ScreenHeader title="Leaderboard" onBack={() => navigation.goBack()} />
          </View>
          <TouchableOpacity
            onPress={() => setShowFilters(!showFilters)}
            style={[styles.filterButton, showFilters && styles.filterButtonOn]}
          >
            <Ionicons name="options" size={18} color={showFilters ? '#FFFFFF' : STEEL.sub} />
          </TouchableOpacity>
        </View>

        <View style={styles.headerBody}>
          {/* Tech switcher */}
          <View style={styles.segWrap}>
            <Segmented
              options={TECHNOLOGIES.map((tech) => ({ key: tech.id, label: tech.name }))}
              value={selectedTech}
              onChange={setSelectedTech}
            />
          </View>

          {/* Filters */}
          {showFilters && (
            <View style={styles.filtersContainer}>
              {currentTech.hasDualColumns ? (
                <FilterChips
                  first
                  label="METRIC"
                  items={currentTech.swingMetrics ?? []}
                  selected={selectedSwingMetric}
                  onSelect={setSelectedSwingMetric}
                />
              ) : (
                <FilterChips
                  first
                  label="METRIC"
                  items={currentTech.metrics ?? []}
                  selected={selectedMetric}
                  onSelect={setSelectedMetric}
                />
              )}
              <FilterChips label="LEVEL" items={PLAY_LEVELS} selected={playLevel} onSelect={setPlayLevel} />
              <FilterChips label="PERIOD" items={TIME_PERIODS} selected={timePeriod} onSelect={setTimePeriod} />
            </View>
          )}
        </View>
      </View>

      {/* Content */}
      <ScrollView
        style={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#9BDDFF" colors={["#9BDDFF"]} progressBackgroundColor="#1A1A1A" />}
        contentContainerStyle={[styles.contentContainer, tabPad]}
      >
        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={STEEL.force} />
            <Text style={styles.loadingText}>Loading...</Text>
          </View>
        ) : currentTech.hasDualColumns ? (
          <>
            <BoardSection
              first
              title="SWING METRICS"
              note={topNote(swingMetricLabel)}
              entries={swingData?.leaderboard}
              keyPrefix="swing"
              emptyMessage="No swing data"
            />
            <BoardSection
              first={false}
              title="BATTED BALL"
              note={topNote(battedBallMetricLabel)}
              entries={battedBallData?.leaderboard}
              keyPrefix="batted"
              emptyMessage="No batted ball data"
            />
          </>
        ) : (
          <BoardSection
            first
            title={(singleMetricLabel || currentTech.name).toUpperCase()}
            note={topNote(singleMetricLabel)}
            entries={data?.leaderboard}
            emptyMessage="No rankings available"
          />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: STEEL.bg,
  },
  header: {
    paddingTop: 42,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  headerTitle: {
    flex: 1,
    minWidth: 0,
  },
  filterButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
    marginBottom: 10,
  },
  filterButtonOn: {
    backgroundColor: '#1b2430',
    borderColor: '#2a3442',
  },
  headerBody: {
    paddingHorizontal: 16,
  },
  segWrap: {
    marginTop: 14,
    marginBottom: 4,
  },
  filtersContainer: {
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
    marginTop: 12,
    paddingTop: 12,
  },
  kLabel: {
    color: STEEL.mute,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginTop: 10,
    marginBottom: 8,
  },
  kLabelFirst: {
    marginTop: 0,
  },
  chips: {
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
  },
  chipOn: {
    backgroundColor: '#1b2430',
    borderColor: '#2a3442',
  },
  chipText: {
    color: STEEL.sub,
    fontSize: 12.5,
    fontWeight: '700',
  },
  chipTextOn: {
    color: '#FFFFFF',
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 100,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 80,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: STEEL.mute,
  },
  section: {
    paddingVertical: 18,
  },
  sectionRuled: {
    borderTopWidth: 1,
    borderTopColor: STEEL.hair,
  },
  eyebrowRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 14,
  },
  eyebrow: {
    color: '#e5e7eb',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
  },
  eyebrowNote: {
    color: STEEL.mute,
    fontSize: 11,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  rowFirst: {
    borderTopWidth: 0,
  },
  rowRank: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankNumberText: {
    color: STEEL.sub,
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  rowInfo: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  rowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 3,
  },
  levelTag: {
    borderWidth: 1,
    borderColor: STEEL.hair,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  levelTagText: {
    color: STEEL.sub,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  rowDate: {
    color: STEEL.mute,
    fontSize: 11.5,
  },
  rowValue: {
    alignItems: 'flex-end',
  },
  rowValueText: {
    color: '#FFFFFF',
    fontSize: 20,
    lineHeight: 22,
    fontWeight: '800',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  rowUnit: {
    color: STEEL.mute,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginTop: 3,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    gap: 14,
  },
  emptyStateIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyStateText: {
    fontSize: 13,
    color: STEEL.mute,
    textAlign: 'center',
  },
});
