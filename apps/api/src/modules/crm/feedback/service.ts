// apps/api/src/modules/crm/feedback/service.ts — owner: Prathamesh (task F-07, customer feedback; built by Bhushan; migration 0177).
//   * Settings: the tenant's switch, the delay after disbursement and the web address the link is built on (config.manage).
//   * Scheduling: when an application becomes DISBURSED, one feedback_request is booked (unique per application) with the branch, RM and lender
//     of that moment, and a FEEDBACK_REQUEST job for `delayDays` later. Nothing is booked while the switch is off.
//   * The job: sends the link through the automatic sender, so consent, opt-out, quiet hours, the approved template and the provider are the
//     send-guard's rules, not repeated here. Channels are tried WhatsApp, then SMS, then email; the first that sends wins. Quiet hours or the
//     hourly cap book the job again; anything else ends the request SKIPPED with its reason.
//   * The public page: a signed single-use link; the answer is one row; a low score with a comment goes to the review list.
//   * The report (report.read, branch scope) and the review list (report.read; deciding needs complaint.create).
import {
  AppError,
  FEEDBACK_LINK_VARIABLE,
  FEEDBACK_QUESTION,
  FEEDBACK_REVIEW_MAX_SCORE,
  FEEDBACK_TEMPLATE_CODE,
  type FeedbackReport,
  type FeedbackReportQuery,
  type FeedbackReportRow,
  type FeedbackReviewItem,
  type FeedbackSettings,
  type ListFeedbackReviewsQuery,
  type MessageChannel,
  type PublicFeedbackView,
  type RequestContext,
  type ReviewFeedbackInput,
  type SubmitFeedbackInput,
  type Tx,
  type UpdateFeedbackSettingsInput,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import { decodeCursor, encodeCursor } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { MAX_RESCHEDULES, type AutomatedSender } from '../messaging/automated-send';
import {
  FEEDBACK_LINK_TTL_DAYS,
  feedbackLinkSigner,
  feedbackTokenHash,
  type FeedbackLinkSigner,
} from './link';

export const FEEDBACK_REQUEST_JOB = 'FEEDBACK_REQUEST';
/** The channels tried, in order. A tenant sends on a channel only if it has an approved `feedback.request` template there. */
export const FEEDBACK_CHANNELS: readonly MessageChannel[] = ['WHATSAPP', 'SMS', 'EMAIL'];
const DAY_MS = 24 * 60 * 60 * 1000;
const nextUlid = monotonicFactory();
/** fbr_ (request) and fbk_ (response) are local prefixes, as partner sign-ups use theirs, so the frozen ID list is not edited. */
const newId = (prefix: 'fbr' | 'fbk') => `${prefix}_${nextUlid()}`;
const SYSTEM_ID = 'SYSTEM:customer-feedback';

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();

export function systemCtx(tenantId: string, correlationId: string, now = new Date()): RequestContext {
  return {
    principal: {
      kind: 'SERVICE',
      id: SYSTEM_ID,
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

// ---- settings -----------------------------------------------------------------------------------------------------------------------

const DEFAULT_SETTINGS: FeedbackSettings = { enabled: false, delayDays: 3, linkBaseUrl: null, version: 0 };

export async function readFeedbackSettings(tx: Tx, tenantId: string): Promise<FeedbackSettings> {
  const r = await sql<Row>`
    select enabled, delay_days, link_base_url, lock_version from feedback_setting where tenant_id = ${tenantId}`.execute(
    tx,
  );
  const row = r.rows[0];
  if (!row) return DEFAULT_SETTINGS;
  return {
    enabled: Boolean(row.enabled),
    delayDays: Number(row.delay_days),
    linkBaseUrl: (row.link_base_url as string | null) ?? null,
    version: Number(row.lock_version),
  };
}

export async function updateFeedbackSettings(
  deps: Pick<ApiDeps, 'audit'>,
  tx: Tx,
  ctx: RequestContext,
  patch: UpdateFeedbackSettingsInput,
  expectedVersion: number,
): Promise<FeedbackSettings> {
  const tenantId = ctx.principal.tenantId;
  await sql`select tenant_id from feedback_setting where tenant_id = ${tenantId} for update`.execute(tx);
  const current = await readFeedbackSettings(tx, tenantId);
  if (current.version !== expectedVersion) {
    throw AppError.of(
      'VERSION_CONFLICT',
      'The feedback settings were changed by someone else. Reload and try again.',
    );
  }
  const next = {
    enabled: patch.enabled ?? current.enabled,
    delayDays: patch.delayDays ?? current.delayDays,
    linkBaseUrl: patch.linkBaseUrl ?? current.linkBaseUrl,
  };
  if (next.enabled && !next.linkBaseUrl) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'Feedback cannot be switched on without the web address its link opens.',
      [{ field: 'linkBaseUrl', issue: 'REQUIRED' }],
    );
  }
  await sql`
    insert into feedback_setting (tenant_id, enabled, delay_days, link_base_url, lock_version, updated_at, updated_by)
    values (${tenantId}, ${next.enabled}, ${next.delayDays}, ${next.linkBaseUrl}, 1, ${ctx.now}, ${ctx.principal.id})
    on conflict (tenant_id) do update
       set enabled = excluded.enabled, delay_days = excluded.delay_days, link_base_url = excluded.link_base_url,
           lock_version = feedback_setting.lock_version + 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by`.execute(
    tx,
  );
  await deps.audit.record(tx, ctx, {
    action: 'feedback_setting.updated',
    entityType: 'feedback_setting',
    entityId: tenantId,
    before: { enabled: current.enabled, delayDays: current.delayDays, linkBaseUrl: current.linkBaseUrl },
    after: next,
    permissionUsed: 'config.manage',
  });
  return readFeedbackSettings(tx, tenantId);
}

// ---- scheduling ---------------------------------------------------------------------------------------------------------------------

/**
 * Books the feedback request of an application that has just been fully disbursed, and its job. Idempotent: a second disbursement event, or a
 * redelivered one, books nothing (one request per application). Returns the request id, or null when nothing was booked.
 */
export async function scheduleFeedback(
  deps: Pick<ApiDeps, 'enqueueJob'>,
  tx: Tx,
  tenantId: string,
  applicationId: string,
  disbursedAt: Date,
): Promise<string | null> {
  const settings = await readFeedbackSettings(tx, tenantId);
  if (!settings.enabled) return null;
  // The application's branch and RM, and the lender of its disbursed case, as they are now. Read once, so the report never reads them again.
  const app = await sql<{ branch_id: string; sales_owner_id: string; lender_id: string | null }>`
    select a.branch_id, a.sales_owner_id,
           (select c.lender_id from lender_case c
             where c.tenant_id = a.tenant_id and c.application_id = a.id
               and c.status in ('DISBURSED', 'PARTIALLY_DISBURSED', 'CLOSED')
             order by c.last_status_at desc nulls last, c.attempt_no desc limit 1) as lender_id
      from loan_application a
     where a.tenant_id = ${tenantId} and a.id = ${applicationId} and a.status = 'DISBURSED'`.execute(tx);
  const row = app.rows[0];
  if (!row) return null;
  const scheduledFor = new Date(disbursedAt.getTime() + settings.delayDays * DAY_MS);
  const expiresAt = new Date(scheduledFor.getTime() + FEEDBACK_LINK_TTL_DAYS * DAY_MS);
  const id = newId('fbr');
  const inserted = await sql<{ id: string }>`
    insert into feedback_request (id, tenant_id, application_id, branch_id, owner_user_id, lender_id, disbursed_at, scheduled_for, expires_at,
                                  updated_by)
    values (${id}, ${tenantId}, ${applicationId}, ${row.branch_id}, ${row.sales_owner_id}, ${row.lender_id}, ${disbursedAt}, ${scheduledFor},
            ${expiresAt}, ${SYSTEM_ID})
    on conflict (tenant_id, application_id) do nothing
    returning id`.execute(tx);
  if (!inserted.rows[0]) return null;
  if (!deps.enqueueJob) {
    throw AppError.of(
      'DEPENDENCY_UNAVAILABLE',
      'The job queue is not available, so feedback cannot be scheduled.',
    );
  }
  await deps.enqueueJob(tx, tenantId, FEEDBACK_REQUEST_JOB, { requestId: id, reschedules: 0 }, scheduledFor);
  return id;
}

/** Whether an outbox event is an application becoming fully disbursed; its application id, or null. */
export function disbursedApplicationOf(event: {
  type: string;
  data: unknown;
  subject: { id: string };
}): string | null {
  if (event.type !== 'application.state_changed') return null;
  const data = (event.data ?? {}) as Record<string, unknown>;
  if (data.to !== 'DISBURSED' || data.from === 'DISBURSED') return null;
  return typeof data.applicationId === 'string' && data.applicationId ? data.applicationId : event.subject.id;
}

// ---- the job ------------------------------------------------------------------------------------------------------------------------

export interface FeedbackJobPayload {
  requestId: string;
  reschedules: number;
}

/** The link a request sends. Deterministic for a request, so a retried job sends the same link under the same message key. */
export function feedbackLinkFor(
  signer: FeedbackLinkSigner,
  baseUrl: string,
  tenantId: string,
  requestId: string,
  expiresAt: Date,
): { token: string; url: string } {
  const token = signer.sign({ t: tenantId, r: requestId, e: Math.floor(expiresAt.getTime() / 1000) });
  return { token, url: `${baseUrl}/feedback/${token}` };
}

/** The message key of one request on one channel: the same key returns the message already sent. */
export const feedbackMessageKey = (requestId: string, channel: MessageChannel): string =>
  `feedback_${requestId}_${channel}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128);

/**
 * Sends one scheduled request, or books it again, or ends it SKIPPED. Runs in the job's tenant transaction; the send itself is the messaging
 * service's own transaction and is idempotent on its key, so a retry after a failure here sends nothing twice.
 */
export async function runFeedbackJob(
  deps: Pick<ApiDeps, 'enqueueJob' | 'audit'>,
  sender: Pick<AutomatedSender, 'send'>,
  tx: Tx,
  tenantId: string,
  payload: FeedbackJobPayload,
  now: Date,
  signer: FeedbackLinkSigner = feedbackLinkSigner(),
): Promise<'SENT' | 'SKIPPED' | 'RESCHEDULED' | 'NOTHING'> {
  const r = await sql<Row>`
    select id, application_id, expires_at from feedback_request
     where tenant_id = ${tenantId} and id = ${payload.requestId} and status = 'SCHEDULED' for update`.execute(
    tx,
  );
  const req = r.rows[0];
  if (!req) return 'NOTHING';
  const ctx = systemCtx(tenantId, `corr_feedback_${payload.requestId}`, now);
  const expiresAt = new Date(
    String(req.expires_at instanceof Date ? req.expires_at.toISOString() : req.expires_at),
  );

  const skip = async (reason: string) => {
    await sql`
      update feedback_request
         set status = 'SKIPPED', skip_reason = ${reason}, lock_version = lock_version + 1, updated_at = ${now}, updated_by = ${SYSTEM_ID}
       where tenant_id = ${tenantId} and id = ${payload.requestId}`.execute(tx);
    await deps.audit.record(tx, ctx, {
      action: 'feedback_request.skipped',
      entityType: 'feedback_request',
      entityId: payload.requestId,
      after: { reason },
    });
    return 'SKIPPED' as const;
  };

  // The switch is read again: a tenant that turns it off stops what is still waiting.
  const settings = await readFeedbackSettings(tx, tenantId);
  if (!settings.enabled) return skip('FEATURE_OFF');
  if (!settings.linkBaseUrl) return skip('NO_LINK_ADDRESS');
  if (expiresAt.getTime() <= now.getTime()) return skip('EXPIRED');

  const link = feedbackLinkFor(signer, settings.linkBaseUrl, tenantId, payload.requestId, expiresAt);
  let lastReason = 'NO_TEMPLATE';
  for (const channel of FEEDBACK_CHANNELS) {
    const result = await sender.send(tx, {
      tenantId,
      subjectType: 'LOAN_APPLICATION',
      subjectId: String(req.application_id),
      applicationId: String(req.application_id),
      channel,
      templateCode: FEEDBACK_TEMPLATE_CODE,
      idempotencyKey: feedbackMessageKey(payload.requestId, channel),
      correlationId: ctx.correlationId,
      now,
      extraVariables: { [FEEDBACK_LINK_VARIABLE]: link.url },
    });
    if (result.kind === 'SENT' && result.status !== 'FAILED') {
      await sql`
        update feedback_request
           set status = 'SENT', token_hash = ${feedbackTokenHash(link.token)}, channel = ${channel}, message_id = ${result.messageId},
               sent_at = ${now}, lock_version = lock_version + 1, updated_at = ${now}, updated_by = ${SYSTEM_ID}
         where tenant_id = ${tenantId} and id = ${payload.requestId}`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'feedback_request.sent',
        entityType: 'feedback_request',
        entityId: payload.requestId,
        after: { channel, messageId: result.messageId },
      });
      return 'SENT';
    }
    if (result.kind === 'RESCHEDULE') {
      if (payload.reschedules >= MAX_RESCHEDULES || !deps.enqueueJob) {
        lastReason = result.reason;
        continue;
      }
      await deps.enqueueJob(
        tx,
        tenantId,
        FEEDBACK_REQUEST_JOB,
        { requestId: payload.requestId, reschedules: payload.reschedules + 1 },
        result.runAt,
      );
      return 'RESCHEDULED';
    }
    // Skipped on this channel (no approved template, no consent, no contact, ...) or the provider refused it: try the next one. A missing
    // template is the least telling reason, so any other one is what the request keeps.
    const reason = result.kind === 'SKIPPED' ? result.reason : 'SEND_FAILED';
    if (reason !== 'NO_TEMPLATE' || lastReason === 'NO_TEMPLATE') lastReason = reason;
  }
  return skip(lastReason);
}

// ---- the public page ----------------------------------------------------------------------------------------------------------------

const INVALID = () => AppError.of('LINK_EXPIRED', 'This link is invalid or has expired.');

/** The request a genuine token names, locked when `forUpdate`. Anything else is the same 410. */
async function requestForToken(
  tx: Tx,
  tenantId: string,
  requestId: string,
  token: string,
  forUpdate: boolean,
): Promise<Row> {
  const r = forUpdate
    ? await sql<Row>`select * from feedback_request where tenant_id = ${tenantId} and id = ${requestId} for update`.execute(
        tx,
      )
    : await sql<Row>`select * from feedback_request where tenant_id = ${tenantId} and id = ${requestId}`.execute(
        tx,
      );
  const row = r.rows[0];
  if (!row || row.token_hash !== feedbackTokenHash(token)) throw INVALID();
  if (row.status !== 'SENT' && row.status !== 'ANSWERED') throw INVALID();
  return row;
}

export async function publicFeedbackView(
  tx: Tx,
  tenantId: string,
  requestId: string,
  token: string,
  now: Date,
): Promise<PublicFeedbackView> {
  const row = await requestForToken(tx, tenantId, requestId, token, false);
  const answered = row.status === 'ANSWERED';
  if (!answered && new Date(iso(row.expires_at)).getTime() <= now.getTime()) throw INVALID();
  const t = await sql<{ legal_name: string }>`select legal_name from tenant where id = ${tenantId}`.execute(
    tx,
  );
  return {
    businessName: t.rows[0]?.legal_name ?? null,
    question: FEEDBACK_QUESTION,
    answered,
    expiresAt: iso(row.expires_at),
  };
}

/** Records the customer's one answer. A second answer, an expired link and a wrong token all get 410. */
export async function submitFeedback(
  deps: Pick<ApiDeps, 'audit'>,
  tx: Tx,
  ctx: RequestContext,
  requestId: string,
  token: string,
  input: SubmitFeedbackInput,
): Promise<{ id: string }> {
  const tenantId = ctx.principal.tenantId;
  const row = await requestForToken(tx, tenantId, requestId, token, true);
  if (row.status === 'ANSWERED') {
    throw AppError.of('LINK_EXPIRED', 'This link has already been used. Thank you for your answer.');
  }
  if (new Date(iso(row.expires_at)).getTime() <= ctx.now.getTime()) throw INVALID();
  const comment = input.comment ?? null;
  const reviewState = input.score <= FEEDBACK_REVIEW_MAX_SCORE && comment ? 'TO_REVIEW' : 'NONE';
  const id = newId('fbk');
  await sql`
    insert into feedback_response (id, tenant_id, request_id, score, comment, responded_at, review_state, updated_by)
    values (${id}, ${tenantId}, ${requestId}, ${input.score}, ${comment}, ${ctx.now}, ${reviewState}, ${SYSTEM_ID})`.execute(
    tx,
  );
  await sql`
    update feedback_request
       set status = 'ANSWERED', answered_at = ${ctx.now}, lock_version = lock_version + 1, updated_at = ${ctx.now}, updated_by = ${SYSTEM_ID}
     where tenant_id = ${tenantId} and id = ${requestId}`.execute(tx);
  // The score and whether there was a comment; never the comment itself.
  await deps.audit.record(tx, ctx, {
    action: 'feedback.answered',
    entityType: 'feedback_request',
    entityId: requestId,
    after: { score: input.score, hasComment: comment !== null, reviewState },
  });
  return { id };
}

// ---- reach --------------------------------------------------------------------------------------------------------------------------

const REPORT_CODES = new Set(['report.read', 'report.manage', 'config.manage']);

/** What the caller may see of the feedback: every branch, some branches, or only their own customers (the dashboards' rule). */
export interface FeedbackReach {
  branchIds: string[] | null;
  ownUserId: string | null;
}

export function feedbackReach(ctx: RequestContext): FeedbackReach {
  const grants = ctx.principal.grants.filter((g) => REPORT_CODES.has(g.code));
  if (grants.length === 0) throw AppError.of('FORBIDDEN', 'Reading customer feedback needs report.read.');
  if (grants.some((g) => g.scope === 'TENANT')) return { branchIds: null, ownUserId: null };
  const branches = new Set<string>();
  for (const g of grants) {
    if (g.scope !== 'BRANCH') continue;
    for (const b of g.branchIds) branches.add(b);
    if (g.branchIds.length === 0 && ctx.principal.primaryBranchId)
      branches.add(ctx.principal.primaryBranchId);
  }
  if (branches.size > 0) return { branchIds: [...branches].sort(), ownUserId: null };
  return { branchIds: null, ownUserId: ctx.principal.id };
}

const reachSql = (reach: FeedbackReach) =>
  reach.branchIds
    ? sql`r.branch_id = any(${reach.branchIds})`
    : reach.ownUserId
      ? sql`r.owner_user_id = ${reach.ownUserId}`
      : sql`true`;

// ---- the report ---------------------------------------------------------------------------------------------------------------------

const MONTH_TZ = 'Asia/Kolkata';

function emptyRow(key: string, label: string): FeedbackReportRow {
  return {
    key,
    label,
    sent: 0,
    responses: 0,
    average: null,
    distribution: Array.from({ length: 11 }, () => 0),
    promoters: 0,
    passives: 0,
    detractors: 0,
    nps: null,
  };
}

/** Fills the derived fields of a row from its distribution. */
export function finishRow(row: FeedbackReportRow): FeedbackReportRow {
  const responses = row.distribution.reduce((a, b) => a + b, 0);
  const sum = row.distribution.reduce((a, n, score) => a + n * score, 0);
  const promoters = row.distribution[9]! + row.distribution[10]!;
  const passives = row.distribution[7]! + row.distribution[8]!;
  const detractors = responses - promoters - passives;
  return {
    ...row,
    responses,
    average: responses ? (Math.round((sum / responses) * 10) / 10).toFixed(1) : null,
    promoters,
    passives,
    detractors,
    nps: responses ? Math.round(((promoters - detractors) / responses) * 100) : null,
  };
}

export async function feedbackReport(
  tx: Tx,
  ctx: RequestContext,
  q: FeedbackReportQuery,
): Promise<FeedbackReport> {
  const reach = feedbackReach(ctx);
  const sentKey =
    q.groupBy === 'BRANCH'
      ? sql`r.branch_id`
      : q.groupBy === 'RM'
        ? sql`r.owner_user_id`
        : q.groupBy === 'LENDER'
          ? sql`coalesce(r.lender_id, '')`
          : sql`to_char(r.sent_at at time zone ${MONTH_TZ}, 'YYYY-MM')`;
  const answerKey =
    q.groupBy === 'MONTH' ? sql`to_char(s.responded_at at time zone ${MONTH_TZ}, 'YYYY-MM')` : sentKey;
  // Dates are India dates, inclusive.
  const sentFrom = q.from
    ? sql`and r.sent_at >= (${q.from}::date)::timestamp at time zone ${MONTH_TZ}`
    : sql``;
  const sentTo = q.to ? sql`and r.sent_at < (${q.to}::date + 1)::timestamp at time zone ${MONTH_TZ}` : sql``;
  const ansFrom = q.from
    ? sql`and s.responded_at >= (${q.from}::date)::timestamp at time zone ${MONTH_TZ}`
    : sql``;
  const ansTo = q.to
    ? sql`and s.responded_at < (${q.to}::date + 1)::timestamp at time zone ${MONTH_TZ}`
    : sql``;

  const sent = await sql<{ key: string; n: number }>`
    select ${sentKey} as key, count(*)::int as n from feedback_request r
     where r.sent_at is not null and ${reachSql(reach)} ${sentFrom} ${sentTo}
     group by 1`.execute(tx);
  const answers = await sql<{ key: string; score: number; n: number }>`
    select ${answerKey} as key, s.score::int as score, count(*)::int as n
      from feedback_response s join feedback_request r on r.tenant_id = s.tenant_id and r.id = s.request_id
     where ${reachSql(reach)} ${ansFrom} ${ansTo}
     group by 1, 2`.execute(tx);

  const rows = new Map<string, FeedbackReportRow>();
  const total = emptyRow('ALL', 'All');
  const rowOf = (key: string) => {
    let row = rows.get(key);
    if (!row) rows.set(key, (row = emptyRow(key, key)));
    return row;
  };
  for (const s of sent.rows) {
    rowOf(s.key).sent += s.n;
    total.sent += s.n;
  }
  for (const a of answers.rows) {
    rowOf(a.key).distribution[a.score]! += a.n;
    total.distribution[a.score]! += a.n;
  }

  const labels = await labelsFor(tx, q.groupBy, [...rows.keys()]);
  const out = [...rows.values()]
    .map((row) => finishRow({ ...row, label: labels.get(row.key) ?? row.label }))
    .sort((a, b) => (q.groupBy === 'MONTH' ? b.key.localeCompare(a.key) : a.label.localeCompare(b.label)));
  return { groupBy: q.groupBy, rows: out, total: finishRow(total) };
}

async function labelsFor(
  tx: Tx,
  groupBy: FeedbackReportQuery['groupBy'],
  keys: string[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  if (keys.length === 0 || groupBy === 'MONTH') return labels;
  if (groupBy === 'LENDER') labels.set('', 'No lender recorded');
  const ids = keys.filter(Boolean);
  if (ids.length === 0) return labels;
  const r =
    groupBy === 'BRANCH'
      ? await sql<{
          id: string;
          label: string;
        }>`select id, name as label from branch where id = any(${ids})`.execute(tx)
      : groupBy === 'RM'
        ? await sql<{
            id: string;
            label: string;
          }>`select id, display_name as label from app_user where id = any(${ids})`.execute(tx)
        : await sql<{
            id: string;
            label: string;
          }>`select id, name as label from lender where id = any(${ids})`.execute(tx);
  for (const row of r.rows) labels.set(row.id, row.label);
  return labels;
}

// ---- the review list ----------------------------------------------------------------------------------------------------------------

const toReviewItem = (r: Row): FeedbackReviewItem => ({
  id: String(r.id),
  applicationId: String(r.application_id),
  branchId: String(r.branch_id),
  ownerUserId: String(r.owner_user_id),
  lenderId: (r.lender_id as string | null) ?? null,
  score: Number(r.score),
  comment: String(r.comment ?? ''),
  respondedAt: iso(r.responded_at),
  reviewState: r.review_state as FeedbackReviewItem['reviewState'],
  complaintId: (r.complaint_id as string | null) ?? null,
  reviewReason: (r.review_reason as string | null) ?? null,
  version: Number(r.lock_version),
});

const REVIEW_COLUMNS = sql`s.id, s.score, s.comment, s.responded_at, s.review_state, s.complaint_id, s.review_reason, s.lock_version,
                           r.application_id, r.branch_id, r.owner_user_id, r.lender_id`;

export async function listFeedbackReviews(
  tx: Tx,
  ctx: RequestContext,
  q: ListFeedbackReviewsQuery,
): Promise<{ data: FeedbackReviewItem[]; meta: { nextCursor: string | null; limit: number } }> {
  const reach = feedbackReach(ctx);
  const cursor = decodeCursor(q.cursor);
  const after = cursor ? sql`and (s.responded_at, s.id) < (${cursor.k}::timestamptz, ${cursor.id})` : sql``;
  const r = await sql<Row>`
    select ${REVIEW_COLUMNS}
      from feedback_response s join feedback_request r on r.tenant_id = s.tenant_id and r.id = s.request_id
     where s.review_state = ${q.state} and ${reachSql(reach)} ${after}
     order by s.responded_at desc, s.id desc
     limit ${q.limit + 1}`.execute(tx);
  const more = r.rows.length > q.limit;
  const page = r.rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    data: page.map(toReviewItem),
    meta: {
      nextCursor: more && last ? encodeCursor(iso(last.responded_at), String(last.id)) : null,
      limit: q.limit,
    },
  };
}

/** Decides one low score: raised as a complaint (naming it) or dismissed (saying why). Out of reach is 404; decided already is 409. */
export async function reviewFeedback(
  deps: Pick<ApiDeps, 'audit' | 'authz'>,
  tx: Tx,
  ctx: RequestContext,
  responseId: string,
  expectedVersion: number,
  input: ReviewFeedbackInput,
): Promise<FeedbackReviewItem> {
  const reach = feedbackReach(ctx);
  const found = await sql<Row>`
    select ${REVIEW_COLUMNS}
      from feedback_response s join feedback_request r on r.tenant_id = s.tenant_id and r.id = s.request_id
     where s.id = ${responseId} and s.review_state <> 'NONE' and ${reachSql(reach)}
     for update of s`.execute(tx);
  const row = found.rows[0];
  if (!row) throw AppError.of('NOT_FOUND', 'Feedback not found.');
  deps.authz.requirePermission(ctx, 'complaint.create');
  if (Number(row.lock_version) !== expectedVersion) {
    throw AppError.of('VERSION_CONFLICT', 'This feedback was changed by someone else. Reload and try again.');
  }
  if (row.review_state !== 'TO_REVIEW') {
    throw AppError.of('INVALID_STATE', 'This feedback has already been reviewed.');
  }
  const updated = await sql<Row>`
    update feedback_response s
       set review_state = ${input.outcome},
           complaint_id = ${input.outcome === 'RAISED' ? input.complaintId : null},
           review_reason = ${input.outcome === 'DISMISSED' ? input.reason : null},
           reviewed_by = ${ctx.principal.id}, reviewed_at = ${ctx.now},
           lock_version = s.lock_version + 1, updated_at = ${ctx.now}, updated_by = ${ctx.principal.id}
      from feedback_request r
     where s.id = ${responseId} and r.tenant_id = s.tenant_id and r.id = s.request_id
     returning ${REVIEW_COLUMNS}`.execute(tx);
  await deps.audit.record(tx, ctx, {
    action: input.outcome === 'RAISED' ? 'feedback.raised_as_complaint' : 'feedback.dismissed',
    entityType: 'feedback_response',
    entityId: responseId,
    before: { reviewState: 'TO_REVIEW' },
    after: { reviewState: input.outcome, complaintId: input.outcome === 'RAISED' ? input.complaintId : null },
    permissionUsed: 'complaint.create',
  });
  return toReviewItem(updated.rows[0]!);
}
