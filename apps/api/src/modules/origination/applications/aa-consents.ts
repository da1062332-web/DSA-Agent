// Account Aggregator consent for bank statements (task F-08; owner Vaibhav, built by Bhushan; guest file in the applications module like
// bank-analyses.ts, whose analysis it feeds).
//   POST /v1/applications/{id}/aa-consents          bank_analysis.run; Idempotency-Key; body { rangeFrom, rangeTo }
//   GET  /v1/applications/{id}/aa-consents/latest   bank_analysis.read
// The application is found inside the caller's scope for the permission used, so another tenant's, an unknown or an out-of-scope application
// is 404. The primary customer must hold a live BANK_STATEMENT_AA consent (422 CONSENT_REQUIRED), and the application may have only one live
// request (PENDING, or APPROVED and not yet fetched: 409 INVALID_STATE). The request goes to the tenant's active BANKING.AA_CONSENT provider
// through AaConsentPort inside the transaction; if the provider refuses or fails, nothing is stored and the Idempotency-Key is not used up.
//
// The customer decides on their AA app. The decision arrives as a signed callback through the generic inbound endpoint, which verifies the
// signature, the timestamp and the event id (a repeat is stored once); createAaConsentWebhookSubscriber applies it. A request leaves PENDING
// once and a final status never changes, so a repeated or late callback is a no-op. An approval queues AA_CONSENT_FETCH.
//
// The fetch (runAaFetch) is the only place data is asked for. It refuses unless the request is APPROVED, not yet fetched and unexpired (an
// expired one is marked EXPIRED). It asks the provider once, then records a bank_statement_analysis with no document versions that names the
// request, and polls it with the P4-15 job. Only the consent handle, the status and the dates are kept; the statements stay with the provider.
import crypto from 'node:crypto';
import {
  AA_CONSENT_REQUEST_TTL_DAYS,
  AppError,
  CreateAaConsentRequestSchema,
  RETRYABLE_ERROR_CODES,
  type AaConsentPort,
  type AaConsentRequest,
  type AaConsentStatusEvent,
  type DomainEventEnvelope,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { applicationScope, loadScopedForUpdate } from './applications';
import { BANK_ANALYSIS_POLL_JOB, applyBankAnalysisOutcome } from './bank-analyses';
import { iso, type Row } from './db';

export const AA_FETCH_JOB = 'AA_CONSENT_FETCH';
const FIRST_POLL_MS = 60_000;
const DAY_MS = 86_400_000;

// 'aac' is not one of the frozen ID_PREFIXES, so the id is made here (as F-07 and F-09 do for their own prefixes).
const nextUlid = monotonicFactory();
const newRequestId = () => `aac_${nextUlid()}`;

/** A `date` column as YYYY-MM-DD (pg reads it as local midnight; toISOString would shift it). */
const day = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
    : String(v).slice(0, 10);

/** True for a request that could still be used (PENDING, or APPROVED and not fetched) whose time is up. */
const lapsed = (r: Row, now: Date) =>
  (r.status === 'PENDING' || (r.status === 'APPROVED' && !r.fetched_at)) &&
  new Date(r.expires_at as string | Date).getTime() <= now.getTime();

/** The view staff see: the status and the dates. Never the consent handle. A request whose time is up reads as EXPIRED. */
export function toAaConsent(r: Row, now: Date): AaConsentRequest {
  return {
    id: String(r.id),
    applicationId: String(r.application_id),
    status: lapsed(r, now) ? 'EXPIRED' : (r.status as AaConsentRequest['status']),
    vendor: String(r.vendor),
    rangeFrom: day(r.range_from),
    rangeTo: day(r.range_to),
    expiresAt: iso(r.expires_at),
    decidedAt: r.decided_at ? iso(r.decided_at) : null,
    fetchedAt: r.fetched_at ? iso(r.fetched_at) : null,
    createdAt: iso(r.created_at),
    lockVersion: Number(r.lock_version),
  };
}

function portOf(deps: ApiDeps): AaConsentPort {
  if (!deps.aaConsentPort) {
    throw AppError.of(
      'DEPENDENCY_UNAVAILABLE',
      'Account Aggregator requests are not available on this deployment.',
    );
  }
  return deps.aaConsentPort;
}

async function emit(deps: ApiDeps, tx: Tx, ctx: RequestContext, eventType: string, row: Row) {
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                              correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${eventType}, 1, 'LOAN_APPLICATION', ${String(row.application_id)},
            ${JSON.stringify({ applicationId: row.application_id, aaConsentRequestId: row.id, status: row.status })}::jsonb,
            ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
}

async function record(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  action: string,
  row: Row,
  extra: Record<string, unknown> = {},
) {
  await emit(deps, tx, ctx, action, row);
  await deps.audit.record(tx, ctx, {
    action,
    entityType: 'LOAN_APPLICATION',
    entityId: String(row.application_id),
    after: { aaConsentRequestId: row.id, status: row.status, ...extra },
  });
}

/** Marks the application's lapsed requests EXPIRED (in the caller's transaction), so the one-live-request rule frees up. */
async function expireLapsed(deps: ApiDeps, tx: Tx, ctx: RequestContext, applicationId: string) {
  const rows = (
    await sql<Row>`
      update aa_consent_request
         set status = 'EXPIRED', decided_at = coalesce(decided_at, ${ctx.now}), lock_version = lock_version + 1,
             updated_by = ${ctx.principal.id}
       where application_id = ${applicationId} and expires_at <= ${ctx.now}
         and (status = 'PENDING' or (status = 'APPROVED' and fetched_at is null))
      returning *`.execute(tx)
  ).rows;
  for (const r of rows) await record(deps, tx, ctx, 'aa_consent.expired', r, { reason: 'TIME_UP' });
}

export function registerAaConsentRoutes(router: Router, deps: ApiDeps): void {
  router.post('/applications/:id/aa-consents', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'bank_analysis.run');
    const key = idempotencyKey(req);
    const input = CreateAaConsentRequestSchema.parse(req.body);
    const applicationId = String(req.params.id);

    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/applications/${applicationId}/aa-consents`, body: input },
        async () => {
          const app = await loadScopedForUpdate(tx, ctx, 'bank_analysis.run', applicationId);
          // Statements cannot be asked for a period that has not ended (the AA would return a part of it).
          if (input.rangeTo > ctx.now.toISOString().slice(0, 10)) {
            throw AppError.of('VALIDATION_ERROR', 'The period cannot end after today.', [
              { field: 'rangeTo', issue: 'IN_FUTURE' },
            ]);
          }
          if (!deps.consentPort)
            throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Consent checks are not available.');
          const consent = await deps.consentPort.findActive(tx, {
            customerId: String(app.customer_id),
            purpose: 'BANK_STATEMENT_AA',
          });
          if (!consent) {
            throw AppError.of(
              'CONSENT_REQUIRED',
              'The customer has not given consent for an Account Aggregator request for bank statements.',
              [{ field: 'consent', issue: 'BANK_STATEMENT_AA_REQUIRED' }],
            );
          }
          await expireLapsed(deps, tx, ctx, String(app.id));
          const live = await sql<Row>`
            select id from aa_consent_request
             where application_id = ${String(app.id)} and (status = 'PENDING' or (status = 'APPROVED' and fetched_at is null))`.execute(
            tx,
          );
          if (live.rows[0]) {
            throw AppError.of(
              'INVALID_STATE',
              'This application already has an Account Aggregator request in progress.',
              [{ field: 'application', issue: 'AA_REQUEST_IN_PROGRESS' }],
            );
          }

          const id = newRequestId();
          const expiresAt = new Date(ctx.now.getTime() + AA_CONSENT_REQUEST_TTL_DAYS * DAY_MS);
          const raised = await portOf(deps).createConsent(tx, ctx, {
            requestId: id,
            applicationId: String(app.id),
            rangeFrom: input.rangeFrom,
            rangeTo: input.rangeTo,
            expiresAt: expiresAt.toISOString(),
          });
          const r = (
            await sql<Row>`
              insert into aa_consent_request (id, tenant_id, application_id, customer_id, consent_record_id, vendor, vendor_ref, status,
                                              range_from, range_to, expires_at, created_by, updated_by)
              values (${id}, ${ctx.principal.tenantId}, ${String(app.id)}, ${String(app.customer_id)}, ${consent.consentId},
                      ${raised.provider}, ${raised.vendorRef}, 'PENDING', ${input.rangeFrom}::date, ${input.rangeTo}::date, ${expiresAt},
                      ${ctx.principal.id}, ${ctx.principal.id})
              returning *`.execute(tx)
          ).rows[0]!;
          await emit(deps, tx, ctx, 'aa_consent.requested', r);
          await deps.audit.record(tx, ctx, {
            action: 'aa_consent.requested',
            entityType: 'LOAN_APPLICATION',
            entityId: String(app.id),
            after: {
              aaConsentRequestId: id,
              vendor: raised.provider,
              rangeFrom: input.rangeFrom,
              rangeTo: input.rangeTo,
            },
            permissionUsed: 'bank_analysis.run',
          });
          return { status: 201, body: toAaConsent(r, ctx.now), resourceRef: id };
        },
      ),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  router.get('/applications/:id/aa-consents/latest', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'bank_analysis.read');
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = await sql<Row>`
        select id from loan_application where id = ${String(req.params.id)} and ${applicationScope(ctx, 'bank_analysis.read')}`.execute(
        tx,
      );
      if (!app.rows[0]) throw AppError.of('NOT_FOUND', 'Application not found.');
      const r = await sql<Row>`
        select * from aa_consent_request where application_id = ${String(app.rows[0].id)}
         order by created_at desc, id desc limit 1`.execute(tx);
      // An application the caller may see that has no request yet is 204, not 404: nothing is missing, there is just nothing to show.
      // An unknown, other-tenant or out-of-scope application is still 404 above, so the answer does not reveal who owns an id.
      if (!r.rows[0]) return null;
      return toAaConsent(r.rows[0], ctx.now);
    });
    if (!body) return res.status(204).end();
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });
}

export type AaApplyResult = 'APPLIED' | 'ALREADY_FINAL' | 'NO_CHANGE' | 'UNKNOWN_REFERENCE';

/**
 * Applies a verified consent status to the request it names (tenant, vendor and handle). PENDING leaves PENDING once; a final status never
 * changes, so duplicates and late callbacks are no-ops. An approval that comes after the request's time is up is recorded as EXPIRED. An
 * approved request whose data was not fetched yet may still expire (the customer revoked it). An approval queues the one fetch.
 */
export async function applyAaConsentEvent(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  provider: string,
  event: AaConsentStatusEvent,
): Promise<AaApplyResult> {
  const cur = (
    await sql<Row>`
      select * from aa_consent_request where vendor = ${provider} and vendor_ref = ${event.vendorRef} for update`.execute(
      tx,
    )
  ).rows[0];
  if (!cur) return 'UNKNOWN_REFERENCE';
  if (cur.status === 'REJECTED' || cur.status === 'EXPIRED') return 'ALREADY_FINAL';
  if (event.status === 'PENDING' || event.status === cur.status) return 'NO_CHANGE';
  if (cur.status === 'APPROVED') {
    // After approval only an expiry (or revocation) of a consent whose data was not used yet changes anything.
    if (event.status !== 'EXPIRED' || cur.fetched_at) return 'ALREADY_FINAL';
  }
  const next: AaConsentRequest['status'] =
    event.status === 'APPROVED' && lapsed(cur, ctx.now) ? 'EXPIRED' : event.status;
  const r = (
    await sql<Row>`
      update aa_consent_request
         set status = ${next}, decided_at = coalesce(decided_at, ${ctx.now}), lock_version = lock_version + 1,
             updated_by = ${ctx.principal.id}
       where id = ${String(cur.id)}
      returning *`.execute(tx)
  ).rows[0]!;
  await record(
    deps,
    tx,
    ctx,
    `aa_consent.${next.toLowerCase()}`,
    r,
    next !== event.status ? { reason: 'TIME_UP' } : {},
  );
  if (next === 'APPROVED' && deps.enqueueJob) {
    await deps.enqueueJob(tx, ctx.principal.tenantId, AA_FETCH_JOB, { aaConsentRequestId: r.id }, ctx.now);
  }
  return 'APPLIED';
}

const serviceCtx = (tenantId: string, correlationId: string, id: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id,
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId,
  now: new Date(),
});

/** Outbox subscriber: a verified, stored inbound webhook from an AA provider updates its consent request. */
export function createAaConsentWebhookSubscriber(deps: ApiDeps) {
  return async (relayCtx: RequestContext, event: DomainEventEnvelope): Promise<void> => {
    if (event.type !== 'integration.webhook_received' || !deps.aaConsentPort) return;
    const inboundWebhookId = (event.data as Record<string, unknown>).inboundWebhookId;
    if (typeof inboundWebhookId !== 'string') return;
    const ctx = serviceCtx(relayCtx.principal.tenantId, relayCtx.correlationId, 'SYSTEM:aa-consent-webhook');
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const found = await deps.aaConsentPort!.webhookEvent(tx, ctx, inboundWebhookId);
      if (!found) return; // not an AA provider
      if (!found.event) {
        // Fail closed: an unrecognised callback changes no request. It stays visible in the audit log and in inbound_webhook.
        await deps.audit.record(tx, ctx, {
          action: 'aa_consent.webhook_rejected',
          entityType: 'INTEGRATION',
          entityId: inboundWebhookId,
          after: { provider: found.provider, reason: 'UNRECOGNIZED_STATUS' },
        });
        return;
      }
      await applyAaConsentEvent(deps, tx, ctx, found.provider, found.event);
    });
  };
}

export type AaFetchResult =
  'SUBMITTED' | 'FAILED' | 'REFUSED_NOT_APPROVED' | 'REFUSED_EXPIRED' | 'ALREADY_FETCHED' | 'NOT_FOUND';

/**
 * The one fetch of an approved request. Refuses (and asks the provider nothing) unless the request is APPROVED, not fetched and unexpired.
 * A retryable provider error is thrown, so the job tries again; a permanent one is recorded as a FAILED analysis (AA_FETCH_FAILED) and the
 * consent counts as used. Otherwise a SUBMITTED analysis naming the request is stored and the P4-15 poll job is queued.
 */
export async function runAaFetch(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  requestId: string,
): Promise<AaFetchResult> {
  const cur = (
    await sql<Row>`select * from aa_consent_request where id = ${requestId} for update`.execute(tx)
  ).rows[0];
  if (!cur) return 'NOT_FOUND';
  if (cur.status !== 'APPROVED') return 'REFUSED_NOT_APPROVED';
  if (cur.fetched_at) return 'ALREADY_FETCHED';
  if (lapsed(cur, ctx.now)) {
    await expireLapsed(deps, tx, ctx, String(cur.application_id));
    return 'REFUSED_EXPIRED';
  }

  const analysisId = deps.ids.next('bsa');
  const provider = String(cur.vendor);
  let vendorReference: string | null = null;
  let outcome: Awaited<ReturnType<AaConsentPort['fetchForAnalysis']>> | null = null;
  try {
    outcome = await portOf(deps).fetchForAnalysis(tx, ctx, {
      provider,
      vendorRef: String(cur.vendor_ref),
      analysisId,
    });
    vendorReference = outcome.vendorReference;
  } catch (err) {
    if (err instanceof AppError && RETRYABLE_ERROR_CODES.has(err.code)) throw err;
  }
  const failed = outcome === null || outcome.status === 'FAILED';
  const a = (
    await sql<Row>`
      insert into bank_statement_analysis (id, tenant_id, application_id, document_version_ids, consent_record_id, vendor, vendor_reference,
                                           status, failure_code, submitted_at, aa_consent_request_id, created_at, created_by, updated_at,
                                           updated_by)
      values (${analysisId}, ${ctx.principal.tenantId}, ${String(cur.application_id)}, '{}'::text[], ${String(cur.consent_record_id)},
              ${provider}, ${vendorReference}, ${failed ? 'FAILED' : 'SUBMITTED'},
              ${failed ? (outcome?.status === 'FAILED' ? outcome.failureCode : 'AA_FETCH_FAILED') : null},
              ${ctx.now}, ${String(cur.id)}, ${ctx.now}, ${ctx.principal.id}, ${ctx.now}, ${ctx.principal.id})
      returning *`.execute(tx)
  ).rows[0]!;
  const r = (
    await sql<Row>`
      update aa_consent_request set fetched_at = ${ctx.now}, lock_version = lock_version + 1, updated_by = ${ctx.principal.id}
       where id = ${String(cur.id)} returning *`.execute(tx)
  ).rows[0]!;
  const action = failed ? 'bank_analysis.failed' : 'bank_analysis.submitted';
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                              correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${action}, 1, 'LOAN_APPLICATION', ${String(a.application_id)},
            ${JSON.stringify({ applicationId: a.application_id, bankAnalysisId: a.id, aaConsentRequestId: r.id })}::jsonb,
            ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
  await deps.audit.record(tx, ctx, {
    action,
    entityType: 'LOAN_APPLICATION',
    entityId: String(a.application_id),
    after: { bankAnalysisId: a.id, aaConsentRequestId: r.id, vendor: provider, source: 'ACCOUNT_AGGREGATOR' },
  });
  if (failed) return 'FAILED';
  if (outcome!.status === 'COMPLETED') {
    await applyBankAnalysisOutcome(deps, tx, ctx, provider, outcome!, 'POLL');
  } else if (deps.enqueueJob) {
    await deps.enqueueJob(
      tx,
      ctx.principal.tenantId,
      BANK_ANALYSIS_POLL_JOB,
      { analysisId, round: 1 },
      new Date(ctx.now.getTime() + FIRST_POLL_MS),
    );
  }
  return 'SUBMITTED';
}

/** The AA_CONSENT_FETCH job: fetches an approved request's data once. */
export function createAaFetchHandler(deps: ApiDeps) {
  return async (tx: Tx, tenantId: string, payload: Record<string, unknown>): Promise<void> => {
    const requestId = String(payload.aaConsentRequestId ?? '');
    const ctx = serviceCtx(
      tenantId,
      `aac_fetch_${requestId}_${crypto.randomUUID()}`,
      'SYSTEM:aa-consent-fetch',
    );
    await runAaFetch(deps, tx, ctx, requestId);
  };
}
