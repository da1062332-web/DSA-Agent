// Loan approvals and payouts as the finance screen shows them: the totals, and which payouts have no commission yet.
// Commission is priced by a background job after a payout is checked. When that job fails (for example, the banking
// partner has no active plan) nothing else tells the finance team, so the list is worked out here from the records.
import type { DisbursementTranche, Sanction } from '../sanctions/types';

export type MissingReason = 'WAITING_FOR_CHECK' | 'NO_ACTIVE_PLAN' | 'NOT_CALCULATED';

export interface PayoutWithoutCommission {
  trancheId: string;
  lenderId: string | null;
  amount: number;
  disbursedOn: string;
  reason: MissingReason;
}

export interface LoanMoneySummary {
  approved: number;
  paidOut: number;
  toBePaidOut: number;
  withoutCommission: PayoutWithoutCommission[];
}

export interface LoanMoneyInput {
  sanctions: Pick<Sanction, 'id' | 'lenderCaseId' | 'amount' | 'status'>[];
  tranches: Pick<
    DisbursementTranche,
    'id' | 'sanctionId' | 'amount' | 'status' | 'disbursedOn' | 'lenderId'
  >[];
  calculations: { trancheId: string; calcKind: string }[];
  plans: { lenderId: string; status: string }[];
}

/** Money is added in paise, so that tenths of a rupee do not drift. */
const paise = (amount: number): number => Math.round(amount * 100);

export function summariseLoanMoney({
  sanctions,
  tranches,
  calculations,
  plans,
}: LoanMoneyInput): LoanMoneySummary {
  // A returned or voided payout did not happen.
  const paid = tranches.filter((t) => t.status === 'RECORDED' || t.status === 'VERIFIED');

  // A revised approval keeps the payouts made against the old version, so they are matched by banking partner case.
  const caseOfSanction = new Map(sanctions.map((s) => [s.id, s.lenderCaseId]));
  const paidByCase = new Map<string, number>();
  for (const t of paid) {
    const lenderCaseId = caseOfSanction.get(t.sanctionId);
    if (lenderCaseId) paidByCase.set(lenderCaseId, (paidByCase.get(lenderCaseId) ?? 0) + paise(t.amount));
  }

  const active = sanctions.filter((s) => s.status === 'ACTIVE');
  const approved = active.reduce((sum, s) => sum + paise(s.amount), 0);
  const toBePaidOut = active.reduce(
    (sum, s) => sum + Math.max(0, paise(s.amount) - (paidByCase.get(s.lenderCaseId) ?? 0)),
    0,
  );

  const earned = new Set(calculations.filter((c) => c.calcKind === 'EARNED').map((c) => c.trancheId));
  const planned = new Set(plans.filter((p) => p.status === 'ACTIVE').map((p) => p.lenderId));

  const withoutCommission = paid
    .filter((t) => !earned.has(t.id))
    .map((t): PayoutWithoutCommission => {
      const lenderId = t.lenderId ?? null;
      const reason: MissingReason =
        t.status === 'RECORDED'
          ? 'WAITING_FOR_CHECK'
          : lenderId && !planned.has(lenderId)
            ? 'NO_ACTIVE_PLAN'
            : 'NOT_CALCULATED';
      return { trancheId: t.id, lenderId, amount: t.amount, disbursedOn: t.disbursedOn, reason };
    });

  return {
    approved: approved / 100,
    paidOut: paid.reduce((sum, t) => sum + paise(t.amount), 0) / 100,
    toBePaidOut: toBePaidOut / 100,
    withoutCommission,
  };
}
