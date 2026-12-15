// packages/contracts/src/document-settings.ts — MOD-DOC tenant setting for automatic acceptance of staff uploads (owner: Bhushan; added
// 2026-12-15, additive, Contracts section 15). Platform owns the tenant settings (M-082 `setting`); the documents code in
// origination/applications reads this one key through DocumentSettingsPort and never queries the table itself.
import type { RequestContext, Tx } from './kernel';

/** The tenant setting (boolean, TENANT scope, on unless the tenant switches it off). Written through PUT /v1/settings/TENANT/{key}. */
export const DOCUMENT_AUTO_ACCEPT_SETTING = 'document.autoAcceptStaffUploads' as const;

/** Implemented by platform (tenant settings). */
export interface DocumentSettingsPort {
  /**
   * Whether a file that staff upload and that scans clean is accepted without review, for the caller's tenant. True when the tenant has
   * not set it. A value that is not a boolean counts as not set.
   */
  autoAcceptStaffUploads(tx: Tx, ctx: RequestContext): Promise<boolean>;
}
