// apps/api/src/modules/reporting/mis/schedule.ts — P4-05 standard MIS extracts (owner: Bhushan, guest work in MOD-RPT, folder owner
// Dipanshu). A report schedule for an MIS report is delivered by email: the REPORT_SCHEDULE_DELIVERY job builds the CSV at 09:00 IST
// (daily; Monday for weekly; the 1st for monthly), emails it to each recipient through ChannelProviderPort, and books its own next run.
//
// What a scheduled extract may contain is fixed when the schedule is created: the creator's scope (branches, or own records) is
// stored with it, so a branch manager's weekly report never widens to the tenant when the job runs with no user behind it. The job
// stops (and deactivates the schedule) when the creator is no longer an active user.
import {
  AppError,
  MIS_EMAIL_ATTACHMENT_MAX_BYTES,
  MIS_REPORTS,
  MisScheduleFiltersSchema,
  type CreateReportScheduleDto,
  type MisReportCode,
  type MisScheduleFilters,
  type RequestContext,
  type ScheduleFrequency,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { ZodError } from 'zod';
import type { ApiDeps } from '../../types';
import type { ReportScheduleRow } from '../types';
import type { MisScope } from './definitions';
import {
  auditMisExtract,
  authorizeMisExtract,
  istDate,
  misCsvBuffer,
  misFilename,
  resolveMisQuery,
  resolveMisScope,
} from './extract';

export const REPORT_SCHEDULE_JOB = 'REPORT_SCHEDULE_DELIVERY';

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;
/** Delivery time: 09:00 IST, i.e. 03:30 UTC. */
const DELIVERY_MINUTE_OF_DAY_IST = 9 * 60;

const istParts = (d: Date) => {
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    dow: shifted.getUTCDay(),
  };
};
const istInstant = (y: number, m: number, day: number) =>
  new Date(Date.UTC(y, m, day, 0, DELIVERY_MINUTE_OF_DAY_IST) - IST_OFFSET_MS);

/** The first delivery time strictly after `after`: daily at 09:00 IST, weekly on Monday, monthly on the 1st. */
export function nextDeliveryAt(frequency: ScheduleFrequency, after: Date): Date {
  const p = istParts(after);
  if (frequency === 'MONTHLY') {
    const thisMonth = istInstant(p.y, p.m, 1);
    return thisMonth > after ? thisMonth : istInstant(p.y, p.m + 1, 1);
  }
  for (let i = 0; i <= 7; i++) {
    const candidate = istInstant(p.y, p.m, p.day + i);
    if (candidate <= after) continue;
    if (frequency === 'DAILY') return candidate;
    if (istParts(candidate).dow === 1) return candidate;
  }
  throw new Error('unreachable: a Monday falls within eight days');
}

/** The period that ended before a delivery: yesterday, the previous Monday-to-Sunday week, or the previous month (IST dates). */
export function previousPeriod(frequency: ScheduleFrequency, runAt: Date): { from: string; to: string } {
  const today = istDate(runAt);
  const todayUtc = Date.parse(`${today}T00:00:00Z`);
  const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  if (frequency === 'DAILY') return { from: dateOf(todayUtc - DAY_MS), to: dateOf(todayUtc - DAY_MS) };
  if (frequency === 'WEEKLY') {
    const dow = new Date(todayUtc).getUTCDay(); // 0 Sunday … 6 Saturday
    const thisMonday = todayUtc - ((dow + 6) % 7) * DAY_MS;
    return { from: dateOf(thisMonday - 7 * DAY_MS), to: dateOf(thisMonday - DAY_MS) };
  }
  const d = new Date(todayUtc);
  const firstThisMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const firstPrevMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
  return { from: dateOf(firstPrevMonth), to: dateOf(firstThisMonth - DAY_MS) };
}

/** WIP and SUD are snapshots: a run without a stored period covers everything open now. */
const SNAPSHOT_REPORTS: MisReportCode[] = ['RPT_WIP', 'RPT_SUD'];

/** Stored in report_schedule.filters next to the user's filters; never accepted from a request (the filter schema is strict). */
const SCOPE_KEY = '_scope';

function readStoredScope(filters: Record<string, unknown>): MisScope | null {
  const s = filters[SCOPE_KEY] as { branchIds?: unknown; ownerIds?: unknown } | undefined;
  if (!s || typeof s !== 'object') return null;
  const list = (v: unknown): string[] | null | undefined =>
    v === null
      ? null
      : Array.isArray(v) && v.every((x) => typeof x === 'string')
        ? (v as string[])
        : undefined;
  const branchIds = list(s.branchIds);
  const ownerIds = list(s.ownerIds);
  if (branchIds === undefined || ownerIds === undefined) return null;
  return { branchIds, ownerIds };
}

const userFilters = (filters: Record<string, unknown>): Record<string, unknown> => {
  const { [SCOPE_KEY]: _ignored, ...rest } = filters;
  return rest;
};

function parseScheduleFilters(raw: Record<string, unknown>): MisScheduleFilters {
  try {
    return MisScheduleFiltersSchema.parse(raw);
  } catch (err) {
    if (err instanceof ZodError) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'Request validation failed',
        err.issues.map((i) => ({ field: `filters.${i.path.join('.')}`, issue: i.message })),
      );
    }
    throw err;
  }
}

/**
 * POST /v1/report-schedules for an MIS report: report.schedule plus the extract permissions, filters checked against the report,
 * the creator's scope stored with the schedule, and the first delivery booked.
 */
export async function createMisSchedule(
  tx: Tx,
  ctx: RequestContext,
  deps: Pick<ApiDeps, 'enqueueJob' | 'audit'>,
  repo: { createReportSchedule(tx: Tx, row: ReportScheduleRow): Promise<ReportScheduleRow> },
  code: MisReportCode,
  dto: CreateReportScheduleDto,
  newId: (prefix: string) => string,
): Promise<ReportScheduleRow> {
  const grants = ctx.principal.grants.map((g) => g.code);
  if (!grants.some((c) => c === 'report.schedule' || c === 'report.manage' || c === 'config.manage')) {
    throw AppError.of('FORBIDDEN', 'Principal does not have report.schedule permission.');
  }
  authorizeMisExtract(ctx);
  const filters = parseScheduleFilters(dto.filters ?? {});
  const scope = resolveMisScope(ctx);
  // Refuses a lender filter on a report without one and a branch outside the creator's scope, exactly as a download would.
  resolveMisQuery(ctx.principal.tenantId, code, filters, scope, ctx.now);

  const now = ctx.now;
  const nextRun = nextDeliveryAt(dto.frequency, now);
  const row = await repo.createReportSchedule(tx, {
    id: newId('sch'),
    tenant_id: ctx.principal.tenantId,
    report_code: code,
    frequency: dto.frequency,
    filters: { ...filters, [SCOPE_KEY]: scope },
    recipient_emails: dto.recipientEmails,
    recipient_scope: scope.branchIds || scope.ownerIds ? 'BRANCH' : dto.recipientScope,
    created_by: ctx.principal.id,
    is_active: true,
    last_run_at: null,
    next_run_at: nextRun.toISOString(),
    created_at: now.toISOString(),
  });
  if (!deps.enqueueJob)
    throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Scheduled delivery is not available on this server.');
  await deps.enqueueJob(
    tx,
    ctx.principal.tenantId,
    REPORT_SCHEDULE_JOB,
    { scheduleId: row.id, runAt: row.next_run_at },
    nextRun,
  );
  await deps.audit.record(tx, ctx, {
    action: 'report.scheduled',
    entityType: 'REPORT_SCHEDULE',
    entityId: row.id,
    after: {
      reportCode: code,
      frequency: dto.frequency,
      filters,
      recipients: dto.recipientEmails.length,
      nextRunAt: row.next_run_at,
    },
    permissionUsed: 'report.schedule',
  });
  return row;
}

function serviceContext(tenantId: string, correlationId: string, now: Date): RequestContext {
  return {
    principal: {
      kind: 'SERVICE',
      id: 'SYSTEM:report-schedule',
      tenantId,
      primaryBranchId: null,
      managedTeamMemberIds: [],
      queueIds: [],
      grants: [],
      authTime: null,
    },
    correlationId,
    now,
  };
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

/** "a***z@example.com": recipients are named in the audit record only masked. */
const maskAddress = (email: string) => {
  const [name = '', domain = ''] = email.split('@');
  return `${name.charAt(0)}***@${domain}`;
};

export interface DeliveryOutcome {
  delivered: boolean;
  reason?: 'INACTIVE' | 'NOT_MIS' | 'STALE' | 'CREATOR_INACTIVE' | 'BAD_SCOPE';
  rowCount?: number;
  accepted?: number;
}

/** One delivery of one schedule. Exported for tests; the job handler below wraps it. */
export async function deliverMisSchedule(
  tx: Tx,
  tenantId: string,
  payload: Record<string, unknown>,
  deps: Pick<ApiDeps, 'audit' | 'channelPort' | 'enqueueJob'>,
  now: Date = new Date(),
): Promise<DeliveryOutcome> {
  const scheduleId = typeof payload.scheduleId === 'string' ? payload.scheduleId : '';
  const found = await sql<ReportScheduleRow & { creator_status: string | null }>`
    SELECT s.*, u.status AS creator_status
      FROM report_schedule s
      LEFT JOIN app_user u ON u.tenant_id = s.tenant_id AND u.id = s.created_by
     WHERE s.tenant_id = ${tenantId} AND s.id = ${scheduleId}
     FOR UPDATE OF s`.execute(tx);
  const schedule = found.rows[0];
  if (!schedule || !schedule.is_active) return { delivered: false, reason: 'INACTIVE' };
  const code = schedule.report_code as MisReportCode;
  if (!MIS_REPORTS[code]) return { delivered: false, reason: 'NOT_MIS' };
  // A job booked for an older next_run_at (the schedule was delivered by another job meanwhile) does nothing: one email per run.
  if (typeof payload.runAt === 'string' && iso(schedule.next_run_at) !== iso(payload.runAt)) {
    return { delivered: false, reason: 'STALE' };
  }
  const ctx = serviceContext(tenantId, `rsch_${scheduleId}_${iso(schedule.next_run_at)}`, now);

  const deactivate = async (reason: string) => {
    await sql`UPDATE report_schedule SET is_active = false WHERE tenant_id = ${tenantId} AND id = ${scheduleId}`.execute(
      tx,
    );
    await deps.audit.record(tx, ctx, {
      action: 'report.schedule_stopped',
      entityType: 'REPORT_SCHEDULE',
      entityId: scheduleId,
      reason,
    });
  };
  if (schedule.creator_status !== 'ACTIVE') {
    await deactivate('The person who created the schedule is no longer an active user.');
    return { delivered: false, reason: 'CREATOR_INACTIVE' };
  }
  const stored = (schedule.filters ?? {}) as Record<string, unknown>;
  const scope = readStoredScope(stored);
  const filters = MisScheduleFiltersSchema.safeParse(userFilters(stored));
  if (!scope || !filters.success) {
    await deactivate('The schedule has no readable scope or filters.');
    return { delivered: false, reason: 'BAD_SCOPE' };
  }
  const period =
    filters.data.from || filters.data.to || SNAPSHOT_REPORTS.includes(code)
      ? {}
      : previousPeriod(schedule.frequency, now);
  const effective = { ...filters.data, ...period };
  const query = resolveMisQuery(tenantId, code, effective, scope, now);
  const { buffer, rowCount, truncated } = await misCsvBuffer(tx, code, query, MIS_EMAIL_ATTACHMENT_MAX_BYTES);
  await auditMisExtract(tx, ctx, deps.audit, {
    code,
    filters: effective,
    query,
    channel: 'SCHEDULE',
    entityId: scheduleId,
  });

  const info = MIS_REPORTS[code];
  const periodText =
    query.from || query.to
      ? `${query.from ?? 'start'} to ${query.to ?? query.asOfDate}`
      : `as of ${query.asOfDate}`;
  const body = truncated
    ? `Your scheduled report "${info.title}" (${periodText}) is too large to attach to an email. Download it from Reports > MIS extracts in the CRM.\n\nMobile numbers and email addresses in this report are masked.`
    : `Your scheduled report "${info.title}" (${periodText}) is attached: ${rowCount} row(s).\n\nMobile numbers and email addresses in this report are masked.`;
  const filename = misFilename(code, query);
  let accepted = 0;
  const outcomes: Record<string, string> = {};
  for (const [i, to] of schedule.recipient_emails.entries()) {
    const outcome = deps.channelPort
      ? await deps.channelPort.sendEmail(tx, ctx, {
          to,
          subject: `${info.title} — ${periodText}`,
          body,
          // Stable for this run and recipient, so a retried job cannot email the same report twice (the provider's idempotency key).
          correlationId: `${ctx.correlationId}_${i}`.replace(/[^A-Za-z0-9_.:-]/g, '_'),
          ...(truncated
            ? {}
            : {
                attachments: [
                  { filename, contentType: 'text/csv', contentBase64: buffer.toString('base64') },
                ],
              }),
        })
      : ({ kind: 'NOT_SENT', provider: null, reason: 'NO_ACTIVE_CONNECTION' } as const);
    if (outcome.kind === 'ACCEPTED') accepted++;
    outcomes[maskAddress(to)] = outcome.kind === 'NOT_SENT' ? `NOT_SENT:${outcome.reason}` : outcome.kind;
  }

  const next = nextDeliveryAt(schedule.frequency, now);
  await sql`
    UPDATE report_schedule SET last_run_at = ${now.toISOString()}::timestamptz, next_run_at = ${next.toISOString()}::timestamptz
     WHERE tenant_id = ${tenantId} AND id = ${scheduleId}`.execute(tx);
  await deps.audit.record(tx, ctx, {
    action: 'report.delivered',
    entityType: 'REPORT_SCHEDULE',
    entityId: scheduleId,
    after: {
      reportCode: code,
      rowCount,
      attached: !truncated,
      recipients: outcomes,
      nextRunAt: next.toISOString(),
    },
    externalSideEffect: accepted > 0,
  });
  await deps.enqueueJob?.(tx, tenantId, REPORT_SCHEDULE_JOB, { scheduleId, runAt: next.toISOString() }, next);
  return { delivered: true, rowCount, accepted };
}

/** The job-queue handler (structural type: the job queue is platform's internals). */
export function createReportScheduleJobHandler(
  deps: ApiDeps,
): (tx: Tx, tenantId: string, payload: Record<string, unknown>) => Promise<void> {
  return async (tx, tenantId, payload) => {
    await deliverMisSchedule(tx, tenantId, payload, deps);
  };
}
