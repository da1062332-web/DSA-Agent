// P4-12 internal support desk (owner: Dipanshu; migration 0124, moved here from Vaibhav). Staff report a system problem against the
// record and stage they were on; admins and owners work it to a root cause.
//   API-SUP-001 GET   /v1/support-tickets                     support_ticket.manage: the queue (filters); otherwise your own tickets
//   API-SUP-002 POST  /v1/support-tickets                     Idem; support_ticket.create: report a problem
//   API-SUP-003 GET   /v1/support-tickets/{id}                the reporter, or support_ticket.manage
//   API-SUP-004 PATCH /v1/support-tickets/{id}                If-Match; support_ticket.manage: priority (moves the due time), assignee, type
//   API-SUP-005 POST  /v1/support-tickets/{id}/transitions    Idem, If-Match; support_ticket.manage: OPEN → IN_PROGRESS → RESOLVED → CLOSED,
//                                                             RESOLVED → IN_PROGRESS reopens; resolving needs a root cause (422)
//   API-SUP-006 GET   /v1/support-tickets/sla-settings        support_ticket.manage: hours per priority (defaults 4, 24, 72)
//   API-SUP-007 PUT   /v1/support-tickets/sla-settings        If-Match; support_ticket.manage: new tickets and re-prioritised ones use them
// The record a ticket names must exist in the tenant (an unknown or another tenant's id is 404), checked through the owning module's
// port. A ticket the caller may not see is 404; one they reported but may not change is 403. Free text goes through the S3 check
// (PAN, Aadhaar, account numbers, dates of birth are 422) and is never copied into the audit trail or an event.
import {
  AppError,
  DEFAULT_SUPPORT_SLA_HOURS,
  SUPPORT_PRIORITIES,
  SupportSlaSettingsSchema,
  SupportTicketCreateSchema,
  SupportTicketListQuerySchema,
  SupportTicketPatchSchema,
  SupportTicketTransitionSchema,
  supportDueAt,
  supportTransitionProblem,
  type RequestContext,
  type SupportPriority,
  type SupportReferenceType,
  type SupportTicket,
  type SupportTicketStatus,
  type Tx,
} from '@dsa/contracts';
import { hasPermission, withIdempotency } from '@dsa/kernel';
import type { Router } from 'express';
import { sql, type RawBuilder } from 'kysely';
import {
  decodeCursor,
  encodeCursor,
  idempotencyKey,
  ifMatchVersion,
  requireCtx,
  sendResource,
} from '../../http/request';
import type { ApiDeps } from '../types';
import { scheduleSupportSla } from './sla-job';

const CREATE = 'support_ticket.create';
const MANAGE = 'support_ticket.manage';

type Row = Record<string, unknown>;
// A timestamptz arrives as a Date; String(date) would drop the milliseconds, so never round-trip through it.
const toDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
const iso = (v: unknown): string => toDate(v).toISOString();
const isoOrNull = (v: unknown): string | null => (v ? iso(v) : null);
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));

export const toTicket = (r: Row): SupportTicket => ({
  id: String(r.id),
  referenceType: r.reference_type as SupportTicket['referenceType'],
  referenceId: strOrNull(r.reference_id),
  stageAtReport: strOrNull(r.stage_at_report),
  issueType: r.issue_type as SupportTicket['issueType'],
  priority: r.priority as SupportPriority,
  status: r.status as SupportTicketStatus,
  title: String(r.title),
  description: String(r.description),
  reporterId: String(r.reporter_id),
  assigneeId: strOrNull(r.assignee_id),
  rootCause: strOrNull(r.root_cause),
  dueAt: iso(r.due_at),
  breachedAt: isoOrNull(r.breached_at),
  resolvedAt: isoOrNull(r.resolved_at),
  resolvedBy: strOrNull(r.resolved_by),
  closedAt: isoOrNull(r.closed_at),
  version: Number(r.lock_version),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

/** What an audit reader needs: codes, ids and times. The title, description and root cause are free text and stay out. */
const snapshot = (r: Row) => ({
  referenceType: r.reference_type,
  referenceId: r.reference_id ?? null,
  issueType: r.issue_type,
  priority: r.priority,
  status: r.status,
  assigneeId: r.assignee_id ?? null,
  dueAt: iso(r.due_at),
});

async function emit(
  deps: Pick<ApiDeps, 'ids'>,
  tx: Tx,
  ctx: RequestContext,
  type: string,
  ticketId: string,
  data: Record<string, unknown>,
): Promise<void> {
  await sql`
    insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                              correlation_id, chain_depth, created_at)
    values (${deps.ids.next('evt')}, ${ctx.principal.tenantId}, ${type}, 1, 'SUPPORT_TICKET', ${ticketId},
            ${JSON.stringify({ ticketId, ...data })}::jsonb, ${ctx.correlationId}, 0, ${ctx.now})`.execute(
    tx,
  );
}

/** The tenant's SLA hours, only the priorities it has set. */
export async function slaHours(
  tx: Tx,
): Promise<{ hours: Partial<Record<SupportPriority, number>>; version: number }> {
  const r = await sql<{ priority: SupportPriority; hours: number; lock_version: number }>`
    select priority, hours, lock_version from support_sla_setting`.execute(tx);
  const hours: Partial<Record<SupportPriority, number>> = {};
  let version = 0;
  for (const row of r.rows) {
    hours[row.priority] = Number(row.hours);
    version += Number(row.lock_version) + 1; // grows on every save, including the first
  }
  return { hours, version };
}

const notFound = (what: string) => AppError.of('NOT_FOUND', `${what} not found.`);
const unavailable = (what: string) =>
  AppError.of('DEPENDENCY_UNAVAILABLE', `The ${what} check is not available.`);

/**
 * Confirms the record exists in the tenant through the module that owns it, and returns its branch when it has one (the SLA task goes
 * to that branch). 404 when it does not exist, 503 when the owning module's port is not wired.
 */
export async function resolveReference(
  deps: ApiDeps,
  tx: Tx,
  ctx: RequestContext,
  type: SupportReferenceType,
  id: string | null | undefined,
): Promise<{ branchId: string | null }> {
  if (type === 'GENERAL' || !id) return { branchId: null };
  switch (type) {
    case 'LOAN_APPLICATION': {
      if (!deps.applicationPort) throw unavailable('application');
      const app = await deps.applicationPort.getApplicationSummary(tx, ctx, id);
      if (!app) throw notFound('Application');
      return { branchId: app.branchId };
    }
    case 'LENDER_CASE': {
      if (!deps.lenderCaseApiPort || !deps.applicationPort) throw unavailable('lender case');
      const lc = await deps.lenderCaseApiPort.findById(tx, id);
      if (!lc) throw notFound('Lender case');
      const app = await deps.applicationPort.getApplicationSummary(tx, ctx, lc.applicationId);
      return { branchId: app?.branchId ?? null };
    }
    case 'LEAD': {
      if (!deps.complaintSubjectPort) throw unavailable('lead');
      if (!(await deps.complaintSubjectPort.exists(tx, 'LEAD', id))) throw notFound('Lead');
      return { branchId: null };
    }
    case 'CUSTOMER': {
      if (!deps.partyPort) throw unavailable('customer');
      if (!(await deps.partyPort.getParty(tx, id))) throw notFound('Customer');
      return { branchId: null };
    }
    case 'LENDER': {
      if (!deps.lenderPort) throw unavailable('lender');
      if (!(await deps.lenderPort.exists(tx, id))) throw notFound('Lender');
      return { branchId: null };
    }
  }
}

/** The ticket, locked when asked. 404 when it does not exist or the caller may not see it (not the reporter, no manage). */
async function visibleTicket(tx: Tx, ctx: RequestContext, id: string, forUpdate = false): Promise<Row> {
  const r =
    await sql<Row>`select * from support_ticket where id = ${id} ${forUpdate ? sql`for update` : sql``}`.execute(
      tx,
    );
  const row = r.rows[0];
  if (!row) throw notFound('Support ticket');
  if (!hasPermission(ctx.principal, MANAGE) && row.reporter_id !== ctx.principal.id)
    throw notFound('Support ticket');
  return row;
}

/** A change to a ticket: support_ticket.manage, and the version the caller saw. */
async function ticketForChange(tx: Tx, ctx: RequestContext, id: string, version: number): Promise<Row> {
  const row = await visibleTicket(tx, ctx, id, true);
  if (!hasPermission(ctx.principal, MANAGE)) {
    throw AppError.of('FORBIDDEN', 'Only a support desk manager can change a ticket.');
  }
  if (Number(row.lock_version) !== version) {
    throw AppError.of('VERSION_CONFLICT', 'The ticket was changed by someone else. Reload and try again.', [
      { field: 'If-Match', issue: 'STALE', meta: { currentVersion: Number(row.lock_version) } },
    ]);
  }
  return row;
}

async function update(
  tx: Tx,
  ctx: RequestContext,
  id: string,
  changes: Record<string, unknown>,
): Promise<Row> {
  const sets: RawBuilder<unknown>[] = Object.entries(changes).map(([col, v]) => sql`${sql.ref(col)} = ${v}`);
  sets.push(sql`updated_by = ${ctx.principal.id}`);
  const r = await sql<Row>`update support_ticket set ${sql.join(sets)} where id = ${id} returning *`.execute(
    tx,
  );
  return r.rows[0]!;
}

export function registerSupportTicketRoutes(router: Router, deps: ApiDeps): void {
  // Before /:id, so "sla-settings" is not read as a ticket id.
  router.get('/support-tickets/sla-settings', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, MANAGE);
    const s = await deps.txRunner.withTenantTx(ctx, (tx) => slaHours(tx));
    res.set('ETag', `"${s.version}"`);
    res.json({ hours: { ...DEFAULT_SUPPORT_SLA_HOURS, ...s.hours } });
  });

  router.put('/support-tickets/sla-settings', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, MANAGE);
    const version = ifMatchVersion(req);
    const input = SupportSlaSettingsSchema.parse(req.body);
    const saved = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      // Lock the tenant's rows so two saves cannot both pass the version check.
      await sql`select priority from support_sla_setting for update`.execute(tx);
      const before = await slaHours(tx);
      if (before.version !== version) {
        throw AppError.of(
          'VERSION_CONFLICT',
          'The time limit hours were changed by someone else. Reload and try again.',
          [{ field: 'If-Match', issue: 'STALE', meta: { currentVersion: before.version } }],
        );
      }
      for (const p of SUPPORT_PRIORITIES) {
        await sql`
          insert into support_sla_setting (tenant_id, priority, hours, updated_by)
          values (${ctx.principal.tenantId}, ${p}, ${input.hours[p]}, ${ctx.principal.id})
          on conflict (tenant_id, priority) do update set hours = excluded.hours, updated_by = excluded.updated_by`.execute(
          tx,
        );
      }
      await deps.audit.record(tx, ctx, {
        action: 'support_ticket.sla_settings_updated',
        entityType: 'SUPPORT_SLA_SETTING',
        entityId: null,
        before: { hours: { ...DEFAULT_SUPPORT_SLA_HOURS, ...before.hours } },
        after: { hours: input.hours },
        permissionUsed: MANAGE,
      });
      return slaHours(tx);
    });
    res.set('ETag', `"${saved.version}"`);
    res.json({ hours: { ...DEFAULT_SUPPORT_SLA_HOURS, ...saved.hours } });
  });

  router.get('/support-tickets', async (req, res) => {
    const ctx = requireCtx(req);
    const manager = hasPermission(ctx.principal, MANAGE);
    if (!manager) deps.authz.requirePermission(ctx, CREATE);
    const q = SupportTicketListQuerySchema.parse(req.query);
    // Without manage, "mine" is the only list there is. The queue is ordered by what is due first; your own list newest first.
    const mine = !manager || q.mine === 'true';
    const where: RawBuilder<unknown>[] = [];
    if (mine) where.push(sql`reporter_id = ${ctx.principal.id}`);
    if (q.status) where.push(sql`status = ${q.status}`);
    if (q.priority) where.push(sql`priority = ${q.priority}`);
    if (q.assigneeId) where.push(sql`assignee_id = ${q.assigneeId}`);
    if (q.breached)
      where.push(q.breached === 'true' ? sql`breached_at is not null` : sql`breached_at is null`);
    const sortCol = mine ? 'created_at' : 'due_at';
    const after = decodeCursor(q.cursor);
    if (after) {
      const at = new Date(after.k);
      if (Number.isNaN(at.getTime()))
        throw AppError.of('VALIDATION_ERROR', 'Invalid cursor.', [{ field: 'cursor', issue: 'INVALID' }]);
      where.push(
        mine ? sql`(created_at, id) < (${at}, ${after.id})` : sql`(due_at, id) > (${at}, ${after.id})`,
      );
    }
    const page = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`
        select * from support_ticket
         ${where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``}
         order by ${mine ? sql`created_at desc, id desc` : sql`due_at asc, id asc`}
         limit ${q.limit + 1}`.execute(tx);
      return r.rows;
    });
    const rows = page.slice(0, q.limit);
    const last = rows[rows.length - 1];
    const nextCursor =
      page.length > q.limit && last ? encodeCursor(iso(last[sortCol]), String(last.id)) : null;
    res.json({ data: rows.map(toTicket), meta: { nextCursor, limit: q.limit } });
  });

  router.post('/support-tickets', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, CREATE);
    const key = idempotencyKey(req);
    const input = SupportTicketCreateSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/v1/support-tickets', body: input },
        async () => {
          const ref = await resolveReference(deps, tx, ctx, input.referenceType, input.referenceId);
          const { hours } = await slaHours(tx);
          const id = deps.ids.next('stk');
          const r = await sql<Row>`
          insert into support_ticket (id, tenant_id, reference_type, reference_id, stage_at_report, issue_type, priority,
                                      title, description, reporter_id, branch_id, due_at, created_at, created_by, updated_at,
                                      updated_by)
          values (${id}, ${ctx.principal.tenantId}, ${input.referenceType}, ${input.referenceId ?? null},
                  ${input.stageAtReport ?? null}, ${input.issueType}, ${input.priority}, ${input.title}, ${input.description},
                  ${ctx.principal.id}, ${ref.branchId ?? ctx.principal.primaryBranchId ?? null},
                  ${supportDueAt(ctx.now, input.priority, hours)}, ${ctx.now}, ${ctx.principal.id}, ${ctx.now},
                  ${ctx.principal.id})
          returning *`.execute(tx);
          const row = r.rows[0]!;
          await emit(deps, tx, ctx, 'support_ticket.created', id, {
            referenceType: input.referenceType,
            referenceId: input.referenceId ?? null,
            priority: input.priority,
            reporterId: ctx.principal.id,
          });
          await deps.audit.record(tx, ctx, {
            action: 'support_ticket.created',
            entityType: 'SUPPORT_TICKET',
            entityId: id,
            after: snapshot(row),
            permissionUsed: CREATE,
          });
          await scheduleSupportSla(tx, ctx.principal.tenantId, deps);
          return { status: 201, body: toTicket(row), resourceRef: id };
        },
      ),
    );
    res.location(`/v1/support-tickets/${result.body.id}`);
    sendResource(res, result.status, result.body, result.replayed);
  });

  router.get('/support-tickets/:id', async (req, res) => {
    const ctx = requireCtx(req);
    if (!hasPermission(ctx.principal, MANAGE)) deps.authz.requirePermission(ctx, CREATE);
    const row = await deps.txRunner.withTenantTx(ctx, (tx) => visibleTicket(tx, ctx, req.params.id));
    sendResource(res, 200, toTicket(row));
  });

  router.patch('/support-tickets/:id', async (req, res) => {
    const ctx = requireCtx(req);
    if (!hasPermission(ctx.principal, MANAGE)) deps.authz.requirePermission(ctx, CREATE);
    const version = ifMatchVersion(req);
    const input = SupportTicketPatchSchema.parse(req.body);
    const row = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const current = await ticketForChange(tx, ctx, req.params.id, version);
      const changes: Record<string, unknown> = {};
      if (input.issueType) changes.issue_type = input.issueType;
      if (input.priority && input.priority !== current.priority) {
        // The due time moves with the priority, counted from when the problem was reported.
        const { hours } = await slaHours(tx);
        changes.priority = input.priority;
        changes.due_at = supportDueAt(toDate(current.created_at), input.priority, hours);
      }
      if (input.assigneeId !== undefined) {
        if (input.assigneeId !== null) {
          if (!deps.userDirectoryPort) throw unavailable('user');
          const user = await deps.userDirectoryPort.getUser(tx, input.assigneeId);
          if (!user || user.status !== 'ACTIVE' || (user.userType ?? 'STAFF') !== 'STAFF') {
            throw AppError.of(
              'VALIDATION_ERROR',
              'The assignee must be an active user of this organisation.',
              [{ field: 'assigneeId', issue: 'NOT_FOUND' }],
            );
          }
        }
        changes.assignee_id = input.assigneeId;
      }
      const updated = Object.keys(changes).length
        ? await update(tx, ctx, String(current.id), changes)
        : current;
      await deps.audit.record(tx, ctx, {
        action: 'support_ticket.updated',
        entityType: 'SUPPORT_TICKET',
        entityId: String(current.id),
        before: snapshot(current),
        after: snapshot(updated),
        permissionUsed: MANAGE,
      });
      if (changes.due_at) await scheduleSupportSla(tx, ctx.principal.tenantId, deps);
      return updated;
    });
    sendResource(res, 200, toTicket(row));
  });

  router.post('/support-tickets/:id/transitions', async (req, res) => {
    const ctx = requireCtx(req);
    if (!hasPermission(ctx.principal, MANAGE)) deps.authz.requirePermission(ctx, CREATE);
    const key = idempotencyKey(req);
    const version = ifMatchVersion(req);
    const input = SupportTicketTransitionSchema.parse(req.body);
    const result = await deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: `/v1/support-tickets/${req.params.id}/transitions`, body: input },
        async () => {
          const current = await ticketForChange(tx, ctx, req.params.id, version);
          const from = current.status as SupportTicketStatus;
          const problem = supportTransitionProblem(from, input.toStatus, input.rootCause);
          if (problem) {
            throw AppError.of(
              problem.code,
              problem.message,
              problem.field ? [{ field: problem.field, issue: 'REQUIRED' }] : undefined,
            );
          }
          const changes: Record<string, unknown> = { status: input.toStatus };
          if (input.toStatus === 'RESOLVED') {
            changes.root_cause = input.rootCause!.trim();
            changes.resolved_at = ctx.now;
            changes.resolved_by = ctx.principal.id;
          }
          if (input.toStatus === 'CLOSED') changes.closed_at = ctx.now;
          if (from === 'RESOLVED' && input.toStatus === 'IN_PROGRESS') {
            // Reopened: the fix did not hold, so the resolution no longer stands.
            changes.root_cause = null;
            changes.resolved_at = null;
            changes.resolved_by = null;
          }
          const updated = await update(tx, ctx, String(current.id), changes);
          await emit(deps, tx, ctx, 'support_ticket.status_changed', String(current.id), {
            fromStatus: from,
            toStatus: input.toStatus,
            reporterId: String(current.reporter_id),
          });
          await deps.audit.record(tx, ctx, {
            action: 'support_ticket.status_changed',
            entityType: 'SUPPORT_TICKET',
            entityId: String(current.id),
            before: { status: from },
            after: { status: input.toStatus },
            permissionUsed: MANAGE,
          });
          return { status: 200, body: toTicket(updated), resourceRef: String(current.id) };
        },
      ),
    );
    sendResource(res, result.status, result.body, result.replayed);
  });
}
