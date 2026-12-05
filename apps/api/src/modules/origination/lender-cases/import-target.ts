// apps/api/src/modules/origination/lender-cases/import-target.ts — written for F-02 (import of a DSA's existing data).
// The LENDER_CASE target: one case per row, on an application imported earlier (by its applicationRef), with the lender, the DSA code
// of this DSA's empanelment with it, the lender's reference and the status the case is in today. The case is written directly in that
// status with one history row, status_source SYSTEM and reason "imported", because the moves that led there happened in the old
// system. No outbox event is written, so no application roll-up, no commission calculation and no message follows.
// lender_case.status_source has no SYSTEM value (only the history table has), so the case's own column is left empty.
import {
  DECLINE_REASON_CODES,
  LENDER_CASE_STATUSES,
  SUBMISSION_CHANNELS,
  type MigrationImportHandler,
  type MigrationRowCheck,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';

export interface LenderCaseImportPlan {
  applicationId: string;
  lenderId: string;
  empanelmentId: string;
  productVersionId: string;
  lenderReference: string;
  status: string;
  submittedAt: string | null;
  submissionChannel: string | null;
  declineReason: string | null;
}

const NOT_SUBMITTED = new Set(['DRAFT', 'PACKAGE_READY', 'WITHDRAWN']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD that is a real calendar day, as the start of that day in India. */
export function indiaDayStart(value: string): string | null {
  if (!DATE.test(value)) return null;
  const d = new Date(`${value}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  // Rejects 2026-02-30, which Date would roll over to March.
  const back = new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return back === value ? d.toISOString() : null;
}

export function createLenderCaseImportHandler(
  deps: Pick<ApiDeps, 'audit' | 'ids'>,
): MigrationImportHandler<LenderCaseImportPlan> {
  const err = (
    field: string,
    issue: string,
    message: string,
    rawValue?: string,
  ): MigrationRowCheck<LenderCaseImportPlan> => ({
    ok: false,
    error: { field, issue, message, ...(rawValue !== undefined ? { rawValue } : {}) },
  });

  return {
    target: 'LENDER_CASE',

    // The lender's name as written (case aside) and its reference: a lender's reference is unique to that lender.
    sourceKey: (row) => {
      const lender = (row['lenderName'] ?? '').trim().toLowerCase();
      const reference = (row['lenderReference'] ?? '').trim();
      return lender && reference ? `${lender}:${reference}` : null;
    },

    async check(tx, ctx, row, env) {
      const ref = (row['applicationRef'] ?? '').trim();
      if (!ref)
        return err(
          'applicationRef',
          'REQUIRED',
          'Each case needs the applicationRef of an imported application.',
        );
      const applicationId = await env.refs.resolve('APPLICATION', ref);
      if (!applicationId) {
        return err(
          'applicationRef',
          'APPLICATION_NOT_FOUND',
          'No imported application has this applicationRef.',
          ref,
        );
      }
      const application = await env.lookup.applicationProduct(tx, ctx, applicationId);
      if (!application)
        return err('applicationRef', 'APPLICATION_NOT_FOUND', 'The application is no longer there.', ref);
      if (!application.productVersionId) {
        return err(
          'applicationRef',
          'PRODUCT_REQUIRED',
          'The application has no product; re-import it with lenderName and productName.',
          ref,
        );
      }

      const lenderName = (row['lenderName'] ?? '').trim();
      const lender = lenderName ? await env.lookup.lenderByName(tx, lenderName) : null;
      if (!lender) return err('lenderName', 'LENDER_NOT_FOUND', 'No lender has this name.', lenderName);
      const dsaCode = (row['dsaCode'] ?? '').trim();
      const empanelment = dsaCode ? await env.lookup.empanelment(tx, lender.id, dsaCode) : null;
      if (!empanelment) {
        return err(
          'dsaCode',
          'EMPANELMENT_NOT_FOUND',
          'This DSA has no empanelment with the lender under this DSA code.',
          dsaCode,
        );
      }

      const lenderReference = (row['lenderReference'] ?? '').trim();
      if (!lenderReference || lenderReference.length > 100) {
        return err(
          'lenderReference',
          'REQUIRED',
          "Each case needs the lender's reference, up to 100 characters.",
        );
      }
      const taken = await sql<{ id: string }>`
        select id from lender_case
         where tenant_id = ${ctx.principal.tenantId} and lender_id = ${lender.id} and lender_reference = ${lenderReference}
         limit 1`.execute(tx);
      if (taken.rows[0]) {
        return err(
          'lenderReference',
          'DUPLICATE_REFERENCE',
          'A case with this lender already carries this reference.',
          lenderReference,
        );
      }

      const status = (row['status'] ?? '').trim().toUpperCase();
      if (!(LENDER_CASE_STATUSES as readonly string[]).includes(status)) {
        return err(
          'status',
          'INVALID_STATUS',
          `status must be one of ${LENDER_CASE_STATUSES.join(', ')}.`,
          status,
        );
      }
      let submittedAt: string | null = null;
      let channel: string | null = null;
      if (!NOT_SUBMITTED.has(status)) {
        const day = (row['submittedOn'] ?? '').trim();
        submittedAt = indiaDayStart(day);
        if (!submittedAt)
          return err(
            'submittedOn',
            'INVALID_DATE',
            `A case in ${status} needs submittedOn as YYYY-MM-DD.`,
            day,
          );
        channel = (row['submissionChannel'] ?? '').trim().toUpperCase() || 'PORTAL';
        if (!(SUBMISSION_CHANNELS as readonly string[]).includes(channel)) {
          return err(
            'submissionChannel',
            'INVALID',
            `submissionChannel must be one of ${SUBMISSION_CHANNELS.join(', ')}.`,
            channel,
          );
        }
      }
      let declineReason: string | null = null;
      if (status === 'REJECTED') {
        declineReason = (row['declineReason'] ?? '').trim().toUpperCase() || 'OTHER';
        if (!(DECLINE_REASON_CODES as readonly string[]).includes(declineReason)) {
          return err(
            'declineReason',
            'INVALID',
            `declineReason must be one of ${DECLINE_REASON_CODES.join(', ')}.`,
            declineReason,
          );
        }
      }

      return {
        ok: true,
        plan: {
          applicationId,
          lenderId: lender.id,
          empanelmentId: empanelment.id,
          productVersionId: application.productVersionId,
          lenderReference,
          status,
          submittedAt,
          submissionChannel: channel,
          declineReason,
        },
      };
    },

    async create(tx, ctx, batchId, plan) {
      const tenantId = ctx.principal.tenantId;
      const caseId = deps.ids.next('lcs');
      await sql`
        insert into lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status,
                                 lender_reference, submission_channel, submitted_at, status_source, last_status_at,
                                 decline_reason_code, created_by, updated_by)
        values (${caseId}, ${tenantId}, ${plan.applicationId}, ${plan.lenderId}, ${plan.productVersionId}, ${plan.empanelmentId},
                (select coalesce(max(attempt_no), 0) + 1 from lender_case
                  where tenant_id = ${tenantId} and application_id = ${plan.applicationId}),
                ${plan.status}, ${plan.lenderReference}, ${plan.submissionChannel}, ${plan.submittedAt}::timestamptz, null,
                ${ctx.now}, ${plan.declineReason}, ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
      await sql`
        insert into lender_case_status_history (id, tenant_id, lender_case_id, from_status, to_status, status_source, reason_text,
                                                actor, occurred_at)
        values (${deps.ids.next('lcsh')}, ${tenantId}, ${caseId}, null, ${plan.status}, 'SYSTEM', 'imported',
                ${ctx.principal.id}, ${ctx.now})`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'lender_case.imported',
        entityType: 'LENDER_CASE',
        entityId: caseId,
        after: {
          status: plan.status,
          lenderId: plan.lenderId,
          applicationId: plan.applicationId,
          importBatchId: batchId,
        },
        permissionUsed: 'import.run',
      });
      return { recordId: caseId, lockVersion: 0 };
    },
  };
}
