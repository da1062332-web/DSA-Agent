// apps/api/src/modules/crm/customers/customer-phone.ts — owner: Bhushan (MOD-CUST; 2026-12-15, the customer page's Show number).
//   POST /v1/customers/{id}/phone-reveal   customer.update; audited; no-store (no API-CUST id: the spec has none for it)
// The same rule as a lead's number (API-LEAD-017): no calling system is connected, so the person about to call reads the primary mobile
// on screen and dials it from their own phone. Whoever works the customer's file (customer.update, in scope) may; an unknown or
// out-of-scope customer is 404. Refused while the customer is merged, has no mobile, has no active consent to be contacted, or outside the
// RBI 101N contact window (09:00-19:00, from 1 January 2027). The audit row names the purpose, never the number.
import {
  AppError,
  CONTACT_HOURS_DEFAULT_TIMEZONE,
  CONTACT_HOURS_TEXT,
  isOutsideContactHours,
  type Tx,
} from '@dsa/contracts';
import type { Router } from 'express';
import { sql } from 'kysely';
import { requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { requireCustomerAccess } from './authz-helper';
import type { CustomerRepository } from './repository';

/** The time zone calling hours are read in: the tenant's, else the platform default (also when the read fails). */
async function tenantTimezone(tx: Tx, tenantId: string): Promise<string> {
  try {
    const r = await sql<{ timezone: string | null }>`
      select timezone from tenant where id = ${tenantId} limit 1`.execute(tx);
    return r.rows[0]?.timezone || CONTACT_HOURS_DEFAULT_TIMEZONE;
  } catch {
    return CONTACT_HOURS_DEFAULT_TIMEZONE;
  }
}

/**
 * Whether the customer may be contacted: an ACTIVE, unexpired CONTACT or LOAN_PROCESSING consent held by the customer, or by a lead that
 * converted into it for a purpose the customer has no record of at all. A consent the customer withdrew stays withdrawn even while the old
 * lead's copy is still ACTIVE (the same rule the dialler applies, crm/activities/telephony).
 */
async function mayBeContacted(tx: Tx, customerId: string, now: Date): Promise<boolean> {
  const r = await sql<{ n: number }>`
    select count(*)::int as n from consent_record c
     where c.status = 'ACTIVE' and c.purpose in ('CONTACT', 'LOAN_PROCESSING')
       and (c.expires_at is null or c.expires_at > ${now})
       and ((c.subject_type = 'CUSTOMER' and c.subject_id = ${customerId})
            or (c.subject_type = 'LEAD'
                and c.subject_id in (select l.id from lead l where l.customer_id = ${customerId})
                and not exists (select 1 from consent_record own
                                 where own.subject_type = 'CUSTOMER' and own.subject_id = ${customerId}
                                   and own.purpose = c.purpose)))`.execute(tx);
  return (r.rows[0]?.n ?? 0) > 0;
}

export function registerCustomerPhoneRoutes(router: Router, deps: ApiDeps, repo: CustomerRepository): void {
  router.post('/customers/:id/phone-reveal', async (req, res) => {
    const ctx = requireCtx(req);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const tenantId = ctx.principal.tenantId;
      const customer = await repo.findCustomerById(tx, tenantId, req.params.id);
      requireCustomerAccess(ctx, 'customer.update', customer);
      if (customer.status !== 'ACTIVE') {
        throw AppError.of('INVALID_STATE', `A ${customer.status.toLowerCase()} customer is not called.`, [
          { field: 'status', issue: 'CUSTOMER_NOT_ACTIVE' },
        ]);
      }
      const { mobile } = await repo.findPrimaryContactPoints(tx, tenantId, customer.id);
      if (!mobile) {
        throw AppError.of('INVALID_STATE', 'This customer has no mobile number to show.', [
          { field: 'mobile', issue: 'MISSING' },
        ]);
      }
      if (!(await mayBeContacted(tx, customer.id, ctx.now))) {
        throw AppError.of(
          'CONSENT_REQUIRED',
          'This customer has no active consent to be contacted, so the number is not shown.',
          [{ field: 'consent', issue: 'CONTACT_CONSENT_MISSING' }],
        );
      }
      if (isOutsideContactHours(ctx.now, await tenantTimezone(tx, tenantId))) {
        throw AppError.of('INVALID_STATE', `${CONTACT_HOURS_TEXT} The number is shown again from 9:00 AM.`, [
          { field: 'time', issue: 'OUTSIDE_CONTACT_HOURS' },
        ]);
      }
      await deps.audit.record(tx, ctx, {
        action: 'customer.phone_revealed',
        entityType: 'CUSTOMER',
        entityId: customer.id,
        after: { purpose: 'CALL' },
        permissionUsed: 'customer.update',
      });
      return {
        customerId: customer.id,
        mobile,
        telUri: `tel:${mobile}`,
        revealedAt: ctx.now.toISOString(),
      };
    });
    res.set('Cache-Control', 'no-store');
    res.status(200).json(body);
  });
}
