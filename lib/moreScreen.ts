/**
 * Pure helpers for the athlete More screen (no React Native imports, so they
 * run under node jest). Spec: docs/superpowers/specs/2026-12-17-ios-nav-more-page-design.md
 */

export type PlanMembership = {
  status: string;
  current_period_end: string;
  cancel_at_period_end?: boolean;
  cancel_at?: string | null;
  membership_type: { name: string };
};

export type PlanPackage = {
  status: string;
  uses_granted: number | null;
  uses_remaining: number | null;
  is_unlimited: boolean;
  package_type: { name: string };
};

export type PlanSummary = {
  title: string;
  line: string;
  ending: boolean;
  packages: { name: string; left: string }[];
} | null;

const LIVE_MEMBERSHIP = new Set(['active', 'trialing', 'past_due', 'paused']);

function packageLeft(p: PlanPackage): string {
  if (p.is_unlimited || p.uses_remaining == null) return 'Unlimited';
  return p.uses_granted == null ? `${p.uses_remaining} left` : `${p.uses_remaining} of ${p.uses_granted} left`;
}

/** What the My Plan card shows: the first live membership, else the first active package. */
export function summarizePlan(
  memberships: PlanMembership[],
  packages: PlanPackage[],
  fmt: (iso: string) => string,
): PlanSummary {
  const m = memberships.find((x) => LIVE_MEMBERSHIP.has(x.status));
  const packs = packages
    .filter((p) => p.status === 'active')
    .map((p) => ({ name: p.package_type.name, left: packageLeft(p) }));

  if (m) {
    const ending = !!m.cancel_at || !!m.cancel_at_period_end;
    const date = fmt(m.cancel_at || m.current_period_end);
    return { title: m.membership_type.name, line: `${ending ? 'Ends' : 'Renews'} ${date}`, ending, packages: packs };
  }
  if (packs.length) {
    const [first, ...rest] = packs;
    return { title: first.name, line: first.left, ending: false, packages: rest };
  }
  return null;
}

const n = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

/** More tab badge: unread messages + new resources + unsigned waivers. */
export function moreBadgeCount(unreadMessages: number, newResources: number, unsignedWaivers: number): number {
  return n(unreadMessages) + n(newResources) + n(unsignedWaivers);
}
