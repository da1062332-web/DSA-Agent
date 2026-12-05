// apps/api/src/modules/origination/applications/migration-lookup.ts — written for F-02 (import of a DSA's existing data). The product
// version an application carries, which a lender case imported onto it must carry too.
import type { MigrationLookupPort } from '@dsa/contracts';
import { sql } from 'kysely';

export const applicationProduct: MigrationLookupPort['applicationProduct'] = async (
  tx,
  ctx,
  applicationId,
) => {
  const res = await sql<{ product_version_id: string | null }>`
    select product_version_id from loan_application
     where tenant_id = ${ctx.principal.tenantId} and id = ${applicationId}`.execute(tx);
  const row = res.rows[0];
  return row ? { productVersionId: row.product_version_id } : null;
};
