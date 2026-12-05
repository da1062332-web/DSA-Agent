// apps/api/src/modules/origination/catalogue/migration-lookup.ts — written for F-02 (import of a DSA's existing data). Lenders,
// products and empanelments named by the DSA's own words in an import file. Lender names are unique per tenant (ENT-040); an empanelment
// is found by its DSA code, unique per lender (ENT-041); a product by name under its lender, at the version in force on the day.
import type { MigrationLookupPort } from '@dsa/contracts';
import { sql } from 'kysely';

export const catalogueLookups: Pick<MigrationLookupPort, 'lenderByName' | 'productVersion' | 'empanelment'> =
  {
    async lenderByName(tx, name) {
      const res = await sql<{
        id: string;
      }>`select id from lender where lower(name) = lower(${name}) limit 2`.execute(tx);
      return res.rows.length === 1 ? { id: res.rows[0]!.id } : null;
    },

    async productVersion(tx, lenderId, productName, at) {
      const res = await sql<{ id: string; category: string }>`
      select v.id, p.category from loan_product p
        join loan_product_version v on v.tenant_id = p.tenant_id and v.product_id = p.id
       where p.lender_id = ${lenderId} and lower(p.name) = lower(${productName})
         and v.status = 'ACTIVE' and v.effective_from <= ${at}
       order by v.effective_from desc, v.version_no desc
       limit 1`.execute(tx);
      const row = res.rows[0];
      return row ? { productVersionId: row.id, category: row.category } : null;
    },

    async empanelment(tx, lenderId, dsaCode) {
      const res = await sql<{ id: string }>`
      select id from empanelment where lender_id = ${lenderId} and dsa_code = ${dsaCode} limit 1`.execute(tx);
      return res.rows[0] ? { id: res.rows[0].id } : null;
    },
  };
