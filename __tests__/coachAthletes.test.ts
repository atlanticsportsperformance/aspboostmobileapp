// aspboost-mobile/__tests__/coachAthletes.test.ts
import { getAthletesInReach, normalizeLinkedAthletes, normalizeOrgAthletes, filterAthletes, type LinkedAthlete } from '../lib/coachAthletes';

describe('normalizeOrgAthletes', () => {
  it('maps athlete rows to LinkedAthlete', () => {
    const rows = [{ id: 'a1', first_name: 'Jake', last_name: 'Doering' }];
    expect(normalizeOrgAthletes(rows as any)).toEqual([{ id: 'a1', firstName: 'Jake', lastName: 'Doering' }]);
  });
});

describe('normalizeLinkedAthletes', () => {
  it('flattens coach_athletes rows into athlete records', () => {
    const rows = [
      { athlete_id: 'a1', athlete: { id: 'a1', first_name: 'Jake', last_name: 'Doering' } },
      { athlete_id: 'a2', athlete: { id: 'a2', first_name: 'Sam', last_name: 'Mitchell' } },
    ];
    const out = normalizeLinkedAthletes(rows as any);
    expect(out).toEqual([
      { id: 'a1', firstName: 'Jake', lastName: 'Doering' },
      { id: 'a2', firstName: 'Sam', lastName: 'Mitchell' },
    ]);
  });
  it('drops rows with a missing athlete join', () => {
    const rows = [{ athlete_id: 'a1', athlete: null }];
    expect(normalizeLinkedAthletes(rows as any)).toEqual([]);
  });
});

describe('filterAthletes', () => {
  const list: LinkedAthlete[] = [
    { id: 'a1', firstName: 'Jake', lastName: 'Doering' },
    { id: 'a2', firstName: 'Sam', lastName: 'Mitchell' },
  ];
  it('matches case-insensitive on first or last name', () => {
    expect(filterAthletes(list, 'jake').map(a => a.id)).toEqual(['a1']);
    expect(filterAthletes(list, 'MITCH').map(a => a.id)).toEqual(['a2']);
  });
  it('returns all when query is empty', () => {
    expect(filterAthletes(list, '   ')).toHaveLength(2);
  });
});

const mockRpc = jest.fn();
const mockRows = [
  { id: 'a1', first_name: 'Jake', last_name: 'D' },
  { id: 'a2', first_name: 'Sam', last_name: 'M' },
];
jest.mock('../lib/supabase', () => {
  const q: any = { select: () => q, eq: () => q, order: async () => ({ data: mockRows, error: null }) };
  return { supabase: { from: () => q, rpc: (name: string) => mockRpc(name) } };
});

describe('getAthletesInReach', () => {
  const answer = (scoped: any, ids: any) =>
    mockRpc.mockImplementation(async (n: string) => (n === 'auth_is_athlete_scoped' ? scoped : ids));
  const shown = async () => (await getAthletesInReach('org')).map((a) => a.id);

  it('shows everyone to someone with full reach', async () => {
    answer({ data: false, error: null }, { data: [], error: null });
    expect(await shown()).toEqual(['a1', 'a2']);
  });
  it('shows a scoped coach only the athletes in reach', async () => {
    answer({ data: true, error: null }, { data: ['a2'], error: null });
    expect(await shown()).toEqual(['a2']);
  });
  it('shows nobody when the rule cannot be read', async () => {
    answer({ data: null, error: { message: 'x' } }, { data: ['a1'], error: null });
    expect(await shown()).toEqual([]);
    answer({ data: true, error: null }, { data: null, error: { message: 'x' } });
    expect(await shown()).toEqual([]);
  });
});
