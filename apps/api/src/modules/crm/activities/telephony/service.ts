// apps/api/src/modules/crm/activities/telephony/service.ts — owner: Bhushan (task P4-14 telephony dialler; migration 0117).
// A call is an interaction, so the dialler lives with activities and ends in a CALL activity.
//
//   startCall        telephony.call with a scope covering the lead or customer; the agent's registered phone; an open lead; active CONTACT or
//                    LOAN_PROCESSING consent. The call row is written first (Idempotency-Key), then the provider is asked in a second
//                    transaction, so a failed provider never leaves a call that was placed without a row, and a repeated press places one call.
//                    Recorded only with CALL_RECORDING consent.
//   applyCallback    a verified provider event, once (telephony_call_event): moves the call, and on its end writes the CALL activity with the
//                    outcome mapped to the existing codes and the duration. A missed call or an IVR choice is logged and becomes a lead through
//                    LeadIntakePort when the connection names a branch for such leads.
//   recordingLink    call_recording.read with a scope covering the call's subject: a link that opens the recording for five minutes. Issuing
//                    it and opening it are both audited.
//   agent numbers    Settings > Telephony (settings.manage or config.manage): the phone each user takes calls on. Read masked.
//
// No number is logged, returned in full or put in an audit or outbox payload; a call row keeps the customer's number masked only.
//
// EXISTING EXCEPTION to the module-boundary rule, as in activity-service.ts (findSubjectInDb): this file reads app.lead, app.customer,
// app.customer_contact_point and app.consent_record, the tables of the same lane (leads, customers and consent, owner Bhushan), to find the
// subject, its number and its consent. The proper replacement is a read port in @dsa/contracts; no other file in activities may read them.
import crypto from 'node:crypto';
import {
  AppError,
  CONTACT_HOURS_DEFAULT_TIMEZONE,
  CONTACT_HOURS_TEXT,
  isOutsideContactHours,
  maskMobile,
  RECORDING_LINK_TTL_SECONDS,
  TERMINAL_CALL_STATUSES,
  type ActivityOutcomeCode,
  type AgentNumberDto,
  type MyAgentNumberDto,
  type PermissionCode,
  type PutAgentNumberRequest,
  type RecordingLinkDto,
  type RequestContext,
  type StartCallRequest,
  type TelephonyCallbackInput,
  type TelephonyCallDto,
  type TelephonyCallStatus,
  type TelephonySubjectType,
  type Tx,
} from '@dsa/contracts';
import { withIdempotency } from '@dsa/kernel';
import { sql } from 'kysely';
import type { ApiDeps } from '../../../types';

type Row = Record<string, unknown>;

const iso = (v: unknown): string | null =>
  v ? (v instanceof Date ? v : new Date(String(v))).toISOString() : null;

export function toCallDto(r: Row): TelephonyCallDto {
  return {
    id: String(r.id),
    direction: r.direction as TelephonyCallDto['direction'],
    status: r.status as TelephonyCallStatus,
    provider: String(r.provider),
    subjectType: (r.subject_type as TelephonySubjectType | null) ?? null,
    subjectId: (r.subject_id as string | null) ?? null,
    agentUserId: (r.agent_user_id as string | null) ?? null,
    agentNumberMasked: (r.agent_number_masked as string | null) ?? null,
    customerNumberMasked: (r.customer_number_masked as string | null) ?? null,
    outcomeCode: (r.outcome_code as string | null) ?? null,
    startedAt: iso(r.started_at),
    answeredAt: iso(r.answered_at),
    endedAt: iso(r.ended_at),
    durationSeconds: r.duration_s === null || r.duration_s === undefined ? null : Number(r.duration_s),
    activityId: (r.activity_id as string | null) ?? null,
    leadId: (r.lead_id as string | null) ?? null,
    recordingAvailable: r.recording_ref !== null && r.recording_ref !== undefined,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    lockVersion: Number(r.lock_version ?? 0),
  };
}

const toAgentDto = (r: Row): AgentNumberDto => ({
  id: String(r.id),
  userId: String(r.user_id),
  numberMasked: maskMobile(String(r.phone_e164)) ?? '******',
  status: r.status as AgentNumberDto['status'],
  updatedAt: iso(r.updated_at)!,
  lockVersion: Number(r.lock_version ?? 0),
});

/** The provider's word for how a call ended, as the existing activity outcome codes say it. */
export function outcomeFor(status: TelephonyCallStatus, durationSeconds: number | null): ActivityOutcomeCode {
  if (status === 'COMPLETED') return durationSeconds === 0 ? 'NO_ANSWER' : 'CONNECTED';
  if (status === 'NO_ANSWER') return 'NO_ANSWER';
  if (status === 'BUSY') return 'BUSY';
  return 'OTHER';
}

const isTerminal = (s: string) => (TERMINAL_CALL_STATUSES as readonly string[]).includes(s);

// ── Scope ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Subject {
  type: TelephonySubjectType;
  id: string;
  branchId: string | null;
  ownerUserId: string | null;
  state: string | null;
}

/** True when one of the caller's grants for `code` covers the subject (TENANT, BRANCH, TEAM or OWN), as ActivityService.covers decides. */
export function grantCovers(
  ctx: RequestContext,
  code: PermissionCode,
  subject: Pick<Subject, 'branchId' | 'ownerUserId'> | null,
): boolean {
  const p = ctx.principal;
  for (const g of p.grants.filter((x) => x.code === code)) {
    if (g.scope === 'TENANT') return true;
    if (!subject) continue;
    if (g.scope === 'BRANCH') {
      const branches = new Set([...(g.branchIds ?? []), ...(p.primaryBranchId ? [p.primaryBranchId] : [])]);
      if (subject.branchId && branches.has(subject.branchId)) return true;
    }
    if (g.scope === 'TEAM') {
      const team = new Set([p.id, ...(p.managedTeamMemberIds ?? [])]);
      if (subject.ownerUserId && team.has(subject.ownerUserId)) return true;
    }
    if (g.scope === 'OWN' && subject.ownerUserId === p.id) return true;
  }
  return false;
}

const holds = (ctx: RequestContext, ...codes: PermissionCode[]) =>
  ctx.principal.grants.some((g) => codes.includes(g.code));

async function findSubject(tx: Tx, type: TelephonySubjectType, id: string): Promise<Subject | null> {
  if (type === 'LEAD') {
    const r =
      await sql<Row>`select id, branch_id, owner_user_id, state from app.lead where id = ${id}`.execute(tx);
    const row = r.rows[0];
    return row
      ? {
          type,
          id,
          branchId: (row.branch_id as string) ?? null,
          ownerUserId: (row.owner_user_id as string) ?? null,
          state: String(row.state),
        }
      : null;
  }
  // A customer's owner is the user who created it, as the customers module scopes it (isCustomerInScope): without this an RM limited
  // to their own records could open their customer but not its call log (role test 2026-12-09).
  const r = await sql<Row>`select id, home_branch_id, created_by from app.customer where id = ${id}`.execute(tx);
  const row = r.rows[0];
  return row
    ? {
        type,
        id,
        branchId: (row.home_branch_id as string) ?? null,
        ownerUserId: (row.created_by as string) ?? null,
        state: null,
      }
    : null;
}

/** The number to dial: the lead's own, or the customer's primary mobile (the lead it came from as the fallback). Never logged. */
async function subjectNumber(tx: Tx, subject: Subject): Promise<string | null> {
  if (subject.type === 'LEAD') {
    const r = await sql<{
      mobile_e164: string | null;
    }>`select mobile_e164 from app.lead where id = ${subject.id}`.execute(tx);
    return r.rows[0]?.mobile_e164 ?? null;
  }
  const r = await sql<{ value: string }>`
    select value from app.customer_contact_point
     where customer_id = ${subject.id} and kind = 'MOBILE'
     order by is_primary desc, created_at desc limit 1`.execute(tx);
  if (r.rows[0]) return r.rows[0].value;
  const lead = await sql<{ mobile_e164: string | null }>`
    select mobile_e164 from app.lead where customer_id = ${subject.id} order by created_at desc limit 1`.execute(
    tx,
  );
  return lead.rows[0]?.mobile_e164 ?? null;
}

/**
 * The tenant's time zone, for the contact window (RBI 101N). Read as the messaging send-guard reads it; a tenant with none, or a read that
 * fails, uses the platform default, which is also the zone most tenants have.
 */
async function tenantTimezone(tx: Tx, tenantId: string): Promise<string> {
  try {
    const r = await sql<{
      timezone: string | null;
    }>`select timezone from app.tenant where id = ${tenantId} limit 1`.execute(tx);
    return r.rows[0]?.timezone || CONTACT_HOURS_DEFAULT_TIMEZONE;
  } catch {
    return CONTACT_HOURS_DEFAULT_TIMEZONE;
  }
}

/** Active consent of one of `purposes` on the subject (for a customer, also on a lead that converted into it). */
// A customer's consent is its own record; a consent given on the lead it came from counts only for a purpose the customer has no record
// of at all. So a consent the customer withdrew stays withdrawn even while the old lead's copy is still ACTIVE (UI test 2026-12-04).
async function hasConsent(tx: Tx, subject: Subject, purposes: string[], now: Date): Promise<boolean> {
  const r = await sql<{ n: number }>`
    select count(*)::int as n from app.consent_record c
     where c.status = 'ACTIVE' and c.purpose = any(${purposes}::text[])
       and (c.expires_at is null or c.expires_at > ${now})
       and ((c.subject_type = ${subject.type} and c.subject_id = ${subject.id})
            or (${subject.type} = 'CUSTOMER' and c.subject_type = 'LEAD'
                and c.subject_id in (select l.id from app.lead l where l.customer_id = ${subject.id})
                and not exists (select 1 from app.consent_record own
                                 where own.subject_type = 'CUSTOMER' and own.subject_id = ${subject.id}
                                   and own.purpose = c.purpose)))`.execute(tx);
  return (r.rows[0]?.n ?? 0) > 0;
}

const OPEN_LEAD_STATES = new Set(['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED']);

// ── Recording links ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface LinkClaims {
  t: string; // tenant
  c: string; // call
  u: string; // the user it was issued to
  e: number; // expiry, epoch seconds
}

export function signRecordingToken(secret: string, claims: LinkClaims): string {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const mac = crypto.createHmac('sha256', `recording-link:${secret}`).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function readRecordingToken(secret: string, token: string, nowSeconds: number): LinkClaims | null {
  const m = /^([A-Za-z0-9_-]{10,600})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const expected = crypto.createHmac('sha256', `recording-link:${secret}`).update(m[1]!).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(m[2]!), Buffer.from(expected))) return null;
  try {
    const c = JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')) as LinkClaims;
    if (
      typeof c.t !== 'string' ||
      typeof c.c !== 'string' ||
      typeof c.u !== 'string' ||
      typeof c.e !== 'number'
    )
      return null;
    return c.e >= nowSeconds ? c : null;
  } catch {
    return null;
  }
}

/** The service principal a callback or a recording link acts as: it holds nothing, it only attributes. */
export const telephonyServiceCtx = (
  tenantId: string,
  id = 'SYSTEM:telephony',
  branchId: string | null = null,
): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id,
    tenantId,
    primaryBranchId: branchId,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: `tel_${crypto.randomUUID()}`,
  now: new Date(),
});

// ── The service ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export class TelephonyService {
  constructor(private readonly deps: ApiDeps) {}

  private async callInScope(tx: Tx, ctx: RequestContext, id: string, code: PermissionCode): Promise<Row> {
    const r = await sql<Row>`select * from app.telephony_call where id = ${id}`.execute(tx);
    const call = r.rows[0];
    if (!call) throw AppError.of('NOT_FOUND', 'Call not found.');
    const subject = call.subject_id
      ? await findSubject(tx, call.subject_type as TelephonySubjectType, String(call.subject_id))
      : null;
    // A call with no subject (a missed call that made no lead) is visible to a tenant-wide grant only.
    if (!grantCovers(ctx, code, subject)) throw AppError.of('NOT_FOUND', 'Call not found.');
    return call;
  }

  /** API-TEL-001 POST /v1/telephony/calls */
  async startCall(
    ctx: RequestContext,
    input: StartCallRequest,
    key: string,
  ): Promise<{ call: TelephonyCallDto; replayed: boolean }> {
    if (!holds(ctx, 'telephony.call')) throw AppError.of('FORBIDDEN', 'Placing a call needs telephony.call.');
    const port = this.deps.telephonyProviderPort;
    const tenantId = ctx.principal.tenantId as string;

    // 1. The call row, once per Idempotency-Key. The number is read here and not kept.
    let dial: { agent: string; customer: string; record: boolean } | null = null;
    const created = await this.deps.txRunner.withTenantTx(ctx, (tx) =>
      withIdempotency(
        tx,
        ctx,
        { key, method: 'POST', path: '/v1/telephony/calls', body: input },
        async () => {
          const subject = await findSubject(tx, input.subjectType, input.subjectId);
          if (!subject || !grantCovers(ctx, 'telephony.call', subject))
            throw AppError.of('NOT_FOUND', 'Subject not found.');
          if (subject.type === 'LEAD' && !OPEN_LEAD_STATES.has(subject.state ?? ''))
            throw AppError.of('INVALID_STATE', `A ${subject.state} lead is not called.`, [
              { field: 'state', issue: 'LEAD_NOT_OPEN' },
            ]);
          // RBI 101N (from 1 January 2027): a customer is contacted only between 09:00 and 19:00 in the tenant's time zone. Checked before
          // anything is dialled or written, so a refused call leaves no row; the same window stops messages (messaging/quiet-hours.ts).
          if (isOutsideContactHours(ctx.now, await tenantTimezone(tx, ctx.principal.tenantId)))
            throw AppError.of('INVALID_STATE', `${CONTACT_HOURS_TEXT} Try again after 9:00 AM.`, [
              { field: 'time', issue: 'OUTSIDE_CONTACT_HOURS' },
            ]);
          const agent = await sql<{ phone_e164: string }>`
          select phone_e164 from app.telephony_agent_number where user_id = ${ctx.principal.id} and status = 'ACTIVE'`.execute(
            tx,
          );
          const agentNumber = agent.rows[0]?.phone_e164;
          if (!agentNumber)
            throw AppError.of(
              'INVALID_STATE',
              'Your phone is not registered for calls. Ask an administrator (Settings > Telephony).',
              [{ field: 'agentNumber', issue: 'NOT_REGISTERED' }],
            );
          const customerNumber = await subjectNumber(tx, subject);
          if (!customerNumber)
            throw AppError.of('INVALID_STATE', 'There is no mobile number to call.', [
              { field: 'mobile', issue: 'MISSING' },
            ]);
          if (!(await hasConsent(tx, subject, ['CONTACT', 'LOAN_PROCESSING'], ctx.now)))
            throw AppError.of('CONSENT_REQUIRED', 'There is no active consent to contact this person.', [
              { field: 'consent', issue: 'CONTACT_CONSENT_MISSING' },
            ]);
          const record = await hasConsent(tx, subject, ['CALL_RECORDING'], ctx.now);
          dial = { agent: agentNumber, customer: customerNumber, record };

          const id = this.deps.ids.next('tcl');
          const r = await sql<Row>`
          insert into app.telephony_call (id, tenant_id, direction, provider, connection_id, agent_user_id, subject_type, subject_id,
                                          agent_number_masked, customer_number_masked, status, record_requested, created_by, created_at, updated_at)
          values (${id}, ${tenantId}, 'OUTBOUND', 'PENDING', 'PENDING', ${ctx.principal.id}, ${subject.type}, ${subject.id},
                  ${maskMobile(agentNumber)}, ${maskMobile(customerNumber)}, 'INITIATED', ${record}, ${ctx.principal.id}, ${ctx.now}, ${ctx.now})
          returning *`.execute(tx);
          await this.deps.audit.record(tx, ctx, {
            action: 'telephony.call_started',
            entityType: 'TELEPHONY_CALL',
            entityId: id,
            after: { subjectType: subject.type, subjectId: subject.id, recordRequested: record },
            permissionUsed: 'telephony.call',
            externalSideEffect: true,
          });
          return { status: 201, body: toCallDto(r.rows[0]!), resourceRef: id };
        },
      ),
    );
    const callId = created.body.id;
    if (created.replayed || !dial) return { call: await this.getCallUnchecked(ctx, callId), replayed: true };

    // 2. The provider, in its own transaction: the row above is committed whatever the provider answers.
    const placed = dial as { agent: string; customer: string; record: boolean };
    const outcome = port
      ? await this.deps.txRunner.withTenantTx(ctx, (tx) =>
          port.bridge(tx, tenantId, {
            callId,
            agentNumber: placed.agent,
            customerNumber: placed.customer,
            record: placed.record,
            correlationId: ctx.correlationId,
          }),
        )
      : ({ kind: 'NOT_CONFIGURED' } as const);

    const call = await this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r =
        outcome.kind === 'PLACED'
          ? await sql<Row>`
              update app.telephony_call set provider = ${outcome.provider}, connection_id = ${outcome.connectionId},
                     provider_call_id = ${outcome.providerCallId}, started_at = ${ctx.now}
               where id = ${callId} returning *`.execute(tx)
          : await sql<Row>`
              update app.telephony_call set status = 'FAILED', ended_at = ${ctx.now},
                     provider = ${outcome.kind === 'ERROR' ? outcome.provider : 'NONE'}, connection_id = 'NONE'
               where id = ${callId} returning *`.execute(tx);
      await this.deps.audit.record(tx, ctx, {
        action: outcome.kind === 'PLACED' ? 'telephony.call_placed' : 'telephony.call_failed',
        entityType: 'TELEPHONY_CALL',
        entityId: callId,
        after:
          outcome.kind === 'PLACED'
            ? { provider: outcome.provider }
            : { reason: outcome.kind === 'ERROR' ? outcome.reason : 'NOT_CONFIGURED' },
      });
      return toCallDto(r.rows[0]!);
    });
    if (outcome.kind === 'NOT_CONFIGURED')
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Calling is not set up for this organisation.', [
        { field: 'telephony', issue: 'NOT_CONFIGURED', meta: { callId } },
      ]);
    if (outcome.kind === 'ERROR')
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'The telephony provider did not place the call.', [
        { field: 'telephony', issue: outcome.reason, meta: { callId } },
      ]);
    return { call, replayed: false };
  }

  private async getCallUnchecked(ctx: RequestContext, id: string): Promise<TelephonyCallDto> {
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`select * from app.telephony_call where id = ${id}`.execute(tx);
      if (!r.rows[0]) throw AppError.of('NOT_FOUND', 'Call not found.');
      return toCallDto(r.rows[0]);
    });
  }

  /** GET /v1/telephony/calls/{id}: the subject's read permission and scope, as the activity timeline. */
  async getCall(ctx: RequestContext, id: string): Promise<TelephonyCallDto> {
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<Row>`select subject_type from app.telephony_call where id = ${id}`.execute(tx);
      const code: PermissionCode = r.rows[0]?.subject_type === 'CUSTOMER' ? 'customer.read' : 'lead.read';
      return toCallDto(await this.callInScope(tx, ctx, id, code));
    });
  }

  /** GET /v1/telephony/calls?subjectType&subjectId: the subject's call log, newest first. */
  async listCalls(ctx: RequestContext, subjectType: TelephonySubjectType, subjectId: string, limit: number) {
    const code: PermissionCode = subjectType === 'CUSTOMER' ? 'customer.read' : 'lead.read';
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const subject = await findSubject(tx, subjectType, subjectId);
      if (!subject || !grantCovers(ctx, code, subject)) throw AppError.of('NOT_FOUND', 'Subject not found.');
      const r = await sql<Row>`
        select * from app.telephony_call where subject_type = ${subjectType} and subject_id = ${subjectId}
         order by created_at desc, id desc limit ${limit}`.execute(tx);
      return { data: r.rows.map(toCallDto), meta: { nextCursor: null, limit } };
    });
  }

  /** API-TEL-003 GET /v1/telephony/calls/{id}/recording-link */
  async recordingLink(ctx: RequestContext, id: string, publicBase: string): Promise<RecordingLinkDto> {
    if (!holds(ctx, 'call_recording.read'))
      throw AppError.of('FORBIDDEN', 'Opening a recording needs call_recording.read.');
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      // Scope first: an unknown or other-tenant call is 404 whatever the deployment is missing.
      const call = await this.callInScope(tx, ctx, id, 'call_recording.read');
      if (!call.recording_ref)
        throw AppError.of('NOT_FOUND', 'This call has no recording.', [
          { field: 'recording', issue: 'NONE' },
        ]);
      const secret = this.deps.documentLinkSecret;
      if (!secret) throw AppError.of('DEPENDENCY_UNAVAILABLE', 'Recording links are not configured.');
      const exp = Math.floor(ctx.now.getTime() / 1000) + RECORDING_LINK_TTL_SECONDS;
      const token = signRecordingToken(secret, {
        t: ctx.principal.tenantId as string,
        c: id,
        u: ctx.principal.id,
        e: exp,
      });
      const expiresAt = new Date(exp * 1000).toISOString();
      await this.deps.audit.record(tx, ctx, {
        action: 'telephony.recording_link_issued',
        entityType: 'TELEPHONY_CALL',
        entityId: id,
        after: { expiresAt },
        permissionUsed: 'call_recording.read',
      });
      return { url: `${publicBase}/public/v1/telephony/recordings/${token}`, expiresAt };
    });
  }

  /** GET /public/v1/telephony/recordings/{token}: the recording, while the link is open. Every opening is audited. */
  async openRecording(token: string): Promise<{ contentType: string; body: Buffer } | null> {
    const secret = this.deps.documentLinkSecret;
    const port = this.deps.telephonyProviderPort;
    if (!secret || !port) return null;
    const claims = readRecordingToken(secret, token, Math.floor(Date.now() / 1000));
    if (!claims) return null;
    const ctx = telephonyServiceCtx(claims.t, 'SYSTEM:recording-link');
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r =
        await sql<Row>`select id, connection_id, recording_ref from app.telephony_call where id = ${claims.c}`.execute(
          tx,
        );
      const call = r.rows[0];
      if (!call?.recording_ref) return null;
      const file = await port.fetchRecording(
        tx,
        claims.t,
        String(call.connection_id),
        String(call.recording_ref),
        ctx.correlationId,
      );
      if (!file) return null;
      await this.deps.audit.record(tx, ctx, {
        action: 'telephony.recording_opened',
        entityType: 'TELEPHONY_CALL',
        entityId: claims.c,
        after: { issuedTo: claims.u, bytes: file.body.length },
      });
      return file;
    });
  }

  /** POST /public/v1/telephony/callbacks/{connectionId}: a provider event, applied once. */
  async applyCallback(
    connectionId: string,
    input: Omit<TelephonyCallbackInput, 'connectionId'>,
  ): Promise<{ received: true; duplicate: boolean; callId: string | null; leadId: string | null }> {
    const port = this.deps.telephonyProviderPort;
    const unauthorised = AppError.of('UNAUTHENTICATED', 'The callback could not be verified.');
    if (!port) throw unauthorised;
    const ref = await this.deps.txRunner.withTenantTx(telephonyServiceCtx('SYSTEM'), (tx) =>
      port.resolveCallbackConnection(tx, connectionId),
    );
    if (!ref) throw unauthorised;
    const ctx = telephonyServiceCtx(ref.tenantId);
    const verified = await this.deps.txRunner.withTenantTx(ctx, (tx) =>
      port.verifyCallback(tx, ref, { ...input, connectionId }),
    );
    if (!verified) throw unauthorised;
    const { event } = verified;

    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const recorded = await sql<{ id: string }>`
        insert into app.telephony_call_event (id, tenant_id, connection_id, provider_event_id, kind, call_id, status, received_at)
        values (${this.deps.ids.next('tce')}, ${ref.tenantId}, ${ref.connectionId}, ${event.eventId}, ${event.kind}, ${event.callId},
                ${event.status}, ${ctx.now})
        on conflict on constraint telephony_call_event_once do nothing
        returning id`.execute(tx);
      if (!recorded.rows[0]) return { received: true as const, duplicate: true, callId: null, leadId: null };

      if (event.kind === 'CALL_STATUS') {
        const found = await sql<Row>`
          select * from app.telephony_call
           where connection_id = ${ref.connectionId}
             and (id = ${event.callId ?? ''} or provider_call_id = ${event.providerCallId})
           order by (id = ${event.callId ?? ''}) desc limit 1
           for update`.execute(tx);
        const call = found.rows[0];
        if (!call) return { received: true as const, duplicate: false, callId: null, leadId: null };
        // A call that has ended stays ended: a late or repeated event never moves it back or writes a second activity.
        if (isTerminal(String(call.status)))
          return { received: true as const, duplicate: true, callId: String(call.id), leadId: null };
        const ending = isTerminal(event.status);
        let activityId: string | null = null;
        let outcome: ActivityOutcomeCode | null = null;
        if (ending && call.subject_id && call.agent_user_id && this.deps.activityPort) {
          outcome = outcomeFor(event.status, event.durationSeconds);
          const agent = await this.deps.userDirectory.getUser(tx, String(call.agent_user_id));
          const agentCtx = telephonyServiceCtx(
            ref.tenantId,
            String(call.agent_user_id),
            agent?.primaryBranchId ?? null,
          );
          ({ activityId } = await this.deps.activityPort.record(tx, agentCtx, {
            subjectType: call.subject_type as TelephonySubjectType,
            subjectId: String(call.subject_id),
            kind: 'CALL',
            outcomeCode: outcome,
            occurredAt: event.startedAt ?? event.endedAt ?? ctx.now,
            durationSeconds: event.durationSeconds,
            // "recorded" only when the recording is kept: without CALL_RECORDING consent the provider's reference is dropped below.
            note: `Dialler call through ${String(call.provider)}${call.record_requested && event.recordingRef ? ', recorded' : ''}.`,
          }));
        }
        await sql`
          update app.telephony_call
             set status = ${event.status},
                 provider_call_id = coalesce(provider_call_id, ${event.providerCallId}),
                 started_at = coalesce(${event.startedAt}, started_at),
                 answered_at = coalesce(${event.answeredAt}, answered_at),
                 ended_at = coalesce(${event.endedAt}, ${ending ? ctx.now : null}::timestamptz, ended_at),
                 duration_s = coalesce(${event.durationSeconds}, duration_s),
                 recording_ref = case when record_requested then coalesce(${event.recordingRef}, recording_ref) else null end,
                 outcome_code = coalesce(${outcome}, outcome_code),
                 activity_id = coalesce(${activityId}, activity_id)
           where id = ${call.id}`.execute(tx);
        await this.deps.audit.record(tx, ctx, {
          action: ending ? 'telephony.call_ended' : 'telephony.call_progressed',
          entityType: 'TELEPHONY_CALL',
          entityId: String(call.id),
          after: {
            status: event.status,
            durationSeconds: event.durationSeconds,
            outcomeCode: outcome,
            activityId,
          },
        });
        if (ending)
          await sql`
            insert into app.outbox_event (id, tenant_id, event_type, event_version, subject_type, subject_id, payload,
                                          correlation_id, chain_depth, created_at)
            values (${this.deps.ids.next('evt')}, ${ref.tenantId}, 'telephony.call_ended', 1,
                    ${String(call.subject_type ?? 'TELEPHONY_CALL')}, ${String(call.subject_id ?? call.id)},
                    ${JSON.stringify({ callId: String(call.id), status: event.status, outcomeCode: outcome, durationSeconds: event.durationSeconds, activityId })}::jsonb,
                    ${ctx.correlationId}, 0, ${ctx.now})`.execute(tx);
        return { received: true as const, duplicate: false, callId: String(call.id), leadId: null };
      }

      // A missed call or an IVR choice: logged, and a lead when the connection names a branch for them.
      const callId = this.deps.ids.next('tcl');
      let leadId: string | null = null;
      if (verified.lead && this.deps.leadIntakePort && event.fromNumber) {
        const leadCtx: RequestContext = {
          ...telephonyServiceCtx(ref.tenantId, 'SYSTEM:telephony-intake', verified.lead.branchId),
          principal: {
            ...telephonyServiceCtx(ref.tenantId, 'SYSTEM:telephony-intake', verified.lead.branchId).principal,
            grants: [{ code: 'lead.create', scope: 'BRANCH', branchIds: [verified.lead.branchId] }],
          },
        };
        // A refused lead (a duplicate, a branch that no longer exists) leaves the call logged; the savepoint keeps the transaction usable.
        await sql`savepoint telephony_lead_intake`.execute(tx);
        try {
          ({ leadId } = await this.deps.leadIntakePort.createFromChannel(tx, leadCtx, {
            mobile: event.fromNumber,
            branchId: verified.lead.branchId,
            productCategory: verified.lead.productCategory,
            subSource: event.kind === 'IVR' ? 'IVR' : 'MISSED_CALL',
            idempotencyKey: `tel_${crypto.createHash('sha256').update(`${ref.connectionId}:${event.eventId}`).digest('hex').slice(0, 48)}`,
          }));
          await sql`release savepoint telephony_lead_intake`.execute(tx);
        } catch (err) {
          await sql`rollback to savepoint telephony_lead_intake`.execute(tx);
          if (!(err instanceof AppError)) throw err;
          leadId = null;
        }
      }
      await sql`
        insert into app.telephony_call (id, tenant_id, direction, provider, connection_id, provider_call_id, subject_type, subject_id,
                                        customer_number_masked, status, started_at, ended_at, lead_id, created_by, created_at, updated_at)
        values (${callId}, ${ref.tenantId}, ${event.kind === 'IVR' ? 'INBOUND' : 'MISSED'}, ${ref.provider}, ${ref.connectionId},
                ${event.providerCallId}, ${leadId ? 'LEAD' : null}, ${leadId}, ${maskMobile(event.fromNumber)}, ${event.status},
                ${event.startedAt}, ${event.endedAt}, ${leadId}, ${ctx.principal.id}, ${ctx.now}, ${ctx.now})
        on conflict do nothing`.execute(tx);
      await this.deps.audit.record(tx, ctx, {
        action: 'telephony.inbound_logged',
        entityType: 'TELEPHONY_CALL',
        entityId: callId,
        after: { kind: event.kind, leadId, ivrChoice: event.ivrChoice },
      });
      return { received: true as const, duplicate: false, callId, leadId };
    });
  }

  // ── Settings > Telephony ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
  private requireAdmin(ctx: RequestContext) {
    if (!holds(ctx, 'settings.manage', 'config.manage'))
      throw AppError.of('FORBIDDEN', 'Managing telephony needs settings.manage.');
  }

  async listAgentNumbers(
    ctx: RequestContext,
  ): Promise<{ data: AgentNumberDto[]; meta: { nextCursor: null; limit: number } }> {
    this.requireAdmin(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r =
        await sql<Row>`select * from app.telephony_agent_number order by updated_at desc, id desc limit 200`.execute(
          tx,
        );
      return { data: r.rows.map(toAgentDto), meta: { nextCursor: null, limit: 200 } };
    });
  }

  /** PUT /v1/telephony/agent-numbers/{userId}. If-Match is the mapping's version; "0" for a user who has none yet. */
  async putAgentNumber(
    ctx: RequestContext,
    userId: string,
    input: PutAgentNumberRequest,
    ifMatch: number,
  ): Promise<AgentNumberDto> {
    this.requireAdmin(ctx);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const user = await this.deps.userDirectory.getUser(tx, userId);
      if (!user) throw AppError.of('NOT_FOUND', 'User not found.');
      const existing =
        await sql<Row>`select * from app.telephony_agent_number where user_id = ${userId} for update`.execute(
          tx,
        );
      const before = existing.rows[0];
      if ((before ? Number(before.lock_version) : 0) !== ifMatch)
        throw AppError.of('VERSION_CONFLICT', 'The mapping changed since you opened it.');
      if (input.status === 'ACTIVE') {
        const taken = await sql<Row>`
          select 1 from app.telephony_agent_number where phone_e164 = ${input.phoneNumber} and status = 'ACTIVE' and user_id <> ${userId}`.execute(
          tx,
        );
        if (taken.rows.length)
          throw AppError.of('VALIDATION_ERROR', 'Another active user already takes calls on this number.', [
            { field: 'phoneNumber', issue: 'NUMBER_IN_USE' },
          ]);
      }
      const r = before
        ? await sql<Row>`
            update app.telephony_agent_number set phone_e164 = ${input.phoneNumber}, status = ${input.status}, updated_by = ${ctx.principal.id}
             where id = ${before.id} returning *`.execute(tx)
        : await sql<Row>`
            insert into app.telephony_agent_number (id, tenant_id, user_id, phone_e164, status, created_by, updated_by, created_at, updated_at)
            values (${this.deps.ids.next('tan')}, ${ctx.principal.tenantId}, ${userId}, ${input.phoneNumber}, ${input.status},
                    ${ctx.principal.id}, ${ctx.principal.id}, ${ctx.now}, ${ctx.now})
            returning *`.execute(tx);
      const dto = toAgentDto(r.rows[0]!);
      await this.deps.audit.record(tx, ctx, {
        action: 'telephony.agent_number_set',
        entityType: 'TELEPHONY_AGENT_NUMBER',
        entityId: dto.id,
        before: before
          ? { numberMasked: maskMobile(String(before.phone_e164)), status: before.status }
          : undefined,
        after: { userId, numberMasked: dto.numberMasked, status: dto.status },
        permissionUsed: 'settings.manage',
      });
      return dto;
    });
  }

  /** GET /v1/telephony/agent-numbers/me: the phone the Call button rings, masked. */
  async myAgentNumber(ctx: RequestContext): Promise<MyAgentNumberDto> {
    if (!holds(ctx, 'telephony.call')) throw AppError.of('FORBIDDEN', 'Placing a call needs telephony.call.');
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const r = await sql<{ phone_e164: string }>`
        select phone_e164 from app.telephony_agent_number where user_id = ${ctx.principal.id} and status = 'ACTIVE'`.execute(
        tx,
      );
      const n = r.rows[0]?.phone_e164 ?? null;
      return { numberMasked: maskMobile(n), configured: n !== null };
    });
  }
}
