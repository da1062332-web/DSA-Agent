// P4-12 support desk SLA job (owner: Dipanshu; migration 0124). A ticket still OPEN or IN_PROGRESS after its due time is marked breached
// once (breached_at), and the breach is raised once:
//   - on a loan application or lender case: a task for the assignee, else a DSA owner, else a Tenant administrator of the ticket's
//     branch (the task links to the record, which is all the task table can link to);
//   - on anything else (lead, customer, lender, general), or when the task cannot be made: an alert notification to the same person.
// When the ticket's branch has no owner or administrator (or the ticket has no branch), the whole-tenant DSA owner, else Tenant
// administrator, is asked instead: they usually sit in head office.
// With nobody to tell, the ticket still carries the breach (the queue shows a red badge).
// The job has no fixed schedule: it is booked for the earliest due time of an open ticket, and books its own next run the same way,
// so it runs exactly when a ticket can breach and not at all when nothing is open.
import { AppError, type RequestContext, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../types';

export const SUPPORT_SLA_JOB = 'SUPPORT_TICKET_SLA';

/** Role asked when a breached ticket has no assignee: the Owner (M-183 merged Tenant administrator into Owner). */
export const BREACH_FALLBACK_ROLES = ['ROLE-ORG-OWNER'] as const;

type Row = Record<string, unknown>;
// A timestamptz arrives as a Date; String(date) would drop the milliseconds, so never round-trip through it.
const toDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
type SlaDeps = Pick<
  ApiDeps,
  'ids' | 'audit' | 'taskPort' | 'userDirectoryPort' | 'userDirectory' | 'enqueueJob'
>;

/** The job runs with no user behind it: a service principal with no grants, as the lender-case staleness job does. */
export function slaContext(tenantId: string, now: Date): RequestContext {
  return {
    principal: {
      kind: 'SERVICE',
      id: 'SYSTEM:support-sla',
      tenantId,
      primaryBranchId: null,
      managedTeamMemberIds: [],
      queueIds: [],
      grants: [],
      authTime: null,
    },
    correlationId: 'support_ticket_sla',
    now,
  };
}

/**
 * Who hears about a breach: the assignee, else the first owner, else the first administrator of the ticket's branch, else the first
 * whole-tenant owner, else the first whole-tenant administrator.
 */
async function breachRecipient(tx: Tx, deps: SlaDeps, t: Row): Promise<string | null> {
  if (t.assignee_id) return String(t.assignee_id);
  const branch = t.branch_id ? String(t.branch_id) : null;
  const directory = deps.userDirectoryPort ?? deps.userDirectory;
  if (branch && directory?.listBranchUsersWithRole) {
    for (const role of BREACH_FALLBACK_ROLES) {
      const users = await directory.listBranchUsersWithRole(tx, branch, role);
      if (users[0]) return users[0].userId;
    }
  }
  if (directory?.listTenantUsersWithRole) {
    for (const role of BREACH_FALLBACK_ROLES) {
      const users = await directory.listTenantUsersWithRole(tx, role);
      if (users[0]) return users[0].userId;
    }
  }
  return null;
}

const TASK_LINKS: Record<string, 'LOAN_APPLICATION' | 'LENDER_CASE' | undefined> = {
  LOAN_APPLICATION: 'LOAN_APPLICATION',
  LENDER_CASE: 'LENDER_CASE',
};

/**
 * Marks every open ticket past its due time as breached and raises each breach once. Only tickets not yet marked are selected, in the
 * same statement that marks them, so a second run (or two workers) raises nothing twice.
 */
export async function sweepSupportBreaches(
  tx: Tx,
  tenantId: string,
  deps: SlaDeps,
  now: Date = new Date(),
): Promise<{ breached: number; tasks: number; alerts: number }> {
  const ctx = slaContext(tenantId, now);
  const r = await sql<Row>`
    update support_ticket set breached_at = ${now}, updated_by = ${ctx.principal.id}
     where status in ('OPEN', 'IN_PROGRESS') and breached_at is null and due_at <= ${now}
     returning *`.execute(tx);
  let tasks = 0;
  let alerts = 0;
  for (const t of r.rows) {
    const id = String(t.id);
    const recipient = await breachRecipient(tx, deps, t);
    const link = TASK_LINKS[String(t.reference_type)];
    let via: 'TASK' | 'ALERT' | 'NONE' = 'NONE';
    if (recipient && link && t.reference_id && t.branch_id && deps.taskPort) {
      try {
        await deps.taskPort.createTask(tx, ctx, {
          type: 'REVIEW',
          // No free text from the ticket: the title is the reporter's words and may name a customer.
          title: `Support ticket ${String(t.priority)} missed its SLA (${id})`,
          owner: { userId: recipient },
          linked: { type: link, id: String(t.reference_id), branchId: String(t.branch_id) },
          priority: t.priority === 'P1' ? 'HIGH' : 'MEDIUM',
          dueAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
          idempotencyKey: `stk_breach_${id}`,
        });
        via = 'TASK';
        tasks++;
      } catch (e) {
        // A refused task (say the recipient was just deactivated) must not lose the breach: tell them by alert instead.
        if (!(e instanceof AppError)) throw e;
      }
    }
    if (via === 'NONE' && recipient) {
      via = 'ALERT';
      alerts++;
    }
    await sql`
      insert into outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                                correlation_id, chain_depth, created_at)
      values (${deps.ids.next('evt')}, ${tenantId}, 'support_ticket.sla_breached', 1, 'SUPPORT_TICKET', ${id},
              ${JSON.stringify({
                ticketId: id,
                priority: t.priority,
                via,
                // Only an alert names who to notify; a task notifies its owner through task.created.
                alertUserId: via === 'ALERT' ? recipient : null,
              })}::jsonb, ${ctx.correlationId}, 0, ${now})`.execute(tx);
    await deps.audit.record(tx, ctx, {
      action: 'support_ticket.sla_breached',
      entityType: 'SUPPORT_TICKET',
      entityId: id,
      after: {
        priority: t.priority,
        dueAt: toDate(t.due_at).toISOString(),
        via,
        recipientUserId: recipient,
      },
    });
  }
  return { breached: r.rows.length, tasks, alerts };
}

/**
 * Makes sure the job runs by the earliest due time of this tenant's open, unbreached tickets. Books nothing when a pending run is
 * already due at or before it, or when nothing is open.
 */
export async function scheduleSupportSla(
  tx: Tx,
  tenantId: string,
  deps: Pick<ApiDeps, 'enqueueJob'>,
): Promise<Date | null> {
  const next = await sql<{ due_at: Date | string | null }>`
    select min(due_at) as due_at from support_ticket
     where status in ('OPEN', 'IN_PROGRESS') and breached_at is null`.execute(tx);
  const due = next.rows[0]?.due_at ? toDate(next.rows[0].due_at) : null;
  if (!due) return null;
  const pending = await sql<{ id: string }>`
    select id from job_queue
     where tenant_id = ${tenantId} and job_type = ${SUPPORT_SLA_JOB} and status = 'PENDING' and run_at <= ${due}
     limit 1`.execute(tx);
  if (pending.rows.length > 0) return null;
  await deps.enqueueJob?.(tx, tenantId, SUPPORT_SLA_JOB, {}, due);
  return due;
}

/** The job-queue handler: sweep, then book the next run (the queue has no scheduler of its own). */
export function createSupportSlaJobHandler(
  deps: ApiDeps,
): (tx: Tx, tenantId: string, payload: Record<string, unknown>) => Promise<void> {
  return async (tx, tenantId) => {
    await sweepSupportBreaches(tx, tenantId, deps);
    await scheduleSupportSla(tx, tenantId, deps);
  };
}
