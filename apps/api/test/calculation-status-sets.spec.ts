// apps/api/test/calculation-status-sets.spec.ts — owner: Devyani — P2-02.
//
// This file exists because of a bug it would have caught. findCalculationsForMatching asked for
// `status = 'ACTIVE'`, and ACTIVE is a commission_PLAN status, not one commission_calculation permits. The query
// therefore returned nothing on every run, every statement line fell through to UNMATCHED_STATEMENT_LINE, and
// matching had never matched anything — in silence, because an empty candidate list looks exactly like a lender
// who paid nothing recognisable.
//
// The three sets are read against the column's own CHECK, in the migration that declares it. A value that is not
// legal there can no longer be named in code without this failing.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  CLAWBACKABLE_CALCULATION_STATUSES,
  MATCHABLE_CALCULATION_STATUSES,
  UNPAID_CANDIDATE_STATUSES,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const migration = readFileSync(
  path.join(root, 'supabase/migrations/20261001000040_lender_contacts_and_commission_payouts.sql'),
  'utf8',
);

/** The status list commission_calculation actually permits, read from the CHECK that declares it. */
const permitted = (): string[] => {
  const table = /CREATE TABLE IF NOT EXISTS commission_calculation[\s\S]*?\n\);/.exec(migration);
  expect(table, 'commission_calculation is no longer declared in migration 0040').not.toBeNull();
  const check = /status\s+text NOT NULL DEFAULT '[A-Z_]+' CHECK \(status IN \(([^)]*)\)\)/.exec(table![0]);
  expect(check, 'the status CHECK on commission_calculation could not be read').not.toBeNull();
  return check![1]!.split(',').map((v) => v.trim().replace(/^'|'$/g, ''));
};

describe('P2-02 the calculation statuses reconciliation names', () => {
  it('TEST-REC-220 every status in every set is one the column permits', () => {
    const legal = permitted();
    for (const [name, set] of [
      ['MATCHABLE_CALCULATION_STATUSES', MATCHABLE_CALCULATION_STATUSES],
      ['UNPAID_CANDIDATE_STATUSES', UNPAID_CANDIDATE_STATUSES],
      ['CLAWBACKABLE_CALCULATION_STATUSES', CLAWBACKABLE_CALCULATION_STATUSES],
    ] as const) {
      for (const status of set) {
        expect(legal, `${name} names ${status}, which commission_calculation does not permit`).toContain(
          status,
        );
      }
    }
  });

  it('TEST-REC-221 ACTIVE is not one of them, which is the bug this file was written for', () => {
    const legal = permitted();
    expect(legal).not.toContain('ACTIVE');
    const named: readonly string[] = [
      ...MATCHABLE_CALCULATION_STATUSES,
      ...UNPAID_CANDIDATE_STATUSES,
      ...CLAWBACKABLE_CALCULATION_STATUSES,
    ];
    expect(named).not.toContain('ACTIVE');
  });

  it('TEST-REC-222 the sets say what they mean about settlement', () => {
    // A forecast is not owed, so nothing reconciles against it.
    expect(MATCHABLE_CALCULATION_STATUSES).not.toContain('PROJECTED');
    expect(UNPAID_CANDIDATE_STATUSES).not.toContain('PROJECTED');
    expect(CLAWBACKABLE_CALCULATION_STATUSES).not.toContain('PROJECTED');

    // Already fully paid: a further line against it is a duplicate, not a match, and it cannot be unpaid.
    expect(MATCHABLE_CALCULATION_STATUSES).not.toContain('RECEIVED');
    expect(UNPAID_CANDIDATE_STATUSES).not.toContain('RECEIVED');
    // But money already paid is exactly what a lender asks back when the sanction is cancelled.
    expect(CLAWBACKABLE_CALCULATION_STATUSES).toContain('RECEIVED');

    // Partly paid already has a match, so its shortfall is a SHORT_REMITTANCE, not a missing one.
    expect(UNPAID_CANDIDATE_STATUSES).not.toContain('PARTIALLY_RECEIVED');

    // Settled or withdrawn: reversing one of these would take the same money twice.
    for (const closed of ['REVERSED', 'SUPERSEDED', 'CLOSED', 'DISPUTED'] as const) {
      expect(CLAWBACKABLE_CALCULATION_STATUSES).not.toContain(closed);
      expect(MATCHABLE_CALCULATION_STATUSES).not.toContain(closed);
    }
  });
});
