// apps/api/src/modules/platform/document-settings-port.ts — MOD-DOC (owner: Bhushan, 2026-12-15). Platform owns the tenant settings (M-082
// `setting`); the documents code reads the auto-accept key through DocumentSettingsPort and never queries the table itself. Only the
// TENANT-scope value counts: whether a staff upload needs a second person is the DSA's decision, not a branch's or a user's.
import {
  DOCUMENT_AUTO_ACCEPT_SETTING,
  type DocumentSettingsPort,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { SETTING_KEYS } from './configuration';

export function createDocumentSettingsPort(): DocumentSettingsPort {
  return {
    async autoAcceptStaffUploads(tx: Tx, ctx: RequestContext): Promise<boolean> {
      const tenantId = ctx.principal.tenantId;
      // PUT /v1/settings/TENANT/{key} stores the tenant-wide value under scope_id '-', while rows seeded by a migration use the tenant id:
      // take either, and the one saved last if both exist.
      const res = await sql<{ value: unknown }>`
        select value from setting
         where tenant_id = ${tenantId} and scope_type = 'TENANT' and key = ${DOCUMENT_AUTO_ACCEPT_SETTING}
         order by updated_at desc
         limit 1`.execute(tx);
      const parsed = SETTING_KEYS[DOCUMENT_AUTO_ACCEPT_SETTING]!.schema.safeParse(res.rows[0]?.value);
      return parsed.success && typeof parsed.data === 'boolean' ? parsed.data : true;
    },
  };
}
