// TEST-DDP-UNIT: P4-03 dedupe keys at lead capture (owner: Bhushan). Pure: rows in, candidates and reasons out. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { combineCandidates, MAX_DEDUPE_CANDIDATES } from './lead-dedupe';
import type { LeadRow } from './repository';

let n = 0;
const lead = (over: Partial<LeadRow> = {}): LeadRow =>
  ({
    id: `lead_${String(++n).padStart(3, '0')}`,
    tenant_id: 'ten_a',
    full_name: 'Amit Kumar',
    pincode: '411001',
    birth_year: 1990,
    state: 'NEW',
    created_at: new Date(Date.UTC(2026, 10, 1, 0, n)),
    ...over,
  }) as LeadRow;
const keys = { fullName: 'Dr. kumar  AMIT', emailHash: null, pincode: '411001', birthYear: 1990 };

describe('TEST-DDP-UNIT lead dedupe candidates', () => {
  it('TEST-DDP-UNIT-01 the same name (any order, case or title), birth year and pincode is a match', () => {
    const same = lead();
    const out = combineCandidates(keys, { mobile: [], email: [], fuzzy: [same] });
    expect(out).toEqual([{ lead: same, reasons: ['NAME_BIRTH_YEAR_PINCODE'] }]);
  });

  it('TEST-DDP-UNIT-02 another birth year, pincode or name is not; nor is anything without a birth year', () => {
    const rows = [
      lead({ birth_year: 1991 }),
      lead({ pincode: '411002' }),
      lead({ full_name: 'Amit Kumar Shah' }),
    ];
    expect(combineCandidates(keys, { mobile: [], email: [], fuzzy: rows })).toEqual([]);
    expect(
      combineCandidates({ ...keys, birthYear: null }, { mobile: [], email: [], fuzzy: [lead()] }),
    ).toEqual([]);
  });

  it('TEST-DDP-UNIT-03 every reason is listed, MOBILE too when the pair also shares the mobile; a MERGED lead never matches', () => {
    const both = lead();
    const merged = lead({ state: 'MERGED' });
    const out = combineCandidates(keys, { mobile: [both], email: [both, merged], fuzzy: [both, merged] });
    expect(out).toEqual([{ lead: both, reasons: ['MOBILE', 'EMAIL', 'NAME_BIRTH_YEAR_PINCODE'] }]);
  });

  it('TEST-DDP-UNIT-04 newest first, and never more than the cap', () => {
    const rows = Array.from({ length: MAX_DEDUPE_CANDIDATES + 5 }, () => lead());
    const out = combineCandidates(keys, { mobile: [], email: [], fuzzy: rows });
    expect(out).toHaveLength(MAX_DEDUPE_CANDIDATES);
    expect(out[0]!.lead.id).toBe(rows[rows.length - 1]!.id);
  });
});
