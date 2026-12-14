// packages/contracts/src/ports/lender-case-api-port.ts — owner: Prathamesh (the lender API connector, P4-11), implemented in Devyani's
// origination/lender-cases (guest work she reviews). Added 2026-12-01, additive, Contracts section 15.
// Lets the lender API module read a lender case and move it, without reading or writing lender_case itself. It sits beside LenderCaseStatusPort
// (the MIS import's port) rather than inside it, so that port and its fakes stay as they are. Every method RUNS INSIDE THE CALLER'S TRANSACTION,
// and a status moves down exactly the path a person's click takes (LenderCaseService.updateStatus): the same permission check, the same
// legal-transition rules, the same audit and outbox events.
import type { RequestContext, Tx } from '../kernel';
import type { LenderCaseStatus, StatusSource, SubmissionChannel } from '../lender-case';

export interface LenderCaseSnapshot {
  id: string;
  lenderId: string;
  applicationId: string;
  attemptNo: number;
  status: LenderCaseStatus;
  lockVersion: number;
  lenderReference: string | null;
  submissionChannel: SubmissionChannel | null;
  statusSource: StatusSource | null;
  lastStatusAt: Date | null;
}

export interface LenderCaseApiPort {
  findById(tx: Tx, caseId: string): Promise<LenderCaseSnapshot | null>;
  /**
   * The case as the caller may see it: the same permission (lender_case.read) and branch rules as GET /v1/lender-cases/{id}, so an unknown case is
   * NOT_FOUND and one outside the caller's branches is FORBIDDEN, exactly as that endpoint answers. For the endpoints a person calls.
   */
  getInScope(tx: Tx, ctx: RequestContext, caseId: string): Promise<LenderCaseSnapshot>;
  /** Scoped to the lender: two banks issue reference numbers in their own sequences. */
  findByReference(tx: Tx, lenderId: string, lenderReference: string): Promise<LenderCaseSnapshot | null>;
  /**
   * Cases of this lender that carry a lender reference and are in a status the lender may still change, in id order, after `afterId` (null for the
   * first page). For polling: the caller keeps the last id it saw and continues from it, so a long list is walked in pages, not read in one go.
   */
  listPollable(
    tx: Tx,
    lenderId: string,
    opts: { afterId: string | null; limit: number },
  ): Promise<LenderCaseSnapshot[]>;
  /**
   * Moves the case, with statusSource LENDER_API. Throws AppError for a refused move (an illegal transition, a version conflict): the caller
   * logs it and does not apply it. `declineReasonText` is the lender's own wording of a decline: it is mapped through the lender's reason map to
   * the normalised code a REJECTED status needs (OTHER when the map has no entry).
   */
  applyStatus(
    tx: Tx,
    ctx: RequestContext,
    caseId: string,
    input: {
      toStatus: LenderCaseStatus;
      reasonText?: string;
      lenderReference?: string;
      declineReasonText?: string;
    },
    ifMatch: number,
  ): Promise<{ status: LenderCaseStatus; lockVersion: number }>;
  /**
   * Records a question the lender raised and moves the case to QUERY_RAISED. A follow-up task is created for the application's sales owner (the
   * relationship manager) when there is one; `taskId` is null when no task could be created. Throws AppError for a refused move.
   * `lenderReference` is kept on the case (2026-12-14, additive, F-05: a case submitted before the lender gave its number).
   * `statusSource` says where the question came from (2026-12-14, additive, F-05: EMAIL_PARSED); without it the case's source is left as it was.
   */
  recordQuery(
    tx: Tx,
    ctx: RequestContext,
    caseId: string,
    input: {
      text: string;
      lenderDueDate?: string | null;
      statusSource?: StatusSource;
      lenderReference?: string;
    },
    ifMatch: number,
  ): Promise<{ queryId: string; taskId: string | null }>;
}
