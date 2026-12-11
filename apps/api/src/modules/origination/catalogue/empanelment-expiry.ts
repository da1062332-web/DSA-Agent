// F-03 lender agreement expiry (owner: Dipanshu; migration 0126). A DSA may send cases to a lender only while its agreement (the empanelment,
// with its DSA code) is valid. Until now the status changed only by hand, so an agreement whose end date had passed still said ACTIVE.
//
// The nightly job, per tenant:
//   1. marks every ACTIVE or SUSPENDED empanelment whose end date has passed EXPIRED, with an audit event and an outbox event
//      (empanelment.expired) in the same transaction;
//   2. raises one task for the owner 60, 30 and 7 days before an agreement ends. The task's idempotency key is
//      emp-expiry:{empanelment}:{end date}:{days}, so each reminder exists once; renewing (a new end date) makes new reminders possible.
//      Only the nearest threshold is raised: an agreement entered with 5 days left gets the 7-day reminder, not three at once.
// Dates are India business dates taken from ctx.now; the job never reads the clock itself (the handler builds ctx at the boundary).
// Lender-case creation and submission also refuse an agreement whose dates do not cover today (EMPANELMENT_INACTIVE), whether or not this job
// has run yet: the job keeps the status honest and reminds people, the check is what stops the case.
import { AppError, type RequestContext, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';

export const EMPANELMENT_EXPIRY_JOB = 'EMPANELMENT_EXPIRY';
/** Days before the end date at which the owner is reminded, nearest last. */
export const EXPIRY_REMINDER_DAYS = [60, 30, 7] as const;
/** Role asked for agreement expiry reminders: the Owner (M-183 merged Tenant administrator into Owner). */
export const EXPIRY_REMINDER_ROLES = ['ROLE-ORG-OWNER'] as const;
export const EXPIRY_ACTOR = 'SYSTEM:empanelment-expiry';

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;

/** The India business date (YYYY-MM-DD) of an instant. */
export const indiaDate = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** Whole days from `today` to `endDate` (both YYYY-MM-DD); 0 on the last valid day, negative once it has passed. */
export const daysUntil = (endDate: string, today: string): number =>
  Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);

/** The reminder due for an agreement `daysLeft` days from its end: the nearest threshold it has reached, or null. */
export function reminderThreshold(daysLeft: number): (typeof EXPIRY_REMINDER_DAYS)[number] | null {
  if (daysLeft < 0) return null;
  let due: (typeof EXPIRY_REMINDER_DAYS)[number] | null = null;
  for (const d of EXPIRY_REMINDER_DAYS) if (daysLeft <= d) due = d;
  return due;
}

/** Whether an agreement's dates cover `on` (YYYY-MM-DD). The end date is inclusive; a null end never ends. */
export const coversDate = (validFrom: string, validTo: string | null, on: string): boolean =>
  validFrom <= on && (validTo === null || on <= validTo);

/** The next nightly run: 00:30 India time after `now`. */
export function nextNightlyRun(now: Date): Date {
  const today = indiaDate(now);
  const at = new Date(Date.parse(`${today}T00:30:00.000Z`) - IST_OFFSET_MS);
  return at.getTime() > now.getTime() ? at : new Date(at.getTime() + DAY_MS);
}

/** The job runs with no user behind it: a service principal with no grants (TaskPort needs none), as the other sweeps do. */
export function expiryContext(tenantId: string, now: Date): RequestContext {
  return {
    principal: {
      kind: 'SERVICE',
      id: EXPIRY_ACTOR,
      tenantId,
      primaryBranchId: null,
      managedTeamMemberIds: [],
      queueIds: [],
      grants: [],
      authTime: null,
    },
    correlationId: 'empanelment_expiry',
    now,
  };
}

type ExpiryDeps = Pick<ApiDeps, 'audit' | 'outboxPort' | 'taskPort' | 'userDirectory' | 'userDirectoryPort'>;

interface AgreementRow {
  id: string;
  lender_id: string;
  lender_name: string;
  dsa_code: string;
  status: string;
  valid_to: string;
}

/** Who is reminded: the first DSA owner, else the first tenant administrator, with the branch the task is filed under. */
async function reminderRecipient(
  tx: Tx,
  deps: ExpiryDeps,
): Promise<{ userId: string; branchId: string } | null> {
  const directory = deps.userDirectoryPort ?? deps.userDirectory;
  if (!directory?.listTenantUsersWithRole) return null;
  for (const role of EXPIRY_REMINDER_ROLES) {
    for (const u of await directory.listTenantUsersWithRole(tx, role)) {
      const user = await directory.getUser(tx, u.userId);
      if (user && user.status === 'ACTIVE' && user.primaryBranchId) {
        return { userId: user.userId, branchId: user.primaryBranchId };
      }
    }
  }
  return null;
}

/** Fixed wording: the lender's name and the DSA code are business data, never personal data. */
export const reminderTitle = (lenderName: string, dsaCode: string, validTo: string, days: number): string =>
  `Lender agreement ${dsaCode} with ${lenderName.slice(0, 80)} ends on ${validTo} (${days}-day reminder): renew it or plan for the stop`;

export async function sweepEmpanelmentExpiry(
  tx: Tx,
  ctx: RequestContext,
  deps: ExpiryDeps,
): Promise<{ expired: number; reminders: number; undelivered: number }> {
  const today = indiaDate(ctx.now);

  // 1. Past the end date: EXPIRED, in one statement that selects and marks, so a second run (or a second worker) marks nothing twice.
  const expired = (
    await sql<{ id: string; lender_id: string; dsa_code: string; status_before: string; valid_to: string }>`
      update empanelment e
         set status = 'EXPIRED', updated_by = ${EXPIRY_ACTOR}
        from (select id, status as status_before from empanelment
               where status in ('ACTIVE', 'SUSPENDED') and not upper_inf(valid_range)
                 and upper(valid_range) <= ${today}::date
               for update) b
       where e.id = b.id
       returning e.id, e.lender_id, e.dsa_code, b.status_before, (upper(e.valid_range) - 1)::text as valid_to`.execute(
      tx,
    )
  ).rows;
  for (const e of expired) {
    await deps.audit.record(tx, ctx, {
      action: 'empanelment.expired',
      entityType: 'EMPANELMENT',
      entityId: e.id,
      before: { status: e.status_before },
      after: { status: 'EXPIRED', validTo: e.valid_to, automatic: true },
    });
    await deps.outboxPort?.emit(tx, ctx, {
      type: 'empanelment.expired',
      subject: { type: 'EMPANELMENT', id: e.id },
      data: { empanelmentId: e.id, lenderId: e.lender_id, dsaCode: e.dsa_code, validTo: e.valid_to },
    });
  }

  // 2. Ending within 60 days: one reminder per threshold.
  const ending = (
    await sql<AgreementRow>`
      select e.id, e.lender_id, l.name as lender_name, e.dsa_code, e.status, (upper(e.valid_range) - 1)::text as valid_to
        from empanelment e join lender l on l.id = e.lender_id
       where e.status = 'ACTIVE' and not upper_inf(e.valid_range)
         and upper(e.valid_range) - 1 between ${today}::date and ${today}::date + ${EXPIRY_REMINDER_DAYS[0]}::int
       order by e.id`.execute(tx)
  ).rows;
  let reminders = 0;
  let undelivered = 0;
  if (ending.length > 0 && deps.taskPort) {
    const recipient = await reminderRecipient(tx, deps);
    if (!recipient) {
      // No active owner or tenant admin with a primary branch (a task must be filed under a branch): say so rather than drop it quietly.
      // Tenant id and a count only, no names. The owner's Home card still lists these agreements.
      undelivered = ending.length;
      console.warn(
        `empanelment-expiry: tenant ${ctx.principal.tenantId} has ${undelivered} agreement(s) ending within ` +
          `${EXPIRY_REMINDER_DAYS[0]} days but no active ${EXPIRY_REMINDER_ROLES.join(' or ')} with a primary branch; no reminder task raised`,
      );
    } else {
      for (const a of ending) {
        const days = reminderThreshold(daysUntil(a.valid_to, today));
        if (days === null) continue;
        try {
          const created = await deps.taskPort.createTask(tx, ctx, {
            type: 'REVIEW',
            title: reminderTitle(a.lender_name, a.dsa_code, a.valid_to, days),
            owner: { userId: recipient.userId },
            linked: { type: 'LENDER', id: a.lender_id, branchId: recipient.branchId },
            priority: days <= 7 ? 'HIGH' : 'MEDIUM',
            // Due a week before the end, or on the last day when that is sooner: time to renew before cases stop.
            dueAt: new Date(
              Math.max(
                ctx.now.getTime() + DAY_MS,
                Date.parse(`${a.valid_to}T12:00:00Z`) - Math.min(days, 7) * DAY_MS,
              ),
            ).toISOString(),
            idempotencyKey: `emp-expiry:${a.id}:${a.valid_to}:${days}`,
          });
          if (!created.replayed) reminders++;
        } catch (e) {
          // The reminder already exists under another owner or branch (the owner changed): it is still single, so nothing to do.
          if (e instanceof AppError && e.code === 'IDEMPOTENCY_KEY_REUSED') continue;
          throw e;
        }
      }
    }
  }
  return { expired: expired.length, reminders, undelivered };
}

/** The id of a tenant's run for one night (India date of `runAt`): whoever books that night, there is one row. */
export const nightlyJobId = (tenantId: string, runAt: Date): string =>
  `job_empexp_${tenantId}_${indiaDate(runAt).replace(/-/g, '')}`;

/** Books the run at `runAt` under its night's id; a second booking of the same night is a no-op. Returns whether it booked one. */
export async function bookNightlyRun(tx: Tx, tenantId: string, runAt: Date): Promise<boolean> {
  const r = await sql<{ id: string }>`
    insert into job_queue (id, tenant_id, job_type, payload, status, attempts, max_attempts, run_at)
    values (${nightlyJobId(tenantId, runAt)}, ${tenantId}, ${EMPANELMENT_EXPIRY_JOB}, '{}'::jsonb, 'PENDING', 0, 3,
            ${runAt.toISOString()}::timestamptz)
    on conflict (id) do nothing
    returning id`.execute(tx);
  return r.rows.length > 0;
}

/**
 * Books the next nightly run for this tenant unless a live one exists: PENDING, RUNNING, or FAILED with attempts left (the queue retries
 * those). A run that used up its attempts is not live, so saving an agreement restarts a chain that stopped. Returns whether it booked one.
 */
export async function ensureEmpanelmentExpiryScheduled(
  tx: Tx,
  tenantId: string,
  now: Date,
): Promise<boolean> {
  const live = await sql<{ id: string }>`
    select id from job_queue
     where tenant_id = ${tenantId} and job_type = ${EMPANELMENT_EXPIRY_JOB}
       and (status in ('PENDING', 'RUNNING') or (status = 'FAILED' and attempts < max_attempts))
     limit 1`.execute(tx);
  if (live.rows.length > 0) return false;
  return bookNightlyRun(tx, tenantId, nextNightlyRun(now));
}

/**
 * The job-queue handler. Tomorrow night's run is booked FIRST, in its own short transaction, so it survives this run failing: the queue rolls
 * a failed handler back (and retries it up to three times), which would otherwise take the booking with it and end the chain for good. The
 * night's id makes the booking single however many attempts or workers make it.
 */
export function createEmpanelmentExpiryJobHandler(
  deps: ApiDeps,
): (tx: Tx, tenantId: string, payload: Record<string, unknown>) => Promise<void> {
  return async (tx, tenantId) => {
    // The one place the clock is read: the job's context. Everything below takes its dates from ctx.now.
    const ctx = expiryContext(tenantId, new Date());
    await deps.txRunner.withTenantTx(ctx, (own) => bookNightlyRun(own, tenantId, nextNightlyRun(ctx.now)));
    await sweepEmpanelmentExpiry(tx, ctx, deps);
  };
}
