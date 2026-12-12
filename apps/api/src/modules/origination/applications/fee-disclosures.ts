// MOD-APP fee and interest disclosure (owner: Vaibhav, applications lane with Dipanshu's review; migration 0174). RBI NBFC RBC
// (Second Amendment) Directions 2026, 101N (in force 2027-01-01): a DSA discloses the fees and interest to the customer upfront.
//   POST /v1/applications/{id}/fee-disclosures (Idem)   lender_match.run or lender_case.submit   record what the customer was shown
//   GET  /v1/applications/{id}/fee-disclosures          the same, or application.read             the file's disclosures, newest first
// Without `terms` the figures are copied from the latest lender match result for that lender (rate range from its policy, processing
// fee and EMI range from the result), so what was shown is kept even if the policy changes later. With `terms` they are recorded as
// given (no match, or the lender quoted others). Append-only: a correction is recorded again. A lender case is submitted only with a
// disclosure for its lender (ApplicationPort.getFeeDisclosure; lender-cases/service.ts).
import {
  AppError,
  RecordFeeDisclosureSchema,
  type FeeDisclosure,
  type LenderPolicyPort,
  type Money,
  type PermissionCode,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { requireAnyPermission } from '../../../http/permissions';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { iso, type Row } from './db';
import { isTerminal } from './eligibility-rules';
import { loadScopedApplication } from './eligibility-inputs';
import { loadRun } from './lender-matches';

const RECORD: readonly PermissionCode[] = ['lender_match.run', 'lender_case.submit'];
const READ: readonly PermissionCode[] = ['lender_match.run', 'lender_case.submit', 'application.read'];

const money = (v: unknown): Money | null =>
  v == null ? null : { amount: Number(v).toFixed(2), currency: 'INR' };

export function toFeeDisclosure(r: Row): FeeDisclosure {
  return {
    id: String(r.id),
    applicationId: String(r.application_id),
    lenderId: String(r.lender_id),
    matchRunId: (r.match_run_id as string | null) ?? null,
    policyId: (r.policy_id as string | null) ?? null,
    rateMinBps: Number(r.rate_min_bps),
    rateMaxBps: Number(r.rate_max_bps),
    processingFeeBps: r.processing_fee_bps == null ? null : Number(r.processing_fee_bps),
    processingFee: money(r.processing_fee_amount),
    emiMin: money(r.emi_min),
    emiMax: money(r.emi_max),
    otherCharges: (r.other_charges as string | null) ?? null,
    channel: r.channel as FeeDisclosure['channel'],
    disclosedAt: iso(r.disclosed_at),
    evidenceRef: String(r.evidence_ref),
    recordedBy: String(r.recorded_by),
    recordedAt: iso(r.recorded_at),
  };
}

interface Snapshot {
  matchRunId: string | null;
  policyId: string | null;
  rateMinBps: number;
  rateMaxBps: number;
  processingFeeBps: number | null;
  processingFee: Money | null;
  emiMin: Money | null;
  emiMax: Money | null;
}

/** The figures of the lender's best result in the latest match run: an ELIGIBLE result, or a NOT_ELIGIBLE one a manager overrode. */
async function fromLatestMatch(
  tx: Tx,
  port: LenderPolicyPort | undefined,
  applicationId: string,
  lenderId: string,
): Promise<Snapshot | null> {
  if (!port) return null;
  const latest = await sql<Row>`
    select * from lender_match_run where application_id = ${applicationId}
     order by evaluated_at desc, id desc limit 1`.execute(tx);
  if (!latest.rows[0]) return null;
  const run = await loadRun(tx, port, latest.rows[0]);
  const result = run.results.find((r) => r.lenderId === lenderId && (r.outcome === 'ELIGIBLE' || r.override));
  if (!result) return null;
  return {
    matchRunId: run.id,
    policyId: result.policyId,
    rateMinBps: result.rateMinBps,
    rateMaxBps: result.rateMaxBps,
    processingFeeBps: null,
    processingFee: result.processingFee,
    emiMin: result.emiMin,
    emiMax: result.emiMax,
  };
}

export function registerFeeDisclosureRoutes(router: Router, deps: ApiDeps): void {
  router.post('/applications/:id/fee-disclosures', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(deps.authz, ctx, RECORD);
    const key = idempotencyKey(req);
    const input = RecordFeeDisclosureSchema.parse(req.body);
    const applicationId = String(req.params.id);
    const disclosedAt = input.disclosedAt ? new Date(input.disclosedAt) : ctx.now;
    if (disclosedAt.getTime() > ctx.now.getTime()) {
      throw AppError.of('VALIDATION_ERROR', 'disclosedAt cannot be in the future.', [
        { field: 'disclosedAt', issue: 'IN_FUTURE' },
      ]);
    }

    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/applications/${applicationId}/fee-disclosures`, body: input },
        async () => {
          const app = await loadScopedApplication(tx, ctx, RECORD, applicationId);
          if (isTerminal(String(app.status))) {
            throw AppError.of(
              'INVALID_STATE',
              `A disclosure cannot be recorded when the application is ${app.status}.`,
            );
          }
          const lender = await sql<Row>`select id from lender where id = ${input.lenderId}`.execute(tx);
          if (!lender.rows[0]) {
            throw AppError.of('VALIDATION_ERROR', 'That banking partner was not found.', [
              { field: 'lenderId', issue: 'NOT_FOUND' },
            ]);
          }
          const snapshot: Snapshot | null = input.terms
            ? {
                matchRunId: null,
                policyId: null,
                rateMinBps: input.terms.rateMinBps,
                rateMaxBps: input.terms.rateMaxBps,
                processingFeeBps: input.terms.processingFeeBps ?? null,
                processingFee: input.terms.processingFee ?? null,
                emiMin: input.terms.emiMin ?? null,
                emiMax: input.terms.emiMax ?? null,
              }
            : await fromLatestMatch(tx, deps.lenderPolicyPort, applicationId, input.lenderId);
          if (!snapshot) {
            throw AppError.of(
              'VALIDATION_ERROR',
              'The latest banking partner match has no eligible result for this banking partner. Run a match, or enter the rate and fees it quoted.',
              [{ field: 'terms', issue: 'TERMS_REQUIRED' }],
            );
          }
          const id = deps.ids.next('fdc');
          const row = await sql<Row>`
            insert into fee_disclosure (id, tenant_id, application_id, lender_id, policy_id, match_run_id, rate_min_bps, rate_max_bps,
                                        processing_fee_bps, processing_fee_amount, emi_min, emi_max, other_charges, channel,
                                        disclosed_at, evidence_ref, recorded_by, recorded_at)
            values (${id}, ${ctx.principal.tenantId}, ${applicationId}, ${input.lenderId}, ${snapshot.policyId},
                    ${snapshot.matchRunId}, ${snapshot.rateMinBps}, ${snapshot.rateMaxBps}, ${snapshot.processingFeeBps},
                    ${snapshot.processingFee?.amount ?? null}::numeric, ${snapshot.emiMin?.amount ?? null}::numeric,
                    ${snapshot.emiMax?.amount ?? null}::numeric, ${input.otherCharges ?? null}, ${input.channel},
                    ${disclosedAt}::timestamptz, ${input.evidenceRef}, ${ctx.principal.id}, ${ctx.now}::timestamptz)
            returning *`.execute(tx);
          // Figures and channel only; the free text (other charges, evidence) stays out of the audit payload.
          await deps.audit.record(tx, ctx, {
            action: 'application.fee_disclosed',
            entityType: 'LOAN_APPLICATION',
            entityId: applicationId,
            after: {
              disclosureId: id,
              lenderId: input.lenderId,
              channel: input.channel,
              fromMatch: snapshot.matchRunId !== null,
              rateMinBps: snapshot.rateMinBps,
              rateMaxBps: snapshot.rateMaxBps,
            },
          });
          return { status: 201, body: toFeeDisclosure(row.rows[0]!), resourceRef: id };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  router.get('/applications/:id/fee-disclosures', async (req, res) => {
    const ctx = requireCtx(req);
    requireAnyPermission(deps.authz, ctx, READ);
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = await loadScopedApplication(tx, ctx, READ, String(req.params.id));
      const r = await sql<Row>`
        select * from fee_disclosure where application_id = ${String(app.id)}
         order by disclosed_at desc, id desc limit 200`.execute(tx);
      return { data: r.rows.map(toFeeDisclosure), meta: { nextCursor: null, limit: 200 } };
    });
    res.status(200).json(body);
  });
}
