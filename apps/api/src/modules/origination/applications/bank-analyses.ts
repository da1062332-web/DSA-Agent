// Bank-statement analysis (task P4-15, checklist 7.4; owner Vaibhav, guest file in the applications module like status-link.ts).
//   POST /v1/applications/{id}/bank-analyses          bank_analysis.run; Idempotency-Key; body { documentVersionIds }
//   GET  /v1/applications/{id}/bank-analyses/latest   bank_analysis.read
// The application is found inside the caller's scope for the permission used, so another tenant's, an unknown or an out-of-scope
// application is 404. Every selected version must be a version of a BANK_STATEMENT document on this application, scanned CLEAN and
// not purged, and the application's primary customer must hold a live BANK_STATEMENT_ANALYSIS consent (422 CONSENT_REQUIRED). The
// statements go to the tenant's active BANKING.ANALYSE provider through BankAnalysisPort inside the transaction; if the provider
// refuses or fails, nothing is stored and the Idempotency-Key is not used up. The row, its audit and its outbox event are one
// transaction.
//
// Results arrive two ways, both mapped by the provider's adapter and both applied by applyBankAnalysisOutcome:
//   - a signed webhook: the existing inbound endpoint verifies signature, timestamp and replay, stores it and emits
//     integration.webhook_received; createBankAnalysisWebhookSubscriber reads it through the port;
//   - the BANK_ANALYSIS_POLL job, queued at submission and re-queued while the provider is still working.
// A finished analysis never changes again, so a duplicate webhook or a late poll is a no-op. A retryable provider error never
// completes an analysis (the job retries); an unrecognised result changes nothing. Only the last four account digits are stored.
// Retention of analysis rows is pending owner approval: nothing here expires or purges them.
import {
  AppError,
  CreateBankAnalysisRequestSchema,
  RETRYABLE_ERROR_CODES,
  formatPaiseToMoney,
  type BankAnalysis,
  type BankAnalysisPort,
  type BankAnalysisProviderOutcome,
  type DomainEventEnvelope,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import crypto from 'node:crypto';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { applicationScope, loadScopedForUpdate } from './applications';
import { iso, type Row } from './db';
import { documentDeps, malwareScannerReady } from './documents';

export const BANK_ANALYSIS_POLL_JOB = 'BANK_ANALYSIS_POLL';
/** First poll a minute after submission, then every five minutes, for at most this many rounds (about two and a half hours). */
export const BANK_ANALYSIS_MAX_POLL_ROUNDS = 30;
const FIRST_POLL_MS = 60_000;
const NEXT_POLL_MS = 5 * 60_000;

const money = (paise: unknown) =>
  paise === null || paise === undefined
    ? null
    : { amount: formatPaiseToMoney(BigInt(String(paise))), currency: 'INR' };
const isoOrNull = (v: unknown) => (v ? iso(v) : null);
/** A `date` column as YYYY-MM-DD. pg reads it as local midnight, so the local parts are the stored day (toISOString would shift it). */
const day = (v: unknown) =>
  v instanceof Date
    ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
    : String(v).slice(0, 10);

/** The view staff see. No consent id, vendor reference, raw vendor payload or anything beyond the last four account digits. */
export function toBankAnalysis(r: Row): BankAnalysis {
  const completed = r.status === 'COMPLETED';
  return {
    id: String(r.id),
    applicationId: String(r.application_id),
    status: r.status as BankAnalysis['status'],
    vendor: String(r.vendor),
    documentVersionIds: (r.document_version_ids as string[]) ?? [],
    failureCode: (r.failure_code as string | null) ?? null,
    reportDocumentId: (r.report_document_id as string | null) ?? null,
    summary: completed
      ? {
          periodFrom: day(r.period_from),
          periodTo: day(r.period_to),
          averageBalance: money(r.avg_balance_paise)!,
          averageSalary: money(r.avg_salary_paise),
          emiDebits: money(r.emi_debits_paise)!,
          bounceCount: Number(r.bounce_count),
          cashDepositShare: Number(r.cash_deposit_share).toFixed(2),
          accountLast4: String(r.account_last4),
        }
      : null,
    submittedAt: isoOrNull(r.submitted_at),
    completedAt: isoOrNull(r.completed_at),
    createdAt: iso(r.created_at),
    lockVersion: Number(r.lock_version),
  };
}

function portOf(deps: ApiDeps): BankAnalysisPort {
  if (!deps.bankAnalysisPort) {
    throw AppError.of(
      'DEPENDENCY_UNAVAILABLE',
      'Bank-statement analysis is not available on this deployment.',
    );
  }
  return deps.bankAnalysisPort;
}

async function emit(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  eventType: string,
  row: Row,
  extra: Record<string, unknown> = {},
) {
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                              correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${eventType}, 1, 'LOAN_APPLICATION', ${String(row.application_id)},
            ${JSON.stringify({ applicationId: row.application_id, bankAnalysisId: row.id, ...extra })}::jsonb,
            ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
}

/** Checks the selected versions: on this application, BANK_STATEMENT, scanned CLEAN, not purged, document ACTIVE. */
async function assertStatementVersions(tx: Tx, applicationId: string, ids: string[]): Promise<void> {
  const rows = (
    await sql<{
      id: string;
      application_id: string | null;
      document_type_code: string;
      doc_status: string;
      scan_status: string;
      purged_at: unknown;
    }>`
      select v.id, d.application_id, d.document_type_code, d.status as doc_status, v.scan_status, v.purged_at
        from document_version v
        join document d on d.tenant_id = v.tenant_id and d.id = v.document_id
       where v.id = any(${ids}::text[])`.execute(tx)
  ).rows;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const details: { field: string; issue: string }[] = [];
  ids.forEach((id, i) => {
    const r = byId.get(id);
    const field = `documentVersionIds[${i}]`;
    // Another tenant's version is invisible (RLS), so it reads exactly like one that is not on this application.
    if (!r || r.application_id !== applicationId) details.push({ field, issue: 'NOT_ON_APPLICATION' });
    else if (r.document_type_code !== 'BANK_STATEMENT') details.push({ field, issue: 'NOT_BANK_STATEMENT' });
    else if (r.scan_status !== 'CLEAN' || r.purged_at || r.doc_status !== 'ACTIVE')
      details.push({ field, issue: 'NOT_CLEAN' });
  });
  if (details.length) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'Every selected file must be a clean bank statement on this application.',
      details,
    );
  }
}

export function registerBankAnalysisRoutes(router: Router, deps: ApiDeps): void {
  router.post('/applications/:id/bank-analyses', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'bank_analysis.run');
    const key = idempotencyKey(req);
    const input = CreateBankAnalysisRequestSchema.parse(req.body);
    const applicationId = String(req.params.id);

    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/applications/${applicationId}/bank-analyses`, body: input },
        async () => {
          const app = await loadScopedForUpdate(tx, ctx, 'bank_analysis.run', applicationId);
          await assertStatementVersions(tx, String(app.id), input.documentVersionIds);
          if (!deps.consentPort)
            throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Consent checks are not available.');
          const consent = await deps.consentPort.findActive(tx, {
            customerId: String(app.customer_id),
            purpose: 'BANK_STATEMENT_ANALYSIS',
          });
          if (!consent) {
            throw AppError.of(
              'CONSENT_REQUIRED',
              'The customer has not given consent for bank-statement analysis.',
              [{ field: 'consent', issue: 'BANK_STATEMENT_ANALYSIS_REQUIRED' }],
            );
          }

          const id = deps.ids.next('bsa');
          const sent = await portOf(deps).submit(tx, ctx, {
            analysisId: id,
            documentVersionIds: input.documentVersionIds,
          });
          const r = (
            await sql<Row>`
            insert into bank_statement_analysis (id, tenant_id, application_id, document_version_ids, consent_record_id, vendor,
                                                 vendor_reference, status, submitted_at, created_at, created_by, updated_at, updated_by)
            values (${id}, ${ctx.principal.tenantId}, ${String(app.id)}, ${input.documentVersionIds}::text[], ${consent.consentId},
                    ${sent.provider}, ${sent.vendorReference}, 'SUBMITTED', ${ctx.now}, ${ctx.now}, ${ctx.principal.id},
                    ${ctx.now}, ${ctx.principal.id})
            returning *`.execute(tx)
          ).rows[0]!;
          if (deps.enqueueJob) {
            await deps.enqueueJob(
              tx,
              ctx.principal.tenantId,
              BANK_ANALYSIS_POLL_JOB,
              { analysisId: id, round: 1 },
              new Date(ctx.now.getTime() + FIRST_POLL_MS),
            );
          }
          await emit(deps, tx, ctx, 'bank_analysis.submitted', r);
          await deps.audit.record(tx, ctx, {
            action: 'bank_analysis.submitted',
            entityType: 'LOAN_APPLICATION',
            entityId: String(app.id),
            after: {
              bankAnalysisId: id,
              vendor: sent.provider,
              documentCount: input.documentVersionIds.length,
            },
            permissionUsed: 'bank_analysis.run',
          });
          return { status: 201, body: toBankAnalysis(r), resourceRef: id };
        },
      ),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  router.get('/applications/:id/bank-analyses/latest', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'bank_analysis.read');
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = await sql<Row>`
        select id from loan_application where id = ${String(req.params.id)} and ${applicationScope(ctx, 'bank_analysis.read')}`.execute(
        tx,
      );
      if (!app.rows[0]) throw AppError.of('NOT_FOUND', 'Application not found.');
      const r = await sql<Row>`
        select * from bank_statement_analysis where application_id = ${String(app.rows[0].id)}
         order by created_at desc, id desc limit 1`.execute(tx);
      // An application the caller may see that has no analysis yet is 204, not 404: nothing is missing, there is just nothing to show.
      // An unknown, other-tenant or out-of-scope application is still 404 above, so the answer does not reveal who owns an id.
      if (!r.rows[0]) return null;
      return toBankAnalysis(r.rows[0]);
    });
    if (!body) return res.status(204).end();
    res.set('ETag', `"${body.lockVersion}"`);
    res.json(body);
  });
}

/** What happened when an outcome was applied. */
export type ApplyResult = 'APPLIED' | 'ALREADY_FINAL' | 'STILL_RUNNING' | 'UNKNOWN_REFERENCE';

/**
 * Applies a provider outcome to the analysis it names (tenant, vendor and vendor reference). A finished analysis is never changed,
 * so duplicates are no-ops. COMPLETED stores the summary with the last four account digits only; FAILED stores the fixed code.
 */
export async function applyBankAnalysisOutcome(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  provider: string,
  outcome: BankAnalysisProviderOutcome,
  source: 'WEBHOOK' | 'POLL',
): Promise<ApplyResult> {
  const cur = (
    await sql<Row>`
      select * from bank_statement_analysis
       where vendor = ${provider} and vendor_reference = ${outcome.vendorReference}
       for update`.execute(tx)
  ).rows[0];
  if (!cur) return 'UNKNOWN_REFERENCE';
  if (cur.status === 'COMPLETED' || cur.status === 'FAILED') return 'ALREADY_FINAL';
  if (outcome.status === 'SUBMITTED') return 'STILL_RUNNING';

  let r: Row;
  if (outcome.status === 'COMPLETED') {
    const s = outcome.summary;
    r = (
      await sql<Row>`
        update bank_statement_analysis
           set status = 'COMPLETED', completed_at = ${ctx.now}, period_from = ${s.periodFrom}::date, period_to = ${s.periodTo}::date,
               avg_balance_paise = ${s.avgBalancePaise}::bigint, avg_salary_paise = ${s.avgSalaryPaise}::bigint,
               emi_debits_paise = ${s.emiDebitsPaise}::bigint, bounce_count = ${s.bounceCount},
               cash_deposit_share = ${s.cashDepositShare}::numeric, account_last4 = ${s.accountLast4},
               lock_version = lock_version + 1, updated_by = ${ctx.principal.id}
         where id = ${String(cur.id)}
        returning *`.execute(tx)
    ).rows[0]!;
    if (outcome.report) {
      const docId = await storeProviderReport(deps, tx, ctx, r, outcome.report);
      if (docId) {
        r = (
          await sql<Row>`update bank_statement_analysis set report_document_id = ${docId} where id = ${String(r.id)} returning *`.execute(
            tx,
          )
        ).rows[0]!;
      }
    }
  } else {
    r = (
      await sql<Row>`
        update bank_statement_analysis
           set status = 'FAILED', failure_code = ${outcome.failureCode}, lock_version = lock_version + 1, updated_by = ${ctx.principal.id}
         where id = ${String(cur.id)}
        returning *`.execute(tx)
    ).rows[0]!;
  }
  const action = outcome.status === 'COMPLETED' ? 'bank_analysis.completed' : 'bank_analysis.failed';
  await emit(
    deps,
    tx,
    ctx,
    action,
    r,
    outcome.status === 'FAILED' ? { failureCode: outcome.failureCode } : {},
  );
  await deps.audit.record(tx, ctx, {
    action,
    entityType: 'LOAN_APPLICATION',
    entityId: String(r.application_id),
    after: {
      bankAnalysisId: r.id,
      status: r.status,
      source,
      ...(outcome.status === 'FAILED' ? { failureCode: outcome.failureCode } : {}),
    },
  });
  return 'APPLIED';
}

/** At most 10 MB of report. */
const MAX_REPORT_BYTES = 10 * 1024 * 1024;

/**
 * Keeps the provider's PDF report as a document on the application (checklist 7.6.1), so the lender pack (P2-04) can include it by
 * the BANK_ANALYSIS_REPORT type. The file is untrusted: it is kept only when the malware scanner is ready and calls it clean, exactly as a
 * staff upload. Otherwise the analysis still completes and the reason is audited; no report is linked. Recorded as uploaded_via PROVIDER
 * (migration 0133). Returns the document id, or null when nothing was kept.
 */
async function storeProviderReport(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  analysis: Row,
  report: { fileName: string; contentBase64: string },
): Promise<string | null> {
  const skipped = async (reason: string) => {
    await deps.audit.record(tx, ctx, {
      action: 'bank_analysis.report_not_stored',
      entityType: 'LOAN_APPLICATION',
      entityId: String(analysis.application_id),
      after: { bankAnalysisId: analysis.id, reason },
    });
    return null;
  };
  const bytes = Buffer.from(report.contentBase64, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_REPORT_BYTES) return skipped('SIZE');
  if (!(await malwareScannerReady(deps))) return skipped('SCANNER_UNAVAILABLE');
  const docs = documentDeps(deps);
  const scan = await docs.scanner.scan(bytes, report.fileName, 'application/pdf');
  if (!scan.clean) return skipped('NOT_CLEAN');

  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const objectKey = await docs.store.put(ctx.principal.tenantId, `${String(analysis.id)}-${sha256}`, bytes);
  const docId = deps.ids.next('doc');
  const versionId = deps.ids.next('dvr');
  await sql`
    insert into document (id, tenant_id, owner_type, owner_id, application_id, document_type_code, created_by, updated_by)
    values (${docId}, ${ctx.principal.tenantId}, 'APPLICATION', ${String(analysis.application_id)}, ${String(analysis.application_id)},
            'BANK_ANALYSIS_REPORT', ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
  await sql`
    insert into document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes, detected_mime,
                                  scan_status, uploaded_by, uploaded_via)
    values (${versionId}, ${ctx.principal.tenantId}, ${docId}, 1, ${objectKey}, ${report.fileName}, ${sha256}, ${bytes.length},
            'application/pdf', 'CLEAN', ${ctx.principal.id}, 'PROVIDER')`.execute(tx);
  await sql`update document set current_version_id = ${versionId}, updated_by = ${ctx.principal.id} where id = ${docId}`.execute(
    tx,
  );
  return docId;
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

/** Outbox subscriber: a verified, stored inbound webhook from a bank-analysis provider updates its analysis. */
export function createBankAnalysisWebhookSubscriber(deps: ApiDeps) {
  return async (relayCtx: RequestContext, event: DomainEventEnvelope): Promise<void> => {
    if (event.type !== 'integration.webhook_received' || !deps.bankAnalysisPort) return;
    const inboundWebhookId = (event.data as Record<string, unknown>).inboundWebhookId;
    if (typeof inboundWebhookId !== 'string') return;
    const ctx = serviceCtx(
      relayCtx.principal.tenantId,
      relayCtx.correlationId,
      'SYSTEM:bank-analysis-webhook',
    );
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const found = await deps.bankAnalysisPort!.webhookOutcome(tx, ctx, inboundWebhookId);
      if (!found) return; // not a bank-analysis provider
      if (!found.outcome) {
        // Fail closed: an unrecognised result changes no analysis. It stays visible in the audit log and in inbound_webhook.
        await deps.audit.record(tx, ctx, {
          action: 'bank_analysis.webhook_rejected',
          entityType: 'INTEGRATION',
          entityId: inboundWebhookId,
          after: { provider: found.provider, reason: 'UNRECOGNIZED_RESULT' },
        });
        return;
      }
      await applyBankAnalysisOutcome(deps, tx, ctx, found.provider, found.outcome, 'WEBHOOK');
    });
  };
}

/**
 * The BANK_ANALYSIS_POLL job. A retryable provider error re-queues the next round like a provider still working (the analysis stays
 * SUBMITTED and never completes); a
 * permanent error fails the analysis with PROVIDER_ERROR; a provider still working re-queues the next round, up to the limit, after
 * which the analysis fails with PROVIDER_TIMEOUT.
 */
export function createBankAnalysisPollHandler(deps: ApiDeps) {
  return async (tx: Tx, tenantId: string, payload: Record<string, unknown>): Promise<void> => {
    const analysisId = String(payload.analysisId ?? '');
    const round = Number(payload.round ?? 1);
    const ctx = serviceCtx(tenantId, `bsa_poll_${analysisId}_${round}`, 'SYSTEM:bank-analysis-poll');
    const cur = (await sql<Row>`select * from bank_statement_analysis where id = ${analysisId}`.execute(tx))
      .rows[0];
    if (!cur || cur.status !== 'SUBMITTED' || !cur.vendor_reference) return;
    const provider = String(cur.vendor);
    const vendorReference = String(cur.vendor_reference);

    let outcome: BankAnalysisProviderOutcome;
    try {
      outcome = await portOf(deps).poll(tx, ctx, { provider, vendorReference });
    } catch (err) {
      if (!(err instanceof AppError && RETRYABLE_ERROR_CODES.has(err.code))) {
        outcome = { status: 'FAILED', vendorReference, failureCode: 'PROVIDER_ERROR' };
      } else if (deps.enqueueJob) {
        // A retryable error is treated like "still working": the next round is queued, so the poll goes on past the job queue's own
        // three attempts and ends in PROVIDER_TIMEOUT at the round limit instead of leaving the analysis SUBMITTED for good.
        outcome = { status: 'SUBMITTED', vendorReference };
      } else {
        throw err;
      }
    }
    if (outcome.status === 'SUBMITTED') {
      if (round >= BANK_ANALYSIS_MAX_POLL_ROUNDS) {
        outcome = { status: 'FAILED', vendorReference, failureCode: 'PROVIDER_TIMEOUT' };
      } else {
        if (deps.enqueueJob) {
          await deps.enqueueJob(
            tx,
            tenantId,
            BANK_ANALYSIS_POLL_JOB,
            { analysisId, round: round + 1 },
            new Date(Date.now() + NEXT_POLL_MS),
          );
        }
        return;
      }
    }
    await applyBankAnalysisOutcome(deps, tx, ctx, provider, outcome, 'POLL');
  };
}
