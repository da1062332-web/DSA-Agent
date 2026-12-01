// packages/contracts/src/ports/activity-port.ts — owner: Bhushan (task P3-01). Added 2026-12-01 (Contracts §15), additive.
// The activities module records an interaction that another module's workflow produced (the leads module's call outcome), in the
// caller's transaction, so the activity, the lead change, the audit and the outbox commit together. Callers check their own
// permission on the subject first; the port does not re-check activity.create. Attribution (actor, branch, team) comes from ctx
// (FR-ACT-005), never from the command.
import type { RequestContext, Tx } from '../kernel';
import type { ActivityKind, ActivityOutcomeCode, SubjectType } from '../activity';

export interface RecordActivityCommand {
  subjectType: SubjectType;
  subjectId: string;
  kind: ActivityKind;
  outcomeCode: ActivityOutcomeCode | null;
  occurredAt: Date;
  durationSeconds?: number | null;
  /** Free text already checked with freeTextNoS3 by the caller. */
  note?: string | null;
}

export interface ActivityPort {
  record(tx: Tx, ctx: RequestContext, cmd: RecordActivityCommand): Promise<{ activityId: string }>;
}
