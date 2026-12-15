// apps/api/src/modules/crm/leads/telecalling.ts — owner: Bhushan (task P3-01 of the multi-lender plan; migration 0116).
// The telecaller's actions on a lead (there is no integrated dialler: the telecaller dials on their own phone):
//   API-LEAD-017 POST /v1/leads/{id}/phone-reveal    lead.update on the open lead; active CONTACT or LOAN_PROCESSING consent
//     Returns the full mobile number once, for the person about to call. Lists and the lead resource stay masked. Audited
//     (lead.phone_revealed, never the number), Cache-Control no-store.
//   API-LEAD-015 POST /v1/leads/{id}/call-outcomes   lead.update on the lead; If-Match; Idempotency-Key
//     Records a CALL activity with the outcome (ActivityPort), counts the attempt, moves NEW to CONTACT_ATTEMPTED when the
//     customer was not reached (T-LEAD-01) or NEW/CONTACT_ATTEMPTED to IN_PROGRESS when they were (T-LEAD-02), and for
//     CALLBACK_REQUESTED sets the lead's next follow-up and creates one CALL reminder task due at the chosen time (TaskPort).
//     Any other outcome clears a follow-up that had already come due.
//   API-LEAD-016 POST /v1/leads/{id}/handover        lead.update on the lead; If-Match; Idempotency-Key
//     Assigns the lead to a relationship manager of its branch (the one named, or the next in turn), records
//     a lead_assignment row, cancels the previous owner's open tasks on the lead (TaskPort.cancelOpenTasks), and creates exactly
//     one FOLLOW_UP task for the RM due at 10:00 India time the next day. The task's
//     idempotency key carries the lead version the handover started from, so a double press creates one task.
// Every change writes the lead history (when the state moves), an outbox event and an audit event in the same transaction.
import {
  CONTACT_HOURS_DEFAULT_TIMEZONE,
  CONTACT_HOURS_TEXT,
  isOutsideContactHours,
  AppError,
  CallOutcomeInputSchema,
  handoverFollowUpDueAt,
  LeadHandoverInputSchema,
  UNREACHED_CALL_OUTCOMES,
  type CallOutcomeInput,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql } from 'kysely';
import type { z } from 'zod';
import { idempotencyKey, ifMatchVersion, requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { requireLeadAccess } from './authz-helper';
import type { LeadService } from './lead-service';
import { pickReason } from './reasons';
import type { LeadRepository, LeadRow } from './repository';

/** P4-01: the enquiry outcome a call outcome records on the lead (other outcomes leave it unchanged). */
const ENQUIRY_FOR_CALL: Partial<Record<string, 'INTERESTED' | 'NOT_INTERESTED' | 'FOLLOW_UP'>> = {
  INTERESTED: 'INTERESTED',
  NOT_INTERESTED: 'NOT_INTERESTED',
  CALLBACK_REQUESTED: 'FOLLOW_UP',
};

const OPEN_STATES: LeadRow['state'][] = ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'];
/** The role that receives a handed-over lead. */
export const HANDOVER_ROLE = 'ROLE-RM';

/**
 * Handed-over leads are shared equally between a branch's RMs: the one who was given a lead longest ago is next, and one who has
 * never had a lead goes first (ties: fewer open leads, then user id). Open-lead counts alone do not share: once an RM's leads are
 * converted everyone stands at zero and the same person wins every tie. The lock keeps two handovers of a branch at once from
 * picking the same person.
 */
async function nextRmInTurn(tx: Tx, tenantId: string, branchId: string, rmIds: string[]): Promise<string> {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`handover:${tenantId}:${branchId}`}, 0))`.execute(
    tx,
  );
  const next = await sql<{ user_id: string }>`
    select rm.user_id
      from unnest(${rmIds}::text[]) as rm(user_id)
     order by (select max(a.assigned_at) from lead_assignment a
                where a.tenant_id = ${tenantId} and a.to_user_id = rm.user_id) asc nulls first,
              (select count(*) from lead l
                where l.tenant_id = ${tenantId} and l.owner_user_id = rm.user_id and l.state = any(${OPEN_STATES}::text[])),
              rm.user_id
     limit 1`.execute(tx);
  return next.rows[0]!.user_id;
}
/** A callback further out than this is a typo, not a plan. */
const MAX_CALLBACK_DAYS = 90;

async function emit(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  eventType: string,
  leadId: string,
  payload: object,
) {
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                              correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${eventType}, 1, 'LEAD', ${leadId},
            ${JSON.stringify(payload)}::jsonb, ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
}

async function openLeadFor(repo: LeadRepository, tx: Tx, ctx: RequestContext, id: string, version: number) {
  const lead = await repo.findLeadByIdForUpdate(tx, ctx.principal.tenantId, id);
  requireLeadAccess(ctx, 'lead.update', lead);
  if (lead.lock_version !== version) {
    throw AppError.of('VERSION_CONFLICT', 'The lead was changed by someone else. Reload and try again.', [
      { field: 'If-Match', issue: 'STALE', meta: { currentVersion: lead.lock_version } },
    ]);
  }
  if (!OPEN_STATES.includes(lead.state)) {
    throw AppError.of('INVALID_STATE', `A ${lead.state} lead takes no calls or handover.`, [
      { field: 'state', issue: 'LEAD_NOT_OPEN' },
    ]);
  }
  return lead;
}

const FIELD_LABELS: Record<string, string> = {
  note: 'Note',
  reason: 'Reason',
  reasonId: 'Reason',
  callbackAt: 'Callback time',
  outcomeCode: 'Outcome',
  durationSeconds: 'Call duration',
  toUserId: 'Relationship manager',
};

/**
 * Parses a body and, when it is refused, says which field and why ("Note must not contain identity, account or date-of-birth
 * values") instead of the generic "Request validation failed.", which is all the shared handler can say for a custom check.
 */
export function parseInput<T>(schema: z.ZodType<T, unknown>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const first = result.error.issues[0]!;
  const field = first.path.join('.');
  const label = FIELD_LABELS[field] ?? (field || 'Request');
  const message = /^[a-z]/.test(first.message) ? `${label} ${first.message}.` : first.message;
  throw AppError.of(
    'VALIDATION_ERROR',
    message,
    result.error.issues.map((i) => ({
      field: i.path.join('.'),
      issue: i.code === 'custom' ? 'INVALID_VALUE' : i.code.toUpperCase(),
    })),
  );
}

/** The time zone calling hours are read in. */
export function tenantTimezone(tx: Tx, tenantId: string): Promise<string> {
  return sql<{ timezone: string | null }>`select timezone from app.tenant where id = ${tenantId} limit 1`
    .execute(tx)
    .then((r) => r.rows[0]?.timezone || CONTACT_HOURS_DEFAULT_TIMEZONE)
    .catch(() => CONTACT_HOURS_DEFAULT_TIMEZONE);
}

/** TC-LEAD-WF2-020: a call moves the lead to IN PROGRESS, so it needs a person to hold it first. */
export function assertCallable(lead: { owner_user_id: string | null }): void {
  if (!lead.owner_user_id)
    throw AppError.of(
      'INVALID_STATE',
      'Assign this lead to someone before logging a call. An unassigned lead cannot be worked yet.',
    );
}

/** The state a call outcome moves an open lead to (unchanged for IN_PROGRESS and QUALIFIED leads). */
export function stateAfterCall(
  state: LeadRow['state'],
  outcome: string,
): { state: LeadRow['state']; transitionCode: 'T-LEAD-01' | 'T-LEAD-02' } | null {
  const unreached = (UNREACHED_CALL_OUTCOMES as readonly string[]).includes(outcome);
  if (unreached) return state === 'NEW' ? { state: 'CONTACT_ATTEMPTED', transitionCode: 'T-LEAD-01' } : null;
  return state === 'NEW' || state === 'CONTACT_ATTEMPTED'
    ? { state: 'IN_PROGRESS', transitionCode: 'T-LEAD-02' }
    : null;
}

/**
 * Records one call on a lead the caller has already locked and been checked for: the CALL activity, the attempt count and state
 * (T-LEAD-01/02), the enquiry outcome, the callback reminder, the events and the audit. API-LEAD-015 and the calling list (a lead
 * created by "Interested" has already been called) both use it.
 */
export async function applyCallOutcome(
  deps: ApiDeps,
  service: LeadService,
  repo: LeadRepository,
  tx: Tx,
  ctx: RequestContext,
  lead: LeadRow,
  input: CallOutcomeInput,
) {
  const activityPort = deps.activityPort;
  if (!activityPort)
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Call outcomes cannot be recorded right now.');

  const callbackAt = input.callbackAt ? new Date(input.callbackAt) : null;
  if (callbackAt) {
    const ahead = callbackAt.getTime() - ctx.now.getTime();
    if (ahead <= 0) {
      throw AppError.of('VALIDATION_ERROR', 'That callback time has already passed. Choose a later time.', [
        { field: 'callbackAt', issue: 'IN_PAST' },
      ]);
    }
    if (ahead > MAX_CALLBACK_DAYS * 86_400_000) {
      throw AppError.of(
        'VALIDATION_ERROR',
        `The callback must be within the next ${MAX_CALLBACK_DAYS} days.`,
        [{ field: 'callbackAt', issue: 'OUT_OF_RANGE' }],
      );
    }
  }

  // P4-01: Not interested carries a reason from the tenant's list (active, of the NOT_INTERESTED type).
  const reason = input.reasonId
    ? await pickReason(repo, tx, ctx, input.reasonId, ['NOT_INTERESTED'], 'reasonId', lead.reason_id ?? null)
    : null;
  const enquiryOutcome = ENQUIRY_FOR_CALL[input.outcomeCode] ?? null;

  const note = [
    reason ? `Reason: ${reason.label}` : null,
    input.reason ? `Reason: ${input.reason}` : null,
    input.note ?? null,
  ]
    .filter(Boolean)
    .join('\n');
  const { activityId } = await activityPort.record(tx, ctx, {
    subjectType: 'LEAD',
    subjectId: lead.id,
    kind: 'CALL',
    outcomeCode: input.outcomeCode,
    occurredAt: ctx.now,
    durationSeconds: input.durationSeconds ?? null,
    note: note || null,
  });

  const move = stateAfterCall(lead.state, input.outcomeCode);
  // A callback that had come due is done once the lead is called again, so it stops heading the call queue. A later one stays.
  const callbackDone =
    !callbackAt &&
    !!lead.next_follow_up_at &&
    new Date(lead.next_follow_up_at).getTime() <= ctx.now.getTime();
  const updated = await repo.updateLead(tx, ctx.principal.tenantId, lead.id, lead.lock_version, {
    contact_attempts: (lead.contact_attempts ?? 0) + 1,
    ...(move ? { state: move.state } : {}),
    ...(callbackAt ? { next_follow_up_at: callbackAt } : callbackDone ? { next_follow_up_at: null } : {}),
    ...(enquiryOutcome ? { enquiry_outcome: enquiryOutcome, reason_id: reason?.id ?? null } : {}),
    updated_by: ctx.principal.id,
  });
  if (!updated) throw AppError.of('VERSION_CONFLICT', 'The lead changed while the call was logged.');
  if (enquiryOutcome) {
    await service.recordEnquiry(tx, ctx, lead, updated, {
      outcome: enquiryOutcome,
      reason,
      nextFollowUpAt: enquiryOutcome === 'FOLLOW_UP' ? callbackAt : null,
      // The thread keeps up to 500 characters; the full note stays on the CALL activity.
      note: input.note ? input.note.slice(0, 500) : null,
      source: 'CALL_OUTCOME',
      activityId,
    });
  }

  if (move) {
    await repo.insertLeadStatusHistory(tx, {
      id: deps.ids.next('lsh'),
      tenant_id: ctx.principal.tenantId,
      lead_id: lead.id,
      from_state: lead.state,
      to_state: move.state,
      transition_code: move.transitionCode,
      reason_code: input.outcomeCode,
      actor: ctx.principal.id,
      activity_id: activityId,
      occurred_at: ctx.now,
    });
    await emit(deps, tx, ctx, 'lead.state_changed', lead.id, {
      leadId: lead.id,
      fromState: lead.state,
      toState: move.state,
      transitionCode: move.transitionCode,
    });
  }

  let callback: { taskId: string; dueAt: string } | null = null;
  if (callbackAt && deps.taskPort) {
    const task = await deps.taskPort.createTask(tx, ctx, {
      type: 'CALL',
      title: `Callback: ${lead.full_name}`,
      owner: { userId: lead.owner_user_id ?? ctx.principal.id },
      linked: { type: 'LEAD', id: lead.id, branchId: lead.branch_id },
      priority: lead.priority,
      dueAt: callbackAt.toISOString(),
      idempotencyKey: `lead_${lead.id}:callback:v${lead.lock_version}`,
    });
    callback = { taskId: task.taskId, dueAt: task.dueAt };
  }

  await emit(deps, tx, ctx, 'lead.call_logged', lead.id, {
    leadId: lead.id,
    activityId,
    outcomeCode: input.outcomeCode,
    callbackTaskId: callback?.taskId ?? null,
  });
  await deps.audit.record(tx, ctx, {
    action: 'lead.call_logged',
    entityType: 'lead',
    entityId: lead.id,
    before: { state: lead.state, contactAttempts: lead.contact_attempts },
    after: {
      state: updated.state,
      contactAttempts: updated.contact_attempts,
      outcomeCode: input.outcomeCode,
      activityId,
      callbackTaskId: callback?.taskId ?? null,
      ...(enquiryOutcome ? { enquiryOutcome, reasonId: reason?.id ?? null } : {}),
    },
    permissionUsed: 'lead.update',
  });

  return { updated, activityId, callback };
}

export function registerTelecallingRoutes(
  router: Router,
  deps: ApiDeps,
  service: LeadService,
  repo: LeadRepository,
): void {
  // API-LEAD-015
  router.post('/leads/:id/call-outcomes', async (req, res) => {
    const ctx = requireCtx(req);
    const version = ifMatchVersion(req);
    const key = idempotencyKey(req);
    const input = parseInput(CallOutcomeInputSchema, req.body);
    if (!deps.activityPort)
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Call outcomes cannot be recorded right now.');
    if (input.outcomeCode === 'CALLBACK_REQUESTED' && !deps.taskPort) {
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Callback reminders cannot be created right now.');
    }
    const id = req.params.id;
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/leads/${id}/call-outcomes`, body: input },
        async () => {
          const lead = await openLeadFor(repo, tx, ctx, id, version);
          assertCallable(lead);
          const { updated, activityId, callback } = await applyCallOutcome(
            deps,
            service,
            repo,
            tx,
            ctx,
            lead,
            input,
          );

          const body = {
            ...service.toResource(updated),
            callOutcome: {
              activityId,
              outcomeCode: input.outcomeCode,
              callbackTaskId: callback?.taskId ?? null,
              callbackDueAt: callback?.dueAt ?? null,
            },
          };
          return { status: 200, body, resourceRef: lead.id };
        },
      ),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });

  // API-LEAD-017
  router.post('/leads/:id/phone-reveal', async (req, res) => {
    const ctx = requireCtx(req);
    const id = req.params.id;
    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const lead = await repo.findLeadById(tx, ctx.principal.tenantId, id);
      // Whoever may log a call on the lead may see its number: the owner, a member of its queue, or a manager in scope.
      requireLeadAccess(ctx, 'lead.update', lead);
      if (!OPEN_STATES.includes(lead.state)) {
        throw AppError.of(
          'INVALID_STATE',
          `A ${lead.state} lead is not called, so its number is not shown.`,
          [{ field: 'state', issue: 'LEAD_NOT_OPEN' }],
        );
      }
      const consents = await repo.listConsentsBySubject(tx, ctx.principal.tenantId, 'LEAD', lead.id);
      const canContact = consents.some(
        (c) =>
          c.status === 'ACTIVE' &&
          ['CONTACT', 'LOAN_PROCESSING'].includes(c.purpose) &&
          (!c.expires_at || new Date(c.expires_at).getTime() > ctx.now.getTime()),
      );
      if (!canContact) {
        throw AppError.of(
          'CONSENT_REQUIRED',
          'This lead has no active consent to be contacted, so the number is not shown.',
          [{ field: 'consent', issue: 'CONTACT_CONSENT_MISSING' }],
        );
      }
      // RBI 101N (from 1 January 2027): customers are contacted only between 09:00 and 19:00 in the tenant's time zone. The number is shown
      // to place a call from the agent's own phone, so outside those hours it is not shown (click-to-call refuses the same way).
      const tz = await tenantTimezone(tx, ctx.principal.tenantId);
      if (isOutsideContactHours(ctx.now, tz)) {
        throw AppError.of('INVALID_STATE', `${CONTACT_HOURS_TEXT} The number is shown again from 9:00 AM.`, [
          { field: 'time', issue: 'OUTSIDE_CONTACT_HOURS' },
        ]);
      }
      await deps.audit.record(tx, ctx, {
        action: 'lead.phone_revealed',
        entityType: 'lead',
        entityId: lead.id,
        after: { purpose: 'CALL' },
        permissionUsed: 'lead.update',
      });
      return {
        leadId: lead.id,
        mobile: lead.mobile_e164,
        telUri: `tel:${lead.mobile_e164}`,
        revealedAt: ctx.now.toISOString(),
      };
    });
    res.set('Cache-Control', 'no-store');
    res.status(200).json(body);
  });

  // API-LEAD-016
  router.post('/leads/:id/handover', async (req, res) => {
    const ctx = requireCtx(req);
    const version = ifMatchVersion(req);
    const key = idempotencyKey(req);
    const input = parseInput(LeadHandoverInputSchema, req.body);
    const directory = deps.userDirectoryPort ?? deps.userDirectory;
    const taskPort = deps.taskPort;
    if (!taskPort || !directory?.listBranchUsersWithRole) {
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Leads cannot be handed over right now.');
    }
    const id = req.params.id;
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/leads/${id}/handover`, body: input },
        async () => {
          const lead = await openLeadFor(repo, tx, ctx, id, version);
          // A handover moves a lead someone holds. An unassigned lead is assigned first (API-LEAD-006).
          if (!lead.owner_user_id) {
            throw AppError.of('INVALID_STATE', 'Assign the lead before handing it over.', [
              { field: 'ownerUserId', issue: 'NOT_ASSIGNED' },
            ]);
          }
          const rmIds = (await directory.listBranchUsersWithRole!(tx, lead.branch_id, HANDOVER_ROLE)).map(
            (u) => u.userId,
          );
          if (lead.owner_user_id && rmIds.includes(lead.owner_user_id)) {
            throw AppError.of('INVALID_STATE', 'This lead is already with a relationship manager.', [
              { field: 'ownerUserId', issue: 'ALREADY_HANDED_OVER' },
            ]);
          }
          let toUserId: string;
          if (input.toUserId) {
            if (!rmIds.includes(input.toUserId)) {
              throw AppError.of(
                'INVALID_ASSIGNEE',
                'That person is not a relationship manager of this branch.',
                [{ field: 'toUserId', issue: 'NOT_BRANCH_RM' }],
              );
            }
            toUserId = input.toUserId;
          } else {
            if (rmIds.length === 0) {
              throw AppError.of('INVALID_ASSIGNEE', 'This branch has no relationship manager available.', [
                { field: 'toUserId', issue: 'NO_BRANCH_RM' },
              ]);
            }
            toUserId = await nextRmInTurn(tx, ctx.principal.tenantId, lead.branch_id, rmIds);
          }

          const updated = await repo.updateLead(tx, ctx.principal.tenantId, lead.id, lead.lock_version, {
            owner_user_id: toUserId,
            owner_queue_id: null,
            updated_by: ctx.principal.id,
          });
          if (!updated) throw AppError.of('VERSION_CONFLICT', 'The lead changed while it was handed over.');
          await repo.insertLeadAssignment(tx, {
            id: deps.ids.next('asg'),
            tenant_id: ctx.principal.tenantId,
            lead_id: lead.id,
            from_user_id: lead.owner_user_id,
            from_queue_id: lead.owner_queue_id,
            to_user_id: toUserId,
            to_queue_id: null,
            reason_code: 'MANUAL',
            actor: ctx.principal.id,
            assigned_at: ctx.now,
          });

          // The previous owner can no longer open the lead, so their open tasks on it (first contact, callback reminders) are
          // cancelled rather than left on their list pointing at a lead they cannot see. Other people's tasks stay.
          const cancelled = taskPort.cancelOpenTasks
            ? await taskPort.cancelOpenTasks(tx, ctx, {
                linked: { type: 'LEAD', id: lead.id },
                owners: {
                  userIds: lead.owner_user_id ? [lead.owner_user_id] : [],
                  queueIds: lead.owner_queue_id ? [lead.owner_queue_id] : [],
                },
                reason: 'Lead handed over to the relationship manager',
              })
            : { taskIds: [] };

          const task = await taskPort.createTask(tx, ctx, {
            type: 'FOLLOW_UP',
            title: `Handover follow-up: ${lead.full_name}`,
            owner: { userId: toUserId },
            linked: { type: 'LEAD', id: lead.id, branchId: lead.branch_id },
            priority: lead.priority,
            dueAt: handoverFollowUpDueAt(ctx.now).toISOString(),
            idempotencyKey: `lead_${lead.id}:handover:v${lead.lock_version}`,
          });

          await emit(deps, tx, ctx, 'lead.assigned', lead.id, {
            leadId: lead.id,
            ownerUserId: toUserId,
            ownerQueueId: null,
          });
          await emit(deps, tx, ctx, 'lead.handed_over', lead.id, {
            leadId: lead.id,
            fromUserId: lead.owner_user_id,
            fromQueueId: lead.owner_queue_id,
            toUserId,
            taskId: task.taskId,
            cancelledTaskIds: cancelled.taskIds,
          });
          await deps.audit.record(tx, ctx, {
            action: 'lead.handed_over',
            entityType: 'lead',
            entityId: lead.id,
            before: { ownerUserId: lead.owner_user_id, ownerQueueId: lead.owner_queue_id },
            after: {
              ownerUserId: toUserId,
              ownerQueueId: null,
              taskId: task.taskId,
              cancelledTaskIds: cancelled.taskIds,
            },
            reason: input.note,
            permissionUsed: 'lead.update',
          });

          const body = {
            ...service.toResource(updated),
            handover: {
              toUserId,
              taskId: task.taskId,
              taskDueAt: task.dueAt,
              cancelledTaskIds: cancelled.taskIds,
            },
          };
          return { status: 200, body, resourceRef: lead.id };
        },
      ),
    );
    res.set('ETag', `"${result.body.lockVersion}"`);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    res.status(result.status).json(result.body);
  });
}
