// apps/api/src/modules/origination/document-jobs/extraction-jobs.ts — owner: Prathamesh (P4-07, documents lane).
// The automatic reading of a new clean PAN card or bank statement: the outbox subscriber that books one job per version, and the job that reads it.
// What is read, and what is kept, is decided in applications/document-extraction.ts (`extractVersion`). This file is only the glue to the job queue and
// the outbox relay, and sits outside the applications folder because the module-boundary rule keeps that folder away from `platform`.
import { AppError, EXTRACTABLE_DOCUMENT_TYPES, type RequestContext } from '@dsa/contracts';
import { sql } from 'kysely';
import { createHash } from 'node:crypto';
import { globalJobQueue, type JobHandler } from '../../platform/job-queue';
import type { OutboxSubscriber } from '../../platform/outbox-relay';
import type { ApiDeps } from '../../types';
import { extractVersion } from '../applications/document-extraction';

export const DOCUMENT_EXTRACT_JOB = 'DOCUMENT_EXTRACT';

/** One job per version, always the same id, so a file announced twice (the outbox is at-least-once) is read once. */
export const extractionJobId = (versionId: string): string =>
  `job_dex_${createHash('sha256').update(versionId).digest('hex').slice(0, 32)}`;

/** When a version becomes CLEAN and is a PAN card or a bank statement, books the job that reads it. */
export function createExtractionSubscriber(deps: ApiDeps): OutboxSubscriber {
  return async (ctx, event) => {
    if (event.type !== 'document.scanned') return;
    const data = event.data as { versionId?: unknown; scanStatus?: unknown };
    if (data.scanStatus !== 'CLEAN' || typeof data.versionId !== 'string') return;
    const versionId = data.versionId;
    await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const row = await sql<{ document_type_code: string; extracted_at: Date | null }>`
        select d.document_type_code, v.extracted_at from document_version v join document d on d.id = v.document_id
         where v.id = ${versionId} and v.tenant_id = ${ctx.principal.tenantId}`.execute(tx);
      const found = row.rows[0];
      if (!found || !EXTRACTABLE_DOCUMENT_TYPES[found.document_type_code]) return;
      const jobId = extractionJobId(versionId);
      const exists = await sql<{ one: number }>`select 1 as one from job_queue where id = ${jobId}`.execute(
        tx,
      );
      if (exists.rows.length > 0) return;
      await globalJobQueue.enqueue(
        tx,
        jobId,
        ctx.principal.tenantId as string,
        DOCUMENT_EXTRACT_JOB,
        { versionId },
        ctx.now,
      );
    });
  };
}

export const SYSTEM_READER_ID = 'SYSTEM:document-extraction';
const systemContext = (tenantId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: SYSTEM_READER_ID,
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: `corr_dex_${tenantId}`,
  now: new Date(),
});

/**
 * The job. A tenant with no text-reading connection is not an error: nothing happens and nothing is retried. A provider that did not answer, or
 * is busy, throws so the queue tries again (three times at most); a file that cannot be read or holds nothing is recorded and finished.
 */
export function createExtractionJobHandler(deps: ApiDeps): JobHandler {
  return async (tx, tenantId, raw) => {
    const versionId = typeof raw.versionId === 'string' ? raw.versionId : '';
    if (!versionId) return;
    const ctx = systemContext(tenantId);
    if (!deps.documentOcrPort || !(await deps.documentOcrPort.isConfigured(tx, ctx))) return;
    const found = await sql<Record<string, unknown>>`
      select v.*, d.application_id, d.document_type_code, d.id as doc_id
        from document_version v join document d on d.id = v.document_id
       where v.id = ${versionId} and v.tenant_id = ${tenantId}`.execute(tx);
    const v = found.rows[0];
    if (!v || v.scan_status !== 'CLEAN' || v.purged_at || v.extracted_at) return;
    try {
      await extractVersion(deps, tx, ctx, v);
    } catch (err) {
      if (
        err instanceof AppError &&
        (err.code === 'VALIDATION_ERROR' || err.code === 'NOT_FOUND' || err.code === 'INVALID_STATE')
      ) {
        // A permanent answer: this file cannot be read. Said once, in the audit trail, with a fixed reason; the job is finished.
        await deps.audit.record(tx, ctx, {
          action: 'document.extraction_failed',
          entityType: 'DOCUMENT_VERSION',
          entityId: versionId,
          after: { reason: err.details[0]?.issue ?? err.code },
          permissionUsed: 'document.upload',
        });
        return;
      }
      throw err;
    }
  };
}
