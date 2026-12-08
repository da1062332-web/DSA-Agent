// apps/api/src/modules/partner-portal/referral-link.ts — owner: Bhushan (task F-09). A partner's own referral link: a customer opens it, fills the
// enquiry form, and the lead is attributed to the partner. It is an ordinary Apply Link (migration 0074, apply_link.connector_id) made for the
// connector behind the portal login. GET /portal/v1/referral-link returns it, making it the first time; it is in the "submitLeads" section.
//
// The link must be shown again every time the partner opens the portal, but an Apply Link stores only the hash of its token. So the token is
// derived, not random: an HMAC of the tenant and connector under the server's HMAC_SECRET. The same partner always gets the same link, nothing
// readable is stored, and nobody can guess another partner's link without the secret.
import crypto from 'node:crypto';
import { sql } from 'kysely';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { monotonicFactory } from 'ulid';
import { requireCtx } from '../../http/request';
import { blindIndexKeys } from '../../secrets';
import type { ApiDeps } from '../types';
import { portalMe } from '../partner-view/portal-standing';

const nextUlid = monotonicFactory();
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** The consent notice a lead from a partner's link is recorded under. */
export const REFERRAL_NOTICE_VERSION = 'PARTNER-REFERRAL-V1';
/** The campaign a lead from a partner's link carries, so reports can tell them from website leads. */
export const REFERRAL_CAMPAIGN = 'PARTNER_REFERRAL';
const TEN_YEARS_MS = 10 * 365 * 86_400_000;

/** The partner's link token: the same for the same partner, unguessable without HMAC_SECRET. */
export function referralToken(tenantId: string, connectorId: string): string {
  return crypto
    .createHmac('sha256', blindIndexKeys('HMAC_SECRET').current)
    .update(`partner-referral:${tenantId}:${connectorId}`)
    .digest('base64url');
}

export interface ReferralLink {
  /** The web path a customer opens. The page adds the site address. */
  path: string;
  active: boolean;
  /** How many enquiries have come through it. */
  submissions: number;
}

export function createPartnerReferralRouter(deps: Pick<ApiDeps, 'txRunner' | 'audit'>): Router {
  const router = express.Router();
  router.get('/referral-link', (req: Request, res: Response, next: NextFunction) => {
    const ctx = requireCtx(req);
    deps.txRunner
      .withTenantTx(ctx, async (tx): Promise<ReferralLink> => {
        const me = await portalMe(tx, ctx);
        const tenantId = ctx.principal.tenantId;
        const token = referralToken(tenantId, me.connectorId);
        const hash = sha256(token);
        const existing = (
          await sql<{ id: string; active: boolean; submissions: number; expires_at: Date }>`
            SELECT id, active, submissions, expires_at FROM apply_link
             WHERE tenant_id = ${tenantId} AND token_hash = ${hash}`.execute(tx)
        ).rows[0];
        const link = (): ReferralLink => ({
          path: `/apply/${token}`,
          active: existing?.active ?? true,
          submissions: existing?.submissions ?? 0,
        });
        const expiresAt = new Date(ctx.now.getTime() + TEN_YEARS_MS);
        if (existing) {
          // Kept open: a link that is nearly out of date is extended, so a partner's printed QR code does not stop working. A link the DSA
          // switched off (active = false) stays off.
          if (existing.active && existing.expires_at.getTime() < ctx.now.getTime() + 30 * 86_400_000) {
            await sql`UPDATE apply_link SET expires_at = ${expiresAt}, updated_by = ${ctx.principal.id} WHERE id = ${existing.id}`.execute(
              tx,
            );
          }
          return link();
        }
        const id = `apl_${nextUlid()}`;
        await sql`
          INSERT INTO apply_link (id, tenant_id, token_hash, branch_id, product_category, campaign, connector_id, notice_version, expires_at,
                                  created_by, updated_by)
          VALUES (${id}, ${tenantId}, ${hash}, ${me.branchId}, ${null}, ${REFERRAL_CAMPAIGN}, ${me.connectorId}, ${REFERRAL_NOTICE_VERSION},
                  ${expiresAt}, ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
        await deps.audit.record(tx, ctx, {
          action: 'partner_referral_link.created',
          entityType: 'APPLY_LINK',
          entityId: id,
          after: { connectorId: me.connectorId, branchId: me.branchId },
        });
        return { path: `/apply/${token}`, active: true, submissions: 0 };
      })
      .then((out) => res.json(out))
      .catch(next);
  });
  return router;
}
