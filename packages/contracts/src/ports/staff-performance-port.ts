// StaffPerformancePort (task F-04, added 2026-12-08, Contracts §15; owner of the implementation: Dev 5's reporting read model). The finance
// module pays staff incentives on targets and actuals that live in other modules (target in MOD-PERF; leads, sanctions and disbursements in
// CRM and origination), so it reads them through this port instead of querying those tables.
import type { Tx } from '../kernel';
import type { IncentiveMetricCode } from '../staff-incentives';

export interface StaffMonthlyResult {
  userId: string;
  /** The user's APPROVED USER target for the month and metric, as a decimal string; null when there is none. */
  targetValue: string | null;
  /**
   * What the user achieved in the month, by the same definitions as the target-achievement report: leads created and owned by the user
   * (LEAD_COUNT), ACTIVE sanctions dated in the month on applications the user owns (SANCTION_COUNT), and rupees of RECORDED or VERIFIED
   * tranches disbursed in the month on those applications (DISBURSEMENT_AMOUNT, two decimals). Months are calendar months in UTC.
   */
  actualValue: string;
}

export interface StaffPerformancePort {
  /** One result per user asked for, in the order given. Runs in the caller's transaction (RLS on the caller's tenant). */
  monthlyResults(
    tx: Tx,
    input: { period: string; metricCode: IncentiveMetricCode; userIds: string[] },
  ): Promise<StaffMonthlyResult[]>;
}
