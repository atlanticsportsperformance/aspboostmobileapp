import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Alert,
  Dimensions,
  TextInput,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { STEEL, Segmented } from '../components/hitting/steel';
// Reanimated drives the accordion — LayoutAnimation is a no-op on the new architecture.
import Animated, { FadeIn, FadeInDown, LinearTransition } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { initStripe, initPaymentSheet, presentPaymentSheet } from '@stripe/stripe-react-native';
import { stripeInitParams } from '../lib/stripePair';
import { supabase } from '../lib/supabase';
import { useAthlete } from '../contexts/AthleteContext';
import {
  Discipline,
  buildDisciplineRail,
  buildIncludeLines,
  buildTermOptions,
  defaultDiscipline,
  disciplinesForPlan,
  initialsFor,
  isBaseballPlanForSoftballAthlete,
  pickFeaturedPlan,
  planSummaryLine,
  remoteCategoryIds,
} from '../lib/membershipDisciplines';
import { useTabBarPadding } from '../components/AthleteTabBar';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://aspboostapp.vercel.app';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

interface ServiceCategory {
  id: string;
  name: string;
}

interface EventTemplate {
  id: string;
  name: string;
}

interface EntitlementRule {
  id: string;
  scope: 'any' | 'category' | 'template';
  category_id: string | null;
  template_id: string | null;
  package_type_id?: string;
  membership_type_id?: string;
  visits_allocated?: number;
  scheduling_categories?: ServiceCategory | null;
  scheduling_templates?: EventTemplate | null;
}

interface MembershipType {
  id: string;
  name: string;
  description: string | null;
  price_amount: number | null;
  price_currency: string;
  billing_period: string;
  billing_interval_count: number | null;
  is_active: boolean;
  is_purchasable: boolean;
  is_unlimited?: boolean;
  metadata?: any;
  entitlement_rules?: EntitlementRule[];
  pricing_options?: Array<{
    id: string; label: string; price_amount: number; price_currency: string;
    commitment_months: number; billing_period: string; is_default: boolean; is_active: boolean; sort_order: number;
  }>;
  // Merged in client-side from GET /api/athletes/{id}/purchasable — server-side
  // eligibility gating, not part of the raw membership_types row.
  eligible?: boolean;
  ineligible_reason?: string | null;
  ineligible_message?: string | null;
}

interface UsageCounter {
  id: string;
  scope_type: 'category' | 'template';
  scope_id: string;
  scope_name: string | null;
  visits_allocated: number; // -1 = unlimited
  visits_used: number;
  period_start: string;
  period_end: string;
}

interface ServiceGrouping {
  type: string;           // "category" or "template"
  id: string;
  name: string;
  color?: string;
  visits_allocated: string;  // "8" or "unlimited"
  is_unlimited: boolean;
}

interface Membership {
  id: string;
  membership_type_id: string;
  status: string;
  current_period_start: string;
  current_period_end: string;
  cancel_at_period_end?: boolean;
  cancel_at?: string | null;
  pause_at?: string | null;
  resume_at?: string | null;
  membership_type: MembershipType;
  membership_usage_counters?: UsageCounter[];
  usage_counters?: UsageCounter[]; // API returns this format
  service_groupings_override?: ServiceGrouping[]; // Per-membership service overrides
  locked_until?: string | null;
  commitment_months?: number | null;
  cancel_at_term_end?: boolean | null;
}

interface PackageType {
  id: string;
  name: string;
  description: string | null;
  price_amount: number | null; // In cents
  price_currency: string;
  uses: number | null; // null = unlimited (is_unlimited is generated)
  is_unlimited: boolean; // Generated column: true when uses is null
  sessions_included: number | null; // Deprecated, use 'uses' instead
  is_active: boolean;
  is_purchasable: boolean;
  expiry_days?: number;
  metadata?: any;
  entitlement_rules?: EntitlementRule[];
  // Merged in client-side from GET /api/athletes/{id}/purchasable — server-side
  // eligibility gating, not part of the raw package_types row.
  eligible?: boolean;
  ineligible_reason?: string | null;
  ineligible_message?: string | null;
}

interface PackageUsageCounter {
  id: string;
  package_id: string;
  scope_type: 'category' | 'template' | 'any';
  scope_id: string;
  scope_name: string | null;
  uses_allocated: number | null; // null = unlimited
  uses_used: number;
}

interface Package {
  id: string;
  package_type_id: string;
  status: string;
  expiry_date: string;
  uses_granted: number | null; // null = unlimited
  uses_remaining: number | null; // null = unlimited
  is_unlimited: boolean;
  package_type: PackageType;
  usage_counters?: PackageUsageCounter[];
}

type TabType = 'memberships' | 'packages';

// Per-athlete data structure for parent view
interface AthleteData {
  athleteId: string;
  athleteName: string;
  color: string;
  memberships: Membership[];
  packages: Package[];
}

export default function MembershipsPackagesScreen({ navigation, route }: any) {
  // Note: We use direct imports (initStripe, initPaymentSheet, presentPaymentSheet) instead of useStripe()
  // This allows us to call initStripe() with the connected account before each payment
  const { isParent, linkedAthletes, selectedAthleteId } = useAthlete();
  const tabPad = useTabBarPadding();
  const [athleteId, setAthleteId] = useState<string | null>(route?.params?.athleteId || null);
  const [activeTab, setActiveTab] = useState<TabType>('memberships');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Active items (for regular athletes)
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);

  // Per-athlete data (for parent view)
  const [athleteDataList, setAthleteDataList] = useState<AthleteData[]>([]);

  // Available for purchase
  const [availableMembershipTypes, setAvailableMembershipTypes] = useState<MembershipType[]>([]);
  const [availablePackageTypes, setAvailablePackageTypes] = useState<PackageType[]>([]);

  // Parent view only: per-athlete eligibility, keyed by athlete_id. The shared
  // "available" list above is gated as eligible-for-ANY-linked-athlete, but the
  // purchase modal lets the parent pick a SPECIFIC child — so once an athlete is
  // chosen we re-check eligibility against that exact athlete here.
  const [eligibilityByAthleteId, setEligibilityByAthleteId] = useState<
    Record<string, { membership: Map<string, any>; package: Map<string, any> }>
  >({});

  // athletes.sport by athlete id: picks the opening tab and drives the
  // baseball-plan check before checkout.
  const [sportByAthleteId, setSportByAthleteId] = useState<Record<string, string | null>>({});

  // Manage menu state
  const [showManageMenu, setShowManageMenu] = useState<string | null>(null);

  // Plan finder (memberships tab): which discipline pill is selected, which
  // term box is highlighted on each featured plan, and the remote coach.
  const [selectedDiscipline, setSelectedDiscipline] = useState<Discipline | null>(null);
  const [selectedTermByPlan, setSelectedTermByPlan] = useState<Record<string, string | null>>({});
  // Accordion: which plan is expanded per discipline tab (default: the featured plan).
  const [expandedPlanByDiscipline, setExpandedPlanByDiscipline] = useState<Record<string, string>>({});
  const [remoteCoach, setRemoteCoach] = useState<{ name: string; initials: string } | null>(null);

  // Purchase modal state
  const [selectedItem, setSelectedItem] = useState<MembershipType | PackageType | null>(null);
  const [selectedItemType, setSelectedItemType] = useState<'membership' | 'package'>('membership');
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);
  const [purchaseForAthleteId, setPurchaseForAthleteId] = useState<string | null>(null);
  const [paymentInProgress, setPaymentInProgress] = useState(false);

  // Commitment tier picker + consent state
  const [selectedPricingOptionId, setSelectedPricingOptionId] = useState<string | null>(null);
  const [commitmentConsent, setCommitmentConsent] = useState(false);

  // Promo code state. Re-validated server-side at checkout time so a stale
  // client preview can never bypass an expired / limit-hit code.
  const [couponInput, setCouponInput] = useState('');
  const [couponApplying, setCouponApplying] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<{
    coupon_id: string;
    code: string;
    description: string | null;
    discount_amount_cents: number;
    new_amount_cents: number;
    discount_percent: number | null;
    discount_off_cents: number | null;
    duration: 'once' | 'repeating' | 'forever';
    duration_in_months: number | null;
  } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);

  // Membership management modal state
  const [selectedMembership, setSelectedMembership] = useState<Membership | null>(null);
  const [selectedMembershipAthleteId, setSelectedMembershipAthleteId] = useState<string | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [managementLoading, setManagementLoading] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  useEffect(() => {
    loadAthleteAndData();
  }, [isParent, linkedAthletes]);

  // Auto-select athlete for purchase when modal opens (if only one athlete)
  useEffect(() => {
    if (showPurchaseModal && isParent && linkedAthletes.length === 1 && !purchaseForAthleteId) {
      setPurchaseForAthleteId(linkedAthletes[0].athlete_id);
    }
  }, [showPurchaseModal, isParent, linkedAthletes, purchaseForAthleteId]);

  // Clear any applied promo code whenever the modal closes or the user
  // switches to a different item — a code that's valid for the gold tier
  // might not be valid for silver.
  useEffect(() => {
    if (!showPurchaseModal) {
      setCouponInput('');
      setAppliedCoupon(null);
      setCouponError(null);
    }
  }, [showPurchaseModal, selectedItem?.id]);

  // ---- Plan finder derivation -------------------------------------------
  /** Discipline pills, in fixed order, with only the disciplines that have plans. */
  const disciplineRail = useMemo(
    () => buildDisciplineRail(availableMembershipTypes as any[]),
    [availableMembershipTypes]
  );

  /** Membership type ids the athlete (or any linked athlete) already holds. */
  const activeMembershipTypeIds = useMemo(() => {
    const ids = memberships.map((m) => m.membership_type_id);
    for (const ad of athleteDataList) for (const m of ad.memberships) ids.push(m.membership_type_id);
    return ids;
  }, [memberships, athleteDataList]);

  // Default the rail to the discipline of a plan the athlete already holds,
  // otherwise to the first pill that has plans.
  useEffect(() => {
    if (disciplineRail.length === 0) return;
    if (selectedDiscipline && disciplineRail.some((r) => r.discipline === selectedDiscipline)) return;
    const held = availableMembershipTypes.find((t) => activeMembershipTypeIds.includes(t.id));
    const heldDiscipline = held
      ? disciplinesForPlan(held as any).find((d) => disciplineRail.some((r) => r.discipline === d))
      : undefined;
    const shoppingFor =
      selectedAthleteId && selectedAthleteId in sportByAthleteId
        ? [sportByAthleteId[selectedAthleteId]]
        : Object.values(sportByAthleteId);
    setSelectedDiscipline(defaultDiscipline(disciplineRail, heldDiscipline, shoppingFor));
  }, [disciplineRail, activeMembershipTypeIds, availableMembershipTypes, selectedDiscipline, sportByAthleteId, selectedAthleteId]);

  /** The rail entry currently on screen. */
  const activeRailEntry =
    disciplineRail.find((r) => r.discipline === selectedDiscipline) || disciplineRail[0] || null;
  const featuredPlan = activeRailEntry
    ? (pickFeaturedPlan(activeRailEntry.plans) as MembershipType | null)
    : null;
  const otherPlans = activeRailEntry
    ? (activeRailEntry.plans.filter((p) => p.id !== featuredPlan?.id) as MembershipType[])
    : [];
  const isRemoteTab = activeRailEntry?.discipline === 'Remote';

  // Resolve the remote coach once per mount, from the remote plan's own
  // scheduling template. Hidden entirely if it doesn't resolve.
  useEffect(() => {
    if (!isRemoteTab || !featuredPlan || remoteCoach) return;
    const categoryIds = remoteCategoryIds(featuredPlan as any);
    if (categoryIds.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: templates } = await supabase
          .from('scheduling_templates')
          .select('default_staff_id')
          .eq('is_remote', true)
          .in('category_id', categoryIds)
          .not('default_staff_id', 'is', null)
          .limit(1);
        const staffId = templates?.[0]?.default_staff_id;
        if (!staffId) return;
        const { data: staffRow } = await supabase
          .from('staff')
          .select('user_id')
          .eq('id', staffId)
          .maybeSingle();
        if (!staffRow?.user_id) return;
        const { data: profile } = await supabase
          .from('profiles')
          .select('first_name, last_name')
          .eq('id', staffRow.user_id)
          .maybeSingle();
        const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();
        if (!name || cancelled) return;
        setRemoteCoach({ name, initials: initialsFor(name) });
      } catch {
        // A missing coach is a hidden line, never an error state.
      }
    })();
    return () => { cancelled = true; };
  }, [isRemoteTab, featuredPlan?.id, remoteCoach]);

  /** Price a code against a specific amount. Returns the quote, or null if it doesn't apply. */
  async function quoteCoupon(code: string, amountCents: number): Promise<any | null> {
    const targetAthleteId = purchaseForAthleteId || athleteId;
    if (!targetAthleteId) return null;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return null;
    const res = await fetch(`${API_URL}/api/stripe/validate-coupon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        athlete_id: targetAthleteId,
        code,
        amount_cents: amountCents,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.valid) return null;
    return {
      coupon_id: data.coupon_id,
      code: data.code,
      description: data.description,
      discount_amount_cents: data.discount_amount_cents,
      new_amount_cents: data.new_amount_cents,
      discount_percent: data.discount_percent,
      discount_off_cents: data.discount_off_cents,
      duration: data.duration,
      duration_in_months: data.duration_in_months,
    };
  }

  async function applyCoupon() {
    if (!selectedItem || !selectedItem.price_amount) return;
    const code = couponInput.trim();
    if (!code) {
      setCouponError('Enter a code to apply.');
      return;
    }
    const targetAthleteId = purchaseForAthleteId || athleteId;
    if (!targetAthleteId) {
      setCouponError('Select an athlete first.');
      return;
    }
    setCouponApplying(true);
    setCouponError(null);
    try {
      // Quote against the plan actually being bought (a commitment tier costs
      // less than month-to-month), not the membership's base price.
      const quote = await quoteCoupon(code, effectivePriceCents || selectedItem.price_amount);
      if (!quote) {
        setCouponError('That code isn\'t valid.');
        setAppliedCoupon(null);
        return;
      }
      setAppliedCoupon(quote);
      setCouponError(null);
    } catch (err: any) {
      setCouponError(err?.message || 'Could not apply code.');
      setAppliedCoupon(null);
    } finally {
      setCouponApplying(false);
    }
  }

  function removeCoupon() {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError(null);
  }

  /** Awaited before the plans load, so the opening tab is right the first time. */
  async function loadSports(ids: string[]) {
    const { data, error } = await supabase.from('athletes').select('id, sport').in('id', ids);
    if (error) {
      // Without a sport the screen behaves as it always has.
      console.error('Error loading athlete sports:', error);
      return;
    }
    setSportByAthleteId(Object.fromEntries((data || []).map((a: any) => [a.id, a.sport ?? null])));
  }

  async function loadAthleteAndData() {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        navigation.replace('Login');
        return;
      }

      // Handle parent accounts - load data for all linked athletes
      if (isParent && linkedAthletes.length > 0) {
        await loadSports(linkedAthletes.map((a) => a.athlete_id));
        await fetchDataForAllAthletes();
        return;
      }

      // Regular athlete flow
      let currentAthleteId = athleteId;
      if (!currentAthleteId) {
        const { data: athlete } = await supabase
          .from('athletes')
          .select('id')
          .eq('user_id', user.id)
          .single();

        if (!athlete) {
          navigation.goBack();
          return;
        }
        currentAthleteId = athlete.id;
        setAthleteId(athlete.id);
      }

      if (currentAthleteId) {
        await loadSports([currentAthleteId]);
        await fetchData(currentAthleteId);
      }
    } catch (error) {
      console.error('Error loading data:', error);
    } finally {
      setLoading(false);
    }
  }

  // A coupon preview is quoted against a specific amount; switching commitment
  // plans changes that amount, so re-quote the applied code against the new
  // price. Declared with the other hooks — the render below returns early while
  // loading, so a hook placed after that point would break the hook order.
  useEffect(() => {
    if (!appliedCoupon || !selectedItem) return;
    const tier = (selectedItemType === 'membership'
      ? (selectedItem as MembershipType).pricing_options || []
      : []
    ).find((o: any) => o.id === selectedPricingOptionId);
    const amountCents = (tier?.price_amount ?? selectedItem.price_amount) || 0;
    if (!amountCents) return;
    let cancelled = false;
    (async () => {
      const quote = await quoteCoupon(appliedCoupon.code, amountCents);
      if (cancelled) return;
      if (quote) {
        setAppliedCoupon(quote);
      } else {
        setAppliedCoupon(null);
        setCouponError('Re-enter your code for this plan.');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPricingOptionId]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadAthleteAndData();
    } finally {
      setRefreshing(false);
    }
  }, [isParent, linkedAthletes, athleteId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchDataForAllAthletes() {
    try {
      // Get auth token for API calls
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = session?.access_token
        ? { 'Authorization': `Bearer ${session.access_token}` }
        : {};

      const athleteDataPromises = linkedAthletes.map(async (athlete) => {
        // Fetch memberships via API
        let membershipsData: Membership[] = [];
        try {
          const membershipsRes = await fetch(`${API_URL}/api/athletes/${athlete.athlete_id}/memberships`, { headers });
          if (membershipsRes.ok) {
            const { memberships } = await membershipsRes.json();
            // Normalize usage_counters field name
            membershipsData = (memberships || []).map((m: any) => ({
              ...m,
              membership_usage_counters: m.usage_counters || m.membership_usage_counters || [],
            }));
          }
        } catch (e) {
          console.error('Error fetching memberships for athlete:', athlete.athlete_id, e);
        }

        // Fetch packages via API
        let packagesData: Package[] = [];
        try {
          const packagesRes = await fetch(`${API_URL}/api/athletes/${athlete.athlete_id}/packages`, { headers });
          if (packagesRes.ok) {
            const { packages } = await packagesRes.json();
            packagesData = packages || [];
          }
        } catch (e) {
          console.error('Error fetching packages for athlete:', athlete.athlete_id, e);
        }

        return {
          athleteId: athlete.athlete_id,
          athleteName: `${athlete.first_name} ${athlete.last_name}`,
          color: athlete.color,
          memberships: membershipsData,
          packages: packagesData,
        };
      });

      const allAthleteData = await Promise.all(athleteDataPromises);
      setAthleteDataList(allAthleteData);

      // Also fetch available types (same for all athletes)
      const { data: membershipTypesData } = await supabase
        .from('membership_types')
        .select('*, pricing_options:membership_pricing_options(id, label, price_amount, price_currency, commitment_months, billing_period, is_default, is_active, sort_order)')
        .eq('is_active', true)
        .eq('is_purchasable', true)
        .order('price_amount', { ascending: true });

      const cleaned = (membershipTypesData || []).map((t: any) => ({
        ...t,
        pricing_options: (t.pricing_options || []).filter((o: any) => o.is_active),
      }));

      const { data: packageTypesData } = await supabase
        .from('package_types')
        .select(`
          *,
          entitlement_rules(
            id,
            package_type_id,
            scope,
            category_id,
            template_id,
            visits_allocated,
            category:scheduling_categories(id, name),
            template:scheduling_templates(id, name)
          )
        `)
        .eq('is_active', true)
        .eq('is_purchasable', true)
        .order('price_amount', { ascending: true });

      // Merge server-side eligibility (restriction tags, active-membership
      // requirements, etc.) onto the display rows by id, so pricing/allocation
      // data still comes from the direct queries above but gating comes from
      // the server. `eligible: true` on a miss so a transient failure never
      // hides an otherwise-purchasable plan.
      //
      // The parent view shows one shared "available" list across ALL linked
      // athletes, but the purchase modal lets the parent buy for any ONE of
      // them — so gating the shared list by a single athlete would either
      // hide a plan an eligible sibling could still buy, or show a plan as
      // available that every linked athlete is actually locked out of. Fetch
      // eligibility for every linked athlete and treat a shared-list item as
      // eligible if ANY linked athlete is eligible; the "locked" message on
      // the shared card (shown only when no athlete at all can buy it) is the
      // first ineligible athlete's message. The exact-athlete check happens
      // again in the purchase modal once a specific child is selected.
      const purchasablePerAthlete = await Promise.all(
        linkedAthletes.map(async (athlete) => {
          const athleteTargetId = athlete.athlete_id;
          let eligibilityByMembershipTypeId = new Map<string, any>();
          let eligibilityByPackageTypeId = new Map<string, any>();
          try {
            const purchasableRes = await fetch(
              `${API_URL}/api/athletes/${athleteTargetId}/purchasable`,
              { headers: { Authorization: `Bearer ${session?.access_token ?? ''}` } }
            );
            if (purchasableRes.ok) {
              const purchasable = await purchasableRes.json();
              eligibilityByMembershipTypeId = new Map(
                (purchasable.membership_types || []).map((m: any) => [m.id, m])
              );
              eligibilityByPackageTypeId = new Map(
                (purchasable.package_types || []).map((p: any) => [p.id, p])
              );
            }
          } catch (e) {
            console.error('Error fetching purchasable eligibility for athlete:', athleteTargetId, e);
          }
          return { athleteId: athleteTargetId, eligibilityByMembershipTypeId, eligibilityByPackageTypeId };
        })
      );

      const nextEligibilityByAthleteId: Record<string, { membership: Map<string, any>; package: Map<string, any> }> = {};
      for (const entry of purchasablePerAthlete) {
        nextEligibilityByAthleteId[entry.athleteId] = {
          membership: entry.eligibilityByMembershipTypeId,
          package: entry.eligibilityByPackageTypeId,
        };
      }
      setEligibilityByAthleteId(nextEligibilityByAthleteId);

      function mergeAnyEligible(typeId: string, key: 'eligibilityByMembershipTypeId' | 'eligibilityByPackageTypeId') {
        if (purchasablePerAthlete.length === 0) {
          return { eligible: true, ineligible_reason: null, ineligible_message: null };
        }
        let anyEligible = false;
        let firstIneligible: any = null;
        for (const entry of purchasablePerAthlete) {
          const gate = entry[key].get(typeId);
          const eligible = gate ? gate.eligible : true;
          if (eligible) {
            anyEligible = true;
          } else if (!firstIneligible) {
            firstIneligible = gate;
          }
        }
        return {
          eligible: anyEligible,
          ineligible_reason: anyEligible ? null : (firstIneligible?.ineligible_reason ?? null),
          ineligible_message: anyEligible ? null : (firstIneligible?.ineligible_message ?? null),
        };
      }

      // Invite-link-only plans are bought through the facility's web link, never
      // listed in the app (server refuses them without the link's key anyway).
      setAvailableMembershipTypes(
        cleaned.filter((t: any) => !t.link_only).map((t: any) => ({
          ...t,
          ...mergeAnyEligible(t.id, 'eligibilityByMembershipTypeId'),
        }))
      );

      setAvailablePackageTypes(
        (packageTypesData || []).filter((t: any) => !t.link_only).map((t: any) => ({
          ...t,
          ...mergeAnyEligible(t.id, 'eligibilityByPackageTypeId'),
        }))
      );
    } catch (error) {
      console.error('Error fetching data for all athletes:', error);
    } finally {
      setLoading(false);
    }
  }

  async function fetchData(id: string) {
    try {
      // Get auth token for API calls
      const { data: { session } } = await supabase.auth.getSession();

      // Fetch memberships via API (includes active, paused, trialing statuses + usage counters)
      try {
        const membershipsRes = await fetch(`${API_URL}/api/athletes/${id}/memberships`, {
          headers: session?.access_token ? {
            'Authorization': `Bearer ${session.access_token}`,
          } : {},
        });
        if (membershipsRes.ok) {
          const { memberships: membershipData } = await membershipsRes.json();
          // Normalize usage_counters field name
          const normalizedMemberships = (membershipData || []).map((m: any) => ({
            ...m,
            membership_usage_counters: m.usage_counters || m.membership_usage_counters || [],
          }));
          setMemberships(normalizedMemberships);
        } else {
          console.error('Error fetching memberships from API');
          setMemberships([]);
        }
      } catch (apiError) {
        console.error('Error fetching memberships:', apiError);
        setMemberships([]);
      }

      // Fetch packages via API (includes entitlement rules)
      try {
        console.log('Fetching packages for athlete:', id);
        const packagesRes = await fetch(`${API_URL}/api/athletes/${id}/packages`, {
          headers: session?.access_token ? {
            'Authorization': `Bearer ${session.access_token}`,
          } : {},
        });
        console.log('Packages response status:', packagesRes.status);
        if (packagesRes.ok) {
          const responseData = await packagesRes.json();
          console.log('Packages API response:', JSON.stringify(responseData, null, 2));
          const packageData = responseData.packages || [];
          console.log('Setting packages:', packageData.length, 'items');
          setPackages(packageData);
        } else {
          const errorText = await packagesRes.text();
          console.error('Error fetching packages from API:', packagesRes.status, errorText);
          setPackages([]);
        }
      } catch (apiError) {
        console.error('Error fetching packages:', apiError);
        setPackages([]);
      }

      // Fetch available membership types (uses metadata.service_groupings)
      const { data: membershipTypesData } = await supabase
        .from('membership_types')
        .select('*, pricing_options:membership_pricing_options(id, label, price_amount, price_currency, commitment_months, billing_period, is_default, is_active, sort_order)')
        .eq('is_active', true)
        .eq('is_purchasable', true)
        .order('price_amount', { ascending: true });

      const cleaned = (membershipTypesData || []).map((t: any) => ({
        ...t,
        pricing_options: (t.pricing_options || []).filter((o: any) => o.is_active),
      }));

      // Fetch available package types with entitlement rules (requires RLS policy on entitlement_rules)
      const { data: packageTypesData, error: packageTypesError } = await supabase
        .from('package_types')
        .select(`
          *,
          entitlement_rules(
            id,
            package_type_id,
            scope,
            category_id,
            template_id,
            visits_allocated,
            category:scheduling_categories(id, name),
            template:scheduling_templates(id, name)
          )
        `)
        .eq('is_active', true)
        .eq('is_purchasable', true)
        .order('price_amount', { ascending: true });

      if (packageTypesError) {
        console.error('Error fetching package types:', packageTypesError);
      }

      // Merge server-side eligibility onto the display rows by id (see the
      // parent-branch fetch above for the rationale — pricing/allocation
      // data stays from the direct queries, gating comes from the server).
      const targetAthleteId = id;
      let eligibilityByMembershipTypeId = new Map<string, any>();
      let eligibilityByPackageTypeId = new Map<string, any>();
      try {
        const purchasableRes = await fetch(
          `${API_URL}/api/athletes/${targetAthleteId}/purchasable`,
          { headers: { Authorization: `Bearer ${session?.access_token ?? ''}` } }
        );
        if (purchasableRes.ok) {
          const purchasable = await purchasableRes.json();
          eligibilityByMembershipTypeId = new Map(
            (purchasable.membership_types || []).map((m: any) => [m.id, m])
          );
          eligibilityByPackageTypeId = new Map(
            (purchasable.package_types || []).map((p: any) => [p.id, p])
          );
        }
      } catch (e) {
        console.error('Error fetching purchasable eligibility:', e);
      }

      // Invite-link-only plans: web link only, never listed in the app.
      setAvailableMembershipTypes(
        cleaned.filter((t: any) => !t.link_only).map((t: any) => {
          const gate = eligibilityByMembershipTypeId.get(t.id);
          return {
            ...t,
            eligible: gate ? gate.eligible : true,
            ineligible_reason: gate?.ineligible_reason ?? null,
            ineligible_message: gate?.ineligible_message ?? null,
          };
        })
      );

      setAvailablePackageTypes(
        (packageTypesData || []).filter((t: any) => !t.link_only).map((t: any) => {
          const gate = eligibilityByPackageTypeId.get(t.id);
          return {
            ...t,
            eligible: gate ? gate.eligible : true,
            ineligible_reason: gate?.ineligible_reason ?? null,
            ineligible_message: gate?.ineligible_message ?? null,
          };
        })
      );
    } catch (error) {
      console.error('Error fetching commerce data:', error);
    }
  }

  function formatPrice(amount: number | null, currency: string = 'usd'): string {
    if (amount === null || amount === 0) return 'Free';
    const dollars = amount / 100;
    // Show cents for amounts less than $1, otherwise show whole dollars
    if (dollars < 1) {
      return `$${dollars.toFixed(2)}`;
    }
    return `$${dollars.toFixed(0)}`;
  }

  function formatDate(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function getBillingPeriodText(period: string): string {
    const normalized = period?.toLowerCase().replace(/[\s-]/g, '_');
    switch (normalized) {
      case 'monthly': return 'Billed monthly';
      case 'quarterly': return 'Billed quarterly';
      case 'annual':
      case 'yearly': return 'Billed annually';
      case 'one_time':
      case 'onetime': return 'One-time payment';
      default: return period;
    }
  }

  function getBillingPeriodShort(period: string): string {
    if (!period) return '';
    const normalized = period.toLowerCase().replace(/[\s-]/g, '_');
    // Match web app logic: monthly -> /month, quarterly -> /3 months, annual -> /year
    // one_time returns empty (no suffix)
    const periodMap: Record<string, string> = {
      'monthly': '/month',
      'quarterly': '/3 months',
      'annual': '/year',
      'yearly': '/year',
    };
    return periodMap[normalized] || '';
  }

  /** Shortest form, for the tight list rows: "/mo", "/qtr", "/yr". */
  function getBillingPeriodTiny(period: string): string {
    if (!period) return '';
    const normalized = period.toLowerCase().replace(/[\s-]/g, '_');
    if (normalized === 'monthly') return '/mo';
    if (normalized === 'quarterly') return '/qtr';
    if (normalized === 'annual' || normalized === 'yearly') return '/yr';
    return '';
  }

  function getBillingPeriodLabel(period: string): string {
    if (!period) return '';
    const normalized = period.toLowerCase().replace(/[\s-]/g, '_');
    if (normalized === 'monthly') return 'Monthly';
    if (normalized === 'quarterly') return 'Quarterly';
    if (normalized === 'annual' || normalized === 'yearly') return 'Annual';
    if (normalized.includes('one') && normalized.includes('time')) return 'One-time';
    // Capitalize first letter as fallback
    return period.charAt(0).toUpperCase() + period.slice(1).replace(/_/g, '-');
  }

  /** Checkout button. Stops a softball athlete from buying baseball pitching by mistake. */
  function confirmPlanThenPurchase() {
    const targetAthleteId = purchaseForAthleteId || athleteId;
    const sport = targetAthleteId ? sportByAthleteId[targetAthleteId] : null;
    if (
      selectedItem &&
      selectedItemType === 'membership' &&
      isBaseballPlanForSoftballAthlete(selectedItem as any, sport)
    ) {
      const hasSoftballPlans = disciplineRail.some((r) => r.discipline === 'Softball');
      Alert.alert(
        'This is a baseball plan',
        `${selectedItem.name.trim()} doesn't include softball pitching sessions. Do you still want it?`,
        [
          hasSoftballPlans
            ? {
                text: 'See softball plans',
                style: 'cancel' as const,
                onPress: () => {
                  setShowPurchaseModal(false);
                  setSelectedDiscipline('Softball');
                },
              }
            : { text: 'Cancel', style: 'cancel' as const },
          { text: 'Buy baseball plan', onPress: () => { handlePurchase(); } },
        ]
      );
      return;
    }
    handlePurchase();
  }

  async function handlePurchase() {
    // Determine which athlete ID to use for the purchase
    const targetAthleteId = purchaseForAthleteId || athleteId;

    if (!targetAthleteId || !selectedItem) {
      Alert.alert('Error', 'Unable to process purchase. Please try again.');
      return;
    }

    // Belt-and-braces: the server (assertPurchasable) still enforces this,
    // but the UI already knows this item is gated for the athlete selected
    // in the modal — don't let a stale button state slip a card through.
    if (isSelectedItemGatedForAthlete) {
      Alert.alert(
        'Not available',
        gatedMessageForSelectedAthlete || 'This item is not available for the selected athlete.'
      );
      return;
    }

    // Check if free - handle free items
    if (!selectedItem.price_amount || selectedItem.price_amount === 0) {
      Alert.alert(
        'Free Item',
        'This item is free. Please contact the facility to activate it.',
        [{ text: 'OK' }]
      );
      setShowPurchaseModal(false);
      return;
    }

    setPaymentInProgress(true);

    try {
      // Get the current session for auth token
      const { data: { session } } = await supabase.auth.getSession();

      if (!session?.access_token) {
        throw new Error('Please log in to make a purchase');
      }

      // Use mobile checkout endpoint that returns PaymentIntent for embedded Payment Sheet
      const endpoint = `${API_URL}/api/stripe/create-mobile-checkout`;

      // Re-send the validated promo code so the server can re-resolve it.
      // The validate-coupon call earlier was a preview only — the actual
      // discount is applied here (PaymentIntent amount) and inside the
      // subscription create call below (for recurring memberships).
      //
      // A code typed into the box but never Applied used to be dropped in
      // SILENCE: this body read `appliedCoupon` only, so the card was charged
      // full price while the code sat on screen looking accepted. That is how
      // a $450 membership billed at full price with GHOST200 in the field
      // (2026-10-02) — the SetupIntent carried no coupon at all. Resolve a
      // pending code here, and refuse to charge when it does not check out
      // rather than quietly overcharging and leaving a refund to clean up.
      let couponForCheckout = appliedCoupon;
      const pendingCode = couponInput.trim();
      if (!couponForCheckout && pendingCode) {
        const quote = await quoteCoupon(
          pendingCode,
          effectivePriceCents || selectedItem.price_amount
        );
        if (!quote) {
          setCouponError("That code isn't valid. Remove it or fix it to continue.");
          Alert.alert(
            'Check your promo code',
            `"${pendingCode}" isn't a valid code. Remove it or correct it, then try again.`
          );
          return;
        }
        setAppliedCoupon(quote);
        couponForCheckout = quote;
      }

      const couponCodeForCheckout = couponForCheckout?.code || undefined;
      const bodyParams = selectedItemType === 'membership'
        ? {
            athlete_id: targetAthleteId,
            membership_type_id: selectedItem.id,
            ...(couponCodeForCheckout && { coupon_code: couponCodeForCheckout }),
            ...(selectedPricingOptionId != null && { pricing_option_id: selectedPricingOptionId }),
            stripe_client: 'direct',
          }
        : {
            athlete_id: targetAthleteId,
            package_type_id: selectedItem.id,
            ...(couponCodeForCheckout && { coupon_code: couponCodeForCheckout }),
            stripe_client: 'direct',
          };

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(bodyParams),
      });

      const responseText = await response.text();
      console.log('[Checkout] Response status:', response.status);
      console.log('[Checkout] Response headers:', JSON.stringify(Object.fromEntries(response.headers.entries())));
      console.log('[Checkout] Raw response body:', responseText);

      let data: any;
      try {
        data = JSON.parse(responseText);
      } catch {
        throw new Error(`Non-JSON response (${response.status}): ${responseText.substring(0, 200)}`);
      }
      console.log('[Checkout] Parsed response:', JSON.stringify(data));

      if (!response.ok) {
        throw new Error(data.error || data.message || `HTTP ${response.status}: Failed to create checkout`);
      }

      // Handle free item response
      if (data.free) {
        setShowPurchaseModal(false);
        Alert.alert('Info', data.error || 'This item is free');
        return;
      }

      const { client_secret, customer_id, ephemeral_key, stripe_account, mode, setup_intent_id, subscription_data, publishable_key, payment_intent_id } = data;

      if (!client_secret) {
        throw new Error('No payment details returned from server');
      }

      console.log('[Checkout] Initializing Payment Sheet with mode:', mode, 'account:', stripe_account);

      // CRITICAL: always init with exactly the server's (publishable_key, stripe_account)
      // pair BEFORE initPaymentSheet. initStripe is global state, so a null account must
      // still re-init (it clears any connected account a previous flow set).
      const stripeParams = stripeInitParams(
        publishable_key,
        stripe_account,
        process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY || ''
      );
      console.log('[Checkout] Calling initStripe, account:', stripeParams.stripeAccountId ?? '(none)');
      console.log('[Checkout] Using publishable key:', stripeParams.publishableKey.substring(0, 20) + '...');
      await initStripe({
        ...stripeParams,
        merchantIdentifier: 'merchant.com.aspboost',
        urlScheme: 'aspboost',
      });
      console.log('[Checkout] initStripe completed');

      // Initialize the Payment Sheet - use setupIntentClientSecret for recurring, paymentIntentClientSecret for one-time
      const initConfig: any = {
        customerId: customer_id,
        customerEphemeralKeySecret: ephemeral_key,
        merchantDisplayName: 'ASP Boost',
        returnURL: 'aspboost://stripe-redirect',
        allowsDelayedPaymentMethods: false,
      };

      if (mode === 'setup') {
        initConfig.setupIntentClientSecret = client_secret;
        console.log('[Checkout] Using SetupIntent mode');
      } else {
        initConfig.paymentIntentClientSecret = client_secret;
        console.log('[Checkout] Using PaymentIntent mode');
      }

      console.log('[Checkout] Calling initPaymentSheet...');
      const { error: initError } = await initPaymentSheet(initConfig);
      console.log('[Checkout] initPaymentSheet result:', initError ? initError.message : 'success');

      if (initError) {
        console.error('[Checkout] Init error:', initError);
        throw new Error(initError.message);
      }

      console.log('[Checkout] Payment Sheet initialized successfully!');

      // CRITICAL: Close modal and wait for it to fully dismiss
      // Payment Sheet conflicts with React Native modals - need longer delay
      setShowPurchaseModal(false);
      setPaymentInProgress(false); // Reset so user can retry if needed

      // Wait 600ms for modal animation to fully complete
      await new Promise(resolve => setTimeout(resolve, 600));

      console.log('[Checkout] Modal dismissed, presenting Payment Sheet...');

      const { error: presentError } = await presentPaymentSheet();

      console.log('[Checkout] presentPaymentSheet returned!');
      console.log('[Checkout] Result:', presentError ? `Error: ${presentError.code} - ${presentError.message}` : 'SUCCESS');

      if (presentError) {
        if (presentError.code === 'Canceled') {
          console.log('[Checkout] User cancelled payment');
          return;
        }
        throw new Error(presentError.message);
      }

      // Payment/Setup successful!
      console.log('[Checkout] Success! Mode:', mode);

      // For recurring memberships, we need to create the subscription after setup succeeds
      if (mode === 'setup' && setup_intent_id && subscription_data) {
        console.log('[Checkout] Creating subscription after setup...');

        const subscriptionResponse = await fetch(`${API_URL}/api/stripe/create-mobile-subscription`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            athlete_id: targetAthleteId,
            setup_intent_id: setup_intent_id,
            ...subscription_data,
          }),
        });

        const subData = await subscriptionResponse.json();
        console.log('[Checkout] Subscription response:', subData);

        if (!subscriptionResponse.ok) {
          throw new Error(subData.error || 'Failed to create subscription');
        }
      }

      // For one-time PACKAGE purchases, confirm server-side immediately instead
      // of relying solely on the (unreliable) Connect webhook to create the
      // package. confirm-package is idempotent and shares a DB unique constraint
      // with the webhook, so whichever runs first wins and the other is a no-op.
      // Best-effort: the payment already succeeded, so a confirm failure still
      // shows success (the webhook remains the backstop).
      if (mode !== 'setup' && selectedItemType === 'package' && payment_intent_id) {
        try {
          const confirmRes = await fetch(`${API_URL}/api/stripe/confirm-package`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              payment_intent_id,
              athlete_id: targetAthleteId,
              package_type_id: selectedItem.id,
            }),
          });
          if (!confirmRes.ok) {
            const confirmData = await confirmRes.json().catch(() => ({}));
            console.warn('[Checkout] confirm-package failed (webhook will back-fill):', confirmData?.error);
          }
        } catch (confirmErr) {
          console.warn('[Checkout] confirm-package error (webhook will back-fill):', confirmErr);
        }
      }

      Alert.alert(
        'Payment Successful',
        `Your ${selectedItemType} has been activated!`,
        [{ text: 'OK' }]
      );

      // Refresh the data to show new purchase
      if (isParent && linkedAthletes.length > 0) {
        await fetchDataForAllAthletes();
      } else if (athleteId) {
        await fetchData(athleteId);
      }

    } catch (error: any) {
      console.error('Payment error:', error);
      Alert.alert(
        'Payment Failed',
        error.message || 'Something went wrong. Please try again.',
        [{ text: 'OK' }]
      );
    } finally {
      setPaymentInProgress(false);
    }
  }

  function handleManageAction(action: 'cancel' | 'resume', membership: Membership, membershipAthleteId: string) {
    setShowManageMenu(null);
    setSelectedMembership(membership);
    setSelectedMembershipAthleteId(membershipAthleteId);

    if (action === 'cancel') {
      setCancelReason('');
      setShowCancelModal(true);
    } else if (action === 'resume') {
      // Resume directly without modal
      handleResumeMembership(membership, membershipAthleteId);
    }
  }

  // Cancel membership API call
  async function handleCancelMembership(cancelImmediately: boolean) {
    if (!selectedMembership || !selectedMembershipAthleteId) return;

    setManagementLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        Alert.alert('Error', 'Please log in to manage membership');
        return;
      }

      const response = await fetch(
        `${API_URL}/api/athletes/${selectedMembershipAthleteId}/memberships/${selectedMembership.id}/cancel`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            cancel_at_period_end: !cancelImmediately,
            cancellation_reason: cancelReason || 'Cancelled via mobile app',
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        // The API's `error` is a machine code (e.g. "commitment_locked"); show
        // the human-readable `message` when it sends one.
        Alert.alert('Error', data.message || data.error || 'Failed to cancel membership');
        return;
      }

      Alert.alert(
        data.scheduled ? 'Cancellation Scheduled' : 'Membership Cancelled',
        data.message || 'Your membership has been cancelled.',
        [{ text: 'OK' }]
      );

      setShowCancelModal(false);
      setSelectedMembership(null);
      setCancelReason('');

      // Refresh data
      if (isParent && linkedAthletes.length > 0) {
        await fetchDataForAllAthletes();
      } else if (athleteId) {
        await fetchData(athleteId);
      }
    } catch (error) {
      console.error('Error cancelling membership:', error);
      Alert.alert('Error', 'An unexpected error occurred');
    } finally {
      setManagementLoading(false);
    }
  }

  // Resume membership API call
  async function handleResumeMembership(membership: Membership, membershipAthleteId: string) {
    setManagementLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        Alert.alert('Error', 'Please log in to manage membership');
        return;
      }

      const response = await fetch(
        `${API_URL}/api/athletes/${membershipAthleteId}/memberships/${membership.id}/resume`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        Alert.alert('Error', data.message || data.error || 'Failed to resume membership');
        return;
      }

      Alert.alert(
        'Membership Resumed',
        data.message || 'Your membership has been resumed.',
        [{ text: 'OK' }]
      );

      // Refresh data
      if (isParent && linkedAthletes.length > 0) {
        await fetchDataForAllAthletes();
      } else if (athleteId) {
        await fetchData(athleteId);
      }
    } catch (error) {
      console.error('Error resuming membership:', error);
      Alert.alert('Error', 'An unexpected error occurred');
    } finally {
      setManagementLoading(false);
    }
  }

  // Get service allocations for memberships (from metadata.service_groupings)
  interface ServiceAllocation {
    name: string;
    visits: string;
    isUnlimited: boolean;
  }

  function getMembershipServiceAllocations(membershipType: MembershipType): ServiceAllocation[] {
    const allocations: ServiceAllocation[] = [];

    // Check metadata.service_groupings first (this is how web app stores it)
    if (membershipType.metadata?.service_groupings && Array.isArray(membershipType.metadata.service_groupings)) {
      for (const grouping of membershipType.metadata.service_groupings) {
        allocations.push({
          name: grouping.name || 'All Classes',
          visits: grouping.is_unlimited ? '∞' : (grouping.visits_allocated || '∞'),
          isUnlimited: grouping.is_unlimited === true || grouping.visits_allocated === '-1' || grouping.visits_allocated === -1,
        });
      }
    }

    // Fallback to entitlement_rules if no service_groupings
    if (allocations.length === 0 && membershipType.entitlement_rules && membershipType.entitlement_rules.length > 0) {
      for (const rule of membershipType.entitlement_rules as any[]) {
        let name = 'All Classes';
        // Use 'category' and 'template' aliases from the join
        if (rule.scope === 'category' && rule.category?.name) {
          name = rule.category.name;
        } else if (rule.scope === 'template' && rule.template?.name) {
          name = rule.template.name;
        } else if (rule.scope === 'any') {
          name = 'All Classes';
        }
        // null = unlimited for memberships
        const isUnlimited = rule.visits_allocated === null || rule.visits_allocated === undefined;
        allocations.push({
          name,
          visits: isUnlimited ? '∞' : String(rule.visits_allocated),
          isUnlimited,
        });
      }
    }

    // Default if nothing found
    if (allocations.length === 0) {
      allocations.push({ name: 'All Classes', visits: '∞', isUnlimited: true });
    }

    return allocations;
  }

  // Get service allocations for packages (from entitlement_rules)
  function getPackageServiceAllocations(packageType: PackageType): ServiceAllocation[] {
    const allocations: ServiceAllocation[] = [];

    if (packageType.entitlement_rules && packageType.entitlement_rules.length > 0) {
      for (const rule of packageType.entitlement_rules as any[]) {
        let name = 'All Classes';

        // Check for category name (using 'category' alias from the join)
        if (rule.scope === 'category' && rule.category?.name) {
          name = rule.category.name;
        }
        // Check for template name (using 'template' alias from the join)
        else if (rule.scope === 'template' && rule.template?.name) {
          name = rule.template.name;
        }
        // Scope 'any' means all classes
        else if (rule.scope === 'any') {
          name = 'All Classes';
        }

        // -1 or null visits_allocated = unlimited
        const isUnlimited = rule.visits_allocated === null || rule.visits_allocated === undefined || rule.visits_allocated === -1;
        allocations.push({
          name,
          visits: isUnlimited ? '∞' : String(rule.visits_allocated),
          isUnlimited,
        });
      }
    }

    // Fallback if no rules - use 'uses' column from package_types (sessions_included is deprecated)
    if (allocations.length === 0) {
      const uses = packageType.uses ?? packageType.sessions_included;

      if (packageType.is_unlimited || uses === null || uses === undefined) {
        allocations.push({
          name: 'All Classes',
          visits: '∞',
          isUnlimited: true,
        });
      } else if (uses > 0) {
        allocations.push({
          name: 'All Classes',
          visits: String(uses),
          isUnlimited: false,
        });
      } else {
        allocations.push({
          name: 'All Classes',
          visits: '0',
          isUnlimited: false,
        });
      }
    }

    return allocations;
  }

  function getEntitlementNames(item: PackageType | MembershipType): string[] {
    const names: string[] = [];

    // First try entitlement_rules (preferred source)
    if (item.entitlement_rules && item.entitlement_rules.length > 0) {
      for (const rule of item.entitlement_rules) {
        if (rule.scope === 'any') {
          names.push('All Classes');
        } else if (rule.scope === 'category' && rule.scheduling_categories?.name) {
          names.push(rule.scheduling_categories.name);
        } else if (rule.scope === 'template' && rule.scheduling_templates?.name) {
          names.push(rule.scheduling_templates.name);
        }
      }
    }

    // Fallback to metadata.service_groupings if no entitlement rules
    if (names.length === 0 && item.metadata?.service_groupings) {
      try {
        for (const g of item.metadata.service_groupings) {
          if (g.category_name) names.push(g.category_name);
          else if (g.template_name) names.push(g.template_name);
          else if (g.category?.name) names.push(g.category.name);
        }
      } catch {
        // Ignore parsing errors
      }
    }

    return names.length > 0 ? [...new Set(names)] : ['General'];
  }

  // For grouping packages by category (uses first category)
  function getPackageCategories(packageType: PackageType): string[] {
    return getEntitlementNames(packageType);
  }

  // Get package usage display from usage_counters (shows remaining vs allocated)
  function getPackageUsageDisplay(pkg: Package): Array<{
    id: string;
    name: string;
    used: number;
    allocated: number | null;
    remaining: number | null;
    isUnlimited: boolean;
  }> {
    const counters = pkg.usage_counters || [];

    // If we have usage counters, use them for accurate per-service tracking
    if (counters.length > 0) {
      return counters.map(counter => {
        // Per-service unlimited is indicated by uses_allocated being null or -1
        // NOT by pkg.is_unlimited (which is about total package uses)
        const isUnlimited = counter.uses_allocated === null || counter.uses_allocated === -1;
        const remaining = isUnlimited ? null : (counter.uses_allocated! - counter.uses_used);
        return {
          id: counter.id,
          name: counter.scope_name || 'Sessions',
          used: counter.uses_used,
          allocated: counter.uses_allocated,
          remaining,
          isUnlimited,
        };
      });
    }

    // Fallback to entitlement rules if no usage counters
    const rawRules = (pkg.package_type?.entitlement_rules || []) as any[];
    return rawRules.map(rule => {
      const name = rule.category?.name || rule.template?.name || 'All Classes';
      const visits = rule.visits_allocated;
      // Per-service unlimited is indicated by visits_allocated being null or -1
      const isUnlimited = visits === null || visits === -1 || visits === undefined;
      return {
        id: rule.id,
        name,
        used: 0,
        allocated: visits,
        remaining: isUnlimited ? null : visits,
        isUnlimited,
      };
    });
  }

  // Deduplicate entitlement rules for active package display (matches web app logic)
  function getDeduplicatedEntitlementRules(pkg: Package): Array<{
    id: string;
    name: string;
    visits: number | null;
    isUnlimited: boolean;
  }> {
    // Use usage counters if available for accurate remaining counts
    const usageDisplay = getPackageUsageDisplay(pkg);
    if (usageDisplay.length > 0) {
      return usageDisplay.map(u => ({
        id: u.id,
        name: u.name,
        visits: u.remaining,
        isUnlimited: u.isUnlimited,
      }));
    }

    // Fallback to raw entitlement rules
    const rawRules = (pkg.package_type?.entitlement_rules || []) as any[];
    const deduplicatedRules: Array<{
      id: string;
      name: string;
      visits: number | null;
      isUnlimited: boolean;
    }> = [];

    for (const rule of rawRules) {
      const name = rule.category?.name || rule.template?.name || 'All Classes';
      const existingIndex = deduplicatedRules.findIndex(r => r.name === name);

      const visits = rule.visits_allocated;
      // Per-service unlimited is -1 or null, NOT pkg.is_unlimited
      const isUnlimited = visits === null || visits === -1 || visits === undefined;

      if (existingIndex === -1) {
        deduplicatedRules.push({
          id: rule.id,
          name,
          visits,
          isUnlimited,
        });
      } else {
        // Keep the one with more visits (or unlimited)
        const existing = deduplicatedRules[existingIndex];
        if (isUnlimited || (!existing.isUnlimited && visits > (existing.visits || 0))) {
          deduplicatedRules[existingIndex] = {
            id: rule.id,
            name,
            visits,
            isUnlimited,
          };
        }
      }
    }

    return deduplicatedRules;
  }

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#9BDDFF" />
        <Text style={styles.loadingText}>Loading memberships & packages...</Text>
      </View>
    );
  }

  // Group packages by category
  const packagesByCategory = availablePackageTypes.reduce((acc, pkg) => {
    const categories = getPackageCategories(pkg);
    const category = categories[0] || 'General';
    if (!acc[category]) acc[category] = [];
    acc[category].push(pkg);
    return acc;
  }, {} as Record<string, PackageType[]>);

  // The purchase modal lets a parent buy for any linked athlete via
  // purchaseForAthleteId, which can differ from whichever athlete(s) made the
  // shared list "eligible" above. Re-check eligibility against the exact
  // athlete currently selected for purchase before allowing checkout.
  const eligibilityAthleteForPurchase = purchaseForAthleteId || athleteId;
  const eligibilityForSelectedAthlete = (() => {
    if (!selectedItem || !eligibilityAthleteForPurchase) return null;
    const perAthlete = eligibilityByAthleteId[eligibilityAthleteForPurchase];
    if (!perAthlete) return null;
    const map = selectedItemType === 'membership' ? perAthlete.membership : perAthlete.package;
    return map.get(selectedItem.id) ?? null;
  })();
  const isSelectedItemGatedForAthlete = eligibilityForSelectedAthlete
    ? eligibilityForSelectedAthlete.eligible === false
    : (selectedItem as any)?.eligible === false;
  const gatedMessageForSelectedAthlete =
    eligibilityForSelectedAthlete?.ineligible_message ?? (selectedItem as any)?.ineligible_message ?? null;

  // The plan the buyer has chosen in the sheet: a commitment tier when one is
  // selected, otherwise the membership's month-to-month price. Every price the
  // sheet shows (header, coupon math, checkout button) reads this — the server
  // charges the tier's own Stripe price, so showing the base price would lie.
  const selectedMembershipTiers: any[] =
    selectedItemType === 'membership' && selectedItem
      ? committedTiers(selectedItem as MembershipType)
      : [];
  const selectedTier =
    selectedMembershipTiers.find((o: any) => o.id === selectedPricingOptionId) || null;
  const effectivePriceCents: number =
    selectedTier?.price_amount ?? selectedItem?.price_amount ?? 0;

  // ---- Membership list row helpers -------------------------------------
  /** Active commitment tiers (2+ months), cheapest-sorted by sort_order. */
  function committedTiers(type: MembershipType): any[] {
    return (type.pricing_options || [])
      .filter((o: any) => o.is_active && o.commitment_months >= 2)
      .sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  }

  /** "$375–450" when the membership has commitment tiers, else "$450". */
  function membershipPriceRange(type: MembershipType): string {
    const base = type.price_amount ?? 0;
    const tiers = committedTiers(type);
    if (tiers.length === 0) return formatPrice(base);
    const amounts = [base, ...tiers.map((o: any) => o.price_amount as number)];
    const low = Math.min(...amounts);
    const high = Math.max(...amounts);
    if (low === high) return formatPrice(base);
    return `${formatPrice(low)}–${(high / 100).toFixed(0)}`;
  }

  /** "Strength + Conditioning · Pitching Performance" — one scannable line. */
  function membershipIncludedSummary(type: MembershipType): string {
    const allocations = getMembershipServiceAllocations(type);
    if (allocations.length === 0) return getBillingPeriodLabel(type.billing_period);
    return allocations
      .map((a) => (a.isUnlimited ? `${a.name} ∞` : `${a.name} ×${a.visits}`))
      .join(' · ');
  }

  /**
   * Opens the existing purchase sheet. `presetOptionId` carries the term the
   * buyer picked on the plan finder into the sheet's own tier picker; when it
   * is undefined the sheet falls back to the membership's default tier exactly
   * as before.
   */
  function openMembershipPurchase(type: MembershipType, presetOptionId?: string | null) {
    setSelectedItem(type);
    setSelectedItemType('membership');
    const committed = committedTiers(type);
    const preset =
      presetOptionId !== undefined && committed.some((o: any) => o.id === presetOptionId)
        ? presetOptionId
        : presetOptionId === null
          ? null
          : committed.find((o: any) => o.is_default)?.id ?? null;
    setSelectedPricingOptionId(preset);
    setCommitmentConsent(false);
    setShowPurchaseModal(true);
  }

  /** Compact one-per-row membership entry used by both the parent and athlete lists. */
  function renderMembershipRow(type: MembershipType, activeLabel: string | null) {
    const isGated = type.eligible === false;
    const disabled = isGated || !!activeLabel;
    const tiers = committedTiers(type);
    return (
      <TouchableOpacity
        key={type.id}
        style={[styles.membershipRow, disabled && styles.membershipRowDisabled]}
        onPress={() => { if (!disabled) openMembershipPurchase(type); }}
        disabled={disabled}
        activeOpacity={0.7}
      >
        <View style={styles.membershipRowMain}>
          <View style={styles.membershipRowTitleLine}>
            <Text style={styles.membershipRowName} numberOfLines={2}>{type.name.trim()}</Text>
            {activeLabel && (
              <View style={styles.membershipRowActivePill}>
                <Text style={styles.membershipRowActivePillText}>{activeLabel}</Text>
              </View>
            )}
          </View>
          <Text style={styles.membershipRowSubline} numberOfLines={1}>
            {membershipIncludedSummary(type)}
          </Text>
          {isGated && type.ineligible_message && (
            <Text style={styles.membershipRowGated} numberOfLines={2}>{type.ineligible_message}</Text>
          )}
        </View>
        <View style={styles.membershipRowPriceCol}>
          {tiers.length > 0 && <Text style={styles.membershipRowFrom}>from</Text>}
          <Text style={styles.membershipRowPrice} numberOfLines={1}>
            {membershipPriceRange(type)}
            <Text style={styles.membershipRowPeriod}>{getBillingPeriodTiny(type.billing_period)}</Text>
          </Text>
        </View>
        {!disabled && <Ionicons name="chevron-forward" size={18} color="#6B7280" />}
      </TouchableOpacity>
    );
  }

  /**
   * The memberships tab: a discipline rail, one featured plan panel for the
   * selected discipline, compact rows for the rest, and a caption. Everything
   * is derived from the plans' own coverage — see lib/membershipDisciplines.
   */
  function renderPlanFinder(activeLabelFor: (type: MembershipType) => string | null) {
    if (availableMembershipTypes.length === 0) {
      return (
        <View style={styles.section}>
          <Text style={styles.emptyText}>No memberships available at this time.</Text>
        </View>
      );
    }
    if (!activeRailEntry || !featuredPlan) {
      // Plans exist but none map to a discipline — fall back to plain rows so
      // nothing ever becomes unbuyable because of a naming change.
      return (
        <View style={styles.section}>
          {availableMembershipTypes.map((type) => renderMembershipRow(type, activeLabelFor(type)))}
        </View>
      );
    }

    // Accordion: one expanded plan per tab; the rest collapse to rows. Cards keep
    // their position — the tapped row expands IN PLACE while the open one folds.
    const orderedPlans = [featuredPlan, ...otherPlans] as MembershipType[];
    const expandedId = expandedPlanByDiscipline[activeRailEntry.discipline];
    const panelPlan = (orderedPlans.find((p) => p.id === expandedId) ?? featuredPlan) as MembershipType;
    const panelIndex = orderedPlans.findIndex((p) => p.id === panelPlan.id);
    const rowsBefore = orderedPlans.slice(0, panelIndex);
    const rowsAfter = orderedPlans.slice(panelIndex + 1);
    const expandPlan = (id: string) => {
      setExpandedPlanByDiscipline((prev) => ({ ...prev, [activeRailEntry.discipline]: id }));
    };
    const panelIsRemote = disciplinesForPlan(panelPlan as any).includes('Remote');

    // Steel: the accent is a stroke/text colour only (warm never fills). The CTA
    // is always solid ice with black text.
    const accent = panelIsRemote ? '#F5A96B' : '#9BDDFF';
    const accentLine = panelIsRemote ? 'rgba(245,169,107,0.5)' : 'rgba(155,221,255,0.5)';
    const ctaFill = '#9BDDFF';
    const onAccent = '#000000';
    const { terms, cheapest } = buildTermOptions(panelPlan as any);
    const selectedTermId =
      panelPlan.id in selectedTermByPlan
        ? selectedTermByPlan[panelPlan.id]
        : cheapest?.optionId ?? null;
    const selectedTerm = terms.find((t) => t.optionId === selectedTermId) || terms[0];
    const includes = buildIncludeLines(panelPlan as any);
    const featuredActiveLabel = activeLabelFor(panelPlan);
    const featuredGated = panelPlan.eligible === false;
    const featuredDisabled = featuredGated || !!featuredActiveLabel;

    const renderCollapsedRow = (type: MembershipType) => {
      const activeLabel = activeLabelFor(type);
      const gated = type.eligible === false;
      const disabled = gated || !!activeLabel;
      const { cheapest: cheapestOther } = buildTermOptions(type as any);
      return (
        <Animated.View key={type.id} layout={LinearTransition.duration(240)} entering={FadeIn.duration(160)}>
        <TouchableOpacity
          style={[styles.miniRow, disabled && styles.miniRowDisabled]}
          activeOpacity={0.8}
          onPress={() => expandPlan(type.id)}
        >
          <View style={styles.miniMain}>
        <Text style={styles.miniName} numberOfLines={1}>{type.name.trim()}</Text>
        <Text style={styles.miniSub} numberOfLines={1}>
          {activeLabel || planSummaryLine(type as any)}
        </Text>
        {gated && !!type.ineligible_message && (
          <Text style={styles.miniGated} numberOfLines={2}>{type.ineligible_message}</Text>
        )}
          </View>
          <View style={styles.miniRight}>
        <Text style={styles.miniPrice} numberOfLines={1}>
          {formatPrice(cheapestOther?.priceCents ?? type.price_amount, type.price_currency)}
          <Text style={styles.miniPer}>/mo</Text>
        </Text>
        <Ionicons name="chevron-down" size={18} color="#4c4f56" />
          </View>
        </TouchableOpacity>
        </Animated.View>
      );
    };

    return (
      <View style={styles.finder}>
        {/* Discipline rail */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.discRail}
        >
          {disciplineRail.map((entry) => {
            const on = entry.discipline === activeRailEntry.discipline;
            return (
              <TouchableOpacity
                key={entry.discipline}
                style={[styles.discPill, on && styles.discPillOn]}
                onPress={() => setSelectedDiscipline(entry.discipline)}
                activeOpacity={0.8}
              >
                <View style={[styles.discDot, { backgroundColor: entry.color }]} />
                <Text style={[styles.discPillText, on && styles.discPillTextOn]}>
                  {entry.discipline}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Featured plan */}
        {/* Rows above the expanded card */}
        {rowsBefore.map((type) => renderCollapsedRow(type))}

        <Animated.View
          key={panelPlan.id}
          layout={LinearTransition.duration(240)}
          entering={FadeInDown.duration(220)}
          style={[styles.featuredPlan, panelIsRemote && styles.featuredPlanRemote]}
        >
          <View style={styles.featuredHead}>
            <View style={[styles.featuredBadge, { borderColor: accentLine }]}>
              <Text style={[styles.featuredBadgeText, { color: accent }]}>
                {isRemoteTab ? '🎥 TRAIN FROM ANYWHERE' : 'MOST POPULAR'}
              </Text>
            </View>
            <Text style={styles.featuredName}>{panelPlan.name.trim()}</Text>
            <Text style={styles.featuredWho} numberOfLines={2}>
              {panelPlan.description?.trim() || planSummaryLine(panelPlan as any)}
            </Text>
          </View>

          {isRemoteTab && remoteCoach && (
            <View style={styles.coachLine}>
              <View style={styles.coachAvatar}>
                <Text style={styles.coachAvatarText}>{remoteCoach.initials}</Text>
              </View>
              <View>
                <Text style={styles.coachName}>Coach {remoteCoach.name}</Text>
                <Text style={styles.coachRole}>Your remote pitching coach</Text>
              </View>
            </View>
          )}

          <View style={styles.featuredPriceRow}>
            <Text style={styles.featuredPrice}>
              {formatPrice(selectedTerm.priceCents, panelPlan.price_currency)}
            </Text>
            <Text style={styles.featuredPer}>
              {selectedTerm.commitmentMonths
                ? `/mo · ${selectedTerm.commitmentMonths}-month plan`
                : '/mo'}
            </Text>
          </View>

          {terms.length > 1 && (
            <View style={styles.termRow}>
              {terms.map((term) => {
                const on = term.optionId === selectedTerm.optionId;
                return (
                  <TouchableOpacity
                    key={term.optionId ?? 'monthly'}
                    style={[styles.termBox, on && { borderColor: accent, backgroundColor: '#1b2430' }]}
                    onPress={() =>
                      setSelectedTermByPlan((prev) => ({ ...prev, [panelPlan.id]: term.optionId }))
                    }
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.termLabel, on && { color: accent }]}>{term.label}</Text>
                    <Text style={styles.termPrice}>
                      {formatPrice(term.priceCents, panelPlan.price_currency)}
                    </Text>
                    {term.saveCents > 0 && (
                      <Text style={styles.termSave}>
                        SAVE {formatPrice(term.saveCents, panelPlan.price_currency)}
                      </Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <View style={styles.includes}>
            {includes.map((line, idx) => (
              <View key={`${line.text}-${idx}`} style={styles.includeLine}>
                <Ionicons name="checkmark" size={15} color="#34D399" />
                <Text style={styles.includeText} numberOfLines={2}>{line.text}</Text>
                {!!line.hint && <Text style={styles.includeHint}>{line.hint}</Text>}
              </View>
            ))}
          </View>

          {featuredGated && panelPlan.ineligible_message && (
            <Text style={styles.featuredGated}>{panelPlan.ineligible_message}</Text>
          )}

          <TouchableOpacity
            style={styles.featuredCta}
            activeOpacity={0.85}
            disabled={featuredDisabled}
            onPress={() => openMembershipPurchase(panelPlan, selectedTerm.optionId)}
          >
            <View
              style={[
                styles.featuredCtaInner,
                featuredDisabled ? styles.featuredCtaInnerDisabled : { backgroundColor: ctaFill },
              ]}
            >
              <Text
                style={[
                  styles.featuredCtaText,
                  { color: featuredDisabled ? STEEL.mute : onAccent },
                ]}
                numberOfLines={1}
              >
                {featuredActiveLabel ? featuredActiveLabel : `Start ${panelPlan.name.trim()}`}
              </Text>
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Rows below the expanded card */}
        {rowsAfter.map((type) => renderCollapsedRow(type))}

        <Text style={styles.finderCaption}>
          {isRemoteTab
            ? 'Sessions happen over Google Meet — the link is on every booking'
            : 'Cancel or manage anytime in Settings · commitment plans bill monthly'}
        </Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={20} color="#9CA3AF" />
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>
        <Text style={[styles.title, activeTab === 'memberships' && styles.titleFinder]}>
          {activeTab === 'memberships' ? 'Find your plan' : 'Memberships & Packages'}
        </Text>
        {activeTab === 'memberships' && (
          <Text style={styles.titleSub}>Pick what you train — see only those plans.</Text>
        )}

        {/* Tab Switcher */}
        <View style={styles.tabContainer}>
          <Segmented<TabType>
            options={[
              { key: 'memberships', label: 'Memberships' },
              { key: 'packages', label: 'Packages' },
            ]}
            value={activeTab}
            onChange={setActiveTab}
          />
        </View>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, tabPad]}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#9BDDFF" colors={["#9BDDFF"]} progressBackgroundColor="#0c1016" />
        }
      >
        {activeTab === 'memberships' ? (
          <>
            {/* PARENT VIEW: Per-athlete memberships */}
            {isParent && athleteDataList.length > 0 ? (
              <>
                {athleteDataList.map((athleteData) => (
                  <View key={athleteData.athleteId} style={styles.section}>
                    {/* Athlete Header */}
                    <View style={styles.athleteSectionHeader}>
                      <View style={[styles.athleteColorDot, { backgroundColor: athleteData.color }]} />
                      <Text style={styles.athleteSectionTitle}>
                        {athleteData.athleteName.toUpperCase()}'S MEMBERSHIPS
                      </Text>
                    </View>

                    {athleteData.memberships.length > 0 ? (
                      athleteData.memberships.map((membership) => {
                        const usageCounters = membership.membership_usage_counters || [];
                        const isScheduledForCancel = membership.cancel_at_period_end || !!membership.cancel_at;
                        const isLocked = !!membership.locked_until && new Date(membership.locked_until) > new Date();

                        // Determine card border color based on status (keep athlete color on left)
                        const cardBorderColor = isScheduledForCancel
                          ? '#ef4444'
                          : 'rgba(255,255,255,0.07)';

                        // Icon: steel circle; scheduled-cancel gets a red stroke (no warm fill)
                        const iconTextColor = isScheduledForCancel ? '#EF4444' : '#9BDDFF';

                        return (
                          <View key={membership.id} style={[styles.activeMembershipCard, { borderLeftColor: athleteData.color, borderLeftWidth: 3, borderColor: cardBorderColor }]}>
                            {/* Header Row */}
                            <View style={styles.activeMembershipHeader}>
                              <View style={styles.activeMembershipIcon}>
                                <View style={[styles.iconGradient, isScheduledForCancel && styles.iconGradientCancel]}>
                                  <Ionicons
                                    name={isScheduledForCancel ? 'alert-circle' : 'checkmark-circle'}
                                    size={16}
                                    color={iconTextColor}
                                  />
                                </View>
                              </View>
                              <View style={styles.activeMembershipInfo}>
                                <Text style={styles.activeMembershipName} numberOfLines={1}>
                                  {membership.membership_type.name}
                                </Text>
                                <Text style={[
                                  styles.activeMembershipRenewal,
                                  isScheduledForCancel && styles.textRed,
                                ]}>
                                  {membership.cancel_at ? (
                                    `Cancels ${formatDate(membership.cancel_at)}`
                                  ) : isScheduledForCancel ? (
                                    `Cancels ${formatDate(membership.current_period_end)}`
                                  ) : (
                                    `Renews ${formatDate(membership.current_period_end)}`
                                  )}
                                </Text>
                                {isLocked && (
                                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                                    <Ionicons name="lock-closed" size={12} color="#9BDDFF" />
                                    <Text style={{ color: '#9BDDFF', fontSize: 12, marginLeft: 4 }}>
                                      Locked until {formatDate(membership.locked_until!)}
                                    </Text>
                                  </View>
                                )}
                              </View>
                              <TouchableOpacity
                                style={styles.manageButton}
                                onPress={() => setShowManageMenu(showManageMenu === membership.id ? null : membership.id)}
                              >
                                <Text style={styles.manageButtonText}>Manage</Text>
                              </TouchableOpacity>
                            </View>

                            {/* Status Banner for Scheduled Cancel */}
                            {isScheduledForCancel && (
                              <View style={styles.statusBannerRed}>
                                <Text style={styles.statusBannerTextRed}>
                                  {membership.cancel_at_term_end && membership.cancel_at
                                    ? `Ends at commitment term · ${formatDate(membership.cancel_at)}`
                                    : membership.cancel_at
                                      ? `Cancels on ${formatDate(membership.cancel_at)}`
                                      : 'Cancels at billing period end'}
                                </Text>
                                <TouchableOpacity
                                  style={styles.statusBannerButtonBlue}
                                  onPress={() => handleManageAction('resume', membership, athleteData.athleteId)}
                                >
                                  <Text style={styles.statusBannerButtonTextBlue}>Keep Membership</Text>
                                </TouchableOpacity>
                              </View>
                            )}

                            {/* Services This Period */}
                            {(() => {
                              const typeGroupings = (membership.membership_type?.metadata?.service_groupings || []) as ServiceGrouping[];
                              const overrideGroupings = membership.service_groupings_override || [];

                              // If no service groupings, fall back to usage counters display
                              if (typeGroupings.length === 0 && usageCounters.length > 0) {
                                return (
                                  <View style={styles.usageCountersContainer}>
                                    {usageCounters.map((counter) => {
                                      const isUnlimited = counter.visits_allocated === -1;
                                      const remaining = isUnlimited ? -1 : (counter.visits_allocated - counter.visits_used);
                                      return (
                                        <View key={counter.id} style={styles.usageCounterRow}>
                                          <View style={styles.usageCounterInfo}>
                                            <Text style={styles.usageCounterName} numberOfLines={1}>
                                              {counter.scope_name || 'All Classes'}
                                            </Text>
                                          </View>
                                          <View style={styles.usageCounterRight}>
                                            <Text style={[
                                              styles.usageRemaining,
                                              isUnlimited && { color: '#9BDDFF' },
                                              !isUnlimited && remaining === 0 && { color: '#EF4444' },
                                            ]}>
                                              {isUnlimited ? '∞' : `${remaining}/${counter.visits_allocated}`}
                                            </Text>
                                          </View>
                                        </View>
                                      );
                                    })}
                                  </View>
                                );
                              }

                              if (typeGroupings.length === 0) return null;

                              return (
                                <View style={styles.usageCountersContainer}>
                                  {typeGroupings.map((typeGrouping, idx) => {
                                    // Check for per-membership override
                                    const override = overrideGroupings.find(
                                      o => o.type === typeGrouping.type && o.id === typeGrouping.id
                                    );
                                    const effectiveGrouping = override || typeGrouping;
                                    const hasCustomLimit = !!override;

                                    // Determine unlimited status
                                    const isUnlimited = effectiveGrouping.is_unlimited ||
                                                        effectiveGrouping.visits_allocated === 'unlimited';

                                    // Get allocated amount
                                    const allocated = isUnlimited ? -1 : (parseInt(effectiveGrouping.visits_allocated) || 0);

                                    // Find usage counter for this service
                                    const counter = usageCounters.find(
                                      c => c.scope_type === effectiveGrouping.type && c.scope_id === effectiveGrouping.id
                                    );
                                    const used = counter?.visits_used || 0;
                                    const remaining = isUnlimited ? -1 : Math.max(0, allocated - used);

                                    return (
                                      <View key={`${effectiveGrouping.type}-${effectiveGrouping.id}-${idx}`} style={styles.usageCounterRow}>
                                        <View style={styles.usageCounterInfo}>
                                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                            {effectiveGrouping.color && (
                                              <View style={{
                                                width: 10,
                                                height: 10,
                                                borderRadius: 5,
                                                backgroundColor: effectiveGrouping.color,
                                              }} />
                                            )}
                                            <Text style={styles.usageCounterName} numberOfLines={1}>
                                              {effectiveGrouping.name}
                                            </Text>
                                            {hasCustomLimit && (
                                              <View style={{
                                                borderWidth: 1,
                                                borderColor: 'rgba(168, 85, 247, 0.5)',
                                                paddingHorizontal: 6,
                                                paddingVertical: 2,
                                                borderRadius: 4,
                                              }}>
                                                <Text style={{ color: '#A855F7', fontSize: 10, fontWeight: '600' }}>Custom</Text>
                                              </View>
                                            )}
                                          </View>
                                        </View>
                                        <View style={styles.usageCounterRight}>
                                          <Text style={[
                                            styles.usageRemaining,
                                            isUnlimited && { color: '#9BDDFF' },
                                            !isUnlimited && remaining === 0 && { color: '#EF4444' },
                                          ]}>
                                            {isUnlimited ? '∞' : `${remaining}/${allocated}`}
                                          </Text>
                                        </View>
                                      </View>
                                    );
                                  })}
                                </View>
                              );
                            })()}

                            {/* Manage Menu */}
                            {showManageMenu === membership.id && (
                              <View style={styles.manageMenu}>
                                {isScheduledForCancel ? (
                                  <TouchableOpacity
                                    style={styles.manageMenuItem}
                                    onPress={() => handleManageAction('resume', membership, athleteData.athleteId)}
                                  >
                                    <Text style={styles.manageMenuText}>Keep Membership</Text>
                                  </TouchableOpacity>
                                ) : (
                                  <TouchableOpacity
                                    style={styles.manageMenuItem}
                                    onPress={() => handleManageAction('cancel', membership, athleteData.athleteId)}
                                  >
                                    <Text style={[styles.manageMenuText, { color: '#F87171' }]}>
                                      Cancel Membership
                                    </Text>
                                  </TouchableOpacity>
                                )}
                              </View>
                            )}
                          </View>
                        );
                      })
                    ) : (
                      <Text style={styles.noItemsText}>No active memberships</Text>
                    )}
                  </View>
                ))}

                {/* Available Memberships for Purchase (parent view) */}
                {renderPlanFinder((type) => {
                  // Check if ANY linked athlete has this membership active
                  const athleteWithActive = athleteDataList.find(ad =>
                    ad.memberships.some(m => m.membership_type_id === type.id)
                  );
                  return athleteWithActive
                    ? `Active · ${athleteWithActive.athleteName.split(' ')[0]}`
                    : null;
                })}
              </>
            ) : (
              <>
                {/* REGULAR ATHLETE VIEW: Original memberships display */}
                {/* Active Memberships */}
                {memberships.length > 0 && (
                  <View style={styles.section}>
                    <Text style={styles.sectionTitle}>YOUR MEMBERSHIP</Text>
                    {memberships.map((membership) => {
                      const usageCounters = membership.membership_usage_counters || [];
                      const isScheduledForCancel = membership.cancel_at_period_end || !!membership.cancel_at;
                      const isLocked = !!membership.locked_until && new Date(membership.locked_until) > new Date();

                      // Determine card border color based on status
                      const cardBorderColor = isScheduledForCancel
                        ? '#ef4444'
                        : 'rgba(255,255,255,0.07)';

                      // Icon: steel circle; scheduled-cancel gets a red stroke (no warm fill)
                      const iconTextColor = isScheduledForCancel ? '#EF4444' : '#9BDDFF';

                      return (
                        <View key={membership.id} style={[styles.activeMembershipCard, { borderColor: cardBorderColor }]}>
                          {/* Header Row */}
                          <View style={styles.activeMembershipHeader}>
                            <View style={styles.activeMembershipIcon}>
                              <View style={[styles.iconGradient, isScheduledForCancel && styles.iconGradientCancel]}>
                                <Ionicons
                                  name={isScheduledForCancel ? 'alert-circle' : 'checkmark-circle'}
                                  size={16}
                                  color={iconTextColor}
                                />
                              </View>
                            </View>
                            <View style={styles.activeMembershipInfo}>
                              <Text style={styles.activeMembershipName} numberOfLines={1}>
                                {membership.membership_type.name}
                              </Text>
                              <Text style={[
                                styles.activeMembershipRenewal,
                                isScheduledForCancel && styles.textRed,
                              ]}>
                                {membership.cancel_at ? (
                                  `Cancels ${formatDate(membership.cancel_at)}`
                                ) : isScheduledForCancel ? (
                                  `Cancels ${formatDate(membership.current_period_end)}`
                                ) : (
                                  `Renews ${formatDate(membership.current_period_end)}`
                                )}
                              </Text>
                              {isLocked && (
                                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                                  <Ionicons name="lock-closed" size={12} color="#9BDDFF" />
                                  <Text style={{ color: '#9BDDFF', fontSize: 12, marginLeft: 4 }}>
                                    Locked until {formatDate(membership.locked_until!)}
                                  </Text>
                                </View>
                              )}
                            </View>
                            <TouchableOpacity
                              style={styles.manageButton}
                              onPress={() => setShowManageMenu(showManageMenu === membership.id ? null : membership.id)}
                            >
                              <Text style={styles.manageButtonText}>Manage</Text>
                            </TouchableOpacity>
                          </View>

                          {/* Status Banner for Scheduled Cancel */}
                          {isScheduledForCancel && (
                            <View style={styles.statusBannerRed}>
                              <Text style={styles.statusBannerTextRed}>
                                {membership.cancel_at_term_end && membership.cancel_at
                                  ? `Ends at commitment term · ${formatDate(membership.cancel_at)}`
                                  : membership.cancel_at
                                    ? `Cancels on ${formatDate(membership.cancel_at)}`
                                    : 'Cancels at billing period end'}
                              </Text>
                              <TouchableOpacity
                                style={styles.statusBannerButtonBlue}
                                onPress={() => handleManageAction('resume', membership, athleteId!)}
                              >
                                <Text style={styles.statusBannerButtonTextBlue}>Keep Membership</Text>
                              </TouchableOpacity>
                            </View>
                          )}

                          {/* Services This Period */}
                          {(() => {
                            const typeGroupings = (membership.membership_type?.metadata?.service_groupings || []) as ServiceGrouping[];
                            const overrideGroupings = membership.service_groupings_override || [];

                            // If no service groupings, fall back to usage counters display
                            if (typeGroupings.length === 0 && usageCounters.length > 0) {
                              return (
                                <View style={styles.usageCountersContainer}>
                                  {usageCounters.map((counter) => {
                                    const isUnlimited = counter.visits_allocated === -1;
                                    const remaining = isUnlimited ? -1 : (counter.visits_allocated - counter.visits_used);
                                    return (
                                      <View key={counter.id} style={styles.usageCounterRow}>
                                        <View style={styles.usageCounterInfo}>
                                          <Text style={styles.usageCounterName} numberOfLines={1}>
                                            {counter.scope_name || 'All Classes'}
                                          </Text>
                                        </View>
                                        <View style={styles.usageCounterRight}>
                                          <Text style={[
                                            styles.usageRemaining,
                                            isUnlimited && { color: '#9BDDFF' },
                                            !isUnlimited && remaining === 0 && { color: '#EF4444' },
                                          ]}>
                                            {isUnlimited ? '∞' : `${remaining}/${counter.visits_allocated}`}
                                          </Text>
                                        </View>
                                      </View>
                                    );
                                  })}
                                </View>
                              );
                            }

                            if (typeGroupings.length === 0) return null;

                            return (
                              <View style={styles.usageCountersContainer}>
                                {typeGroupings.map((typeGrouping, idx) => {
                                  // Check for per-membership override
                                  const override = overrideGroupings.find(
                                    o => o.type === typeGrouping.type && o.id === typeGrouping.id
                                  );
                                  const effectiveGrouping = override || typeGrouping;
                                  const hasCustomLimit = !!override;

                                  // Determine unlimited status
                                  const isUnlimited = effectiveGrouping.is_unlimited ||
                                                      effectiveGrouping.visits_allocated === 'unlimited';

                                  // Get allocated amount
                                  const allocated = isUnlimited ? -1 : (parseInt(effectiveGrouping.visits_allocated) || 0);

                                  // Find usage counter for this service
                                  const counter = usageCounters.find(
                                    c => c.scope_type === effectiveGrouping.type && c.scope_id === effectiveGrouping.id
                                  );
                                  const used = counter?.visits_used || 0;
                                  const remaining = isUnlimited ? -1 : Math.max(0, allocated - used);

                                  return (
                                    <View key={`${effectiveGrouping.type}-${effectiveGrouping.id}-${idx}`} style={styles.usageCounterRow}>
                                      <View style={styles.usageCounterInfo}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                          {effectiveGrouping.color && (
                                            <View style={{
                                              width: 10,
                                              height: 10,
                                              borderRadius: 5,
                                              backgroundColor: effectiveGrouping.color,
                                            }} />
                                          )}
                                          <Text style={styles.usageCounterName} numberOfLines={1}>
                                            {effectiveGrouping.name}
                                          </Text>
                                          {hasCustomLimit && (
                                            <View style={{
                                              borderWidth: 1,
                                              borderColor: 'rgba(168, 85, 247, 0.5)',
                                              paddingHorizontal: 6,
                                              paddingVertical: 2,
                                              borderRadius: 4,
                                            }}>
                                              <Text style={{ color: '#A855F7', fontSize: 10, fontWeight: '600' }}>Custom</Text>
                                            </View>
                                          )}
                                        </View>
                                      </View>
                                      <View style={styles.usageCounterRight}>
                                        <Text style={[
                                          styles.usageRemaining,
                                          isUnlimited && { color: '#9BDDFF' },
                                          !isUnlimited && remaining === 0 && { color: '#EF4444' },
                                        ]}>
                                          {isUnlimited ? '∞' : `${remaining}/${allocated}`}
                                        </Text>
                                      </View>
                                    </View>
                                  );
                                })}
                              </View>
                            );
                          })()}

                          {/* Manage Menu */}
                          {showManageMenu === membership.id && (
                            <View style={styles.manageMenu}>
                              {isScheduledForCancel ? (
                                <TouchableOpacity
                                  style={styles.manageMenuItem}
                                  onPress={() => handleManageAction('resume', membership, athleteId!)}
                                >
                                  <Text style={styles.manageMenuText}>Keep Membership</Text>
                                </TouchableOpacity>
                              ) : (
                                <TouchableOpacity
                                  style={styles.manageMenuItem}
                                  onPress={() => handleManageAction('cancel', membership, athleteId!)}
                                >
                                  <Text style={[styles.manageMenuText, { color: '#F87171' }]}>
                                    Cancel Membership
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}

                {/* Available Memberships */}
                {renderPlanFinder((type) =>
                  memberships.some(m => m.membership_type_id === type.id) ? 'Active' : null
                )}
              </>
            )}
          </>
        ) : (
          <>
            {/* PACKAGES TAB */}
            {isParent && athleteDataList.length > 0 ? (
              <>
                {athleteDataList.map((athleteData) => (
                  <View key={athleteData.athleteId} style={styles.section}>
                    {/* Athlete Header */}
                    <View style={styles.athleteSectionHeader}>
                      <View style={[styles.athleteColorDot, { backgroundColor: athleteData.color }]} />
                      <Text style={styles.athleteSectionTitle}>
                        {athleteData.athleteName.toUpperCase()}'S PACKAGES
                      </Text>
                    </View>

                    {athleteData.packages.length > 0 ? (
                      athleteData.packages.map((pkg) => {
                        const usageCounters = pkg.usage_counters || [];

                        return (
                          <View key={pkg.id} style={[styles.activeMembershipCard, { borderLeftColor: athleteData.color, borderLeftWidth: 3 }]}>
                            {/* Header Row */}
                            <View style={styles.activeMembershipHeader}>
                              <View style={styles.activeMembershipIcon}>
                                <View style={styles.iconGradient}>
                                  <Ionicons name="checkmark-circle" size={16} color="#9BDDFF" />
                                </View>
                              </View>
                              <View style={styles.activeMembershipInfo}>
                                <Text style={styles.activeMembershipName} numberOfLines={1}>
                                  {pkg.package_type.name}
                                </Text>
                                <Text style={styles.activeMembershipRenewal}>
                                  Expires {formatDate(pkg.expiry_date)}
                                </Text>
                              </View>
                            </View>

                            {/* Usage Counters - same style as memberships */}
                            {usageCounters.length > 0 && (
                              <View style={styles.usageCountersContainer}>
                                {usageCounters.map((counter) => {
                                  const isUnlimited = counter.uses_allocated === null || counter.uses_allocated === -1;
                                  const remaining = isUnlimited ? '∞' : (counter.uses_allocated! - counter.uses_used);
                                  return (
                                    <View key={counter.id} style={styles.usageCounterRow}>
                                      <View style={styles.usageCounterInfo}>
                                        <Text style={styles.usageCounterName} numberOfLines={1}>
                                          {counter.scope_name || 'All Classes'}
                                        </Text>
                                        <Text style={styles.usageCounterStats}>
                                          {isUnlimited ? (
                                            <Text><Text style={styles.usageUsed}>{counter.uses_used}</Text> used</Text>
                                          ) : (
                                            <Text><Text style={styles.usageUsed}>{counter.uses_used}</Text> / {counter.uses_allocated} used</Text>
                                          )}
                                        </Text>
                                      </View>
                                      <View style={styles.usageCounterRight}>
                                        {isUnlimited ? (
                                          <Text style={styles.usageUnlimited}>∞</Text>
                                        ) : (
                                          <>
                                            <Text style={styles.usageRemaining}>{remaining}</Text>
                                            <Text style={styles.usageRemainingLabel}>left</Text>
                                          </>
                                        )}
                                      </View>
                                    </View>
                                  );
                                })}
                              </View>
                            )}

                            {/* Fallback if no usage counters */}
                            {usageCounters.length === 0 && (
                              <View style={styles.usageCountersContainer}>
                                <View style={styles.usageCounterRow}>
                                  <View style={styles.usageCounterInfo}>
                                    <Text style={styles.usageCounterName}>Sessions</Text>
                                    <Text style={styles.usageCounterStats}>
                                      {pkg.is_unlimited || pkg.uses_remaining === null
                                        ? 'Unlimited'
                                        : `${(pkg.uses_granted ?? 0) - (pkg.uses_remaining ?? 0)} / ${pkg.uses_granted ?? 0} used`
                                      }
                                    </Text>
                                  </View>
                                  <View style={styles.usageCounterRight}>
                                    {pkg.is_unlimited || pkg.uses_remaining === null ? (
                                      <Text style={styles.usageUnlimited}>∞</Text>
                                    ) : (
                                      <>
                                        <Text style={styles.usageRemaining}>{pkg.uses_remaining}</Text>
                                        <Text style={styles.usageRemainingLabel}>left</Text>
                                      </>
                                    )}
                                  </View>
                                </View>
                              </View>
                            )}
                          </View>
                        );
                      })
                    ) : (
                      <Text style={styles.noItemsText}>No active packages</Text>
                    )}
                  </View>
                ))}

                {/* Available Packages for Purchase (parent view) */}
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>AVAILABLE PACKAGES</Text>
                  {availablePackageTypes.length === 0 ? (
                    <Text style={styles.emptyText}>No packages available at this time.</Text>
                  ) : (
                    availablePackageTypes.map((type) => {
                      const classCount = type.uses ?? type.sessions_included;
                      const isUnlimitedPackage = type.is_unlimited || classCount === null;
                      const pricePerClass = type.price_amount && classCount && classCount > 0
                        ? (type.price_amount / 100) / classCount
                        : null;
                      const allocations = getPackageServiceAllocations(type);
                      const isGated = type.eligible === false;
                      return (
                        <TouchableOpacity
                          key={type.id}
                          style={styles.packageTypeCard}
                          onPress={() => {
                            if (isGated) return;
                            setSelectedItem(type);
                            setSelectedItemType('package');
                            setShowPurchaseModal(true);
                          }}
                          disabled={isGated}
                        >
                          <View style={styles.packageCardContent}>
                            {/* Top row: Price and class count */}
                            <View style={styles.packageTopRow}>
                              <View style={styles.packagePriceLeft}>
                                <Text style={styles.packagePriceValue}>
                                  {formatPrice(type.price_amount)}
                                </Text>
                                {!isUnlimitedPackage && pricePerClass && pricePerClass > 0 && (
                                  <Text style={styles.packagePricePerClass}>
                                    ${pricePerClass.toFixed(0)}/class
                                  </Text>
                                )}
                              </View>
                              <View style={styles.packageClassBadge}>
                                <Text style={styles.packageClassBadgeText}>
                                  {isUnlimitedPackage ? '∞ classes' : `${classCount} ${classCount === 1 ? 'class' : 'classes'}`}
                                </Text>
                              </View>
                            </View>

                            {/* Package name */}
                            <Text style={styles.packageCardName} numberOfLines={2}>
                              {type.name}
                            </Text>

                            {/* Description */}
                            {type.description ? (
                              <Text style={styles.packageCardDescription} numberOfLines={2}>
                                {type.description}
                              </Text>
                            ) : (
                              <View style={{ marginBottom: 8 }} />
                            )}

                            {/* Service allocations */}
                            <View style={styles.packageAllocations}>
                              {allocations.map((alloc, index) => (
                                <View key={index} style={styles.packageAllocationRow}>
                                  <Text style={styles.packageAllocationName} numberOfLines={1}>
                                    {alloc.name}
                                  </Text>
                                  <Text style={[
                                    styles.packageAllocationVisits,
                                    alloc.isUnlimited && styles.packageAllocationUnlimited
                                  ]}>
                                    {alloc.visits}
                                  </Text>
                                </View>
                              ))}
                            </View>
                            {isGated && type.ineligible_message && (
                              <Text style={{ marginTop: 8, fontSize: 12, color: '#F59E0B' }}>
                                {type.ineligible_message}
                              </Text>
                            )}
                          </View>
                        </TouchableOpacity>
                      );
                    })
                  )}
                </View>
              </>
            ) : (
              <>
                {/* REGULAR ATHLETE VIEW: Active Packages - same style as memberships */}
                {packages.length > 0 && (
                  <View style={styles.section}>
                    <Text style={styles.sectionTitle}>YOUR PACKAGES</Text>
                    {packages.map((pkg) => {
                      const usageCounters = pkg.usage_counters || [];

                      return (
                        <View key={pkg.id} style={styles.activeMembershipCard}>
                          {/* Header Row */}
                          <View style={styles.activeMembershipHeader}>
                            <View style={styles.activeMembershipIcon}>
                              <View style={styles.iconGradient}>
                                <Ionicons name="checkmark-circle" size={16} color="#9BDDFF" />
                              </View>
                            </View>
                            <View style={styles.activeMembershipInfo}>
                              <Text style={styles.activeMembershipName} numberOfLines={1}>
                                {pkg.package_type.name}
                              </Text>
                              <Text style={styles.activeMembershipRenewal}>
                                Expires {formatDate(pkg.expiry_date)}
                              </Text>
                            </View>
                          </View>

                          {/* Usage Counters - same style as memberships */}
                          {usageCounters.length > 0 && (
                            <View style={styles.usageCountersContainer}>
                              {usageCounters.map((counter) => {
                                const isUnlimited = counter.uses_allocated === null || counter.uses_allocated === -1;
                                const remaining = isUnlimited ? '∞' : (counter.uses_allocated! - counter.uses_used);
                                const progressPercent = isUnlimited ? 0 : Math.min(100, (counter.uses_used / counter.uses_allocated!) * 100);
                                return (
                                  <View key={counter.id} style={styles.usageCounterRow}>
                                    <View style={styles.usageCounterInfo}>
                                      <Text style={styles.usageCounterName} numberOfLines={1}>
                                        {counter.scope_name || 'All Classes'}
                                      </Text>
                                      <Text style={styles.usageCounterStats}>
                                        {isUnlimited ? (
                                          <Text><Text style={styles.usageUsed}>{counter.uses_used}</Text> used</Text>
                                        ) : (
                                          <Text><Text style={styles.usageUsed}>{counter.uses_used}</Text> / {counter.uses_allocated} used</Text>
                                        )}
                                      </Text>
                                    </View>
                                    <View style={styles.usageCounterRight}>
                                      {isUnlimited ? (
                                        <Text style={styles.usageUnlimited}>∞</Text>
                                      ) : (
                                        <>
                                          <Text style={styles.usageRemaining}>{remaining}</Text>
                                          <Text style={styles.usageRemainingLabel}>left</Text>
                                        </>
                                      )}
                                    </View>
                                  </View>
                                );
                              })}
                            </View>
                          )}

                          {/* Fallback if no usage counters */}
                          {usageCounters.length === 0 && (
                            <View style={styles.usageCountersContainer}>
                              <View style={styles.usageCounterRow}>
                                <View style={styles.usageCounterInfo}>
                                  <Text style={styles.usageCounterName}>Sessions</Text>
                                  <Text style={styles.usageCounterStats}>
                                    {pkg.is_unlimited || pkg.uses_remaining === null
                                      ? 'Unlimited'
                                      : `${(pkg.uses_granted ?? 0) - (pkg.uses_remaining ?? 0)} / ${pkg.uses_granted ?? 0} used`
                                    }
                                  </Text>
                                </View>
                                <View style={styles.usageCounterRight}>
                                  {pkg.is_unlimited || pkg.uses_remaining === null ? (
                                    <Text style={styles.usageUnlimited}>∞</Text>
                                  ) : (
                                    <>
                                      <Text style={styles.usageRemaining}>{pkg.uses_remaining}</Text>
                                      <Text style={styles.usageRemainingLabel}>left</Text>
                                    </>
                                  )}
                                </View>
                              </View>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}

                {/* Available Packages */}
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>PACKAGES</Text>
                  {availablePackageTypes.length === 0 ? (
                    <Text style={styles.emptyText}>No packages available at this time.</Text>
                  ) : (
                    availablePackageTypes.map((type) => {
                      // Use 'uses' column (null = unlimited), fallback to sessions_included
                      const classCount = type.uses ?? type.sessions_included;
                      const isUnlimitedPackage = type.is_unlimited || classCount === null;
                      const pricePerClass = type.price_amount && classCount && classCount > 0
                        ? (type.price_amount / 100) / classCount
                        : null;
                      const allocations = getPackageServiceAllocations(type);
                      const isGated = type.eligible === false;
                      return (
                        <TouchableOpacity
                          key={type.id}
                          style={styles.packageTypeCard}
                          onPress={() => {
                            if (isGated) return;
                            setSelectedItem(type);
                            setSelectedItemType('package');
                            setShowPurchaseModal(true);
                          }}
                          disabled={isGated}
                        >
                          <View style={styles.packageCardContent}>
                            {/* Top row: Price and class count */}
                            <View style={styles.packageTopRow}>
                              <View style={styles.packagePriceLeft}>
                                <Text style={styles.packagePriceValue}>
                                  {formatPrice(type.price_amount)}
                                </Text>
                                {!isUnlimitedPackage && pricePerClass && pricePerClass > 0 && (
                                  <Text style={styles.packagePricePerClass}>
                                    ${pricePerClass.toFixed(0)}/class
                                  </Text>
                                )}
                              </View>
                              <View style={styles.packageClassBadge}>
                                <Text style={styles.packageClassBadgeText}>
                                  {isUnlimitedPackage ? '∞ classes' : `${classCount} ${classCount === 1 ? 'class' : 'classes'}`}
                                </Text>
                              </View>
                            </View>

                            {/* Package name */}
                            <Text style={styles.packageCardName} numberOfLines={2}>
                              {type.name}
                            </Text>

                            {/* Description */}
                            {type.description ? (
                              <Text style={styles.packageCardDescription} numberOfLines={2}>
                                {type.description}
                              </Text>
                            ) : (
                              <View style={{ marginBottom: 8 }} />
                            )}

                            {/* Service allocations */}
                            <View style={styles.packageAllocations}>
                              {allocations.map((alloc, index) => (
                                <View key={index} style={styles.packageAllocationRow}>
                                  <Text style={styles.packageAllocationName} numberOfLines={1}>
                                    {alloc.name}
                                  </Text>
                                  <Text style={[
                                    styles.packageAllocationVisits,
                                    alloc.isUnlimited && styles.packageAllocationUnlimited
                                  ]}>
                                    {alloc.visits}
                                  </Text>
                                </View>
                              ))}
                            </View>
                            {isGated && type.ineligible_message && (
                              <Text style={{ marginTop: 8, fontSize: 12, color: '#F59E0B' }}>
                                {type.ineligible_message}
                              </Text>
                            )}
                          </View>
                        </TouchableOpacity>
                      );
                    })
                  )}
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>

      {/* Purchase Modal */}
      <Modal
        visible={showPurchaseModal}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setShowPurchaseModal(false);
          setPurchaseForAthleteId(null);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.purchaseModal}>
            {/* Modal Header */}
            <View style={styles.purchaseModalHeader}>
              <View style={[
                styles.purchaseModalBadge,
                selectedItemType === 'membership' && styles.purchaseModalBadgeMembership
              ]}>
                <Text style={[
                  styles.purchaseModalBadgeText,
                  selectedItemType === 'membership' && { color: '#9BDDFF' }
                ]}>
                  {selectedItemType === 'membership' ? 'Membership' : 'Credit'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.purchaseModalClose}
                onPress={() => {
                  setShowPurchaseModal(false);
                  setPurchaseForAthleteId(null);
                }}
              >
                <Ionicons name="close" size={20} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            {/* Modal Content */}
            <ScrollView style={styles.purchaseModalContent}>
              {selectedItem && (
                <>
                  {/* Name and Price - at top for packages */}
                  <View style={styles.purchaseModalNamePrice}>
                    <Text style={styles.purchaseModalName}>{selectedItem.name}</Text>
                    <View style={styles.purchaseModalPriceRow}>
                      <Text style={styles.purchaseModalPrice}>
                        {formatPrice(
                          selectedItemType === 'membership' ? effectivePriceCents : selectedItem.price_amount,
                        )}
                      </Text>
                      {selectedItemType === 'membership' && (
                        <Text style={styles.purchaseModalPricePeriod}>
                          {getBillingPeriodShort((selectedItem as MembershipType).billing_period)}
                        </Text>
                      )}
                    </View>
                    {selectedItemType === 'membership' && (selectedItem as MembershipType).billing_period && (
                      <Text style={styles.purchaseModalBillingNote}>
                        {getBillingPeriodText((selectedItem as MembershipType).billing_period)}
                      </Text>
                    )}
                    {selectedItemType === 'package' && (() => {
                      const pkg = selectedItem as PackageType;
                      const allocations = getPackageServiceAllocations(pkg);
                      // Summarize: count total visits or show "Multiple categories" if mixed
                      const allUnlimited = allocations.every(a => a.isUnlimited);
                      const noneUnlimited = allocations.every(a => !a.isUnlimited);
                      let summary = '';
                      if (allUnlimited) {
                        summary = 'Unlimited classes';
                      } else if (noneUnlimited) {
                        const totalVisits = allocations.reduce((sum, a) => sum + parseInt(a.visits || '0'), 0);
                        summary = `${totalVisits} ${totalVisits === 1 ? 'class' : 'classes'} total`;
                      } else {
                        // Mixed - some unlimited, some not
                        summary = `${allocations.length} service ${allocations.length === 1 ? 'category' : 'categories'}`;
                      }
                      return (
                        <Text style={styles.purchaseModalBillingNote}>
                          {summary}
                          {pkg.expiry_days ? ` • Valid for ${pkg.expiry_days} days` : ''}
                        </Text>
                      );
                    })()}
                  </View>

                  {/* Choose your plan — first thing under the price, before any
                      description, so the commitment discounts are never buried. */}
                  {selectedItemType === 'membership' && selectedMembershipTiers.length > 0 && (() => {
                    const membershipItem = selectedItem as MembershipType;
                    const baseDollars = (membershipItem.price_amount ?? 0) / 100;
                    const bestSave = Math.max(
                      ...selectedMembershipTiers.map((o: any) => baseDollars - o.price_amount / 100),
                    );
                    return (
                      <View style={styles.planPicker}>
                        <Text style={styles.planPickerTitle}>Choose your plan</Text>

                        {/* Month-to-month (the membership's base price) */}
                        <TouchableOpacity
                          onPress={() => setSelectedPricingOptionId(null)}
                          activeOpacity={0.8}
                          style={[styles.planOption, selectedPricingOptionId === null && styles.planOptionSelected]}
                        >
                          <Ionicons
                            name={selectedPricingOptionId === null ? 'radio-button-on' : 'radio-button-off'}
                            size={22}
                            color={selectedPricingOptionId === null ? '#9BDDFF' : '#4b5563'}
                          />
                          <View style={styles.planOptionMain}>
                            <Text style={styles.planOptionLabel}>Month-to-month</Text>
                            <Text style={styles.planOptionSub}>Cancel anytime</Text>
                          </View>
                          <Text style={styles.planOptionPrice}>
                            ${baseDollars.toFixed(0)}
                            <Text style={styles.planOptionPricePeriod}>/mo</Text>
                          </Text>
                        </TouchableOpacity>

                        {/* Commitment tiers */}
                        {selectedMembershipTiers.map((o: any) => {
                          const monthly = o.price_amount / 100;
                          const save = baseDollars - monthly;
                          const selected = selectedPricingOptionId === o.id;
                          const isBest = save > 0 && save === bestSave;
                          return (
                            <TouchableOpacity
                              key={o.id}
                              onPress={() => setSelectedPricingOptionId(o.id)}
                              activeOpacity={0.8}
                              style={[styles.planOption, selected && styles.planOptionSelected]}
                            >
                              <Ionicons
                                name={selected ? 'radio-button-on' : 'radio-button-off'}
                                size={22}
                                color={selected ? '#9BDDFF' : '#4b5563'}
                              />
                              <View style={styles.planOptionMain}>
                                <View style={styles.planOptionLabelRow}>
                                  <Text style={styles.planOptionLabel}>{o.label}</Text>
                                  {isBest && (
                                    <View style={styles.planBestPill}>
                                      <Text style={styles.planBestPillText}>BEST VALUE</Text>
                                    </View>
                                  )}
                                </View>
                                <Text style={styles.planOptionSub}>
                                  {o.commitment_months}-month lock
                                  {save > 0 ? ` · save $${save.toFixed(0)}/mo` : ''}
                                </Text>
                              </View>
                              <View style={styles.planOptionPriceCol}>
                                {save > 0 && (
                                  <Text style={styles.planOptionStrike}>${baseDollars.toFixed(0)}</Text>
                                )}
                                <Text style={styles.planOptionPrice}>
                                  ${monthly.toFixed(0)}
                                  <Text style={styles.planOptionPricePeriod}>/mo</Text>
                                </Text>
                              </View>
                            </TouchableOpacity>
                          );
                        })}

                        {/* Consent — only for a commitment tier */}
                        {selectedTier && (
                          <TouchableOpacity
                            onPress={() => setCommitmentConsent(v => !v)}
                            style={styles.planConsentRow}
                            activeOpacity={0.8}
                          >
                            <Ionicons
                              name={commitmentConsent ? 'checkbox' : 'square-outline'}
                              size={20}
                              color={commitmentConsent ? '#9BDDFF' : '#9CA3AF'}
                            />
                            <Text style={styles.planConsentText}>
                              I agree to a {selectedTier.commitment_months}-month commitment, billed monthly.
                              I can't cancel before the term ends, and it renews for another term unless I cancel.
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })()}

                  <View style={styles.purchaseModalDivider} />

                  {/* Description */}
                  {selectedItem.description && (
                    <>
                      <View style={styles.purchaseModalDivider} />
                      <Text style={styles.purchaseModalDescription}>
                        {selectedItem.description}
                      </Text>
                    </>
                  )}

                  {/* What's Included */}
                  {(() => {
                    const allocations = selectedItemType === 'membership'
                      ? getMembershipServiceAllocations(selectedItem as MembershipType)
                      : getPackageServiceAllocations(selectedItem as PackageType);
                    return (
                      <View style={styles.purchaseModalValidFor}>
                        <View style={styles.purchaseModalValidForHeader}>
                          <Ionicons name="checkmark-circle" size={16} color="#10B981" />
                          <Text style={styles.purchaseModalValidForTitle}>What's Included</Text>
                        </View>
                        <View style={styles.purchaseModalValidForList}>
                          {allocations.map((alloc, index) => (
                            <View key={index} style={styles.purchaseModalAllocationItem}>
                              <Text style={styles.purchaseModalAllocationName}>{alloc.name}</Text>
                              <Text style={[
                                styles.purchaseModalAllocationVisits,
                                alloc.isUnlimited && styles.purchaseModalAllocationUnlimited
                              ]}>
                                {alloc.isUnlimited ? '∞' : `${alloc.visits} visits`}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    );
                  })()}

                  {/* Value info for packages */}
                  {selectedItemType === 'package' && (() => {
                    const pkg = selectedItem as PackageType;
                    const classCount = pkg.uses ?? pkg.sessions_included ?? 0;
                    if (pkg.price_amount && pkg.price_amount > 0 && classCount > 0) {
                      return (
                        <View style={styles.purchaseModalValue}>
                          <View style={styles.purchaseModalValueHeader}>
                            <Ionicons name="information-circle" size={16} color="#9BDDFF" />
                            <Text style={styles.purchaseModalValueTitle}>Value</Text>
                          </View>
                          <Text style={styles.purchaseModalValueText}>
                            ${((pkg.price_amount / 100) / classCount).toFixed(2)} per class
                          </Text>
                        </View>
                      );
                    }
                    return null;
                  })()}

                  {/* Parent: Athlete Selection */}
                  {isParent && linkedAthletes.length > 0 && (
                    <View style={styles.purchaseModalAthleteSection}>
                      <View style={styles.purchaseModalValidForHeader}>
                        <Ionicons name="person" size={16} color="#9BDDFF" />
                        <Text style={styles.purchaseModalValidForTitle}>Purchase For</Text>
                      </View>
                      <View style={styles.purchaseModalAthleteList}>
                        {linkedAthletes.map((athlete) => {
                          const isSelected = purchaseForAthleteId === athlete.athlete_id;
                          return (
                            <TouchableOpacity
                              key={athlete.athlete_id}
                              style={[
                                styles.purchaseModalAthleteOption,
                                isSelected && styles.purchaseModalAthleteOptionSelected,
                              ]}
                              onPress={() => setPurchaseForAthleteId(athlete.athlete_id)}
                            >
                              <View style={[styles.purchaseModalAthleteDot, { backgroundColor: athlete.color }]} />
                              <Text style={[
                                styles.purchaseModalAthleteName,
                                isSelected && styles.purchaseModalAthleteNameSelected,
                              ]}>
                                {athlete.first_name} {athlete.last_name}
                              </Text>
                              {isSelected && (
                                <Ionicons name="checkmark-circle" size={18} color="#9BDDFF" />
                              )}
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  {/* Promo code — paid items only */}
                  {selectedItem.price_amount && selectedItem.price_amount > 0 ? (
                    <View style={styles.purchaseModalAthleteSection}>
                      <View style={styles.purchaseModalValidForHeader}>
                        <Ionicons name="pricetag" size={16} color="#FCD34D" />
                        <Text style={styles.purchaseModalValidForTitle}>Promo code</Text>
                      </View>

                      {appliedCoupon ? (
                        // Applied state — show savings + remove action
                        <View style={styles.couponAppliedRow}>
                          <View style={styles.couponAppliedInfo}>
                            <View style={styles.couponAppliedHeader}>
                              <Ionicons name="checkmark-circle" size={16} color="#10B981" />
                              <Text style={styles.couponAppliedCode}>{appliedCoupon.code}</Text>
                            </View>
                            <Text style={styles.couponAppliedSavings}>
                              {appliedCoupon.discount_percent != null
                                ? `${appliedCoupon.discount_percent}% off`
                                : `${formatPrice(appliedCoupon.discount_off_cents || appliedCoupon.discount_amount_cents)} off`}
                              {selectedItemType === 'membership' && appliedCoupon.duration !== 'forever' && (
                                <Text style={styles.couponAppliedDuration}>
                                  {appliedCoupon.duration === 'once'
                                    ? ' · first invoice'
                                    : ` · ${appliedCoupon.duration_in_months ?? ''} months`}
                                </Text>
                              )}
                            </Text>
                          </View>
                          <TouchableOpacity onPress={removeCoupon} style={styles.couponRemoveBtn}>
                            <Ionicons name="close" size={16} color="#9CA3AF" />
                          </TouchableOpacity>
                        </View>
                      ) : (
                        // Input state
                        <>
                          <View style={styles.couponInputRow}>
                            <TextInput
                              style={styles.couponInput}
                              value={couponInput}
                              onChangeText={(text) => {
                                setCouponInput(text);
                                if (couponError) setCouponError(null);
                              }}
                              placeholder="Enter code"
                              placeholderTextColor="#6B7280"
                              autoCapitalize="characters"
                              autoCorrect={false}
                              editable={!couponApplying}
                              returnKeyType="done"
                              onSubmitEditing={applyCoupon}
                            />
                            <TouchableOpacity
                              style={[
                                styles.couponApplyBtn,
                                (!couponInput.trim() || couponApplying) && styles.couponApplyBtnDisabled,
                              ]}
                              onPress={applyCoupon}
                              disabled={!couponInput.trim() || couponApplying}
                            >
                              {couponApplying ? (
                                <ActivityIndicator size="small" color="#9CA3AF" />
                              ) : (
                                <Text style={styles.couponApplyBtnText}>Apply</Text>
                              )}
                            </TouchableOpacity>
                          </View>
                          {couponError && (
                            <Text style={styles.couponErrorText}>{couponError}</Text>
                          )}
                        </>
                      )}
                    </View>
                  ) : null}

                  {/* Total recap — only when a discount is in play */}
                  {appliedCoupon && selectedItem.price_amount && selectedItem.price_amount > 0 ? (
                    <View style={styles.totalRecap}>
                      <View style={styles.totalRecapRow}>
                        <Text style={styles.totalRecapLabel}>Subtotal</Text>
                        <Text style={styles.totalRecapValue}>
                          {formatPrice(
                            selectedItemType === 'membership' ? effectivePriceCents : selectedItem.price_amount,
                          )}
                        </Text>
                      </View>
                      <View style={styles.totalRecapRow}>
                        <Text style={styles.totalRecapDiscountLabel}>Discount ({appliedCoupon.code})</Text>
                        <Text style={styles.totalRecapDiscountValue}>−{formatPrice(appliedCoupon.discount_amount_cents)}</Text>
                      </View>
                      <View style={styles.totalRecapDivider} />
                      <View style={styles.totalRecapRow}>
                        <Text style={styles.totalRecapTotalLabel}>Total today</Text>
                        <Text style={styles.totalRecapTotalValue}>
                          {formatPrice(appliedCoupon.new_amount_cents)}
                          {selectedItemType === 'membership' && (
                            <Text style={styles.totalRecapPeriod}>
                              {getBillingPeriodShort((selectedItem as MembershipType).billing_period)}
                            </Text>
                          )}
                        </Text>
                      </View>
                    </View>
                  ) : null}
                </>
              )}
            </ScrollView>

            {/* Modal Footer */}
            <View style={styles.purchaseModalFooter}>
              {/* Show warning if parent hasn't selected athlete */}
              {isParent && linkedAthletes.length > 0 && !purchaseForAthleteId && (
                <Text style={styles.purchaseModalWarning}>Please select an athlete above</Text>
              )}
              {/* Show why this plan can't be bought for the athlete currently selected */}
              {purchaseForAthleteId && isSelectedItemGatedForAthlete && gatedMessageForSelectedAthlete && (
                <Text style={styles.purchaseModalWarning}>{gatedMessageForSelectedAthlete}</Text>
              )}
              {(() => {
                const needsConsent = selectedItemType === 'membership' && selectedPricingOptionId !== null;
                const buyDisabled = paymentInProgress || (isParent && linkedAthletes.length > 0 && !purchaseForAthleteId) || (needsConsent && !commitmentConsent) || isSelectedItemGatedForAthlete;
                return (
              <TouchableOpacity
                style={[
                  styles.purchaseButton,
                  buyDisabled && styles.purchaseButtonDisabled
                ]}
                onPress={confirmPlanThenPurchase}
                disabled={buyDisabled}
              >
                <View
                  style={[
                    styles.purchaseButtonGradient,
                    buyDisabled && styles.purchaseButtonGradientDisabled,
                  ]}
                >
                  {paymentInProgress ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[styles.purchaseButtonText, buyDisabled && styles.purchaseButtonTextDisabled]}>
                      {selectedItem?.price_amount && selectedItem.price_amount > 0
                        ? `Checkout - ${formatPrice(
                            appliedCoupon
                              ? appliedCoupon.new_amount_cents
                              : selectedItemType === 'membership'
                                ? effectivePriceCents
                                : selectedItem.price_amount,
                          )}`
                        : 'Get Now'}
                    </Text>
                  )}
                </View>
              </TouchableOpacity>
                );
              })()}
            </View>
          </View>
        </View>
      </Modal>

      {/* Cancel Membership Modal */}
      <Modal
        visible={showCancelModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowCancelModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.managementModalContent}>
            {/* Header */}
            <View style={styles.managementModalHeader}>
              <View style={styles.managementModalIconContainer}>
                <View style={styles.managementModalIcon}>
                  <Ionicons name="alert-circle" size={24} color="#EF4444" />
                </View>
              </View>
              <Text style={styles.managementModalTitle}>Cancel Membership</Text>
              <TouchableOpacity
                style={styles.managementModalCloseButton}
                onPress={() => setShowCancelModal(false)}
              >
                <Ionicons name="close" size={24} color="#9CA3AF" />
              </TouchableOpacity>
            </View>

            {/* Membership Info */}
            {selectedMembership && (
              <View style={styles.managementModalInfo}>
                <Text style={styles.managementModalMembershipName}>
                  {selectedMembership.membership_type.name}
                </Text>
                <Text style={styles.managementModalSubtext}>
                  Current period ends {formatDate(selectedMembership.current_period_end)}
                </Text>
                {!!selectedMembership.locked_until && new Date(selectedMembership.locked_until) > new Date() && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                    <Ionicons name="lock-closed" size={12} color="#9BDDFF" />
                    <Text style={{ color: '#9BDDFF', fontSize: 12, marginLeft: 4 }}>
                      {selectedMembership.commitment_months
                        ? `${selectedMembership.commitment_months}-month commitment · `
                        : ''}
                      locked until {formatDate(selectedMembership.locked_until)}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* Warning — commitment-aware: locked memberships can't stop billing
                mid-term; cancelling schedules the end at the commitment date. */}
            {selectedMembership && !!selectedMembership.locked_until && new Date(selectedMembership.locked_until) > new Date() ? (
              <View style={[styles.managementModalWarning, styles.managementModalWarningRed]}>
                <Ionicons name="warning" size={20} color="#EF4444" />
                <Text style={[styles.managementModalWarningText, styles.managementModalWarningTextRed]}>
                  This membership has a{selectedMembership.commitment_months ? ` ${selectedMembership.commitment_months}-month` : ''} commitment. Cancelling now stops it from renewing after the commitment ends on {formatDate(selectedMembership.locked_until)} — access and billing continue until then.
                </Text>
              </View>
            ) : (
              <View style={[styles.managementModalWarning, styles.managementModalWarningRed]}>
                <Ionicons name="warning" size={20} color="#EF4444" />
                <Text style={[styles.managementModalWarningText, styles.managementModalWarningTextRed]}>
                  Cancelling your membership will end your access to member benefits. This action cannot be undone after the billing period ends.
                </Text>
              </View>
            )}

            {/* Optional reason */}
            <View style={styles.managementModalInputContainer}>
              <Text style={styles.managementModalInputLabel}>Reason (optional)</Text>
              <TextInput
                style={styles.managementModalInput}
                placeholder="Help us improve by sharing your reason..."
                placeholderTextColor="#6B7280"
                value={cancelReason}
                onChangeText={setCancelReason}
                multiline
                numberOfLines={3}
              />
            </View>

            {/* Actions */}
            <View style={styles.managementModalActions}>
              <TouchableOpacity
                style={[styles.managementModalButton, styles.managementModalButtonDanger]}
                onPress={() => handleCancelMembership(false)}
                disabled={managementLoading}
              >
                {managementLoading ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.managementModalButtonDangerText}>
                    {selectedMembership && !!selectedMembership.locked_until && new Date(selectedMembership.locked_until) > new Date()
                      ? 'Cancel at Commitment End'
                      : 'Cancel at Period End'}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.managementModalButton}
                onPress={() => setShowCancelModal(false)}
                disabled={managementLoading}
              >
                <Text style={styles.managementModalButtonText}>Keep Membership</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#9CA3AF',
    fontSize: 14,
    marginTop: 16,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  backText: {
    color: '#9CA3AF',
    fontSize: 14,
    marginLeft: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 16,
  },
  titleFinder: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.4,
    marginBottom: 2,
  },
  titleSub: {
    fontSize: 13,
    color: '#8A8F98',
    marginBottom: 14,
  },

  // ---- Plan finder (memberships tab) ----
  finder: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  discRail: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 16,
    paddingRight: 16,
  },
  discPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    backgroundColor: '#0c1016',
  },
  discPillOn: {
    backgroundColor: '#1b2430',
    borderColor: '#2a3442',
  },
  discDot: {
    width: 8,
    height: 8,
    borderRadius: 99,
  },
  discPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#9ca3af',
  },
  discPillTextOn: {
    color: '#ffffff',
  },
  featuredPlan: {
    backgroundColor: '#0c1016',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 12,
  },
  featuredPlanRemote: {
    borderColor: 'rgba(245,169,107,0.5)',
  },
  featuredHead: {
    paddingHorizontal: 18,
    paddingTop: 18,
  },
  featuredBadge: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(155,221,255,0.5)',
    backgroundColor: 'transparent',
    marginBottom: 10,
  },
  featuredBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  featuredName: {
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: '#ffffff',
    marginBottom: 2,
  },
  featuredWho: {
    fontSize: 12.5,
    color: '#6b7280',
    lineHeight: 17,
  },
  coachLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  coachAvatar: {
    width: 34,
    height: 34,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1b2430',
    borderWidth: 1,
    borderColor: 'rgba(245,169,107,0.5)',
  },
  coachAvatarText: {
    fontWeight: '800',
    color: '#F5A96B',
    fontSize: 13,
  },
  coachName: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '700',
  },
  coachRole: {
    fontSize: 13,
    color: '#9ca3af',
  },
  featuredPriceRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 4,
  },
  featuredPrice: {
    fontSize: 42,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: '#ffffff',
    fontVariant: ['tabular-nums'],
  },
  featuredPer: {
    fontSize: 13,
    color: '#9ca3af',
    fontWeight: '700',
    paddingBottom: 7,
  },
  termRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  termBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  termLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6b7280',
    letterSpacing: 1.3,
  },
  termPrice: {
    fontSize: 16,
    fontWeight: '800',
    color: '#ffffff',
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  termSave: {
    fontSize: 10,
    fontWeight: '800',
    color: '#34d399',
    letterSpacing: 0.6,
    marginTop: 2,
  },
  includes: {
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: 8,
  },
  includeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  includeText: {
    fontSize: 13,
    color: '#9ca3af',
    flexShrink: 1,
  },
  includeHint: {
    marginLeft: 'auto',
    fontSize: 12.5,
    fontWeight: '700',
    color: '#6b7280',
  },
  featuredGated: {
    marginHorizontal: 18,
    marginTop: 12,
    fontSize: 12.5,
    color: '#FBBF24',
  },
  featuredCta: {
    marginHorizontal: 18,
    marginTop: 14,
    marginBottom: 18,
    borderRadius: 14,
    overflow: 'hidden',
  },
  featuredCtaInner: {
    paddingVertical: 15,
    alignItems: 'center',
    backgroundColor: '#9BDDFF',
  },
  featuredCtaInnerDisabled: {
    backgroundColor: '#1b2430',
    borderWidth: 1,
    borderColor: '#2a3442',
    borderRadius: 14,
  },
  featuredCtaText: {
    fontSize: 16,
    fontWeight: '800',
  },
  miniRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 14,
    marginBottom: 10,
    gap: 10,
  },
  miniRowDisabled: {
    opacity: 0.55,
  },
  miniMain: {
    flex: 1,
  },
  miniName: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#ffffff',
  },
  miniSub: {
    fontSize: 12,
    color: '#6b7280',
    marginTop: 2,
  },
  miniGated: {
    fontSize: 12,
    color: '#FBBF24',
    marginTop: 4,
  },
  miniRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  miniPrice: {
    fontSize: 18,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  miniPer: {
    fontSize: 11,
    color: '#6b7280',
    fontWeight: '700',
  },
  finderCaption: {
    fontSize: 11,
    color: '#6b7280',
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 8,
    lineHeight: 16,
  },

  tabContainer: {
    marginTop: 4,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 100,
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#e5e7eb',
    letterSpacing: 2,
    marginBottom: 12,
  },
  // Parent View - Athlete Section Styles
  athleteSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  athleteColorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  athleteSectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#e5e7eb',
    letterSpacing: 2,
  },
  noItemsText: {
    fontSize: 14,
    color: '#6B7280',
    fontStyle: 'italic',
    paddingVertical: 12,
    paddingHorizontal: 4,
  },
  emptyText: {
    fontSize: 14,
    color: '#9CA3AF',
    textAlign: 'center',
    paddingVertical: 48,
  },
  // Active Membership Card
  activeMembershipCard: {
    backgroundColor: '#0c1016',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    position: 'relative',
    marginBottom: 8,
  },
  activeMembershipHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  activeMembershipIcon: {
    marginRight: 12,
  },
  iconGradient: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#1b2430',
    borderWidth: 1,
    borderColor: '#2a3442',
  },
  iconGradientCancel: {
    backgroundColor: 'transparent',
    borderColor: '#EF4444',
  },
  activeMembershipInfo: {
    flex: 1,
  },
  activeMembershipName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  activeMembershipRenewal: {
    fontSize: 12,
    color: '#9CA3AF',
    marginTop: 2,
  },
  manageButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  manageButtonText: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  manageMenu: {
    position: 'absolute',
    top: 48,
    right: 8,
    backgroundColor: '#0c1016',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    width: 160,
    zIndex: 100,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 10,
    elevation: 10,
  },
  manageMenuItem: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  manageMenuText: {
    fontSize: 14,
    color: '#FFFFFF',
  },
  manageMenuDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  // Status text colors
  textYellow: {
    color: '#EAB308',
  },
  textOrange: {
    color: '#F97316',
  },
  textRed: {
    color: '#EF4444',
  },
  // Status Banners
  statusBannerRed: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#ef4444',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusBannerTextRed: {
    fontSize: 12,
    color: '#EF4444',
    flex: 1,
    marginRight: 8,
  },
  statusBannerButtonBlue: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(155,221,255,0.5)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  statusBannerButtonTextBlue: {
    fontSize: 12,
    color: '#9BDDFF',
    fontWeight: '500',
  },
  // Usage Counters
  usageCountersContainer: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  usageCounterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  usageCounterInfo: {
    flex: 1,
    marginRight: 12,
  },
  usageCounterName: {
    fontSize: 14,
    fontWeight: '500',
    color: '#E5E7EB',
    marginBottom: 2,
  },
  usageCounterStats: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  usageUsed: {
    color: '#9BDDFF',
    fontWeight: '600',
  },
  usageCounterRight: {
    alignItems: 'flex-end',
    minWidth: 50,
  },
  usageRemaining: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#9BDDFF',
  },
  usageRemainingLabel: {
    fontSize: 10,
    color: '#9CA3AF',
    marginTop: -2,
  },
  usageUnlimited: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#34d399',
  },
  usageProgressBar: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 4,
  },
  usageProgressFill: {
    height: '100%',
    backgroundColor: '#9BDDFF',
    borderRadius: 2,
  },
  // Package Entitlements List (web app style)
  packageEntitlementsList: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  packageEntitlementRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  packageEntitlementName: {
    fontSize: 13,
    color: '#E5E7EB',
    flex: 1,
  },
  packageEntitlementVisits: {
    fontSize: 13,
    color: '#9BDDFF',
    fontWeight: '500',
  },
  packageEntitlementUnlimited: {
    color: '#10B981',
    fontSize: 16,
  },
  // Membership Type Card
  // Compact membership list row (one per membership; scannable with many types)
  membershipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    backgroundColor: '#0c1016',
    marginBottom: 10,
  },
  membershipRowDisabled: {
    opacity: 0.5,
  },
  membershipRowMain: {
    flex: 1,
    minWidth: 0,
  },
  membershipRowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  membershipRowName: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  membershipRowActivePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.5)',
  },
  membershipRowActivePillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#34D399',
  },
  membershipRowSubline: {
    marginTop: 3,
    fontSize: 12,
    color: '#9CA3AF',
  },
  membershipRowGated: {
    marginTop: 4,
    fontSize: 11,
    color: '#F59E0B',
  },
  membershipRowPriceCol: {
    alignItems: 'flex-end',
  },
  membershipRowFrom: {
    fontSize: 10,
    color: '#6B7280',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  membershipRowPrice: {
    fontSize: 16,
    fontWeight: '700',
    color: '#9BDDFF',
  },
  membershipRowPeriod: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
  },
  // Active Package Card
  activePackageCard: {
    backgroundColor: '#0c1016',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    marginBottom: 8,
  },
  activePackageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  activePackageIcon: {
    marginRight: 12,
  },
  activePackageInfo: {
    flex: 1,
  },
  activePackageName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  activePackageExpiry: {
    fontSize: 12,
    color: '#9CA3AF',
    marginTop: 2,
  },
  activePackageUsageRight: {
    alignItems: 'flex-end',
  },
  activePackageUsesRemaining: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#9BDDFF',
  },
  activePackageUsesLabel: {
    fontSize: 10,
    color: '#9CA3AF',
  },
  activePackageProgress: {
    marginTop: 12,
  },
  activePackageProgressText: {
    fontSize: 11,
    color: '#9CA3AF',
    marginTop: 4,
    textAlign: 'right',
  },
  activePackageValidFor: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  activePackageValidForLabel: {
    fontSize: 11,
    color: '#9CA3AF',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  activePackageValidForList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  activePackageValidForItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(155,221,255,0.4)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  activePackageValidForName: {
    fontSize: 12,
    color: '#9BDDFF',
    fontWeight: '500',
  },
  activePackageValidForVisits: {
    fontSize: 11,
    color: '#9CA3AF',
    marginLeft: 4,
  },
  // Package Type Cards
  packageTypeCard: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    marginBottom: 12,
    backgroundColor: '#0c1016',
  },
  packageCardContent: {
    width: '100%',
  },
  packageTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  packagePriceLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  packagePriceValue: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: '#ffffff',
    fontVariant: ['tabular-nums'],
  },
  packageClassBadge: {
    borderWidth: 1,
    borderColor: 'rgba(155,221,255,0.5)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  packageClassBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: '#9BDDFF',
  },
  packageCardName: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  packageCardDescription: {
    fontSize: 13,
    color: '#9CA3AF',
    marginBottom: 12,
    lineHeight: 18,
  },
  packageAllocations: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
    paddingTop: 12,
    gap: 8,
  },
  packageAllocationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  packageAllocationName: {
    fontSize: 14,
    color: '#E5E7EB',
    flex: 1,
  },
  packageAllocationVisits: {
    fontSize: 14,
    fontWeight: '600',
    color: '#9BDDFF',
  },
  packageAllocationUnlimited: {
    fontSize: 18,
  },
  packagePricePerClass: {
    fontSize: 12,
    color: '#9CA3AF',
    marginTop: 4,
  },
  // Purchase Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  purchaseModal: {
    backgroundColor: '#0c1016',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    maxHeight: '90%',
  },
  purchaseModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  purchaseModalBadge: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  purchaseModalBadgeMembership: {
    borderColor: 'rgba(155,221,255,0.5)',
  },
  purchaseModalBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
    textTransform: 'uppercase',
    color: '#9ca3af',
  },
  purchaseModalClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#1b2430',
    justifyContent: 'center',
    alignItems: 'center',
  },
  purchaseModalContent: {
    backgroundColor: '#0c1016',
  },
  purchaseModalMain: {
    padding: 24,
  },
  purchaseModalClassCount: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  purchaseModalClassNumber: {
    fontSize: 48,
    fontWeight: 'bold',
    color: '#ffffff',
  },
  purchaseModalClassLabel: {
    fontSize: 20,
    fontWeight: '600',
    color: '#9CA3AF',
    marginLeft: 8,
  },
  purchaseModalBillingNote: {
    fontSize: 14,
    color: '#9CA3AF',
    marginTop: 4,
  },
  purchaseModalDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  purchaseModalNamePrice: {
    padding: 24,
  },
  purchaseModalName: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: '#ffffff',
    marginBottom: 8,
  },
  purchaseModalPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  purchaseModalPrice: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: '#ffffff',
    fontVariant: ['tabular-nums'],
  },
  purchaseModalPricePeriod: {
    fontSize: 16,
    color: '#9CA3AF',
    marginLeft: 4,
  },
  // Plan picker inside the (light) purchase sheet
  planPicker: {
    paddingHorizontal: 24,
    paddingBottom: 20,
  },
  planPickerTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6b7280',
    textTransform: 'uppercase',
    letterSpacing: 1.3,
    marginBottom: 10,
  },
  planOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    backgroundColor: 'transparent',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
    marginBottom: 10,
  },
  planOptionSelected: {
    borderColor: '#9BDDFF',
    backgroundColor: '#1b2430',
  },
  planOptionMain: {
    flex: 1,
    minWidth: 0,
  },
  planOptionLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  planOptionLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
  },
  planOptionSub: {
    marginTop: 2,
    fontSize: 12,
    color: '#9ca3af',
  },
  planBestPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.5)',
  },
  planBestPillText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
    color: '#34d399',
  },
  planOptionPriceCol: {
    alignItems: 'flex-end',
  },
  planOptionStrike: {
    fontSize: 11,
    color: '#6b7280',
    textDecorationLine: 'line-through',
  },
  planOptionPrice: {
    fontSize: 17,
    fontWeight: '800',
    color: '#ffffff',
    fontVariant: ['tabular-nums'],
  },
  planOptionPricePeriod: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6b7280',
  },
  planConsentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 2,
  },
  planConsentText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: '#9ca3af',
  },
  purchaseModalDescription: {
    fontSize: 13.5,
    color: '#9ca3af',
    lineHeight: 20,
    padding: 24,
  },
  purchaseModalValidFor: {
    margin: 24,
    marginTop: 0,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    backgroundColor: 'transparent',
  },
  purchaseModalValidForHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  purchaseModalValidForTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
    marginLeft: 8,
  },
  purchaseModalValidForList: {
    gap: 8,
  },
  purchaseModalValidForItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  purchaseModalValidForDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
    marginRight: 10,
  },
  purchaseModalValidForText: {
    fontSize: 14,
    color: '#9ca3af',
  },
  purchaseModalAllocationItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  purchaseModalAllocationName: {
    fontSize: 14,
    color: '#d7e0ea',
    flex: 1,
  },
  purchaseModalAllocationVisits: {
    fontSize: 14,
    fontWeight: '700',
    color: '#9ca3af',
  },
  purchaseModalAllocationUnlimited: {
    color: '#34d399',
    fontSize: 18,
  },
  purchaseModalValue: {
    margin: 24,
    marginTop: 0,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    backgroundColor: 'transparent',
  },
  purchaseModalValueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  purchaseModalValueTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
    marginLeft: 8,
  },
  purchaseModalValueText: {
    fontSize: 14,
    color: '#9ca3af',
  },
  purchaseModalAthleteSection: {
    margin: 24,
    marginTop: 0,
  },
  purchaseModalAthleteList: {
    marginTop: 12,
    gap: 8,
  },
  purchaseModalAthleteOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    backgroundColor: 'transparent',
  },
  purchaseModalAthleteOptionSelected: {
    borderColor: '#9BDDFF',
    backgroundColor: '#1b2430',
  },
  purchaseModalAthleteDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 12,
  },
  purchaseModalAthleteName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    color: '#9ca3af',
  },
  purchaseModalAthleteNameSelected: {
    color: '#ffffff',
    fontWeight: '600',
  },
  purchaseModalWarning: {
    fontSize: 13,
    color: '#EF4444',
    textAlign: 'center',
    marginBottom: 12,
  },
  // ── Promo code section ─────────────────────────────────────────────
  couponInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  couponInput: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    backgroundColor: '#000000',
    fontSize: 14,
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  couponApplyBtn: {
    paddingHorizontal: 18,
    backgroundColor: '#9BDDFF',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 78,
  },
  couponApplyBtnDisabled: {
    backgroundColor: '#1b2430',
  },
  couponApplyBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  couponErrorText: {
    color: '#EF4444',
    fontSize: 12,
    marginTop: 8,
    fontWeight: '500',
  },
  couponAppliedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.5)',
    marginTop: 12,
  },
  couponAppliedInfo: { flex: 1 },
  couponAppliedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  couponAppliedCode: {
    fontSize: 14,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  couponAppliedSavings: {
    fontSize: 12,
    color: '#34d399',
    marginTop: 2,
    fontWeight: '700',
  },
  couponAppliedDuration: {
    fontWeight: '500',
    color: '#9ca3af',
  },
  couponRemoveBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1b2430',
  },
  // ── Total recap (only shows when a coupon is applied) ──────────────
  totalRecap: {
    margin: 24,
    marginTop: 0,
    padding: 16,
    borderRadius: 12,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  totalRecapRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingVertical: 4,
  },
  totalRecapLabel: {
    fontSize: 13,
    color: '#9ca3af',
    fontWeight: '500',
  },
  totalRecapValue: {
    fontSize: 14,
    color: '#d7e0ea',
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  totalRecapDiscountLabel: {
    fontSize: 13,
    color: '#34d399',
    fontWeight: '600',
  },
  totalRecapDiscountValue: {
    fontSize: 14,
    color: '#34d399',
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  totalRecapDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.07)',
    marginVertical: 8,
  },
  totalRecapTotalLabel: {
    fontSize: 15,
    color: '#ffffff',
    fontWeight: '700',
  },
  totalRecapTotalValue: {
    fontSize: 18,
    color: '#ffffff',
    fontWeight: '800',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  totalRecapPeriod: {
    fontSize: 13,
    color: '#6b7280',
    fontWeight: '600',
  },
  purchaseModalFooter: {
    padding: 24,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
    backgroundColor: '#0c1016',
  },
  purchaseButton: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  purchaseButtonDisabled: {
    opacity: 1,
  },
  purchaseButtonGradient: {
    paddingVertical: 15,
    alignItems: 'center',
    backgroundColor: '#9BDDFF',
  },
  purchaseButtonGradientDisabled: {
    backgroundColor: '#1b2430',
    borderWidth: 1,
    borderColor: '#2a3442',
    borderRadius: 14,
  },
  purchaseButtonText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#000000',
  },
  purchaseButtonTextDisabled: {
    color: '#6b7280',
  },
  // Management Modal Styles (Pause/Cancel)
  managementModalContent: {
    backgroundColor: '#0c1016',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    maxHeight: '80%',
    width: '100%',
    position: 'absolute',
    bottom: 0,
    paddingBottom: 34,
  },
  managementModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  managementModalIconContainer: {
    marginRight: 12,
  },
  managementModalIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#EF4444',
    backgroundColor: 'transparent',
  },
  managementModalTitle: {
    flex: 1,
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
  managementModalCloseButton: {
    padding: 4,
  },
  managementModalInfo: {
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.07)',
  },
  managementModalMembershipName: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  managementModalSubtext: {
    fontSize: 14,
    color: '#9CA3AF',
  },
  managementModalWarning: {
    flexDirection: 'row',
    padding: 16,
    margin: 20,
    marginBottom: 0,
    backgroundColor: 'transparent',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#eab308',
    gap: 12,
  },
  managementModalWarningRed: {
    backgroundColor: 'transparent',
    borderColor: '#ef4444',
  },
  managementModalWarningText: {
    flex: 1,
    fontSize: 14,
    color: '#EAB308',
    lineHeight: 20,
  },
  managementModalWarningTextRed: {
    color: '#EF4444',
  },
  managementModalInputContainer: {
    padding: 20,
    paddingBottom: 0,
  },
  managementModalInputLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: '#9CA3AF',
    marginBottom: 8,
  },
  managementModalInput: {
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    padding: 14,
    fontSize: 14,
    color: '#FFFFFF',
    minHeight: 80,
    textAlignVertical: 'top',
  },
  managementModalActions: {
    padding: 20,
    gap: 12,
  },
  managementModalButton: {
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: '#1b2430',
    borderWidth: 1,
    borderColor: '#2a3442',
  },
  managementModalButtonDanger: {
    backgroundColor: 'transparent',
    borderColor: '#EF4444',
  },
  managementModalButtonDangerText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#EF4444',
  },
  managementModalButtonText: {
    fontSize: 16,
    fontWeight: '500',
    color: '#FFFFFF',
  },
});
