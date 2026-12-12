// MOD-DOC checklist slice (owner: Dev 3; DSA Notion MODULE 20, SUB-DOC.02). API-APP-007: GET /v1/applications/{id}/checklist.
// The checklist rows are written by the requirement generator and moved by the verifier attestation (verification module) and by
// document sharing; this endpoint only reads them. application.read, scoped like the application itself: a caller who cannot see
// the application gets 404, never someone else's list. Upload, storage, scanning and versioning (SUB-DOC.03 to .07) wait for
// object storage and a malware scanner (TASK-401) and are not part of this slice.
import { AppError, type PermissionCode, type RequestContext, type Tx } from '@dsa/contracts';
import type { Router } from 'express';
import { sql } from 'kysely';
import { requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { applicationScope } from './applications';
import { iso, type Row } from './db';
import { CO_APPLICANT_DOCUMENT_CODES, generateChecklist } from './application-port';
import { CHECKLIST_DONE_STATUSES, type ChecklistItem, type ChecklistResponse } from './checklist-schemas';

const CO_APPLICANT_PRUNE_STATUSES = new Set(['DRAFT', 'DOCUMENTS_PENDING', 'UNDER_REVIEW']);

async function pruneCoApplicantExtraItems(
  tx: Tx,
  ctx: RequestContext,
  applicationId: string,
  appStatus: unknown,
): Promise<Set<string>> {
  if (CO_APPLICANT_PRUNE_STATUSES.has(String(appStatus))) {
    // Mark any un-uploaded PENDING non-KYC/bank-statement items on co-applicants as NOT_APPLICABLE (dsa_app has UPDATE, not DELETE).
    await sql`
      update checklist_item ci
         set status = 'NOT_APPLICABLE', updated_by = ${ctx.principal.id}
        from application_party p
       where ci.application_id = ${applicationId}
         and ci.party_id = p.id
         and p.role = 'CO_APPLICANT'
         and ci.status = 'PENDING'
         and ci.document_id is null
         and ci.document_type_code not in ('AADHAAR_MASKED', 'PAN_CARD', 'BANK_STATEMENT')
         and not exists (select 1 from document d where d.checklist_item_id = ci.id)`.execute(tx);
  }
  const coParties = await sql<{ id: string }>`
    select id from application_party where application_id = ${applicationId} and role = 'CO_APPLICANT'`.execute(
    tx,
  );
  return new Set(coParties.rows.map((r) => String(r.id)));
}

function visibleChecklistRows(rows: Row[], coApplicantPartyIds: Set<string>): ChecklistItem[] {
  return rows
    .map(toChecklistItem)
    .filter(
      (item) =>
        !(
          coApplicantPartyIds.has(item.partyId) &&
          item.status === 'NOT_APPLICABLE' &&
          !CO_APPLICANT_DOCUMENT_CODES.has(item.documentTypeCode)
        ),
    );
}

export function toChecklistItem(r: Row): ChecklistItem {
  return {
    id: String(r.id),
    applicationId: String(r.application_id),
    partyId: String(r.party_id),
    documentTypeCode: String(r.document_type_code),
    ordinal: Number(r.ordinal),
    mandatory: Boolean(r.mandatory),
    requiredCount: Number(r.required_count),
    periodMonths: r.period_months === null || r.period_months === undefined ? null : Number(r.period_months),
    status: String(r.status) as ChecklistItem['status'],
    rejectReason: (r.reject_reason as string | null) ?? null,
    attestationNote: (r.attestation_note as string | null) ?? null,
    reviewedBy: (r.reviewed_by as string | null) ?? null,
    reviewedAt: r.reviewed_at ? iso(r.reviewed_at) : null,
    documentId: (r.document_id as string | null) ?? null,
    sourceDecisionId: String(r.source_decision_id),
    version: Number(r.lock_version),
  };
}

/** Mandatory items still open decide whether the file is document-complete; waived and not-applicable items count as done. */
export function summarise(items: ChecklistItem[]): ChecklistResponse['summary'] {
  const mandatory = items.filter((i) => i.mandatory);
  const outstanding = mandatory.filter((i) => !CHECKLIST_DONE_STATUSES.includes(i.status));
  const count = (s: ChecklistItem['status']) => items.filter((i) => i.status === s).length;
  return {
    total: items.length,
    mandatory: mandatory.length,
    outstandingMandatory: outstanding.length,
    accepted: count('ACCEPTED'),
    rejected: count('REJECTED'),
    expired: count('EXPIRED'),
    complete: items.length > 0 && outstanding.length === 0,
  };
}

async function loadApplication(tx: Tx, ctx: RequestContext, code: PermissionCode, id: string): Promise<Row> {
  const r = await sql<Row>`
    select * from loan_application where id = ${id} and ${applicationScope(ctx, code)}`.execute(tx);
  if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Application not found.');
  return r.rows[0];
}

export function registerChecklistRoutes(router: Router, deps: ApiDeps): void {
  router.get('/applications/:id/checklist', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.read');
    const items = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = await loadApplication(tx, ctx, 'application.read', req.params.id);
      const coApplicantPartyIds = await pruneCoApplicantExtraItems(tx, ctx, req.params.id, app.status);
      let rows = await sql<Row>`
        select * from checklist_item
         where application_id = ${req.params.id}
         order by party_id, document_type_code, ordinal`.execute(tx);

      // Auto-generate if application is in active lifecycle state and checklist items are missing
      if (
        rows.rows.length === 0 &&
        app.status !== 'DRAFT' &&
        app.status !== 'CANCELLED' &&
        app.status !== 'WITHDRAWN'
      ) {
        if (deps.decisionPort) {
          try {
            await generateChecklist(tx, ctx, deps as any, app);
            rows = await sql<Row>`
              select * from checklist_item
               where application_id = ${req.params.id}
               order by party_id, document_type_code, ordinal`.execute(tx);
          } catch {
            // Keep empty if decision engine fails closed
          }
        }
      }

      return visibleChecklistRows(rows.rows, coApplicantPartyIds);
    });
    const body: ChecklistResponse = { data: items, summary: summarise(items) };
    res.json(body);
  });

  router.post('/applications/:id/checklist/generate', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.read');
    const items = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = await loadApplication(tx, ctx, 'application.read', req.params.id);
      if (deps.decisionPort) {
        await generateChecklist(tx, ctx, deps as any, app);
      }
      const coApplicantPartyIds = await pruneCoApplicantExtraItems(tx, ctx, req.params.id, app.status);
      const rows = await sql<Row>`
        select * from checklist_item
         where application_id = ${req.params.id}
         order by party_id, document_type_code, ordinal`.execute(tx);
      return visibleChecklistRows(rows.rows, coApplicantPartyIds);
    });
    const body: ChecklistResponse = { data: items, summary: summarise(items) };
    res.json(body);
  });
}
