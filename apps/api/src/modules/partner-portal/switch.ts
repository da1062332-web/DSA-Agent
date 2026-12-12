// apps/api/src/modules/partner-portal/switch.ts — owner: Bhushan (task F-09; migration 0172). The check at the start of every /portal/v1 route:
// is the partner portal on for this tenant, and is the section this route belongs to on? The platform operator's MOD-CPT entitlement still
// wins: when it is off the owner cannot switch the portal on. module-gate.ts is not edited; this gate is mounted on the /portal/v1 router.
// It also answers GET /portal/v1/sections. The answer is 403 MODULE_NOT_ENABLED, the refusal the entitlement gate uses, with an issue code the web app reads for the right message.
import {
  AppError,
  PARTNER_PORTAL_OFF_MESSAGE,
  PARTNER_PORTAL_SECTION_OFF_MESSAGE,
  PARTNER_PORTAL_SECTIONS,
  type PartnerPortalSection,
  type PartnerPortalSections,
  type Tx,
} from '@dsa/contracts';
import type { RequestHandler } from 'express';
import { sql } from 'kysely';
import type { ApiDeps } from '../types';

/** Which section a /portal/v1 route belongs to, or null when it needs only the portal itself (eligibility, anything unknown). */
export function portalSectionOf(method: string, path: string): PartnerPortalSection | null {
  const m = method.toUpperCase();
  const p = path.replace(/\/+$/, '') || '/';
  // Documents come before referrals: /referrals/:id/documents is a document route, not a case route.
  if (/^\/referrals\/[^/]+\/documents(\/|$)/.test(p)) return 'documentUpload';
  if (/^\/(upload-intents|document-files|applications)(\/|$)/.test(p)) return 'documentUpload';
  if (p === '/referrals/consent-otp') return 'submitLeads';
  // A partner's own referral link and QR code belong with referring customers.
  if (p === '/referral-link') return 'submitLeads';
  if (p === '/referrals') return m === 'POST' ? 'submitLeads' : 'trackCases';
  if (/^\/referrals\/[^/]+$/.test(p)) return 'trackCases';
  if (p === '/statements') return 'earnings';
  if (p === '/rate-card') return 'rateCard';
  if (p === '/disputes') return 'disputes';
  if (p === '/payout-requests') return 'payoutRequests';
  return null;
}

/** Only an explicit true switches a section on: a missing key, null or anything else reads as off. */
export function normaliseSections(raw: unknown): PartnerPortalSections {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(PARTNER_PORTAL_SECTIONS.map((s) => [s, o[s] === true])) as PartnerPortalSections;
}

export interface PortalSwitch {
  /** The owner's switch. A tenant with no row has it off. */
  enabled: boolean;
  sections: PartnerPortalSections;
  /** The platform operator's switch (the MOD-CPT entitlement). Only an explicit false switches it off. */
  platformEnabled: boolean;
  lockVersion: number;
}

export async function readPortalSwitch(tx: Tx, tenantId: string): Promise<PortalSwitch> {
  const r = await sql<{
    entitlements: Record<string, boolean> | null;
    enabled: boolean | null;
    sections: unknown;
    lock_version: number | null;
  }>`
    SELECT t.entitlements, s.enabled, s.sections, s.lock_version
      FROM tenant t LEFT JOIN partner_portal_setting s ON s.tenant_id = t.id
     WHERE t.id = ${tenantId}`.execute(tx);
  const row = r.rows[0];
  return {
    enabled: row?.enabled === true,
    sections: normaliseSections(row?.sections),
    platformEnabled: row?.entitlements?.['MOD-CPT'] !== false,
    lockVersion: row?.lock_version ?? 0,
  };
}

/** The refusal for a request to a route in `section` (null: the portal only), or null when it may go ahead. */
export function portalRefusal(sw: PortalSwitch, section: PartnerPortalSection | null): AppError | null {
  if (!sw.platformEnabled) {
    return AppError.of('MODULE_NOT_ENABLED', 'MOD-CPT is not enabled for your company.', [
      { issue: 'MODULE_NOT_ENABLED', meta: { module: 'MOD-CPT' } },
    ]);
  }
  if (!sw.enabled) {
    return AppError.of('MODULE_NOT_ENABLED', PARTNER_PORTAL_OFF_MESSAGE, [{ issue: 'PARTNER_PORTAL_OFF' }]);
  }
  if (section && !sw.sections[section]) {
    return AppError.of('MODULE_NOT_ENABLED', PARTNER_PORTAL_SECTION_OFF_MESSAGE, [
      { issue: 'PARTNER_SECTION_OFF', meta: { section } },
    ]);
  }
  return null;
}

/**
 * Mounted on /portal/v1 after authentication. Reads the setting on every request, never from a cache, so switching the portal off ends
 * partner sessions at their next request. The sections that are on are left in res.locals for the eligibility route to return.
 */
export function createPartnerPortalGate(deps: Pick<ApiDeps, 'txRunner'>): RequestHandler {
  return (req, res, next) => {
    const ctx = req.ctx;
    if (!ctx || ctx.principal.kind !== 'USER') return next();
    deps.txRunner
      .withTenantTx(ctx, (tx) => readPortalSwitch(tx, ctx.principal.tenantId))
      .then((sw) => {
        const refusal = portalRefusal(sw, portalSectionOf(req.method, req.path));
        if (refusal) return next(refusal);
        // GET /portal/v1/sections: the sections that are on, so the web app shows only those. Answered here, so the guest portal routers
        // are not touched. It holds the owner's switches only: no partner, connector or customer data.
        if (req.method === 'GET' && req.path === '/sections') {
          res.json({ sections: sw.sections });
          return;
        }
        res.locals.partnerPortalSections = sw.sections;
        return next();
      })
      .catch(next);
  };
}
