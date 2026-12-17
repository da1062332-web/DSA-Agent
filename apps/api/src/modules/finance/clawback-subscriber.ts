// apps/api/src/modules/finance/clawback-subscriber.ts — owner: Devyani (MOD-COM, P2-02).
//
// A sanction cancelled soon after disbursal takes the DSA's commission with it: the lender reverses what it paid,
// under the window its payout grid states (commission_plan.clawback_window_days, 90 by default). Nothing in the
// CRM noticed. The commission stayed on the books as earned, the reconciliation showed it as owed, and the first
// anyone knew was a short statement months later.
//
// This listens for the cancellation and PROPOSES the reversal. It never approves one. SOD-07 exists because money
// going back out needs a second person, and an automated approval would be exactly the hole that rule was cut to
// close. The proposal lands as a PENDING adjustment for a human to approve or reject.
//
// A cancellation arrives as one of two events, depending on where it was made: sanction.cancelled from the loan
// approvals screen, or lender_case.state_changed to SANCTION_CANCELLED from the banking partner case.
//
// A cancelled payout (disbursement.voided) is proposed the same way, with no window: the payout the commission was
// booked on did not stand, whether or not another one replaces it (the replacement earns its own once verified).
//
// Modelled on commission-subscriber.ts (P2-01), which prices a verified tranche the same way.
import {
  CLAWBACKABLE_CALCULATION_STATUSES,
  type DomainEventEnvelope,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../types';
import { FinanceService } from './finance-service';
import { SqlFinanceRepository, type FinanceRepository } from './repository';

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

/**
 * The context the automatic proposal runs under.
 *
 * The relay builds its subscriber context with `grants: []`, so calling createClawback with it would throw
 * FORBIDDEN, be retried five times and then dead-lettered — silently, for every cancellation. This mints a service
 * identity holding exactly the one permission the call needs, the same pattern as commissionAutoContext.
 *
 * It deliberately does NOT hold `adjustment.approve`. The identity can propose a reversal and cannot complete one.
 */
export const clawbackAutoContext = (ctx: RequestContext): RequestContext => ({
  ...ctx,
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:clawback-auto',
    tenantId: ctx.principal.tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [{ code: 'adjustment.create', scope: 'TENANT', branchIds: [] }],
    authTime: null,
  },
});

/** A calculation on the cancelled case that is still inside its lender's clawback window. */
export interface ClawbackCandidateRow {
  id: string;
  gross_amount: string;
  event_date: Date;
  window_days: number;
  payable_id: string | null;
  payable_state: string | null;
}

/**
 * Calculations on a cancelled case whose window has not closed, and which nothing has clawed back yet.
 *
 * The window comes from the lender's own active plan, read as a scalar subquery rather than a join so that a tenant
 * holding more than one active plan cannot multiply the rows and propose the same reversal twice. 90 days is the
 * fallback, which is the column's own default.
 *
 * The NOT EXISTS is the idempotency: one clawback proposal per calculation, ever. A redelivered event, or a case
 * cancelled, reopened and cancelled again, proposes nothing a second time.
 */
export async function findClawbackCandidates(
  tx: Tx,
  tenantId: string,
  lenderCaseId: string,
  on: Date,
): Promise<ClawbackCandidateRow[]> {
  const res = await sql<ClawbackCandidateRow>`
    SELECT x.id, x.gross_amount, x.event_date, x.window_days, x.payable_id, x.payable_state
    FROM (
      SELECT c.id, c.gross_amount, c.event_date,
             s.id AS payable_id, s.state AS payable_state,
             COALESCE((SELECT p.clawback_window_days
                         FROM app.commission_plan p
                        WHERE p.tenant_id = c.tenant_id AND p.lender_id = c.lender_id AND p.status = 'ACTIVE'
                        ORDER BY p.created_at DESC
                        LIMIT 1), 90) AS window_days
        FROM app.commission_calculation c
        LEFT JOIN app.commission_payable s ON s.tenant_id = c.tenant_id AND s.calculation_id = c.id
       WHERE c.tenant_id = ${tenantId}
         AND c.lender_case_id = ${lenderCaseId}
         AND c.status = ANY(${[...CLAWBACKABLE_CALCULATION_STATUSES]}::text[])
         AND NOT EXISTS (
           SELECT 1 FROM app.adjustment a
            WHERE a.tenant_id = c.tenant_id
              AND a.calculation_id = c.id
              AND a.adjustment_type = 'CLAWBACK'
         )
    ) x
    WHERE x.event_date + x.window_days >= ${on}::date
    ORDER BY x.event_date, x.id
  `.execute(tx);
  return res.rows;
}

/** A calculation booked on a cancelled payout, with the partner's share of it when there is one. */
export interface CancelledPayoutCandidateRow {
  id: string;
  gross_amount: string;
  payable_id: string | null;
  payable_state: string | null;
}

/** Calculations on a cancelled payout that nothing has clawed back yet. The NOT EXISTS makes a redelivery a no-op. */
export async function findCancelledPayoutCandidates(
  tx: Tx,
  tenantId: string,
  trancheId: string,
): Promise<CancelledPayoutCandidateRow[]> {
  const res = await sql<CancelledPayoutCandidateRow>`
    SELECT DISTINCT ON (c.id) c.id, c.gross_amount, p.id AS payable_id, p.state AS payable_state
      FROM app.commission_calculation c
      LEFT JOIN app.commission_payable p ON p.tenant_id = c.tenant_id AND p.calculation_id = c.id
     WHERE c.tenant_id = ${tenantId}
       AND c.tranche_id = ${trancheId}
       AND c.status = ANY(${[...CLAWBACKABLE_CALCULATION_STATUSES]}::text[])
       AND NOT EXISTS (
         SELECT 1 FROM app.adjustment a
          WHERE a.tenant_id = c.tenant_id
            AND a.calculation_id = c.id
            AND a.adjustment_type = 'CLAWBACK'
       )
     ORDER BY c.id, p.id
  `.execute(tx);
  return res.rows;
}

/** `repository` is injectable so the subscriber can be exercised against the in-memory repository without a database. */
export function createClawbackSubscriber(
  deps: ApiDeps,
  repository: FinanceRepository = new SqlFinanceRepository(),
  /** Overridden in unit tests so the subscriber's decisions can be exercised without a database. */
  findCandidates: typeof findClawbackCandidates = findClawbackCandidates,
  findCancelled: typeof findCancelledPayoutCandidates = findCancelledPayoutCandidates,
) {
  const service = new FinanceService({
    repository,
    audit: deps.audit,
    outbox: deps.outboxPort,
    connectorShare: deps.connectorSharePort,
    connectorPayoutAccount: deps.connectorPayoutAccountPort,
  });

  /**
   * One PENDING proposal. Only a partner share still waiting to be paid is held with it (approval reverses it, rejection
   * frees it). One already in a payout or paid keeps its state, because holding it would break that payout; the approver
   * is told instead.
   */
  async function propose(
    tx: Tx,
    autoCtx: RequestContext,
    calculation: CancelledPayoutCandidateRow,
    why: string,
    evidenceRef: string,
  ): Promise<void> {
    const hold = calculation.payable_id !== null && calculation.payable_state === 'ELIGIBLE';
    const inPayout = ['IN_PAYOUT', 'APPROVED', 'PAID'].includes(calculation.payable_state ?? '');
    await service.createClawback(tx, autoCtx, {
      calculationId: calculation.id as `ccal_${string}`,
      ...(hold && { payableId: calculation.payable_id as `cpay_${string}` }),
      amount: calculation.gross_amount,
      reason: inPayout
        ? `${why} The partner's share is already in a payout or paid, so it is not held: check it.`
        : why,
      evidenceRef,
    });
  }

  async function proposeForCancelledPayout(ctx: RequestContext, trancheId: string): Promise<void> {
    const autoCtx = clawbackAutoContext(ctx);
    await deps.txRunner.withTenantTx(autoCtx, async (tx) => {
      for (const candidate of await findCancelled(tx, autoCtx.principal.tenantId, trancheId)) {
        await propose(
          tx,
          autoCtx,
          candidate,
          'Payout cancelled, so the commission booked on it was not earned.',
          `disbursement_tranche:${trancheId}`,
        );
      }
    });
  }

  return async (ctx: RequestContext, event: DomainEventEnvelope): Promise<void> => {
    const data = event.data as Record<string, unknown>;
    if (event.type === 'disbursement.voided') {
      const trancheId = text(data.trancheId);
      if (trancheId) await proposeForCancelledPayout(ctx, trancheId);
      return;
    }
    // SANCTION_CANCELLED only. CLOSED is not a clawback: it is also how a loan that ran its full term ends, and
    // treating that as a reversal would take back commission the DSA had properly earned. A genuine foreclosure
    // reaches us as a negative line on the lender's statement, which the reconciliation half handles.
    const approvalCancelled =
      event.type === 'sanction.cancelled' ||
      (event.type === 'lender_case.state_changed' && text(data.toStatus) === 'SANCTION_CANCELLED');
    if (!approvalCancelled) return;

    const lenderCaseId = text(data.lenderCaseId);
    if (!lenderCaseId) return;

    const autoCtx = clawbackAutoContext(ctx);
    const on = ctx.now ?? new Date();

    await deps.txRunner.withTenantTx(autoCtx, async (tx) => {
      for (const candidate of await findCandidates(tx, autoCtx.principal.tenantId, lenderCaseId, on)) {
        await propose(
          tx,
          autoCtx,
          candidate,
          `Sanction cancelled; within the lender's ${candidate.window_days}-day clawback window.`,
          `lender_case:${lenderCaseId}`,
        );
      }
    });
  };
}
