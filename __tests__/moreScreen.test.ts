import { summarizePlan, moreBadgeCount, type PlanMembership, type PlanPackage } from '../lib/moreScreen';

const fmt = (s: string) => s.slice(0, 10);
const mem = (over: Partial<PlanMembership> = {}): PlanMembership => ({
  status: 'active',
  current_period_end: '2027-01-04T00:00:00Z',
  membership_type: { name: 'Pitching Performance' },
  ...over,
});
const pack = (over: Partial<PlanPackage> = {}): PlanPackage => ({
  status: 'active',
  uses_granted: 10,
  uses_remaining: 4,
  is_unlimited: false,
  package_type: { name: '10-Pack Lessons' },
  ...over,
});

describe('summarizePlan', () => {
  it('active membership, no packages', () => {
    expect(summarizePlan([mem()], [], fmt)).toEqual({
      title: 'Pitching Performance', line: 'Renews 2027-01-04', ending: false, packages: [],
    });
  });
  it('scheduled to cancel at period end reads Ends', () => {
    expect(summarizePlan([mem({ cancel_at_period_end: true })], [], fmt)).toMatchObject({ line: 'Ends 2027-01-04', ending: true });
  });
  it('cancel_at date wins', () => {
    expect(summarizePlan([mem({ cancel_at: '2026-12-30T00:00:00Z' })], [], fmt)).toMatchObject({ line: 'Ends 2026-12-30', ending: true });
  });
  it('no active membership promotes the package to title', () => {
    expect(summarizePlan([mem({ status: 'canceled' })], [pack()], fmt)).toEqual({
      title: '10-Pack Lessons', line: '4 of 10 left', ending: false, packages: [],
    });
  });
  it('membership plus package lists the package', () => {
    expect(summarizePlan([mem()], [pack()], fmt)!.packages).toEqual([{ name: '10-Pack Lessons', left: '4 of 10 left' }]);
  });
  it('unlimited package', () => {
    expect(summarizePlan([mem()], [pack({ is_unlimited: true, uses_remaining: null, uses_granted: null })], fmt)!.packages)
      .toEqual([{ name: '10-Pack Lessons', left: 'Unlimited' }]);
  });
  it('ignores expired packages; empty is null', () => {
    expect(summarizePlan([], [pack({ status: 'expired' })], fmt)).toBeNull();
    expect(summarizePlan([], [], fmt)).toBeNull();
  });
  it.each(['active', 'trialing', 'past_due', 'paused'])('%s counts as a membership', (status) => {
    expect(summarizePlan([mem({ status })], [], fmt)!.title).toBe('Pitching Performance');
  });
});

describe('moreBadgeCount', () => {
  it('sums', () => expect(moreBadgeCount(3, 1, 2)).toBe(6));
  it('treats NaN and negatives as 0', () => expect(moreBadgeCount(NaN, -1, 0)).toBe(0));
});
