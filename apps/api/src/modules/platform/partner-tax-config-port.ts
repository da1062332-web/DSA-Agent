// apps/api/src/modules/platform/partner-tax-config-port.ts — F-01 (tax on partner payouts). Platform owns the tenant settings
// (M-082 `setting`); finance reads the four partner-tax keys through PartnerTaxConfigPort and never queries the table itself.
// Only the TENANT-scope value counts: tax is the DSA's, not a branch's or a user's. A key that is missing or does not validate
// makes the whole config null, and the payout is refused rather than taxed at a guessed rate.
// A tenant-level row has two spellings of scope_id: the tenant's own id (the M-148 seed) and '-' (what PUT /v1/settings/TENANT/<key>
// writes for a key that has no row yet). This read took only the first, so a value saved on the Partner tax tab was never seen and
// the payout stayed refused; it takes the tenant-scope row whichever way it is spelled, the most recently changed if there are two.
import {
  PARTNER_TAX_SETTING_KEYS,
  type PartnerTaxConfig,
  type PartnerTaxConfigPort,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { SETTING_KEYS } from './configuration';

export function createPartnerTaxConfigPort(): PartnerTaxConfigPort {
  return {
    async getPartnerTaxConfig(tx: Tx, ctx: RequestContext): Promise<PartnerTaxConfig | null> {
      const tenantId = ctx.principal.tenantId;
      const keys = Object.values(PARTNER_TAX_SETTING_KEYS);
      const res = await sql<{ key: string; value: unknown }>`
        select distinct on (key) key, value from setting
         where tenant_id = ${tenantId} and scope_type = 'TENANT' and key = any(${keys}::text[])
         order by key, updated_at desc`.execute(tx);
      const out: Partial<PartnerTaxConfig> = {};
      for (const [field, key] of Object.entries(PARTNER_TAX_SETTING_KEYS) as [
        keyof PartnerTaxConfig,
        string,
      ][]) {
        const row = res.rows.find((r) => r.key === key);
        const parsed = SETTING_KEYS[key]!.schema.safeParse(row?.value);
        if (!row || !parsed.success || typeof parsed.data !== 'number') return null;
        out[field] = parsed.data;
      }
      return out as PartnerTaxConfig;
    },
  };
}
