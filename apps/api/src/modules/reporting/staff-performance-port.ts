// StaffPerformancePort for the finance module's staff incentives (task F-04; built by Bhushan in the reporting read model, which already
// reads targets and the lead, sanction and disbursement figures for the target-achievement report). The definitions are the ones of
// SqlReportingRepository.computeOperationalMetrics, per user and summed in SQL so a rupee amount never passes through a float.
import {
  AppError,
  type IncentiveMetricCode,
  type StaffMonthlyResult,
  type StaffPerformancePort,
} from '@dsa/contracts';
import { sql } from 'kysely';

/** The month [start, end) as dates and as UTC instants. */
export function monthBounds(period: string): {
  startDate: string;
  endDate: string;
  startIso: string;
  endIso: string;
} {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  if (!m)
    throw AppError.of('VALIDATION_ERROR', 'The month must be YYYY-MM.', [
      { field: 'period', issue: 'INVALID_MONTH' },
    ]);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
  return {
    startDate: `${period}-01`,
    endDate: `${next}-01`,
    startIso: `${period}-01T00:00:00.000Z`,
    endIso: `${next}-01T00:00:00.000Z`,
  };
}

export function createStaffPerformancePort(): StaffPerformancePort {
  return {
    async monthlyResults(tx, { period, metricCode, userIds }): Promise<StaffMonthlyResult[]> {
      if (userIds.length === 0) return [];
      const b = monthBounds(period);

      const targets = await sql<{ user_id: string; target_value: string }>`
        select dimension_id as user_id, target_value::text as target_value
          from target
         where tenant_id = app_tenant() and period = ${period} and dimension_type = 'USER' and metric_code = ${metricCode}
           and status = 'APPROVED' and dimension_id = any(${userIds}::text[])`.execute(tx);

      const actuals = await actualsFor(tx, metricCode, b, userIds);

      const targetBy = new Map(targets.rows.map((r) => [r.user_id, r.target_value]));
      const actualBy = new Map(actuals.map((r) => [r.user_id, r.actual]));
      const zero = metricCode === 'DISBURSEMENT_AMOUNT' ? '0.00' : '0';
      return userIds.map((userId) => ({
        userId,
        targetValue: targetBy.get(userId) ?? null,
        actualValue: actualBy.get(userId) ?? zero,
      }));
    },
  };
}

async function actualsFor(
  tx: Parameters<StaffPerformancePort['monthlyResults']>[0],
  metricCode: IncentiveMetricCode,
  b: ReturnType<typeof monthBounds>,
  userIds: string[],
): Promise<{ user_id: string; actual: string }[]> {
  if (metricCode === 'LEAD_COUNT') {
    return (
      await sql<{ user_id: string; actual: string }>`
        select owner_user_id as user_id, count(*)::text as actual
          from lead
         where tenant_id = app_tenant() and owner_user_id = any(${userIds}::text[])
           and created_at >= ${b.startIso}::timestamptz and created_at < ${b.endIso}::timestamptz
         group by owner_user_id`.execute(tx)
    ).rows;
  }
  if (metricCode === 'SANCTION_COUNT') {
    return (
      await sql<{ user_id: string; actual: string }>`
        select a.sales_owner_id as user_id, count(s.id)::text as actual
          from sanction s
          join lender_case lc on lc.id = s.lender_case_id and lc.tenant_id = s.tenant_id
          join loan_application a on a.id = lc.application_id and a.tenant_id = s.tenant_id
         where s.tenant_id = app_tenant() and s.status = 'ACTIVE'
           and s.sanction_date >= ${b.startDate}::date and s.sanction_date < ${b.endDate}::date
           and a.sales_owner_id = any(${userIds}::text[])
         group by a.sales_owner_id`.execute(tx)
    ).rows;
  }
  return (
    await sql<{ user_id: string; actual: string }>`
      select a.sales_owner_id as user_id, coalesce(sum(d.amount), 0)::numeric(15,2)::text as actual
        from disbursement_tranche d
        join sanction s on s.id = d.sanction_id and s.tenant_id = d.tenant_id
        join lender_case lc on lc.id = s.lender_case_id and lc.tenant_id = d.tenant_id
        join loan_application a on a.id = lc.application_id and a.tenant_id = d.tenant_id
       where d.tenant_id = app_tenant() and d.status in ('RECORDED', 'VERIFIED')
         and d.disbursed_on >= ${b.startDate}::date and d.disbursed_on < ${b.endDate}::date
         and a.sales_owner_id = any(${userIds}::text[])
       group by a.sales_owner_id`.execute(tx)
  ).rows;
}
