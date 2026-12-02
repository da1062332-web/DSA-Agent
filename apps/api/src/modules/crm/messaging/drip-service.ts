// apps/api/src/modules/crm/messaging/drip-service.ts — owner: Prathamesh (P4-08, messaging lane)
// The API side of drip campaigns: create, read, change, activate and pause a campaign, and list its enrolments. A campaign is a short run of
// reminders (1 to 7 steps over at most 7 days) that starts when a lead is created. Running it (enrolling, sending, stopping) is drip-engine.ts.
//
// Rules kept here:
//   * message_template.manage creates, changes, activates and pauses; message.send or message_template.manage reads (403 otherwise).
//   * Every step must name a template that exists, in English, APPROVED, on the step's channel (422 otherwise), checked when the steps are saved
//     and again when the campaign is activated.
//   * The steps change only while the campaign is a DRAFT; its name and stop switches while it is a DRAFT or PAUSED. An ACTIVE campaign must be
//     paused first, so what runs is what was activated.
//   * Pausing stops every running enrolment at once (reason CAMPAIGN_PAUSED); activating again enrols only leads created from then on.
//   * Audit and outbox are written in the same transaction as the change; a create is idempotent per Idempotency-Key; a change needs If-Match.
import crypto from 'node:crypto';
import {
  AppError,
  withLegacy,
  type AuditPort,
  type CreateDripCampaignInput,
  type DripCampaign,
  type DripEnrolment,
  type DripStopReason,
  type ListDripCampaignsQuery,
  type ListDripEnrolmentsQuery,
  type OutboxPort,
  type RequestContext,
  type Tx,
  type TxRunner,
  type UpdateDripCampaignInput,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import { decodeCursor, encodeCursor } from '../../../http/request';

const nextUlid = monotonicFactory();

export interface DripServiceDeps {
  txRunner: TxRunner;
  audit: AuditPort;
  outbox: OutboxPort;
}

type CampaignRow = {
  id: string;
  tenant_id: string;
  code: string;
  name: string;
  status: DripCampaign['status'];
  entry_event_type: DripCampaign['entryEventType'];
  stop_on_reply: boolean;
  stop_on_stage_change: boolean;
  lock_version: number;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
  active_enrolments?: number;
  /** The creation time to the microsecond, as the cursor needs it (a JavaScript date keeps only milliseconds). */
  created_key?: string;
};
type StepRow = {
  campaign_id: string;
  position: number;
  delay_minutes: number;
  channel: string;
  template_code: string;
};

const iso = (d: Date | string): string => new Date(d).toISOString();

function toCampaign(row: CampaignRow, steps: StepRow[]): DripCampaign {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    code: row.code,
    name: row.name,
    status: row.status,
    entryEventType: row.entry_event_type,
    stopOnReply: row.stop_on_reply,
    stopOnStageChange: row.stop_on_stage_change,
    steps: steps
      .filter((s) => s.campaign_id === row.id)
      .sort((a, b) => a.position - b.position)
      .map((s) => ({
        position: s.position,
        delayMinutes: s.delay_minutes,
        channel: s.channel as DripCampaign['steps'][number]['channel'],
        templateCode: s.template_code,
      })),
    activeEnrolments: Number(row.active_enrolments ?? 0),
    lockVersion: row.lock_version,
    createdAt: iso(row.created_at),
    createdBy: row.created_by,
    updatedAt: iso(row.updated_at),
    updatedBy: row.updated_by,
  };
}

export class DripService {
  constructor(private readonly deps: DripServiceDeps) {}

  private requireManage(ctx: RequestContext): void {
    const allowed = withLegacy('message_template.manage');
    if (!ctx.principal.grants.some((g) => allowed.includes(g.code))) {
      throw AppError.of(
        'FORBIDDEN',
        'Principal requires message_template.manage permission to change drip campaigns',
      );
    }
  }

  private requireRead(ctx: RequestContext): void {
    const allowed = [...withLegacy('message_template.manage'), ...withLegacy('message.send')];
    if (!ctx.principal.grants.some((g) => allowed.includes(g.code))) {
      throw AppError.of(
        'FORBIDDEN',
        'Principal requires message.send or message_template.manage permission to read drip campaigns',
      );
    }
  }

  // ── reads ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  private async loadSteps(tx: Tx, tenantId: string, campaignIds: string[]): Promise<StepRow[]> {
    if (campaignIds.length === 0) return [];
    const r = await sql<StepRow>`
      SELECT campaign_id, position, delay_minutes, channel, template_code FROM app.drip_step
       WHERE tenant_id = ${tenantId} AND campaign_id IN (${sql.join(campaignIds)})
       ORDER BY campaign_id, position`.execute(tx);
    return r.rows;
  }

  private async loadCampaign(tx: Tx, tenantId: string, id: string, forUpdate = false): Promise<DripCampaign> {
    const r = forUpdate
      ? await sql<CampaignRow>`
          SELECT c.*, 0 AS active_enrolments FROM app.drip_campaign c WHERE c.tenant_id = ${tenantId} AND c.id = ${id} FOR UPDATE`.execute(
          tx,
        )
      : await sql<CampaignRow>`
          SELECT c.*, (SELECT count(*)::int FROM app.drip_enrolment e
                        WHERE e.tenant_id = c.tenant_id AND e.campaign_id = c.id AND e.status = 'ACTIVE') AS active_enrolments
            FROM app.drip_campaign c WHERE c.tenant_id = ${tenantId} AND c.id = ${id}`.execute(tx);
    const row = r.rows[0];
    if (!row) throw AppError.of('NOT_FOUND', 'Drip campaign not found');
    return toCampaign(row, await this.loadSteps(tx, tenantId, [row.id]));
  }

  async get(ctx: RequestContext, id: string): Promise<DripCampaign> {
    this.requireRead(ctx);
    const tenantId = ctx.principal.tenantId as string;
    return this.deps.txRunner.withTenantTx(ctx, (tx) => this.loadCampaign(tx, tenantId, id));
  }

  async list(
    ctx: RequestContext,
    query: ListDripCampaignsQuery,
  ): Promise<{ data: DripCampaign[]; meta: { nextCursor: string | null; limit: number } }> {
    this.requireRead(ctx);
    const tenantId = ctx.principal.tenantId as string;
    const cursor = decodeCursor(query.cursor);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const rows = await sql<CampaignRow>`
        SELECT c.*,
               to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key,
               (SELECT count(*)::int FROM app.drip_enrolment e
                 WHERE e.tenant_id = c.tenant_id AND e.campaign_id = c.id AND e.status = 'ACTIVE') AS active_enrolments
          FROM app.drip_campaign c
         WHERE c.tenant_id = ${tenantId}
           ${query.status ? sql`AND c.status = ${query.status}` : sql``}
           ${cursor ? sql`AND (c.created_at, c.id) < (${cursor.k}::timestamptz, ${cursor.id})` : sql``}
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT ${query.limit + 1}`.execute(tx);
      const page = rows.rows.slice(0, query.limit);
      const steps = await this.loadSteps(
        tx,
        tenantId,
        page.map((r) => r.id),
      );
      const last = page[page.length - 1];
      return {
        data: page.map((r) => toCampaign(r, steps)),
        meta: {
          nextCursor:
            rows.rows.length > query.limit && last ? encodeCursor(last.created_key as string, last.id) : null,
          limit: query.limit,
        },
      };
    });
  }

  async listEnrolments(
    ctx: RequestContext,
    campaignId: string,
    query: ListDripEnrolmentsQuery,
  ): Promise<{ data: DripEnrolment[]; meta: { nextCursor: string | null; limit: number } }> {
    this.requireRead(ctx);
    const tenantId = ctx.principal.tenantId as string;
    const cursor = decodeCursor(query.cursor);
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      await this.loadCampaign(tx, tenantId, campaignId); // 404 for another tenant's or an unknown campaign
      const rows = await sql<{
        id: string;
        campaign_id: string;
        subject_type: 'LEAD';
        subject_id: string;
        status: DripEnrolment['status'];
        stop_reason: DripStopReason | null;
        next_step_position: number | null;
        next_run_at: Date | null;
        enrolled_state: string;
        created_at: Date;
        finished_at: Date | null;
        created_key: string;
      }>`
        SELECT e.id, e.campaign_id, e.subject_type, e.subject_id, e.status, e.stop_reason, e.next_step_position, e.next_run_at,
               e.enrolled_state, e.created_at, e.finished_at,
               to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key
          FROM app.drip_enrolment e
         WHERE e.tenant_id = ${tenantId} AND e.campaign_id = ${campaignId}
           ${query.status ? sql`AND e.status = ${query.status}` : sql``}
           ${cursor ? sql`AND (e.created_at, e.id) < (${cursor.k}::timestamptz, ${cursor.id})` : sql``}
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT ${query.limit + 1}`.execute(tx);
      const page = rows.rows.slice(0, query.limit);
      const last = page[page.length - 1];
      return {
        data: page.map((r) => ({
          id: r.id,
          campaignId: r.campaign_id,
          subjectType: r.subject_type,
          subjectId: r.subject_id,
          status: r.status,
          stopReason: r.stop_reason,
          nextStepPosition: r.next_step_position,
          nextRunAt: r.next_run_at ? iso(r.next_run_at) : null,
          enrolledState: r.enrolled_state,
          createdAt: iso(r.created_at),
          finishedAt: r.finished_at ? iso(r.finished_at) : null,
        })),
        meta: {
          nextCursor: rows.rows.length > query.limit && last ? encodeCursor(last.created_key, last.id) : null,
          limit: query.limit,
        },
      };
    });
  }

  // ── writes ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** Every step names an APPROVED English template on its channel, or the whole request is refused (422) naming the steps. */
  private async checkTemplates(
    tx: Tx,
    tenantId: string,
    steps: Array<{ channel: string; templateCode: string }>,
  ): Promise<void> {
    const problems: Array<{ field: string; issue: string }> = [];
    for (const [index, step] of steps.entries()) {
      const found = await sql<{ one: number }>`
        SELECT 1 AS one FROM app.message_template
         WHERE tenant_id = ${tenantId} AND code = ${step.templateCode} AND channel = ${step.channel}
           AND language = 'en' AND status = 'APPROVED' LIMIT 1`.execute(tx);
      if (found.rows.length === 0)
        problems.push({ field: `steps[${index}].templateCode`, issue: 'TEMPLATE_NOT_APPROVED' });
    }
    if (problems.length > 0) {
      throw AppError.of(
        'VALIDATION_ERROR',
        'Every step needs an approved English template with that code on that channel',
        problems,
      );
    }
  }

  private async insertSteps(
    tx: Tx,
    tenantId: string,
    campaignId: string,
    steps: CreateDripCampaignInput['steps'],
  ): Promise<void> {
    for (const [index, step] of steps.entries()) {
      await sql`
        INSERT INTO app.drip_step (id, tenant_id, campaign_id, position, delay_minutes, channel, template_code)
        VALUES (${`dst_${nextUlid()}`}, ${tenantId}, ${campaignId}, ${index + 1}, ${step.delayMinutes}, ${step.channel}, ${step.templateCode})`.execute(
        tx,
      );
    }
  }

  private async record(
    tx: Tx,
    ctx: RequestContext,
    action: 'created' | 'updated' | 'activated' | 'paused',
    campaign: DripCampaign,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const after = { code: campaign.code, status: campaign.status, steps: campaign.steps.length, ...extra };
    await this.deps.audit.record(tx, ctx, {
      action: `drip_campaign.${action}`,
      entityType: 'drip_campaign',
      entityId: campaign.id,
      after,
      permissionUsed: 'message_template.manage',
    });
    await this.deps.outbox.emit(tx, ctx, {
      type: `drip_campaign.${action}`,
      subject: { type: 'drip_campaign', id: campaign.id },
      data: { campaignId: campaign.id, status: campaign.status },
    });
  }

  /** Same key and same request: the answer already given. The same key with another request is refused. */
  private async claimIdempotency(
    tx: Tx,
    ctx: RequestContext,
    key: string,
    input: unknown,
  ): Promise<{ replay: DripCampaign } | null> {
    const tenantId = ctx.principal.tenantId as string;
    const requestHash = crypto
      .createHash('sha256')
      .update(`POST /v1/drip-campaigns\n${JSON.stringify(input ?? {})}`)
      .digest('hex');
    const existing = await sql<{
      status: string;
      request_hash: string;
      response_body: DripCampaign | string | null;
    }>`
      SELECT status, request_hash, response_body FROM app.idempotency_key
       WHERE tenant_id = ${tenantId} AND principal_id = ${ctx.principal.id} AND key = ${key} FOR UPDATE`.execute(
      tx,
    );
    const row = existing.rows[0];
    if (row) {
      if (row.request_hash !== requestHash) {
        throw AppError.of('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different request');
      }
      if (row.status === 'COMPLETED' && row.response_body) {
        const body =
          typeof row.response_body === 'string'
            ? (JSON.parse(row.response_body) as DripCampaign)
            : row.response_body;
        return { replay: body };
      }
      throw AppError.of(
        'IDEMPOTENCY_IN_PROGRESS',
        'Concurrent request with the same Idempotency-Key is in progress',
      );
    }
    await sql`
      INSERT INTO app.idempotency_key (tenant_id, principal_id, key, method, path, request_hash, status, created_at, expires_at)
      VALUES (${tenantId}, ${ctx.principal.id}, ${key}, 'POST', '/v1/drip-campaigns', ${requestHash}, 'IN_PROGRESS', now(), now() + interval '24 hours')`.execute(
      tx,
    );
    return null;
  }

  async create(
    ctx: RequestContext,
    input: CreateDripCampaignInput,
    idempotencyKey: string,
  ): Promise<{ campaign: DripCampaign; replayed: boolean }> {
    this.requireManage(ctx);
    const tenantId = ctx.principal.tenantId as string;
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const claim = await this.claimIdempotency(tx, ctx, idempotencyKey, input);
      if (claim) return { campaign: claim.replay, replayed: true };
      await this.checkTemplates(tx, tenantId, input.steps);

      const taken = await sql<{ one: number }>`
        SELECT 1 AS one FROM app.drip_campaign WHERE tenant_id = ${tenantId} AND code = ${input.code}`.execute(
        tx,
      );
      if (taken.rows.length > 0) {
        throw AppError.of('VALIDATION_ERROR', 'A drip campaign with this code already exists', [
          { field: 'code', issue: 'CODE_ALREADY_USED' },
        ]);
      }
      const id = `drp_${nextUlid()}`;
      await sql`
        INSERT INTO app.drip_campaign (id, tenant_id, code, name, status, entry_event_type, stop_on_reply, stop_on_stage_change, created_by, updated_by)
        VALUES (${id}, ${tenantId}, ${input.code}, ${input.name}, 'DRAFT', ${input.entryEventType}, ${input.stopOnReply},
                ${input.stopOnStageChange}, ${ctx.principal.id}, ${ctx.principal.id})`.execute(tx);
      await this.insertSteps(tx, tenantId, id, input.steps);
      const campaign = await this.loadCampaign(tx, tenantId, id);
      await this.record(tx, ctx, 'created', campaign);
      await sql`
        UPDATE app.idempotency_key SET status = 'COMPLETED', response_status = 201, response_body = ${JSON.stringify(campaign)}::jsonb
         WHERE tenant_id = ${tenantId} AND principal_id = ${ctx.principal.id} AND key = ${idempotencyKey}`.execute(
        tx,
      );
      return { campaign, replayed: false };
    });
  }

  async update(
    ctx: RequestContext,
    id: string,
    input: UpdateDripCampaignInput,
    expectedVersion: number,
  ): Promise<DripCampaign> {
    this.requireManage(ctx);
    const tenantId = ctx.principal.tenantId as string;
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const current = await this.loadCampaign(tx, tenantId, id, true);
      if (current.lockVersion !== expectedVersion) {
        throw AppError.of('VERSION_CONFLICT', 'The campaign changed since you read it', [
          { field: 'If-Match', issue: 'STALE' },
        ]);
      }
      if (input.steps && current.status !== 'DRAFT') {
        throw AppError.of('INVALID_STATE', 'The steps can change only while the campaign is a draft', [
          { field: 'steps', issue: 'ONLY_WHILE_DRAFT' },
        ]);
      }
      if (current.status !== 'DRAFT' && current.status !== 'PAUSED') {
        throw AppError.of(
          'INVALID_STATE',
          `A ${current.status.toLowerCase()} campaign cannot be changed. Pause it first.`,
        );
      }
      if (input.steps) await this.checkTemplates(tx, tenantId, input.steps);
      await sql`
        UPDATE app.drip_campaign
           SET name = ${input.name ?? current.name},
               stop_on_reply = ${input.stopOnReply ?? current.stopOnReply},
               stop_on_stage_change = ${input.stopOnStageChange ?? current.stopOnStageChange},
               updated_by = ${ctx.principal.id}
         WHERE tenant_id = ${tenantId} AND id = ${id}`.execute(tx);
      if (input.steps) {
        await sql`DELETE FROM app.drip_step WHERE tenant_id = ${tenantId} AND campaign_id = ${id}`.execute(
          tx,
        );
        await this.insertSteps(tx, tenantId, id, input.steps);
      }
      const campaign = await this.loadCampaign(tx, tenantId, id);
      await this.record(tx, ctx, 'updated', campaign, { stepsReplaced: Boolean(input.steps) });
      return campaign;
    });
  }

  async activate(ctx: RequestContext, id: string, expectedVersion: number): Promise<DripCampaign> {
    this.requireManage(ctx);
    const tenantId = ctx.principal.tenantId as string;
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const current = await this.loadCampaign(tx, tenantId, id, true);
      if (current.lockVersion !== expectedVersion) {
        throw AppError.of('VERSION_CONFLICT', 'The campaign changed since you read it', [
          { field: 'If-Match', issue: 'STALE' },
        ]);
      }
      if (current.status !== 'DRAFT' && current.status !== 'PAUSED') {
        throw AppError.of(
          'INVALID_STATE',
          `Only a draft or paused campaign can be activated. This one is ${current.status.toLowerCase()}.`,
        );
      }
      await this.checkTemplates(tx, tenantId, current.steps);
      await sql`UPDATE app.drip_campaign SET status = 'ACTIVE', updated_by = ${ctx.principal.id} WHERE tenant_id = ${tenantId} AND id = ${id}`.execute(
        tx,
      );
      const campaign = await this.loadCampaign(tx, tenantId, id);
      await this.record(tx, ctx, 'activated', campaign);
      return campaign;
    });
  }

  async pause(ctx: RequestContext, id: string, expectedVersion: number): Promise<DripCampaign> {
    this.requireManage(ctx);
    const tenantId = ctx.principal.tenantId as string;
    return this.deps.txRunner.withTenantTx(ctx, async (tx) => {
      const current = await this.loadCampaign(tx, tenantId, id, true);
      if (current.lockVersion !== expectedVersion) {
        throw AppError.of('VERSION_CONFLICT', 'The campaign changed since you read it', [
          { field: 'If-Match', issue: 'STALE' },
        ]);
      }
      if (current.status !== 'ACTIVE') {
        throw AppError.of(
          'INVALID_STATE',
          `Only an active campaign can be paused. This one is ${current.status.toLowerCase()}.`,
        );
      }
      await sql`UPDATE app.drip_campaign SET status = 'PAUSED', updated_by = ${ctx.principal.id} WHERE tenant_id = ${tenantId} AND id = ${id}`.execute(
        tx,
      );
      // Every reminder still waiting is stopped now, not when it falls due.
      const stopped = await sql<{ id: string }>`
        UPDATE app.drip_enrolment
           SET status = 'STOPPED', stop_reason = 'CAMPAIGN_PAUSED', next_step_position = NULL, next_run_at = NULL,
               finished_at = ${ctx.now.toISOString()}, updated_at = ${ctx.now.toISOString()}
         WHERE tenant_id = ${tenantId} AND campaign_id = ${id} AND status = 'ACTIVE'
        RETURNING id`.execute(tx);
      const campaign = await this.loadCampaign(tx, tenantId, id);
      await this.record(tx, ctx, 'paused', campaign, { enrolmentsStopped: stopped.rows.length });
      return campaign;
    });
  }
}
