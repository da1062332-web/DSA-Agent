// MOD-CPT connector portal on /portal/v1 (owner: Dev 5; DSA Notion MODULE 28; M-084). CONNECTOR_SELF scope: the caller must
// be an ACTIVE app_user of user_type CONNECTOR whose connector is ACTIVE, and every read and write is limited to that
// connector. Connectors never see Customer 360: referrals show a masked name and a coarse status only.
//   API-CPT-001 GET  /portal/v1/referrals               my referrals
//   API-CPT-003 POST /portal/v1/referrals/consent-otp   SEND a code for the customer's mobile, or VERIFY it (5 attempts, 10 min)
//   API-CPT-002 POST /portal/v1/referrals               Idempotency-Key; needs a verified, unused consent OTP for that mobile
//   API-CPT-004 GET  /portal/v1/statements              my payables: expected, approved, paid, held, in dispute; with lines
//   API-CPT-007 GET  /portal/v1/rate-card               my active agreement terms
//   API-CPT-005 POST /portal/v1/payout-requests         Idempotency-Key; step-up (MFA); payout of my ELIGIBLE or APPROVED lines
//   API-CPT-006 POST /portal/v1/disputes                Idempotency-Key; dispute one of my statement lines or payouts
// The OTP itself is never returned or logged; the consent.otp_requested event carries only its id, for the messaging sender.
import crypto from 'node:crypto';
import { AppError, freeTextNoS3, maskMobile, type RequestContext } from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import express, { type Router } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { requireFinancialStepUp } from '../../http/financial-step-up';
import { idempotencyKey, requireCtx } from '../../http/request';
import { computeMobileHash, normalizeMobile, withTwoDecimals } from '../crm/leads/normalizer';
import { createLeadService } from '../crm/leads/router';
import { CreateLeadInputSchema } from '../crm/leads/types';
import { partnerLeadStatus, partnerTimeline, PARTNER_LEAD_STATUS } from '../partner-view/partner-progress';
import { portalMe as me, PORTAL_STATE_MESSAGE, standing } from '../partner-view/portal-standing';
import type { ApiDeps } from '../types';
import { createPartnerTaxEngine } from './partner-tax';
import { assertPayeeHasBankAccount } from './payee-bank-account';

// Shown when a referral duplicates an open enquiry. It names no customer, lead or connector.
const DUPLICATE_REFERRAL =
  'This referral cannot be added because an open enquiry for this customer already exists. Contact your relationship manager if you need help.';

type Row = Record<string, unknown>;
const OTP_TTL_MS = 10 * 60_000;
const Reason = z
  .string()
  .trim()
  .min(5)
  .max(500)
  .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');

export const ConsentOtpRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('SEND'), mobile: z.string().min(8).max(25) }).strict(),
  z
    .object({
      action: z.literal('VERIFY'),
      otpId: z.string().min(3).max(64),
      code: z.string().regex(/^\d{6}$/),
    })
    .strict(),
]);
export const ReferralCreate = z
  .object({
    fullName: z.string().trim().min(2).max(200),
    mobile: z.string().min(8).max(25),
    productCategory: z.enum(['PL', 'BL', 'MSME', 'LAP', 'HL', 'VL', 'GL', 'EL', 'OTHER']),
    indicativeAmount: z
      .object({ amount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/), currency: z.literal('INR') })
      .optional(),
    pincode: z
      .string()
      .regex(/^[1-9][0-9]{5}$/)
      .optional(),
    consentOtpId: z.string().min(3).max(64),
  })
  .strict();
export const PortalPayoutRequest = z
  .object({ payableIds: z.array(z.string().min(3).max(64)).min(1).max(200) })
  .strict();
export const PortalDispute = z
  .object({
    subjectType: z.enum(['STATEMENT_LINE', 'PAYOUT']),
    subjectId: z.string().min(3).max(64),
    category: z.enum(['COMMISSION_CALCULATION', 'PAYOUT', 'OTHER']),
    reason: Reason,
  })
  .strict();
// The categories a partner may choose for each kind of item. Referral categories wait for a decision (docs/CONNECTOR_PHASE1_CONTRACT.md).
const DISPUTE_CATEGORIES_FOR: Record<'STATEMENT_LINE' | 'PAYOUT', readonly string[]> = {
  STATEMENT_LINE: ['COMMISSION_CALCULATION', 'OTHER'],
  PAYOUT: ['PAYOUT', 'OTHER'],
};

const otpHash = (id: string, code: string) =>
  crypto.createHash('sha256').update(`${id}:${code}`).digest('hex');

/** The partner status of each lead state. Defined once in partner-progress.ts, and kept under this name for the tests that read it. */
export const COARSE: Record<string, string> = PARTNER_LEAD_STATUS;

const maskName = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0]}${'*'.repeat(Math.max(1, p.length - 1))}`)
    .join(' ');

export function createConnectorPortalRouter(deps: ApiDeps): Router {
  const router = express.Router();

  // The state of this portal login. The web app reads it first and loads nothing else unless the state is ELIGIBLE. It names no connector.
  router.get('/eligibility', async (req, res) => {
    const ctx = requireCtx(req);
    const s = await deps.txRunner.withTenantTx(ctx, (tx) => standing(tx, ctx));
    if (s.state !== 'ELIGIBLE')
      (req as any).log?.warn({ portalState: s.state, reason: s.reason }, 'portal login not eligible');
    res.json({ state: s.state, message: s.state === 'ELIGIBLE' ? null : PORTAL_STATE_MESSAGE[s.state] });
  });

  // API-CPT-001
  router.get('/referrals', async (req, res) => {
    const ctx = requireCtx(req);
    const data = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const m = await me(tx, ctx);
      const r = await sql<Row>`
        select id, full_name, mobile_e164, product_category, state, created_at, updated_at from lead
         where connector_id = ${m.connectorId} order by created_at desc, id desc limit 200`.execute(tx);
      return r.rows.map((l) => ({
        id: String(l.id),
        name: maskName(String(l.full_name)),
        mobileMasked: maskMobile(String(l.mobile_e164)),
        productCategory: String(l.product_category),
        status: partnerLeadStatus(String(l.state)),
        submittedAt: new Date(String(l.created_at)).toISOString(),
        lastUpdatedAt: new Date(String(l.updated_at)).toISOString(),
      }));
    });
    res.json({ data, meta: { nextCursor: null, limit: 200 } });
  });

  // API-CPT-001b: one of my referrals, with the progress a partner may see. A referral that is not mine is not found.
  router.get('/referrals/:id', async (req, res) => {
    const ctx = requireCtx(req);
    const id = String(req.params.id);
    const data = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const m = await me(tx, ctx);
      const r = await sql<Row>`
        select id, full_name, mobile_e164, product_category, state, created_at, updated_at from lead
         where id = ${id} and connector_id = ${m.connectorId}`.execute(tx);
      const l = r.rows[0];
      if (!l) throw AppError.of('NOT_FOUND', 'Referral not found.');
      const status = partnerLeadStatus(String(l.state));
      return {
        id: String(l.id),
        name: maskName(String(l.full_name)),
        mobileMasked: maskMobile(String(l.mobile_e164)),
        productCategory: String(l.product_category),
        status,
        steps: partnerTimeline(status),
        submittedAt: new Date(String(l.created_at)).toISOString(),
        lastUpdatedAt: new Date(String(l.updated_at)).toISOString(),
      };
    });
    res.json(data);
  });

  // API-CPT-003
  router.post('/referrals/consent-otp', async (req, res) => {
    const ctx = requireCtx(req);
    const input = ConsentOtpRequest.parse(req.body);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const m = await me(tx, ctx);
      if (input.action === 'SEND') {
        const recent = await sql<{ n: number }>`
          select count(*)::int as n from referral_consent_otp
           where connector_id = ${m.connectorId} and created_at > now() - interval '1 hour'`.execute(tx);
        if (recent.rows[0]!.n >= 20) throw AppError.of('RATE_LIMITED', 'Too many consent codes this hour.');
        const id = deps.ids.next('otp');
        const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
        const expiresAt = new Date(ctx.now.getTime() + OTP_TTL_MS);
        await sql`
          insert into referral_consent_otp (id, tenant_id, connector_id, mobile_hash, code_hash, expires_at, created_by)
          values (${id}, ${ctx.principal.tenantId}, ${m.connectorId}, ${computeMobileHash(ctx.principal.tenantId, normalizeMobile(input.mobile))},
                  ${otpHash(id, code)}, ${expiresAt}, ${ctx.principal.id})`.execute(tx);
        // The messaging sender picks this up and texts the code to the customer; the event never carries the code.
        await sql`
          insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                                    correlation_id, chain_depth, created_at)
          values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, 'consent.otp_requested', 1, 'CONNECTOR', ${m.connectorId},
                  ${JSON.stringify({ otpId: id })}::jsonb, ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
        // Every code sent is audited: who asked, for which connector, and which code id. The code itself is never recorded (AUD-P3-02).
        await deps.audit.record(tx, ctx, {
          action: 'consent.otp_sent',
          entityType: 'REFERRAL_CONSENT_OTP',
          entityId: id,
          after: { connectorId: m.connectorId },
        });
        return { otpId: id, expiresAt: expiresAt.toISOString(), status: 'SENT' };
      }
      const r = await sql<Row>`
        select * from referral_consent_otp where id = ${input.otpId} and connector_id = ${m.connectorId}`.execute(
        tx,
      );
      const otp = r.rows[0];
      if (!otp) throw AppError.of('NOT_FOUND', 'Consent code not found.');
      if (otp.verified_at) return { otpId: input.otpId, status: 'VERIFIED' };
      if (new Date(String(otp.expires_at)) < ctx.now || Number(otp.attempts) >= 5) {
        throw AppError.of(
          'INVALID_STATE',
          'The code has expired or too many attempts were made. Send a new one.',
        );
      }
      const ok = crypto.timingSafeEqual(
        Buffer.from(otpHash(input.otpId, input.code)),
        Buffer.from(String(otp.code_hash)),
      );
      await sql`
        update referral_consent_otp set attempts = attempts + 1, verified_at = ${ok ? ctx.now : null}
         where id = ${input.otpId}`.execute(tx);
      if (!ok) return { otpId: input.otpId, status: 'INCORRECT', attemptsLeft: 4 - Number(otp.attempts) };
      return { otpId: input.otpId, status: 'VERIFIED' };
    });
    res.json(body);
  });

  // API-CPT-002
  router.post('/referrals', async (req, res) => {
    const ctx = requireCtx(req);
    const key = idempotencyKey(req);
    const input = ReferralCreate.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/portal/v1/referrals', body: input },
        async () => {
          const m = await me(tx, ctx);
          const mobile = normalizeMobile(input.mobile);
          const otp = (
            await sql<Row>`select * from referral_consent_otp where id = ${input.consentOtpId} and connector_id = ${m.connectorId}`.execute(
              tx,
            )
          ).rows[0];
          const sameMobile =
            otp &&
            Buffer.compare(otp.mobile_hash as Buffer, computeMobileHash(ctx.principal.tenantId, mobile)) ===
              0;
          if (!otp || !otp.verified_at || otp.used_by_lead || !sameMobile) {
            throw AppError.of('CONSENT_REQUIRED', 'A verified consent code for this mobile is required.');
          }
          // The lead is created by the portal service identity, in the connector's branch, attributed to the connector.
          const svc: RequestContext = {
            ...ctx,
            principal: {
              kind: 'SERVICE',
              id: 'SYSTEM:connector-portal',
              tenantId: ctx.principal.tenantId,
              primaryBranchId: m.branchId,
              managedTeamMemberIds: [],
              queueIds: [],
              grants: [{ code: 'lead.create', scope: 'BRANCH', branchIds: [m.branchId] }],
              authTime: null,
            },
          };
          const lead = CreateLeadInputSchema.parse({
            fullName: input.fullName,
            mobile,
            productCategory: input.productCategory,
            indicativeAmount: withTwoDecimals(input.indicativeAmount) ?? null,
            pincode: input.pincode ?? null,
            branchId: m.branchId,
            source: 'REFERRAL',
            subSource: 'CONNECTOR_PORTAL',
            connectorId: m.connectorId,
            consent: {
              purpose: 'CONTACT',
              noticeVersion: 'PORTAL-V1',
              channel: 'OTP',
              evidenceRef: `otp:${String(otp.id)}`,
            },
          });
          const created = await createLeadService(deps).createLead(tx, svc, lead, `cpt_${key.slice(0, 100)}`);
          // An open enquiry for the same customer in this branch (EXACT), or one already attributed to another connector
          // (ATTRIBUTION_CONFLICT), is refused. Throwing rolls back the lead and leaves the consent code unused. A match in another
          // branch (POSSIBLE) is created and flagged for internal review.
          if (
            created.resource.duplicateFlag === 'EXACT' ||
            created.resource.duplicateFlag === 'ATTRIBUTION_CONFLICT'
          ) {
            throw AppError.of('INVALID_STATE', DUPLICATE_REFERRAL, [{ issue: 'DUPLICATE_OPEN_ENQUIRY' }]);
          }
          await sql`update referral_consent_otp set used_by_lead = ${created.resource.id} where id = ${String(otp.id)}`.execute(
            tx,
          );
          const body = { id: created.resource.id, status: 'RECEIVED', submittedAt: ctx.now.toISOString() };
          return { status: 201, body, resourceRef: created.resource.id };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // API-CPT-004
  router.get('/statements', async (req, res) => {
    const ctx = requireCtx(req);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const m = await me(tx, ctx);
      const lines = await sql<Row>`
        select p.id, p.amount, p.currency, p.state, p.created_at,
               exists (select 1 from dispute d where d.subject_type = 'STATEMENT_LINE' and d.subject_id = p.id
                                                 and d.status in ('OPEN', 'UNDER_REVIEW')) as disputed,
               t.tds_amount, t.tds_rate_bps, t.gst_amount, t.net
          from commission_payable p
          left join lateral (
            -- F-01: the tax of the payable's live payout line, if it is in one. Only this partner's own lines are read.
            select tds_amount, tds_rate_bps, gst_amount, net from payout_tax_line x
             where x.tenant_id = p.tenant_id and x.payable_id = p.id and x.status in ('PENDING', 'PAID')
             order by x.created_at desc limit 1) t on true
         where p.connector_id = ${m.connectorId}
         order by p.created_at desc, p.id desc limit 500`.execute(tx);
      // Only the signed-in partner's own lines, by connector id alone. A line names no other partner and no lead.
      const sum = (pred: (l: Row) => boolean) =>
        lines.rows.filter(pred).reduce((a, l) => a + Math.round(Number(l.amount) * 100), 0);
      const money = (paise: number) => ({ amount: (paise / 100).toFixed(2), currency: 'INR' });
      return {
        connectorId: m.connectorId,
        totals: {
          expected: money(sum((l) => l.state === 'ACCRUED' || l.state === 'ELIGIBLE')),
          approved: money(sum((l) => l.state === 'APPROVED' || l.state === 'IN_PAYOUT')),
          paid: money(sum((l) => l.state === 'PAID')),
          held: money(sum((l) => l.state === 'ON_HOLD')),
          disputed: money(sum((l) => Boolean(l.disputed))),
        },
        lines: lines.rows.map((l) => ({
          id: String(l.id),
          amount: { amount: Number(l.amount).toFixed(2), currency: String(l.currency) },
          state: String(l.state),
          disputed: Boolean(l.disputed),
          createdAt: new Date(String(l.created_at)).toISOString(),
          // F-01: null until the line joins a payout, when its TDS is worked out.
          tax:
            l.tds_amount === null || l.tds_amount === undefined
              ? null
              : {
                  tdsRateBps: Number(l.tds_rate_bps),
                  tdsAmount: { amount: Number(l.tds_amount).toFixed(2), currency: 'INR' },
                  gstAmount: { amount: Number(l.gst_amount).toFixed(2), currency: 'INR' },
                  net: { amount: Number(l.net).toFixed(2), currency: 'INR' },
                },
        })),
      };
    });
    res.json(body);
  });

  // API-CPT-007
  router.get('/rate-card', async (req, res) => {
    const ctx = requireCtx(req);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const m = await me(tx, ctx);
      const r = await sql<Row>`
        select id, version, valid_from, valid_to, permitted_products, share_rule_scope from connector_agreement
         where connector_id = ${m.connectorId} and status = 'ACTIVE' and valid_from <= now() and valid_to > now()
         order by valid_from desc limit 1`.execute(tx);
      const a = r.rows[0];
      if (!a) return { connectorId: m.connectorId, agreement: null };
      return {
        connectorId: m.connectorId,
        agreement: {
          id: String(a.id),
          version: Number(a.version),
          validFrom: new Date(String(a.valid_from)).toISOString(),
          validTo: new Date(String(a.valid_to)).toISOString(),
          permittedProducts: a.permitted_products as string[],
          shareRuleScope: String(a.share_rule_scope),
        },
      };
    });
    res.json(body);
  });

  // API-CPT-005
  router.post('/payout-requests', async (req, res) => {
    const ctx = requireCtx(req);
    requireFinancialStepUp(deps.authz, ctx);
    const key = idempotencyKey(req);
    const input = PortalPayoutRequest.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/portal/v1/payout-requests', body: input },
        async () => {
          const m = await me(tx, ctx);
          // AUD-P1-02: no payout is requested for a partner who cannot be paid. The partner is told whom to ask, not shown any account.
          await assertPayeeHasBankAccount(deps.connectorPayoutAccountPort, tx, ctx, m.connectorId, 'PARTNER');
          const lines = await sql<Row>`
          select p.id, p.amount, p.currency, p.calculation_id from commission_payable p
           where p.id = any(${input.payableIds}::text[]) and p.connector_id = ${m.connectorId}
             and p.state in ('ELIGIBLE', 'APPROVED')
             and not exists (select 1 from payout_line l where l.payable_id = p.id and l.status = 'INCLUDED')
             and not exists (select 1 from dispute d where d.subject_type = 'STATEMENT_LINE' and d.subject_id = p.id
                                                       and d.status in ('OPEN', 'UNDER_REVIEW'))
           for update of p`.execute(tx);
          if (lines.rows.length !== new Set(input.payableIds).size) {
            // A line under dispute is refused here, as a line already in a payout is: a disputed amount is not paid until it is resolved.
            throw AppError.of(
              'VALIDATION_ERROR',
              'Every line must be yours, payable, not under dispute, and not already in a payout.',
              [{ field: 'payableIds', issue: 'NOT_PAYABLE' }],
            );
          }
          const id = deps.ids.next('prq');
          const lineIds = lines.rows.map(() => deps.ids.next('pln'));
          // F-01: tax as on a payout finance prepares; the request's total is the net the bank file will pay.
          const engine = createPartnerTaxEngine(deps);
          const tax = engine
            ? await engine.prepare(tx, ctx, {
                payoutId: id,
                connectorId: m.connectorId,
                lines: lines.rows.map((l, i) => ({
                  payoutLineId: lineIds[i]!,
                  payableId: String(l.id),
                  calculationId: String(l.calculation_id),
                  gross: String(l.amount),
                })),
              })
            : null;
          const total = tax
            ? Number(tax.netPaise)
            : lines.rows.reduce((a, l) => a + Math.round(Number(l.amount) * 100), 0);
          await sql`
          insert into payout_request (id, tenant_id, connector_id, origin, status, total, currency, submitted_by, submitted_at,
                                      created_by, updated_by)
          values (${id}, ${ctx.principal.tenantId}, ${m.connectorId}, 'CONNECTOR', 'SUBMITTED', ${(total / 100).toFixed(2)}, 'INR',
                  ${ctx.principal.id}, ${ctx.now}, ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
          for (const [i, l] of lines.rows.entries()) {
            await sql`
            insert into payout_line (id, tenant_id, payout_id, payable_id, amount, currency, created_by)
            values (${lineIds[i]!}, ${ctx.principal.tenantId}, ${id}, ${String(l.id)}, ${String(l.amount)}, ${String(l.currency)},
                    ${ctx.principal.id})`.execute(tx);
          }
          if (tax && engine) await engine.persist(tx, tax);
          await deps.audit.record(tx, ctx, {
            action: 'payout_request.submitted',
            entityType: 'PAYOUT_REQUEST',
            entityId: id,
            after: { origin: 'CONNECTOR', lines: lines.rows.length, total: (total / 100).toFixed(2) },
            permissionUsed: 'payout.request',
          });
          const body = {
            id,
            status: 'SUBMITTED',
            total: { amount: (total / 100).toFixed(2), currency: 'INR' },
            tds: { amount: (Number(tax?.tdsPaise ?? 0n) / 100).toFixed(2), currency: 'INR' },
            lines: lines.rows.length,
          };
          return { status: 201, body, resourceRef: id };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // API-CPT-006
  router.post('/disputes', async (req, res) => {
    const ctx = requireCtx(req);
    const key = idempotencyKey(req);
    const input = PortalDispute.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/portal/v1/disputes', body: input },
        async () => {
          const m = await me(tx, ctx);
          const owned =
            input.subjectType === 'STATEMENT_LINE'
              ? await sql`select 1 from commission_payable where id = ${input.subjectId} and connector_id = ${m.connectorId}`.execute(
                  tx,
                )
              : await sql`select 1 from payout_request where id = ${input.subjectId} and connector_id = ${m.connectorId}`.execute(
                  tx,
                );
          if (!owned.rows.length) throw AppError.of('NOT_FOUND', 'Statement line or payout not found.');
          if (!DISPUTE_CATEGORIES_FOR[input.subjectType].includes(input.category)) {
            throw AppError.of('VALIDATION_ERROR', 'That category does not fit this kind of item.', [
              { field: 'category', issue: 'NOT_ALLOWED_FOR_SUBJECT' },
            ]);
          }
          const open = await sql`
          select 1 from dispute where subject_type = ${input.subjectType} and subject_id = ${input.subjectId}
                                  and status in ('OPEN', 'UNDER_REVIEW')`.execute(tx);
          if (open.rows.length)
            throw AppError.of('INVALID_STATE', 'There is already an open dispute on this item.');
          const id = deps.ids.next('dsp');
          await sql`
          insert into dispute (id, tenant_id, party_type, party_id, subject_type, subject_id, category, reason, created_by, updated_by)
          values (${id}, ${ctx.principal.tenantId}, 'CONNECTOR', ${m.connectorId}, ${input.subjectType}, ${input.subjectId},
                  ${input.category}, ${input.reason}, ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
          await deps.audit.record(tx, ctx, {
            action: 'dispute.raised',
            entityType: 'DISPUTE',
            entityId: id,
            after: {
              subjectType: input.subjectType,
              subjectId: input.subjectId,
              category: input.category,
              origin: 'CONNECTOR',
            },
            permissionUsed: 'finance.dispute',
          });
          return {
            status: 201,
            body: {
              id,
              status: 'OPEN',
              subjectType: input.subjectType,
              subjectId: input.subjectId,
              category: input.category,
            },
            resourceRef: id,
          };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // My disputes. The resolution is an internal decision and is not returned.
  router.get('/disputes', async (req, res) => {
    const ctx = requireCtx(req);
    const data = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const m = await me(tx, ctx);
      const r = await sql<Row>`
        select id, subject_type, subject_id, category, status, reason, created_at from dispute
         where party_type = 'CONNECTOR' and party_id = ${m.connectorId}
         order by created_at desc, id desc limit 200`.execute(tx);
      return r.rows.map((d) => ({
        id: String(d.id),
        subjectType: String(d.subject_type),
        subjectId: String(d.subject_id),
        category: d.category === null ? null : String(d.category),
        status: String(d.status),
        reason: String(d.reason),
        raisedAt: new Date(String(d.created_at)).toISOString(),
      }));
    });
    res.json({ data, meta: { nextCursor: null, limit: 200 } });
  });

  return router;
}
