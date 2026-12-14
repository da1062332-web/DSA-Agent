// LenderCaseApiPort, real implementation (owner: Prathamesh, P4-11 lender API connector; guest file in Devyani's MOD-LCS, which she reviews). The lender
// API module moves a case, and records a query the lender raised, through this port, never by writing lender_case itself, so a status that comes from a
// lender's API takes exactly the path a status set by a person's click takes: the same permission check, the same legal-transition rules, the same
// audit and outbox events, written in the caller's transaction (LenderCaseService.updateStatus and recordQuery).
// It sits beside status-port.ts (the MIS import's port) rather than inside it, so that port and its fakes stay as they are.
import {
  DECLINE_REASON_CODES,
  type DeclineReasonCode,
  type LenderCaseApiPort,
  type LenderCaseSnapshot,
  type LenderCaseStatus,
  type StatusSource,
  type SubmissionChannel,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { LenderCaseService, type LenderCaseServiceDeps } from './service';

/** The statuses in which a lender may still change a case: everything between "submitted" and "fully paid out". */
export const POLLABLE_STATUSES: readonly LenderCaseStatus[] = [
  'SUBMITTED',
  'UNDER_PROCESSING',
  'QUERY_RAISED',
  'QUERY_RESPONDED',
  'SANCTIONED',
  'PARTIALLY_DISBURSED',
];

interface CaseRow {
  id: string;
  lender_id: string;
  application_id: string;
  attempt_no: number;
  status: LenderCaseStatus;
  lock_version: number;
  lender_reference: string | null;
  submission_channel: SubmissionChannel | null;
  status_source: StatusSource | null;
  last_status_at: Date | null;
}

const COLUMNS = sql.raw(
  'id, lender_id, application_id, attempt_no, status, lock_version, lender_reference, submission_channel, status_source, last_status_at',
);

const toSnapshot = (r: CaseRow): LenderCaseSnapshot => ({
  id: r.id,
  lenderId: r.lender_id,
  applicationId: r.application_id,
  attemptNo: Number(r.attempt_no),
  status: r.status,
  lockVersion: Number(r.lock_version),
  lenderReference: r.lender_reference,
  submissionChannel: r.submission_channel,
  statusSource: r.status_source,
  lastStatusAt: r.last_status_at ? new Date(r.last_status_at) : null,
});

/** The normalised decline code for a lender's own wording: the same rule as catalogue/reason-map.ts mapLenderReason (case and spacing ignored, OTHER by default). */
export function normalisedDeclineReason(map: unknown, lenderReason: string | undefined): DeclineReasonCode {
  const entries = Array.isArray(map) ? (map as Array<{ lenderReason?: unknown; reasonCode?: unknown }>) : [];
  const wanted = (lenderReason ?? '').trim().toLowerCase();
  const found = entries.find(
    (m) => typeof m.lenderReason === 'string' && m.lenderReason.trim().toLowerCase() === wanted,
  );
  const code = found?.reasonCode;
  return typeof code === 'string' && (DECLINE_REASON_CODES as readonly string[]).includes(code)
    ? (code as DeclineReasonCode)
    : 'OTHER';
}

export function createLenderCaseApiPort(deps: LenderCaseServiceDeps): LenderCaseApiPort {
  const service = new LenderCaseService(deps);

  return {
    async findById(tx: Tx, caseId: string) {
      const r = await sql<CaseRow>`SELECT ${COLUMNS} FROM lender_case WHERE id = ${caseId}`.execute(tx);
      return r.rows[0] ? toSnapshot(r.rows[0]) : null;
    },

    async getInScope(tx: Tx, ctx, caseId: string) {
      // The case service enforces the permission and the branch scope, and answers NOT_FOUND for an unknown case.
      await service.getCase(tx, ctx, caseId);
      const r = await sql<CaseRow>`SELECT ${COLUMNS} FROM lender_case WHERE id = ${caseId}`.execute(tx);
      return toSnapshot(r.rows[0]!);
    },

    async findByReference(tx: Tx, lenderId: string, lenderReference: string) {
      // Scoped to the lender as well as the reference: two banks issue reference numbers in their own sequences. Row-level security keeps this
      // inside the caller's tenant.
      const r = await sql<CaseRow>`
        SELECT ${COLUMNS} FROM lender_case
         WHERE lender_id = ${lenderId} AND lender_reference = ${lenderReference}
         ORDER BY attempt_no DESC LIMIT 1`.execute(tx);
      return r.rows[0] ? toSnapshot(r.rows[0]) : null;
    },

    async listPollable(tx: Tx, lenderId: string, opts: { afterId: string | null; limit: number }) {
      const r = await sql<CaseRow>`
        SELECT ${COLUMNS} FROM lender_case
         WHERE lender_id = ${lenderId} AND lender_reference IS NOT NULL
           AND status = ANY(${[...POLLABLE_STATUSES]}::text[])
           ${opts.afterId ? sql`AND id > ${opts.afterId}` : sql``}
         ORDER BY id
         LIMIT ${Math.max(1, Math.min(opts.limit, 200))}`.execute(tx);
      return r.rows.map(toSnapshot);
    },

    async applyStatus(tx, ctx, caseId, input, ifMatch) {
      // A rejection needs a normalised reason: the lender's own wording goes through the lender's reason map (OTHER when it has no entry).
      let declineReasonCode: DeclineReasonCode | undefined;
      if (input.toStatus === 'REJECTED') {
        const lender = await sql<{ reason_map: unknown }>`
          SELECT l.reason_map FROM lender l JOIN lender_case c ON c.lender_id = l.id AND c.tenant_id = l.tenant_id
           WHERE c.id = ${caseId}`.execute(tx);
        declineReasonCode = normalisedDeclineReason(lender.rows[0]?.reason_map, input.declineReasonText);
      }
      const resource = await service.updateStatus(
        tx,
        ctx,
        caseId,
        {
          toStatus: input.toStatus,
          statusSource: 'LENDER_API',
          ...(input.reasonText ? { reasonText: input.reasonText } : {}),
          ...(input.lenderReference ? { lenderReference: input.lenderReference } : {}),
          ...(declineReasonCode ? { declineReasonCode } : {}),
        },
        ifMatch,
      );
      return { status: resource.status, lockVersion: resource.lockVersion };
    },

    async recordQuery(tx, ctx, caseId, input, ifMatch) {
      // The follow-up task goes to the application's sales owner (the relationship manager), not to the service that recorded the query.
      let owner: string | null = null;
      if (deps.applicationPort) {
        const c = await sql<{
          application_id: string;
        }>`SELECT application_id FROM lender_case WHERE id = ${caseId}`.execute(tx);
        const applicationId = c.rows[0]?.application_id;
        if (applicationId) {
          owner =
            (await deps.applicationPort.getApplicationSummary(tx, ctx, applicationId))?.salesOwnerId ?? null;
        }
      }
      const { query } = await service.recordQuery(
        tx,
        ctx,
        caseId,
        {
          text: input.text,
          requestedItems: [],
          ...(input.lenderDueDate ? { lenderDueDate: `${input.lenderDueDate}T00:00:00.000Z` } : {}),
        },
        ifMatch,
        {
          taskOwnerUserId: owner,
          ...(input.statusSource ? { statusSource: input.statusSource } : {}),
          ...(input.lenderReference ? { lenderReference: input.lenderReference } : {}),
        },
      );
      return { queryId: query.id, taskId: query.taskId ?? null };
    },
  };
}
