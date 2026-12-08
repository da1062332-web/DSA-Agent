// packages/contracts/src/ports/task-port.ts — owner (v1.2): Dev 6 — frozen at Gate 1 (Contracts §4.3)
// Consumers: Dev 5 (first-contact task), Dev 4 (lender-query task).
// Fake: fakes/fake-task.ts — TODO(Dev 6, Gate 1) per Contracts §4.5.
import type { Iso8601, RequestContext, Tx } from '../kernel';
import type { SlaClass } from './decision-keys';

export interface CreateTaskCommand {
  type: 'FOLLOW_UP' | 'CALL' | 'MEETING' | 'DOCUMENT_COLLECTION' | 'LENDER_QUERY' | 'REVIEW' | 'GENERAL';
  title: string; // 3–200 chars; never contains mobile/email/PAN values
  owner: { userId: string } | { queueId: string };
  // 'LENDER' added 2026-12-08 (F-03, Dipanshu; Contracts §15; migration 0126), additive: a lender agreement reminder is about the lender,
  // not a lead, application or case. Only the workflow creates one (API-TASK-001 still takes the first three).
  linked: { type: 'LEAD' | 'LOAN_APPLICATION' | 'LENDER_CASE' | 'LENDER'; id: string; branchId: string };
  priority?: 'HIGH' | 'MEDIUM' | 'LOW'; // default MEDIUM
  slaClass?: SlaClass; // if present → dueAt = evaluationTime + DK-sla.target minutes (calendar ALWAYS)
  dueAt?: Iso8601; // required when slaClass is absent
  idempotencyKey: string; // unique per tenant, e.g. 'lead_01J…:first-contact'
}

export interface CreatedTask {
  taskId: string;
  dueAt: Iso8601;
  slaDecisionRecordId: string | null;
  replayed: boolean;
}

/** P3-01 (added 2026-12-01, Contracts §15): the open tasks on a record that a workflow step makes pointless, e.g. a handover. */
export interface CancelOpenTasksCommand {
  linked: { type: 'LEAD' | 'LOAN_APPLICATION' | 'LENDER_CASE'; id: string };
  /** Only tasks owned by one of these users or queues are cancelled; tasks of anyone else on the record are left alone. */
  owners: { userIds?: string[]; queueIds?: string[] };
  /** Kept as the task's completion note: 3–200 chars, never personal data. */
  reason: string;
}

export interface TaskPort {
  /** Inside caller tx. Validates owner (ACTIVE user or active queue whose record_types include TASK). Emits task.created + audit. */
  createTask(tx: Tx, ctx: RequestContext, cmd: CreateTaskCommand): Promise<CreatedTask>;
  /**
   * P3-01. Inside caller tx. Moves the OPEN, IN_PROGRESS and SNOOZED tasks matching `cmd` to CANCELLED with the reason, one audit
   * event each. Optional, so older ports and fakes still satisfy the interface.
   */
  cancelOpenTasks?(tx: Tx, ctx: RequestContext, cmd: CancelOpenTasksCommand): Promise<{ taskIds: string[] }>;
}
