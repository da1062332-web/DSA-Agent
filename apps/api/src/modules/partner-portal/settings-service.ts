// apps/api/src/modules/partner-portal/settings-service.ts — owner: Bhushan (task F-09; migration 0172). Read and change the owner's partner
// portal setting. Reading is for the people who run partners (partner_portal.manage, or connector.manage); changing is for the DSA owner only.
import {
  AppError,
  type PartnerPortalSettings,
  type RequestContext,
  type UpdatePartnerPortalSettingsInput,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../types';
import { readPortalSwitch } from './switch';

type Deps = Pick<ApiDeps, 'txRunner' | 'authz' | 'audit'>;

export class PartnerPortalSettingsService {
  constructor(private readonly deps: Deps) {}

  private async resource(
    tx: Parameters<typeof readPortalSwitch>[0],
    tenantId: string,
  ): Promise<PartnerPortalSettings> {
    const sw = await readPortalSwitch(tx, tenantId);
    const counts = (
      await sql<{ partners: number; logins: number }>`
        SELECT (SELECT count(*) FROM connector WHERE tenant_id = ${tenantId} AND status = 'ACTIVE')::int AS partners,
               (SELECT count(*) FROM app_user WHERE tenant_id = ${tenantId} AND user_type = 'CONNECTOR' AND status = 'ACTIVE')::int AS logins`.execute(
        tx,
      )
    ).rows[0]!;
    return {
      enabled: sw.enabled,
      sections: sw.sections,
      platformEnabled: sw.platformEnabled,
      activePartners: counts.partners,
      portalLogins: counts.logins,
      lockVersion: sw.lockVersion,
    };
  }

  async get(ctx: RequestContext): Promise<PartnerPortalSettings> {
    const held = new Set(ctx.principal.grants.map((g) => g.code));
    if (!held.has('partner_portal.manage') && !held.has('connector.manage')) {
      // Throws the standard FORBIDDEN naming the owner's permission.
      this.deps.authz.requirePermission(ctx, 'partner_portal.manage');
    }
    return this.deps.txRunner.withTenantTx(ctx, (tx) => this.resource(tx, ctx.principal.tenantId));
  }

  /** The whole setting is replaced, against the version the screen read. A tenant with no row yet is at version 0. */
  async update(
    ctx: RequestContext,
    version: number,
    input: UpdatePartnerPortalSettingsInput,
  ): Promise<PartnerPortalSettings> {
    this.deps.authz.requirePermission(ctx, 'partner_portal.manage');
    const tenantId = ctx.principal.tenantId;
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const current = (
        await sql<{ enabled: boolean; sections: unknown; lock_version: number }>`
          SELECT enabled, sections, lock_version FROM partner_portal_setting WHERE tenant_id = ${tenantId} FOR UPDATE`.execute(
          tx,
        )
      ).rows[0];
      const at = current?.lock_version ?? 0;
      if (at !== version) {
        throw AppError.of(
          'VERSION_CONFLICT',
          `The partner portal setting is at version ${at}, not ${version}.`,
        );
      }
      const sw = await readPortalSwitch(tx, tenantId);
      // The platform operator's switch wins: the owner cannot open a portal the platform has closed.
      if (input.enabled && !sw.platformEnabled) {
        throw AppError.of(
          'MODULE_NOT_ENABLED',
          'The partner portal is not part of this plan, so it cannot be switched on.',
          [{ issue: 'MODULE_NOT_ENABLED', meta: { module: 'MOD-CPT' } }],
        );
      }
      if (current) {
        await sql`
          UPDATE partner_portal_setting
             SET enabled = ${input.enabled}, sections = ${JSON.stringify(input.sections)}::jsonb, lock_version = lock_version + 1,
                 updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
           WHERE tenant_id = ${tenantId}`.execute(tx);
      } else {
        await sql`
          INSERT INTO partner_portal_setting (tenant_id, enabled, sections, lock_version, created_at, updated_at, updated_by)
          VALUES (${tenantId}, ${input.enabled}, ${JSON.stringify(input.sections)}::jsonb, 1, ${ctx.now}, ${ctx.now}, ${ctx.principal.id})`.execute(
          tx,
        );
      }
      await this.deps.audit.record(tx, ctx, {
        action: 'partner_portal.settings_updated',
        entityType: 'partner_portal_setting',
        entityId: tenantId,
        before: current ? { enabled: current.enabled, sections: current.sections } : { enabled: false },
        after: { enabled: input.enabled, sections: input.sections },
      });
      return this.resource(tx, tenantId);
    });
  }
}
