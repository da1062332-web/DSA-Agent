// apps/api/src/modules/crm/customers/migration-lookup.ts — lane owner: Bhushan (customers); written for F-02 (import of a DSA's
// existing data). The customer an imported application belongs to, found by mobile: any of its mobile contact points, matched by
// blind index (current and previous key). Merged customers are skipped. Two customers with the mobile is "ambiguous", never a guess.
import type { MigrationLookupPort } from '@dsa/contracts';
import { sql } from 'kysely';
import { mobileHashCandidates } from './normalizer';

export const customerByMobile: MigrationLookupPort['customerByMobile'] = async (tx, ctx, mobileE164) => {
  const tenantId = ctx.principal.tenantId;
  const hashes = mobileHashCandidates(tenantId, mobileE164);
  const res = await sql<{ id: string; home_branch_id: string }>`
    select distinct c.id, c.home_branch_id from customer c
      join customer_contact_point cp on cp.tenant_id = c.tenant_id and cp.customer_id = c.id
     where c.tenant_id = ${tenantId} and c.status = 'ACTIVE'
       and cp.kind = 'MOBILE' and cp.value_hash = any(${hashes})
     limit 2`.execute(tx);
  if (res.rows.length > 1) return 'ambiguous';
  const row = res.rows[0];
  return row ? { id: row.id, branchId: row.home_branch_id } : null;
};
