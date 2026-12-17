// FormIdentityPort (owner: Bhushan, customers lane; 2026-12-16). The clear PAN, date of birth, mobile and email of the people on a file,
// for the bank application form that heads a banking partner package. This is the second place the clear values leave the API, after
// POST /v1/customers/{id}/reveal, and it is only reached through POST /v1/lender-cases/{id}/form-identity, which has already checked
// lender_case.submit, the step-up, the reason and each person's SHARE_WITH_LENDER consent (origination/applications/form-identity.ts).
//
// What this port adds: the caller's customer.reveal_sensitive on each customer (a customer outside that scope is left out, as the reveal
// answers 404), the decryption (the same AAD-bound AES-256-GCM as the reveal), and one customer.sensitive_revealed audit row per customer
// that names the fields and the reason and never a value. It runs in the caller's transaction, so row-level security keeps it to the tenant.
import type { AuditPort, FormIdentity, FormIdentityPort, RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import { isCustomerInScope } from './authz-helper';
import { decryptIdentityField } from './identity-crypto';
import type { CustomerRow } from './types';

type Row = Record<string, unknown>;

export function createFormIdentityPort(deps: { audit: AuditPort }): FormIdentityPort {
  return {
    async readForForm(
      tx: Tx,
      ctx: RequestContext,
      customerIds: readonly string[],
      reason: string,
    ): Promise<FormIdentity[]> {
      const ids = [...new Set(customerIds)];
      if (ids.length === 0) return [];
      const tenantId = ctx.principal.tenantId;

      const customers = (
        await sql<Row>`select * from customer where tenant_id = ${tenantId} and id = any(${ids}::text[])`.execute(
          tx,
        )
      ).rows as unknown as CustomerRow[];
      const allowed = customers.filter((c) => isCustomerInScope(ctx, 'customer.reveal_sensitive', c));
      if (allowed.length === 0) return [];
      const allowedIds = allowed.map((c) => c.id);

      const identity = new Map<string, Row>();
      for (const r of (
        await sql<Row>`select * from customer_identity where tenant_id = ${tenantId} and customer_id = any(${allowedIds}::text[])`.execute(
          tx,
        )
      ).rows) {
        identity.set(String(r.customer_id), r);
      }
      const contacts = new Map<string, { mobile: string | null; email: string | null }>();
      for (const r of (
        await sql<Row>`select customer_id, kind, value from customer_contact_point
                        where tenant_id = ${tenantId} and customer_id = any(${allowedIds}::text[]) and is_primary = true`.execute(
          tx,
        )
      ).rows) {
        const entry = contacts.get(String(r.customer_id)) ?? { mobile: null, email: null };
        if (r.kind === 'MOBILE') entry.mobile = String(r.value);
        if (r.kind === 'EMAIL') entry.email = String(r.value);
        contacts.set(String(r.customer_id), entry);
      }

      const out: FormIdentity[] = [];
      for (const c of allowed) {
        const row = identity.get(c.id);
        const pan = row?.pan_ciphertext
          ? decryptIdentityField(tenantId, c.id, 'PAN', row.pan_ciphertext as Buffer)
          : null;
        const dateOfBirth = row?.dob_ciphertext
          ? decryptIdentityField(tenantId, c.id, 'DATE_OF_BIRTH', row.dob_ciphertext as Buffer)
          : null;
        const contact = contacts.get(c.id) ?? { mobile: null, email: null };
        out.push({ customerId: c.id, pan, dateOfBirth, mobile: contact.mobile, email: contact.email });
        // Names only: a value never goes into an audit payload.
        const fields = [
          pan ? 'PAN' : null,
          dateOfBirth ? 'DATE_OF_BIRTH' : null,
          contact.mobile ? 'MOBILE' : null,
          contact.email ? 'EMAIL' : null,
        ].filter((f): f is string => f !== null);
        await deps.audit.record(tx, ctx, {
          action: 'customer.sensitive_revealed',
          entityType: 'CUSTOMER',
          entityId: c.id,
          after: { fields, via: 'BANK_FORM' },
          reason,
          permissionUsed: 'customer.reveal_sensitive',
        });
      }
      return out;
    },
  };
}
