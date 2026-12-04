// apps/api/test/unpaid-sweep.spec.ts — owner: Devyani — P2-02 commission the lender never paid.
// Matching walks the statement's lines. This walks the calculations, which is the only way to see money that was
// earned and for which nothing arrived at all.
import type { RequestContext, Tx } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  sweepUnpaidCalculations,
  type UnpaidCalculationRow,
} from '../src/modules/reconciliation/unpaid-sweep';
import type { ReconciliationExceptionRow } from '../src/modules/reconciliation/types';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01J00000000000000000000001';
const tx = {} as Tx;

const ctx = (): RequestContext => ({
  principal: testPrincipal({ tenantId: TENANT }),
  correlationId: 'corr-unpaid',
  now: new Date('2026-12-03T09:00:00.000Z'),
});

const statement = { id: 'stm_1', lender_id: 'lnd_1', period: '2026-11' };

const calc = (id: string, gross = '12500.00'): UnpaidCalculationRow => ({
  id,
  gross_amount: gross,
  event_date: new Date(2026, 10, 20),
});

function build(found: UnpaidCalculationRow[]) {
  const raised: ReconciliationExceptionRow[] = [];
  let n = 0;
  const asked: { lenderId: string; period: string }[] = [];
  return {
    raised,
    asked,
    run: () =>
      sweepUnpaidCalculations(tx, ctx(), statement, {
        insertReconciliationException: async (_t, row) => {
          raised.push(row);
        },
        nextId: (prefix) => `${prefix}_${++n}`,
        findUnpaid: async (_t, _tenant, lenderId, period) => {
          asked.push({ lenderId, period });
          return found;
        },
      }),
  };
}

describe('P2-02 unpaid commission sweep', () => {
  it('TEST-REC-235 a repository that cannot read calculations sweeps nothing instead of failing', async () => {
    // PgReconciliationRepository always provides the finder; the module's in-memory repositories do not, and the
    // demo and service tests build their service with those. Without this, matching against a fake transaction
    // would throw where it used to pass, and P2-02 would break two other people's suites.
    const raised: ReconciliationExceptionRow[] = [];
    const result = await sweepUnpaidCalculations(tx, ctx(), statement, {
      insertReconciliationException: async (_t, row) => {
        raised.push(row);
      },
      nextId: (prefix) => prefix,
    });

    expect(result).toEqual({ unpaidCount: 0 });
    expect(raised).toHaveLength(0);
  });

  it('TEST-REC-230 raises one MISSING_REMITTANCE per calculation the lender did not pay', async () => {
    const h = build([calc('ccal_1'), calc('ccal_2', '6250.00')]);
    const result = await h.run();

    expect(result.unpaidCount).toBe(2);
    expect(h.raised).toHaveLength(2);
    expect(h.raised[0]!.classification).toBe('MISSING_REMITTANCE');
    expect(h.raised[0]!.status).toBe('OPEN');
  });

  it('TEST-REC-231 the exception carries the calculation and no line, because the absence is the finding', async () => {
    const h = build([calc('ccal_1')]);
    await h.run();

    expect(h.raised[0]!.calculation_id).toBe('ccal_1');
    expect(h.raised[0]!.statement_line_id).toBeNull();
    expect(h.raised[0]!.evidence_ref).toBe('stmt:stm_1:calc:ccal_1');
  });

  it('TEST-REC-232 the variance is the whole commission, because none of it arrived', async () => {
    const h = build([calc('ccal_1', '12500.00')]);
    await h.run();
    // Not a difference between two numbers: there is no second number.
    expect(h.raised[0]!.variance_amount).toBe(12500);
  });

  it("TEST-REC-233 it asks only about the statement's own lender and month", async () => {
    const h = build([]);
    await h.run();
    // Scoped by the lender's own statement rather than by a window of days nobody agreed to. Without this the
    // first run would turn every historic calculation a tenant holds into an open exception.
    expect(h.asked).toEqual([{ lenderId: 'lnd_1', period: '2026-11' }]);
  });

  it('TEST-REC-234 a month the lender settled in full raises nothing', async () => {
    const h = build([]);
    expect((await h.run()).unpaidCount).toBe(0);
    expect(h.raised).toHaveLength(0);
  });
});
