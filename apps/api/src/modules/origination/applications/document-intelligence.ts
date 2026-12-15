// apps/api/src/modules/origination/applications/document-intelligence.ts — owner: Prathamesh (P4-07, documents lane).
//   API-DOC-010 POST /v1/document-versions/{id}/rescan       document.upload; Idempotency-Key; scans the stored file again
//   API-DOC-011 POST /v1/document-versions/{id}/extraction   document.upload; Idempotency-Key; reads the masked fields of a CLEAN file
// Documents belong to an application: every call is scoped through the application (out of scope or another tenant: 404). Audit and outbox events
// are written in the same transaction as the change.
//
// Re-scan. A file is scanned again from where it is kept: a CLEAN one from the store that serves files, a held one (QUARANTINED or INFECTED) from
// quarantine. The answer can move it either way, and every move is audited:
//   CLEAN -> held     the version stops being served, shared, reviewed, read or sent to a lender (every one of those checks CLEAN); what was read
//                     from it is removed; a checklist item that rested on it goes back to REJECTED so the file is asked for again.
//   held  -> CLEAN    the bytes are copied into the store that serves files and the version takes its new key (migration 0134 allows the key to
//                     move only in this step). The move is a decision of a person who pressed re-scan and is in the audit trail with both states.
//   held  -> held     the status is updated (QUARANTINED can become INFECTED and back).
import { AppError } from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import { idempotencyKey, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import type { Row } from './db';
import { registerDigiLockerRoutes } from './document-digilocker';
import { extractVersion } from './document-extraction';
import { sha256Hex } from './document-store';
import { assertMalwareScannerReady, documentDeps, emit, scopedVersion, toVersion } from './documents';
import type { RequestContext, Tx } from '@dsa/contracts';

export type RescanTo = 'CLEAN' | 'QUARANTINED' | 'INFECTED';

/** Scans one version again, in the caller's transaction, and records what changed. Returns the state before and after. */
export async function rescanVersion(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  v: Row,
): Promise<{ from: string; to: RescanTo; changed: boolean }> {
  const tenantId = ctx.principal.tenantId as string;
  if (v.purged_at) throw AppError.of('INVALID_STATE', 'This version has been purged.');
  // No verdict without a scanner that can give one: the same rule as an upload.
  await assertMalwareScannerReady(deps);
  const docs = documentDeps(deps);
  const from = String(v.scan_status);
  // A clean file is in the store that serves files. A held one is in quarantine, unless it was clean first and was found infected later, when
  // its bytes are still where they were served from: both places are looked at, the quarantine first.
  const bytes =
    from === 'CLEAN'
      ? await docs.store.get(tenantId, String(v.object_key))
      : ((await docs.quarantine.get(tenantId, String(v.object_key))) ??
        (await docs.store.get(tenantId, String(v.object_key))));
  if (!bytes) throw AppError.of('NOT_FOUND', 'The stored file is not available.');
  if (sha256Hex(bytes) !== v.sha256) {
    throw AppError.of(
      'INVALID_STATE',
      'The stored file does not match its recorded hash, so it is not scanned again.',
    );
  }
  const verdict = await docs.scanner.scan(bytes, String(v.file_name), String(v.detected_mime));
  const to: RescanTo = verdict.clean
    ? 'CLEAN'
    : verdict.scanStatus === 'INFECTED'
      ? 'INFECTED'
      : 'QUARANTINED';
  const changed = to !== from;
  const isCurrent = v.id === v.current_version_id && v.checklist_item_id;

  if (changed && to === 'CLEAN') {
    // The bytes move to the store that serves files, then the version takes the new key and the new status in one statement.
    const key = await docs.store.put(tenantId, `${v.id}-${v.sha256}`, bytes);
    await sql`update document_version set scan_status = 'CLEAN', object_key = ${key} where id = ${String(v.id)}`.execute(
      tx,
    );
    if (isCurrent) {
      await sql`
        update checklist_item set status = 'SUBMITTED', document_id = ${String(v.doc_id)}, reviewed_by = null, reviewed_at = null,
               reject_reason = null, updated_by = ${ctx.principal.id}
         where id = ${String(v.checklist_item_id)} and status in ('PENDING', 'REJECTED')`.execute(tx);
    }
  } else if (changed && from === 'CLEAN') {
    // What was read from a file that is no longer clean goes with it, and so does its acceptance: a file that passes again waits for a
    // person (a staff upload was accepted by rule, see document-auto-accept.ts; without this it would sit ACCEPTED with its item back at
    // SUBMITTED, and no reviewer could act on it).
    await sql`update document_version set scan_status = ${to}, extracted = null, extracted_at = null,
                     review_status = case when review_status = 'ACCEPTED' then 'PENDING' else review_status end
               where id = ${String(v.id)}`.execute(tx);
    if (isCurrent) {
      await sql`
        update checklist_item set status = 'REJECTED', reject_reason = 'OTHER', reviewed_by = ${ctx.principal.id}, reviewed_at = ${ctx.now},
               updated_by = ${ctx.principal.id}
         where id = ${String(v.checklist_item_id)} and status in ('SUBMITTED', 'ACCEPTED')`.execute(tx);
    }
  } else if (changed) {
    await sql`update document_version set scan_status = ${to} where id = ${String(v.id)}`.execute(tx);
  }

  await deps.audit.record(tx, ctx, {
    action: 'document.rescanned',
    entityType: 'DOCUMENT_VERSION',
    entityId: String(v.id),
    // Both states, so a file that became usable again is never silent. The name of a threat is not recorded here.
    after: { from, to, changed },
    permissionUsed: 'document.upload',
  });
  if (changed) {
    await emit(deps, tx, ctx, 'document.scanned', String(v.doc_id), {
      documentId: v.doc_id,
      versionId: v.id,
      scanStatus: to,
    });
  }
  return { from, to, changed };
}

export function registerDocumentIntelligenceRoutes(router: Router, deps: ApiDeps): void {
  // ---- API-DOC-010: re-scan --------------------------------------------------------------------------------------------------
  router.post('/document-versions/:id/rescan', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.upload');
    const key = idempotencyKey(req);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/document-versions/${req.params.id}/rescan`, body: {} },
        async () => {
          const v = await scopedVersion(tx, ctx, 'document.upload', req.params.id as string);
          await rescanVersion(deps, tx, ctx, v);
          const updated = (
            await sql<Row>`select * from document_version where id = ${String(v.id)}`.execute(tx)
          ).rows[0]!;
          return { status: 200, body: toVersion(updated), resourceRef: String(v.id) };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // ---- API-DOC-011: read the masked fields -------------------------------------------------------------------------------------
  router.post('/document-versions/:id/extraction', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'document.upload');
    const key = idempotencyKey(req);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/document-versions/${req.params.id}/extraction`, body: {} },
        async () => {
          const v = await scopedVersion(tx, ctx, 'document.upload', req.params.id as string);
          await extractVersion(deps, tx, ctx, v);
          const updated = (
            await sql<Row>`select * from document_version where id = ${String(v.id)}`.execute(tx)
          ).rows[0]!;
          return { status: 200, body: toVersion(updated), resourceRef: String(v.id) };
        },
      ),
    );
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // ---- API-DOC-012: a document from DigiLocker --------------------------------------------------------------------------------
  registerDigiLockerRoutes(router, deps);
}
