// apps/api/src/modules/finance/opening-payable-import.ts — lane owner: Bhushan; written for F-02 (import of a DSA's existing data).
// The OPENING_PAYABLE target: what the DSA owed each partner on the day it moved over. One payable per row, ELIGIBLE, for a partner
// imported earlier (by its partnerCode). A payable needs a calculation, so each gets its own: FLAT, the amount itself, inputs_hash
// OPENING_BALANCE and status CLOSED. CLOSED because the lender side of that money was settled in the old system: the calculation must
// never be read as commission still due from the lender. tranche_id carries the row's reference (the column has no foreign key).
// No commission engine runs and no outbox event is written. From here the payable joins a payout like any other, and F-01 works out
// its TDS and GST when it does.
import type { MigrationImportHandler, MigrationRowCheck } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../types';

export interface OpeningPayableImportPlan {
  reference: string;
  connectorId: string;
  lenderId: string;
  amount: string;
  asOfDate: string;
}

const AMOUNT = /^\d{1,16}(\.\d{1,2})?$/;

function realDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function createOpeningPayableImportHandler(
  deps: Pick<ApiDeps, 'audit' | 'ids'>,
): MigrationImportHandler<OpeningPayableImportPlan> {
  const err = (
    field: string,
    issue: string,
    message: string,
    rawValue?: string,
  ): MigrationRowCheck<OpeningPayableImportPlan> => ({
    ok: false,
    error: { field, issue, message, ...(rawValue !== undefined ? { rawValue } : {}) },
  });

  return {
    target: 'OPENING_PAYABLE',

    sourceKey: (row) => (row['reference'] ?? '').trim() || null,

    async check(tx, ctx, row, env) {
      const reference = (row['reference'] ?? '').trim();
      if (!reference || reference.length > 100)
        return err('reference', 'REQUIRED', 'Each balance needs a reference of up to 100 characters.');
      const partnerCode = (row['partnerCode'] ?? '').trim();
      const connectorId = partnerCode ? await env.refs.resolve('CONNECTOR', partnerCode) : null;
      if (!connectorId) {
        return err(
          'partnerCode',
          'PARTNER_NOT_FOUND',
          'No imported partner has this partnerCode. Import partners first.',
          partnerCode,
        );
      }
      const lenderName = (row['lenderName'] ?? '').trim();
      const lender = lenderName ? await env.lookup.lenderByName(tx, lenderName) : null;
      if (!lender) return err('lenderName', 'LENDER_NOT_FOUND', 'No lender has this name.', lenderName);
      const amount = (row['amount'] ?? '').replace(/,/g, '').trim();
      if (!AMOUNT.test(amount) || Number(amount) <= 0) {
        return err(
          'amount',
          'INVALID_AMOUNT',
          'amount must be a positive amount in rupees, up to two decimals.',
          amount,
        );
      }
      const asOfDate = (row['asOfDate'] ?? '').trim();
      if (!realDate(asOfDate))
        return err('asOfDate', 'INVALID_DATE', 'asOfDate must be a date as YYYY-MM-DD.', asOfDate);
      if (asOfDate > ctx.now.toISOString().slice(0, 10)) {
        return err('asOfDate', 'FUTURE_DATE', 'An opening balance cannot be dated in the future.', asOfDate);
      }
      return {
        ok: true,
        plan: { reference, connectorId, lenderId: lender.id, amount: Number(amount).toFixed(2), asOfDate },
      };
    },

    async create(tx, ctx, batchId, plan) {
      const tenantId = ctx.principal.tenantId;
      const calculationId = deps.ids.next('ccal');
      const payableId = deps.ids.next('cpay');
      await sql`
        insert into commission_calculation (id, tenant_id, lender_id, tranche_id, event_date, basis_amount, rate, rate_type,
                                            gross_amount, currency, calc_kind, inputs_hash, status, created_by, updated_by)
        values (${calculationId}, ${tenantId}, ${plan.lenderId}, ${`opening:${plan.reference}`}, ${plan.asOfDate}::date,
                ${plan.amount}, 1, 'FLAT', ${plan.amount}, 'INR', 'EARNED', 'OPENING_BALANCE', 'CLOSED',
                ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
      await sql`
        insert into commission_payable (id, tenant_id, calculation_id, connector_id, share_rate, amount, currency, state,
                                        created_by, updated_by)
        values (${payableId}, ${tenantId}, ${calculationId}, ${plan.connectorId}, 1, ${plan.amount}, 'INR', 'ELIGIBLE',
                ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'commission_payable.opening_imported',
        entityType: 'COMMISSION_PAYABLE',
        entityId: payableId,
        after: {
          connectorId: plan.connectorId,
          lenderId: plan.lenderId,
          amount: plan.amount,
          asOfDate: plan.asOfDate,
          importBatchId: batchId,
        },
        permissionUsed: 'import.run',
      });
      return { recordId: payableId, lockVersion: 0 };
    },
  };
}
