// apps/api/src/modules/reconciliation/unpaid-sweep.ts — owner: Devyani (MOD-REC, P2-02).
//
// Matching walks the lender's statement and asks, of each line, "which calculation is this?". That finds a payment
// that is short and a payment nobody expected. It cannot find the third thing that goes wrong, and the worst one:
// commission the DSA earned that the lender never paid at all. Nothing arrives for it, so there is no line to walk.
// Silence is indistinguishable from "not yet".
//
// This walks the other way. Once a statement has been matched, every calculation for that lender and that month
// with no match against it is a MISSING_REMITTANCE exception.
//
// Kept in its own file rather than added to reconciliation-service.ts, which is another lane's 879-line service:
// one call at the end of runCommissionMatching is the whole of the change there.
import { UNPAID_CANDIDATE_STATUSES, type RequestContext, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ReconciliationExceptionRow } from './types';

/** A calculation the lender owed for this month and did not pay. */
export interface UnpaidCalculationRow {
  id: string;
  gross_amount: string;
  event_date: Date;
}

/**
 * Calculations for one lender and one statement month that nothing has paid.
 *
 * Scoped to the statement's own period rather than to a window of days: the lender's statement says which month it
 * settles, so the lender defines the scope and we do not invent a number it never agreed to. Without that scope the
 * first run would turn every historic calculation a tenant holds into an open exception.
 *
 * The second NOT EXISTS is the idempotency: one MISSING_REMITTANCE per calculation, ever. Re-matching a statement,
 * or importing a corrected one for the same month, raises nothing a second time — and an exception somebody has
 * already resolved or written off does not come back to be resolved again.
 */
export async function findUnpaidCalculations(
  tx: Tx,
  tenantId: string,
  lenderId: string,
  period: string,
): Promise<UnpaidCalculationRow[]> {
  const res = await sql<UnpaidCalculationRow>`
    SELECT c.id, c.gross_amount, c.event_date
    FROM app.commission_calculation c
    WHERE c.tenant_id = ${tenantId}
      AND c.lender_id = ${lenderId}
      AND c.status = ANY(${[...UNPAID_CANDIDATE_STATUSES]}::text[])
      AND to_char(c.event_date, 'YYYY-MM') = ${period}
      AND NOT EXISTS (
        SELECT 1 FROM app.reconciliation_match m
        WHERE m.tenant_id = c.tenant_id AND m.calculation_id = c.id AND m.status = 'ACTIVE'
      )
      AND NOT EXISTS (
        SELECT 1 FROM app.reconciliation_exception e
        WHERE e.tenant_id = c.tenant_id AND e.calculation_id = c.id
          AND e.classification = 'MISSING_REMITTANCE'
      )
    ORDER BY c.event_date, c.id
  `.execute(tx);
  return res.rows;
}

export interface UnpaidSweepDeps {
  insertReconciliationException: (tx: Tx, row: ReconciliationExceptionRow) => Promise<void>;
  nextId: (prefix: string) => string;
  /**
   * Where the unpaid calculations come from.
   *
   * Passed in rather than called directly, so the sweep runs only where there is a database to run it against.
   * `PgReconciliationRepository` always provides it; the module's in-memory repositories, which the demo and the
   * service tests build their service with, do not — there the sweep is skipped rather than failing on a tx that
   * is not a real transaction. Unit tests pass their own, to exercise the decisions without a database.
   */
  findUnpaid?: typeof findUnpaidCalculations;
}

/**
 * Raises one MISSING_REMITTANCE exception per calculation the lender did not pay for this month.
 *
 * The variance is the whole commission, not a difference: nothing was received, so the entire earned amount is what
 * is outstanding. The exception carries the calculation and no statement line, which is exactly what the column
 * allows and what tells a reader this finding came from the absence of a line rather than from one.
 */
export async function sweepUnpaidCalculations(
  tx: Tx,
  ctx: RequestContext,
  statement: { id: string; lender_id: string; period: string },
  deps: UnpaidSweepDeps,
): Promise<{ unpaidCount: number }> {
  const tenantId = ctx.principal.tenantId;
  // No finder means this repository cannot sweep. Nothing is raised, and matching behaves as it did before P2-02.
  if (!deps.findUnpaid) return { unpaidCount: 0 };
  const unpaid = await deps.findUnpaid(tx, tenantId, statement.lender_id, statement.period);
  if (unpaid.length === 0) return { unpaidCount: 0 };

  const now = new Date();
  for (const calculation of unpaid) {
    await deps.insertReconciliationException(tx, {
      id: deps.nextId('rex'),
      tenant_id: tenantId,
      // No line, by definition: this finding is the absence of one.
      statement_line_id: null,
      calculation_id: calculation.id,
      variance_amount: Number(calculation.gross_amount),
      classification: 'MISSING_REMITTANCE',
      status: 'OPEN',
      owner_user_id: null,
      evidence_ref: `stmt:${statement.id}:calc:${calculation.id}`,
      resolution_note: null,
      resolved_at: null,
      resolved_by: null,
      created_at: now,
      created_by: ctx.principal.id,
    });
  }

  return { unpaidCount: unpaid.length };
}
