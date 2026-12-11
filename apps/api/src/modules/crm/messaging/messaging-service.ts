// apps/api/src/modules/crm/messaging/messaging-service.ts — owner: Dev 1 / Dev 5
// CMP-MSG.02.1: Dispatch Service & CMP-MSG.03.1: Delivery Status Handler
import crypto from 'crypto';
import {
  SENDER_NAME_MISSING_TEXT,
  templateNamesSender,
  AppError,
  DEFAULT_EMAIL_SUBJECT,
  interpolateTemplate,
  type ChannelProviderPort,
  type ConsentPort,
  type CreateTemplateInput,
  type ListMessagesQuery,
  type ListTemplatesQuery,
  type MessageChannel,
  type MessageRecord,
  type MessageTemplate,
  type RequestContext,
  type SendMessageInput,
  type Tx,
  type TxRunner,
  type WhatsAppProviderPort,
  withLegacy,
} from '@dsa/contracts';
import { sql } from 'kysely';
import { monotonicFactory } from 'ulid';
import {
  type ChannelAdapter,
  ConfiguredTestAdapter,
  UnconfiguredAdapter,
  EmailChannelAdapter,
  SmsChannelAdapter,
  WhatsAppChannelAdapter,
} from './channel-adapter';
import { SendEligibilityGuard } from './send-guard';
import { readStageFacts } from './subject-contact';
import {
  processWhatsAppCallback,
  syncTemplateProvider,
  templateFromRow,
  type CallbackResult,
} from './whatsapp-flows';

const nextUlid = monotonicFactory();

export interface PublicEntryRecord {
  connectionPathId: string;
  tenantId: string;
  provider: string;
  connectionId: string;
  signingSecret?: string;
  status: 'ACTIVE' | 'INACTIVE';
}

export interface MessagingServiceOptions {
  /** P3-03: sends WhatsApp templates and reads their approval. Without it WhatsApp is not configured (the send-guard blocks every send). */
  whatsappPort?: WhatsAppProviderPort;
  /** P4-08: sends SMS and email. Without it those channels are not configured (the send-guard blocks every send). */
  channelPort?: ChannelProviderPort;
  /** P3-03: lets a customer's STOP reply withdraw that customer's contact consents. Without it STOP still stops WhatsApp messages. */
  consentPort?: ConsentPort;
}

export class MessagingService {
  private readonly adapters: Map<MessageChannel, ChannelAdapter> = new Map();
  private readonly sendGuard: SendEligibilityGuard;

  // In-memory backing stores for unit tests / test runs without active DB transaction
  private static memoryTemplates = new Map<string, MessageTemplate>();
  private static memoryMessages = new Map<string, MessageRecord>();
  private static memoryPublicEntries = new Map<string, PublicEntryRecord>();
  /** Synthetic signing secret of the unit-test-only `conn_default` connection (used only when no database is configured). */
  static readonly TEST_DEFAULT_SIGNING_SECRET = 'whsec_synthetic_conn_default_for_unit_tests_only';
  private static memoryIdempotency = new Map<
    string,
    { status: string; responseStatus: number; responseBody: unknown; createdAt: string }
  >();
  private static memoryOptOuts = new Set<string>();
  private static memoryAudits: Array<{
    action: string;
    entityType: string;
    entityId: string;
    tenantId: string;
    details?: unknown;
  }> = [];

  constructor(
    private readonly txRunner?: TxRunner,
    sendGuard?: SendEligibilityGuard,
    private readonly options: MessagingServiceOptions = {},
  ) {
    this.sendGuard = sendGuard ?? new SendEligibilityGuard();
    const useMock = process.env.ENABLE_MOCK_PROVIDERS === 'true';
    if (useMock) {
      console.warn(
        '[messaging] SIMULATED PROVIDER ENABLED: email, SMS and WhatsApp are simulated. Nothing is delivered to a real customer.',
      );
      this.adapters.set('EMAIL', new ConfiguredTestAdapter('EMAIL', 'DEV_SIMULATED_SES', true));
      this.adapters.set('SMS', new ConfiguredTestAdapter('SMS', 'DEV_SIMULATED_TWILIO', true));
      this.adapters.set('WHATSAPP', new ConfiguredTestAdapter('WHATSAPP', 'DEV_SIMULATED_META', true));
    } else {
      // Default to unconfigured adapters (fails closed with PROVIDER_NOT_CONFIGURED, no fake success)
      // The real SMS and email channels send through the tenant's provider connection; with no port they are simply not configured.
      this.adapters.set('EMAIL', new EmailChannelAdapter(options.channelPort));
      this.adapters.set('SMS', new SmsChannelAdapter(options.channelPort));
      // The real WhatsApp channel sends through the tenant's provider connection; with no port it is simply not configured.
      this.adapters.set('WHATSAPP', new WhatsAppChannelAdapter(options.whatsappPort));
    }
  }

  /**
   * Register or override a channel adapter
   */
  setAdapter(channel: MessageChannel, adapter: ChannelAdapter): void {
    this.adapters.set(channel, adapter);
  }

  getAdapter(channel: MessageChannel): ChannelAdapter {
    return this.adapters.get(channel) ?? new UnconfiguredAdapter(channel);
  }

  /**
   * Test helpers for in-memory resets and inspection
   */
  static resetMemoryStore(): void {
    MessagingService.memoryTemplates.clear();
    MessagingService.memoryMessages.clear();
    MessagingService.memoryPublicEntries.clear();
    MessagingService.memoryIdempotency.clear();
    MessagingService.memoryOptOuts.clear();
    MessagingService.memoryAudits = [];
    SendEligibilityGuard.resetMemorySlots();
  }

  static registerPublicEntry(entry: PublicEntryRecord): void {
    MessagingService.memoryPublicEntries.set(entry.connectionPathId, entry);
  }

  static addOptOut(tenantId: string, recipientHash: string, channel: MessageChannel): void {
    MessagingService.memoryOptOuts.add(`${tenantId}:${recipientHash}:${channel}`);
  }

  static getAuditLog() {
    return [...MessagingService.memoryAudits];
  }

  static seedTemplate(template: MessageTemplate): void {
    MessagingService.memoryTemplates.set(
      `${template.tenantId}:${template.code}:${template.version}`,
      template,
    );
  }

  /**
   * Helper: check & claim idempotency key
   */
  private async claimIdempotency(
    tx: Tx | undefined,
    tenantId: string,
    principalId: string,
    key: string,
    method = 'POST',
    path = '/v1/message-templates',
    body?: unknown,
  ): Promise<{ isReplayed: boolean; responseBody?: unknown; responseStatus?: number }> {
    const memoryKey = `${tenantId}:${principalId}:${key}`;

    if (tx) {
      const existing = await sql<{
        status: string;
        response_status: number | null;
        response_body: string | null;
      }>`
        SELECT status, response_status, response_body
        FROM app.idempotency_key
        WHERE tenant_id = ${tenantId}
          AND principal_id = ${principalId}
          AND key = ${key}
        FOR UPDATE
      `.execute(tx);

      if (existing.rows.length > 0) {
        const row = existing.rows[0];
        if (row && row.status === 'COMPLETED' && row.response_body) {
          const body =
            typeof row.response_body === 'string' ? JSON.parse(row.response_body) : row.response_body;
          return { isReplayed: true, responseBody: body, responseStatus: row.response_status ?? 200 };
        }
        throw AppError.of(
          'IDEMPOTENCY_IN_PROGRESS',
          'Concurrent request with the same Idempotency-Key is in progress',
        );
      }

      const reqHash = crypto
        .createHash('sha256')
        .update(`${method.toUpperCase()} ${path}\n${JSON.stringify(body ?? {})}`)
        .digest('hex');

      await sql`
        INSERT INTO app.idempotency_key (
          tenant_id, principal_id, key, method, path, request_hash, status, created_at, expires_at
        ) VALUES (
          ${tenantId}, ${principalId}, ${key}, ${method}, ${path}, ${reqHash}, 'IN_PROGRESS', now(), now() + interval '24 hours'
        )
      `.execute(tx);

      return { isReplayed: false };
    }

    // In-memory fallback
    const mem = MessagingService.memoryIdempotency.get(memoryKey);
    if (mem) {
      if (mem.status === 'COMPLETED') {
        return { isReplayed: true, responseBody: mem.responseBody, responseStatus: mem.responseStatus };
      }
      throw AppError.of(
        'IDEMPOTENCY_IN_PROGRESS',
        'Concurrent request with the same Idempotency-Key is in progress',
      );
    }

    MessagingService.memoryIdempotency.set(memoryKey, {
      status: 'IN_PROGRESS',
      responseStatus: 200,
      responseBody: null,
      createdAt: new Date().toISOString(),
    });
    return { isReplayed: false };
  }

  /**
   * Helper: complete idempotency record
   */
  private async completeIdempotency(
    tx: Tx | undefined,
    tenantId: string,
    principalId: string,
    key: string,
    responseStatus: number,
    responseBody: unknown,
  ): Promise<void> {
    const memoryKey = `${tenantId}:${principalId}:${key}`;
    const serialized = JSON.stringify(responseBody);

    if (tx) {
      await sql`
        UPDATE app.idempotency_key
        SET status = 'COMPLETED',
            response_status = ${responseStatus},
            response_body = ${serialized}::jsonb
        WHERE tenant_id = ${tenantId}
          AND principal_id = ${principalId}
          AND key = ${key}
      `.execute(tx);
      return;
    }

    MessagingService.memoryIdempotency.set(memoryKey, {
      status: 'COMPLETED',
      responseStatus,
      responseBody,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * API-MSG-001: Create Message Template (POST /v1/message-templates)
   */
  async createTemplate(
    ctx: RequestContext,
    input: CreateTemplateInput,
    idempotencyKey: string,
  ): Promise<{ template: MessageTemplate; isReplayed: boolean }> {
    const tenantId = ctx.principal.tenantId;

    // Check message_template.manage permission (config.manage still counts: its legacy parent)
    const hasPermission = ctx.principal.grants.some((g) =>
      withLegacy('message_template.manage').includes(g.code),
    );
    if (!hasPermission) {
      throw AppError.of(
        'FORBIDDEN',
        'Principal requires message_template.manage permission to create templates',
      );
    }

    const run = async (tx?: Tx) => {
      const claim = await this.claimIdempotency(
        tx,
        tenantId,
        ctx.principal.id,
        idempotencyKey,
        'POST',
        '/v1/message-templates',
        input,
      );
      if (claim.isReplayed && claim.responseBody) {
        return { template: claim.responseBody as MessageTemplate, isReplayed: true };
      }

      // Compute next version
      let nextVersion = 1;
      if (tx) {
        const verRes = await sql<{ max_ver: number | null }>`
          SELECT max(version) as max_ver FROM app.message_template
          WHERE tenant_id = ${tenantId} AND code = ${input.code}
        `.execute(tx);
        nextVersion = (verRes.rows[0]?.max_ver ?? 0) + 1;
      } else {
        const existingVersions = Array.from(MessagingService.memoryTemplates.values())
          .filter((t) => t.tenantId === tenantId && t.code === input.code)
          .map((t) => t.version);
        if (existingVersions.length > 0) {
          nextVersion = Math.max(...existingVersions) + 1;
        }
      }

      const id = `tmpl_${nextUlid()}`;
      const nowIso = ctx.now.toISOString();

      const template: MessageTemplate = {
        id: id as MessageTemplate['id'],
        tenantId,
        code: input.code,
        channel: input.channel,
        language: input.language ?? 'en',
        category: input.category ?? 'TRANSACTIONAL',
        body: input.body,
        variables: input.variables ?? [],
        providerTemplateId: input.providerTemplateId ?? null,
        dltEntityId: input.dltEntityId ?? null,
        dltTemplateId: input.dltTemplateId ?? null,
        subject: input.subject ?? null,
        version: nextVersion,
        // A new template is a DRAFT. It is approved by a different person (approveTemplate), never by its author.
        status: 'DRAFT',
        lockVersion: 0,
        createdAt: nowIso,
        createdBy: ctx.principal.id,
        updatedAt: nowIso,
        updatedBy: ctx.principal.id,
      };

      if (tx) {
        await sql`
          INSERT INTO app.message_template (
            id, tenant_id, code, channel, language, category, body, variables,
            provider_template_id, dlt_entity_id, dlt_template_id, subject, version, status, lock_version, created_at, created_by,
            updated_at, updated_by
          ) VALUES (
            ${template.id}, ${template.tenantId}, ${template.code}, ${template.channel},
            ${template.language}, ${template.category}, ${template.body},
            ${JSON.stringify(template.variables)}::jsonb, ${template.providerTemplateId},
            ${template.dltEntityId}, ${template.dltTemplateId}, ${template.subject},
            ${template.version}, ${template.status}, ${template.lockVersion},
            ${template.createdAt}, ${template.createdBy}, ${template.updatedAt}, ${template.updatedBy}
          )
        `.execute(tx);

        // Record audit event
        await sql`
          INSERT INTO app.audit_event (
            id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, after, occurred_at
          ) VALUES (
            ${`aud_${nextUlid()}`}, ${tenantId}, ${ctx.principal.kind ?? 'USER'}, ${ctx.principal.id}, 'message_template.created',
            'message_template', ${template.id}, ${ctx.correlationId}, ${JSON.stringify(template)}::jsonb, now()
          )
        `.execute(tx);
      } else {
        MessagingService.memoryTemplates.set(`${tenantId}:${template.code}:${template.version}`, template);
        MessagingService.memoryAudits.push({
          action: 'message_template.created',
          entityType: 'message_template',
          entityId: template.id,
          tenantId,
          details: template,
        });
      }

      await this.completeIdempotency(tx, tenantId, ctx.principal.id, idempotencyKey, 201, template);
      return { template, isReplayed: false };
    };

    if (this.txRunner) {
      try {
        return await this.txRunner.withTenantTx(ctx, (tx) => run(tx));
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'No TxRunner configured for this test') {
          return run();
        }
        throw err;
      }
    }
    return run();
  }

  /**
   * Approves a DRAFT template. The approver must be a different person from the author (independent review). Once approved
   * a version is immutable (database rule), so a change needs a new version.
   */
  async approveTemplate(
    ctx: RequestContext,
    templateId: string,
  ): Promise<{ id: string; code: string; version: number; status: 'APPROVED'; lockVersion: number }> {
    const tenantId = ctx.principal.tenantId;
    if (!ctx.principal.grants.some((g) => withLegacy('message_template.manage').includes(g.code))) {
      throw AppError.of(
        'FORBIDDEN',
        'Principal requires message_template.manage permission to approve templates',
      );
    }

    const check = (status: string, createdBy: string, body: string) => {
      if (status !== 'DRAFT') {
        throw AppError.of('INVALID_STATE', `Only a draft can be approved. This version is ${status}.`);
      }
      if (createdBy === ctx.principal.id) {
        throw AppError.of(
          'SOD_VIOLATION',
          'Separation of duties: the person who created a template cannot approve it.',
        );
      }
      // RBI 101O (from 1 January 2027): every message names the DSA, so a template that does not is never approved.
      if (!templateNamesSender(body)) {
        throw AppError.of('VALIDATION_ERROR', SENDER_NAME_MISSING_TEXT, [
          { field: 'body', issue: 'SENDER_NAME_MISSING' },
        ]);
      }
    };

    const run = async (tx?: Tx) => {
      if (tx) {
        const found = await sql<{
          id: string;
          code: string;
          version: number;
          status: string;
          created_by: string;
          lock_version: number;
          body: string;
        }>`
          SELECT id, code, version, status, created_by, lock_version, body FROM app.message_template
           WHERE id = ${templateId} AND tenant_id = ${tenantId}
        `.execute(tx);
        const row = found.rows[0];
        if (!row) throw AppError.of('NOT_FOUND', `Template '${templateId}' was not found.`);
        check(row.status, row.created_by, row.body);
        const updated = await sql<{ lock_version: number }>`
          UPDATE app.message_template
             SET status = 'APPROVED', updated_by = ${ctx.principal.id}
           WHERE id = ${templateId} AND tenant_id = ${tenantId} AND status = 'DRAFT'
          RETURNING lock_version
        `.execute(tx);
        if (!updated.rows[0])
          throw AppError.of(
            'VERSION_CONFLICT',
            'The template changed while it was being approved. Reload and try again.',
          );
        await sql`
          INSERT INTO app.audit_event (
            id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, after, occurred_at
          ) VALUES (
            ${`aud_${nextUlid()}`}, ${tenantId}, ${ctx.principal.kind ?? 'USER'}, ${ctx.principal.id}, 'message_template.approved',
            'message_template', ${templateId}, ${ctx.correlationId}, ${JSON.stringify({ status: 'APPROVED' })}::jsonb, now()
          )
        `.execute(tx);
        return {
          id: row.id,
          code: row.code,
          version: row.version,
          status: 'APPROVED' as const,
          lockVersion: updated.rows[0].lock_version,
        };
      }
      // Test-only in-memory path.
      const tpl = Array.from(MessagingService.memoryTemplates.values()).find(
        (t) => t.id === templateId && t.tenantId === tenantId,
      );
      if (!tpl) throw AppError.of('NOT_FOUND', `Template '${templateId}' was not found.`);
      check(tpl.status, tpl.createdBy, tpl.body);
      tpl.status = 'APPROVED';
      tpl.lockVersion += 1;
      tpl.updatedBy = ctx.principal.id;
      return {
        id: tpl.id,
        code: tpl.code,
        version: tpl.version,
        status: 'APPROVED' as const,
        lockVersion: tpl.lockVersion,
      };
    };

    if (this.txRunner) {
      try {
        return await this.txRunner.withTenantTx(ctx, (tx) => run(tx));
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'No TxRunner configured for this test') return run();
        throw err;
      }
    }
    return run();
  }

  /**
   * Gives a SIMULATED message a delivery result (DELIVERED or UNDELIVERED) so the status flow can be tested. Only messages
   * sent by the simulated provider can be changed this way; a real provider reports delivery by webhook.
   */
  async simulateDelivery(
    ctx: RequestContext,
    messageId: string,
    outcome: 'DELIVERED' | 'UNDELIVERED',
  ): Promise<{ id: string; status: string }> {
    const tenantId = ctx.principal.tenantId;
    if (!ctx.principal.grants.some((g) => g.code === 'message.send')) {
      throw AppError.of('FORBIDDEN', 'Principal requires message.send permission');
    }

    const check = (provider: string, status: string) => {
      if (!provider.startsWith('DEV_SIMULATED')) {
        throw AppError.of(
          'INVALID_STATE',
          'Only simulated messages can be given a test delivery result. Real delivery comes from the provider webhook.',
        );
      }
      if (status !== 'SENT') {
        throw AppError.of(
          'INVALID_STATE',
          `Only a SENT message can get a delivery result. This message is ${status}.`,
        );
      }
    };
    const entry = (status: 'DELIVERED' | 'UNDELIVERED') => ({ status, timestamp: new Date().toISOString() });

    const run = async (tx?: Tx) => {
      if (tx) {
        const found = await sql<{ id: string; provider: string; status: string }>`
          SELECT id, provider, status FROM app.message WHERE id = ${messageId} AND tenant_id = ${tenantId}
        `.execute(tx);
        const row = found.rows[0];
        if (!row) throw AppError.of('NOT_FOUND', `Message '${messageId}' was not found.`);
        check(row.provider, row.status);
        await sql`
          UPDATE app.message
             SET status = ${outcome},
                 status_history = status_history || ${JSON.stringify([entry(outcome)])}::jsonb
           WHERE id = ${messageId} AND tenant_id = ${tenantId}
        `.execute(tx);
        await sql`
          INSERT INTO app.audit_event (
            id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, after, occurred_at
          ) VALUES (
            ${`aud_${nextUlid()}`}, ${tenantId}, ${ctx.principal.kind ?? 'USER'}, ${ctx.principal.id}, 'message.simulated_delivery',
            'message', ${messageId}, ${ctx.correlationId}, ${JSON.stringify({ status: outcome })}::jsonb, now()
          )
        `.execute(tx);
        return { id: messageId, status: outcome };
      }
      // Test-only in-memory path.
      const msg = MessagingService.memoryMessages.get(messageId);
      if (!msg || msg.tenantId !== tenantId)
        throw AppError.of('NOT_FOUND', `Message '${messageId}' was not found.`);
      check(msg.provider, msg.status);
      msg.status = outcome;
      msg.statusHistory = [...msg.statusHistory, entry(outcome)];
      return { id: messageId, status: outcome };
    };

    if (this.txRunner) {
      try {
        return await this.txRunner.withTenantTx(ctx, (tx) => run(tx));
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'No TxRunner configured for this test') return run();
        throw err;
      }
    }
    return run();
  }

  /**
   * API-MSG-002: List Message Templates (GET /v1/message-templates)
   */
  async listTemplates(
    ctx: RequestContext,
    query: ListTemplatesQuery,
  ): Promise<{ data: MessageTemplate[]; meta: { nextCursor: string | null; limit: number } }> {
    const tenantId = ctx.principal.tenantId;
    const limit = query.limit ?? 50;

    const hasPermission =
      ctx.principal.grants.some((g) => g.code === 'message.send') ||
      ctx.principal.grants.some((g) => g.code === 'config.manage');
    if (!hasPermission) {
      throw AppError.of('FORBIDDEN', 'Principal requires message.send or config.manage to list templates');
    }

    if (this.txRunner) {
      try {
        return await this.txRunner.withTenantTx(ctx, async (tx) => {
          const qb = sql<{
            id: string;
            tenant_id: string;
            code: string;
            channel: string;
            language: string;
            category: string;
            body: string;
            variables: string;
            provider_template_id: string | null;
            version: number;
            status: string;
            provider_status: string | null;
            provider_status_reason: string | null;
            provider_status_at: Date | null;
            dlt_entity_id: string | null;
            dlt_template_id: string | null;
            subject: string | null;
            lock_version: number;
            created_at: Date;
            created_by: string;
            updated_at: Date;
            updated_by: string;
          }>`
            SELECT * FROM app.message_template
            WHERE tenant_id = ${tenantId}
              ${query.channel ? sql`AND channel = ${query.channel}` : sql``}
              ${query.category ? sql`AND category = ${query.category}` : sql``}
              ${query.status ? sql`AND status = ${query.status}` : sql``}
              ${query.cursor ? sql`AND id < ${query.cursor}` : sql``}
            ORDER BY id DESC
            LIMIT ${limit + 1}
          `;

          const res = await qb.execute(tx);
          const rows = res.rows;
          const hasMore = rows.length > limit;
          const resultRows = hasMore ? rows.slice(0, limit) : rows;
          const lastRow = resultRows[resultRows.length - 1];
          const nextCursor = hasMore && lastRow ? lastRow.id : null;

          const data: MessageTemplate[] = resultRows.map(templateFromRow);

          return { data, meta: { nextCursor, limit } };
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'No TxRunner configured for this test') {
          // Fall through to in-memory fallback
        } else {
          throw err;
        }
      }
    }

    // In-memory fallback
    const all = Array.from(MessagingService.memoryTemplates.values()).filter((t) => {
      if (t.tenantId !== tenantId) return false;
      if (query.channel && t.channel !== query.channel) return false;
      if (query.category && t.category !== query.category) return false;
      if (query.status && t.status !== query.status) return false;
      if (query.cursor && t.id >= query.cursor) return false;
      return true;
    });

    all.sort((a, b) => b.id.localeCompare(a.id));
    const hasMore = all.length > limit;
    const resultRows = hasMore ? all.slice(0, limit) : all;
    const lastRow = resultRows[resultRows.length - 1];
    const nextCursor = hasMore && lastRow ? lastRow.id : null;

    return { data: resultRows, meta: { nextCursor, limit } };
  }

  /**
   * Interpolates template body with variables: {{variableName}} -> value
   */
  static interpolate(body: string, variables: Record<string, unknown>): string {
    return interpolateTemplate(body, variables);
  }

  /**
   * API-MSG-003: Dispatch Message (POST /v1/messages)
   */
  async sendMessage(
    ctx: RequestContext,
    input: SendMessageInput,
    idempotencyKey: string,
    adapterOverride?: ChannelAdapter,
  ): Promise<{ message: MessageRecord; isReplayed: boolean }> {
    const tenantId = ctx.principal.tenantId;
    const adapter = adapterOverride ?? this.getAdapter(input.channel);

    const run = async (tx?: Tx) => {
      const claim = await this.claimIdempotency(
        tx,
        tenantId,
        ctx.principal.id,
        idempotencyKey,
        'POST',
        '/v1/messages',
        input,
      );
      if (claim.isReplayed && claim.responseBody) {
        return { message: claim.responseBody as MessageRecord, isReplayed: true };
      }

      // RBI 101O (from 1 January 2027): a message names the DSA and, where it says so, the lender, and a person cannot type either. So for a
      // person's send the server fills {{companyName}} with the tenant's legal name and {{lenderName}} with the application's lender, after the
      // request was claimed (the stored request is what was sent). An automatic send (SERVICE) brings the lender of its own event and keeps it.
      // A lender that is not known stays empty, so a template that requires it is blocked (TEMPLATE_VARIABLES_INVALID), never sent blank.
      if (tx && ctx.principal.kind !== 'SERVICE') {
        // A read that fails fills nothing: a template that requires the name is then blocked, never sent with a name a person typed.
        const facts = await readStageFacts(tx, tenantId, {
          applicationId: input.subjectType === 'LOAN_APPLICATION' ? input.subjectId : null,
          preferSanctioned: false,
        }).catch(() => ({ companyName: null, applicationId: null, lenderName: null, loanAmount: null }));
        const { companyName: _typedCompany, lenderName: _typedLender, ...typed } = input.variables;
        input = {
          ...input,
          variables: {
            ...typed,
            ...(facts.companyName ? { companyName: facts.companyName } : {}),
            ...(facts.lenderName ? { lenderName: facts.lenderName } : {}),
          },
        };
      }

      // In-memory template override resolution if no tx
      let templateOverride: MessageTemplate | undefined;
      if (!tx) {
        templateOverride = Array.from(MessagingService.memoryTemplates.values()).find(
          (t) =>
            t.tenantId === tenantId &&
            t.code === input.templateCode &&
            (!input.templateVersion || t.version === input.templateVersion),
        );
      }

      // Step 1: Send-Eligibility Guard evaluation
      const guardResult = await this.sendGuard.evaluate(
        ctx,
        input,
        adapter,
        tx,
        templateOverride,
        MessagingService.memoryOptOuts,
      );

      // Step 2: Handle blocked decision
      if (!guardResult.eligible) {
        const blockedId = `msg_${nextUlid()}`;
        const nowIso = ctx.now.toISOString();

        const blockedRecord: MessageRecord = {
          id: blockedId as MessageRecord['id'],
          tenantId,
          direction: 'OUTBOUND',
          channel: input.channel,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          templateVersionId: guardResult.template?.id ?? 'tmpl_UNKNOWN',
          recipientHash: guardResult.recipientHash,
          recipientMasked: guardResult.recipientMasked,
          variablesRedacted: guardResult.redactedVariables,
          provider: adapter.providerName,
          providerMessageId: null,
          status: 'BLOCKED',
          statusHistory: [
            {
              status: 'BLOCKED',
              timestamp: nowIso,
              reason: guardResult.blockedReason,
            },
          ],
          blockedReason: guardResult.blockedReason ?? 'SEND_BLOCKED',
          lockVersion: 0,
          createdAt: nowIso,
          createdBy: ctx.principal.id,
          updatedAt: nowIso,
          updatedBy: ctx.principal.id,
        };

        if (tx && guardResult.template) {
          await sql`
            INSERT INTO app.message (
              id, tenant_id, direction, channel, subject_type, subject_id,
              template_version_id, recipient_hash, recipient_masked, variables_redacted,
              provider, provider_message_id, status, status_history, blocked_reason,
              lock_version, created_at, created_by, updated_at, updated_by
            ) VALUES (
              ${blockedRecord.id}, ${blockedRecord.tenantId}, ${blockedRecord.direction},
              ${blockedRecord.channel}, ${blockedRecord.subjectType}, ${blockedRecord.subjectId},
              ${blockedRecord.templateVersionId}, ${blockedRecord.recipientHash},
              ${blockedRecord.recipientMasked}, ${JSON.stringify(blockedRecord.variablesRedacted)}::jsonb,
              ${blockedRecord.provider}, ${blockedRecord.providerMessageId}, ${blockedRecord.status},
              ${JSON.stringify(blockedRecord.statusHistory)}::jsonb, ${blockedRecord.blockedReason},
              ${blockedRecord.lockVersion}, ${blockedRecord.createdAt}, ${blockedRecord.createdBy},
              ${blockedRecord.updatedAt}, ${blockedRecord.updatedBy}
            )
          `.execute(tx);

          await sql`
            INSERT INTO app.audit_event (
              id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, reason, occurred_at
            ) VALUES (
              ${`aud_${nextUlid()}`}, ${tenantId}, ${ctx.principal.kind ?? 'USER'}, ${ctx.principal.id}, 'message.blocked',
              'message', ${blockedRecord.id}, ${ctx.correlationId}, ${guardResult.blockedReason}, now()
            )
          `.execute(tx);
        } else {
          MessagingService.memoryMessages.set(blockedRecord.id, blockedRecord);
          MessagingService.memoryAudits.push({
            action: 'message.blocked',
            entityType: 'message',
            entityId: blockedRecord.id,
            tenantId,
            details: { reason: guardResult.blockedReason },
          });
        }

        // Return documented 422 SEND_BLOCKED error with machine-readable detail
        throw AppError.of(
          'SEND_BLOCKED',
          guardResult.blockedMessage ?? 'Message blocked by send-eligibility guard',
          [
            {
              field: 'status',
              issue: guardResult.blockedReason ?? 'SEND_BLOCKED',
              meta: { evaluatedTime: guardResult.evaluatedTime },
            },
          ],
        );
      }

      // Step 3: Interpolate template and call channel adapter
      const template = guardResult.template!;
      const renderedBody = MessagingService.interpolate(template.body, input.variables);

      // A provider-template channel (WhatsApp) needs the values in the order the template declares them.
      const orderedVariables = (Array.isArray(template.variables) ? template.variables : []).map((v) => {
        const value = input.variables[v.name];
        return value === undefined || value === null ? '' : String(value);
      });
      const sendResult = await adapter.send({
        recipient: input.recipient,
        body: renderedBody,
        templateCode: template.code,
        correlationId: input.correlationId ?? ctx.correlationId,
        providerTemplateId: template.providerTemplateId ?? null,
        dltTemplateId: template.dltTemplateId ?? null,
        // An email's subject may use the same {{variables}}; a template without one is sent with the default subject.
        subject: template.subject
          ? MessagingService.interpolate(template.subject, input.variables)
          : DEFAULT_EMAIL_SUBJECT,
        language: template.language,
        orderedVariables,
        ...(tx ? { tx } : {}),
        ctx,
      });
      const failureReason =
        sendResult.status === 'FAILED' && typeof sendResult.metadata?.reason === 'string'
          ? sendResult.metadata.reason
          : undefined;

      const messageId = `msg_${nextUlid()}`;
      const nowIso = ctx.now.toISOString();

      const messageRecord: MessageRecord = {
        id: messageId as MessageRecord['id'],
        tenantId,
        direction: 'OUTBOUND',
        channel: input.channel,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        templateVersionId: template.id,
        recipientHash: guardResult.recipientHash,
        recipientMasked: guardResult.recipientMasked,
        variablesRedacted: guardResult.redactedVariables,
        provider: sendResult.provider ?? adapter.providerName,
        providerMessageId: sendResult.providerMessageId,
        status: sendResult.status,
        statusHistory: [
          {
            status: sendResult.status,
            timestamp: sendResult.sentAt,
            ...(failureReason ? { reason: failureReason } : {}),
          },
        ],
        blockedReason: null,
        lockVersion: 0,
        createdAt: nowIso,
        createdBy: ctx.principal.id,
        updatedAt: nowIso,
        updatedBy: ctx.principal.id,
      };

      if (tx) {
        await sql`
          INSERT INTO app.message (
            id, tenant_id, direction, channel, subject_type, subject_id,
            template_version_id, recipient_hash, recipient_masked, variables_redacted,
            provider, provider_message_id, status, status_history, blocked_reason,
            lock_version, created_at, created_by, updated_at, updated_by
          ) VALUES (
            ${messageRecord.id}, ${messageRecord.tenantId}, ${messageRecord.direction},
            ${messageRecord.channel}, ${messageRecord.subjectType}, ${messageRecord.subjectId},
            ${messageRecord.templateVersionId}, ${messageRecord.recipientHash},
            ${messageRecord.recipientMasked}, ${JSON.stringify(messageRecord.variablesRedacted)}::jsonb,
            ${messageRecord.provider}, ${messageRecord.providerMessageId}, ${messageRecord.status},
            ${JSON.stringify(messageRecord.statusHistory)}::jsonb, ${messageRecord.blockedReason},
            ${messageRecord.lockVersion}, ${messageRecord.createdAt}, ${messageRecord.createdBy},
            ${messageRecord.updatedAt}, ${messageRecord.updatedBy}
          )
        `.execute(tx);

        await sql`
          INSERT INTO app.audit_event (
            id, tenant_id, actor_type, actor_id, action, entity_type, entity_id, correlation_id, occurred_at
          ) VALUES (
            ${`aud_${nextUlid()}`}, ${tenantId}, ${ctx.principal.kind ?? 'USER'}, ${ctx.principal.id},
            ${messageRecord.status === 'FAILED' ? 'message.send_failed' : 'message.sent'},
            'message', ${messageRecord.id}, ${ctx.correlationId}, now()
          )
        `.execute(tx);
      } else {
        MessagingService.memoryMessages.set(messageRecord.id, messageRecord);
        MessagingService.memoryAudits.push({
          action: 'message.sent',
          entityType: 'message',
          entityId: messageRecord.id,
          tenantId,
          details: { channel: messageRecord.channel, provider: messageRecord.provider },
        });
      }

      await this.completeIdempotency(tx, tenantId, ctx.principal.id, idempotencyKey, 201, messageRecord);
      return { message: messageRecord, isReplayed: false };
    };

    if (this.txRunner) {
      try {
        return await this.txRunner.withTenantTx(ctx, (tx) => run(tx));
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'No TxRunner configured for this test') {
          return run();
        }
        throw err;
      }
    }
    return run();
  }

  /**
   * API-MSG-004: List Messages for Subject (GET /v1/messages?subjectType=&subjectId=)
   */
  async listMessages(
    ctx: RequestContext,
    query: ListMessagesQuery,
  ): Promise<{ data: MessageRecord[]; meta: { nextCursor: string | null; limit: number } }> {
    const tenantId = ctx.principal.tenantId;
    const limit = query.limit ?? 50;

    const hasPermission =
      ctx.principal.grants.some((g) => g.code === 'message.send') ||
      ctx.principal.grants.some((g) => g.code === 'config.manage');
    if (!hasPermission) {
      throw AppError.of(
        'FORBIDDEN',
        'Principal requires message.send or config.manage to list message history',
      );
    }

    if (this.txRunner) {
      try {
        return await this.txRunner.withTenantTx(ctx, async (tx) => {
          // API-MSG-004: a subject's history needs read permission on the subject; without a subject, a user sees the
          // messages they sent, and a config.manage holder (messaging administrator) sees the tenant's.
          const admin = ctx.principal.grants.some((g) => g.code === 'config.manage' && g.scope === 'TENANT');
          if (query.subjectType && query.subjectId) {
            await this.requireSubjectRead(tx, ctx, query.subjectType, query.subjectId);
          }
          const res = await sql<{
            id: string;
            tenant_id: string;
            direction: string;
            channel: string;
            subject_type: string;
            subject_id: string;
            template_version_id: string | null;
            recipient_hash: string;
            recipient_masked: string;
            variables_redacted: string;
            provider: string;
            provider_message_id: string | null;
            status: string;
            status_history: string;
            blocked_reason: string | null;
            body_redacted: string | null;
            lock_version: number;
            created_at: Date;
            created_by: string;
            updated_at: Date;
            updated_by: string;
          }>`
            SELECT * FROM app.message
            WHERE tenant_id = ${tenantId}
              ${query.subjectType ? sql`AND subject_type = ${query.subjectType}` : sql``}
              ${query.subjectId ? sql`AND subject_id = ${query.subjectId}` : sql``}
              ${!query.subjectId && !admin ? sql`AND created_by = ${ctx.principal.id}` : sql``}
              ${query.channel ? sql`AND channel = ${query.channel}` : sql``}
              ${query.status ? sql`AND status = ${query.status}` : sql``}
              ${query.cursor ? sql`AND id < ${query.cursor}` : sql``}
            ORDER BY id DESC
            LIMIT ${limit + 1}
          `.execute(tx);

          const rows = res.rows;
          const hasMore = rows.length > limit;
          const resultRows = hasMore ? rows.slice(0, limit) : rows;
          const lastRow = resultRows[resultRows.length - 1];
          const nextCursor = hasMore && lastRow ? lastRow.id : null;

          const data: MessageRecord[] = resultRows.map((r) => ({
            id: r.id as MessageRecord['id'],
            tenantId: r.tenant_id,
            direction: r.direction as MessageRecord['direction'],
            channel: r.channel as MessageRecord['channel'],
            subjectType: r.subject_type,
            subjectId: r.subject_id,
            templateVersionId: r.template_version_id,
            recipientHash: r.recipient_hash,
            recipientMasked: r.recipient_masked,
            variablesRedacted:
              typeof r.variables_redacted === 'string'
                ? JSON.parse(r.variables_redacted)
                : (r.variables_redacted as MessageRecord['variablesRedacted']),
            provider: r.provider,
            providerMessageId: r.provider_message_id,
            status: r.status as MessageRecord['status'],
            statusHistory:
              typeof r.status_history === 'string'
                ? JSON.parse(r.status_history)
                : (r.status_history as MessageRecord['statusHistory']),
            blockedReason: r.blocked_reason,
            bodyRedacted: r.body_redacted,
            lockVersion: r.lock_version,
            createdAt: new Date(r.created_at).toISOString(),
            createdBy: r.created_by,
            updatedAt: new Date(r.updated_at).toISOString(),
            updatedBy: r.updated_by,
          }));

          return { data, meta: { nextCursor, limit } };
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'No TxRunner configured for this test') {
          // Fall through to in-memory fallback
        } else {
          throw err;
        }
      }
    }

    // In-memory fallback
    const all = Array.from(MessagingService.memoryMessages.values()).filter((m) => {
      if (m.tenantId !== tenantId) return false;
      if (query.subjectType && m.subjectType !== query.subjectType) return false;
      if (query.subjectId && m.subjectId !== query.subjectId) return false;
      if (query.channel && m.channel !== query.channel) return false;
      if (query.status && m.status !== query.status) return false;
      if (query.cursor && m.id >= query.cursor) return false;
      return true;
    });

    all.sort((a, b) => b.id.localeCompare(a.id));
    const hasMore = all.length > limit;
    const resultRows = hasMore ? all.slice(0, limit) : all;
    const lastRow = resultRows[resultRows.length - 1];
    const nextCursor = hasMore && lastRow ? lastRow.id : null;

    return { data: resultRows, meta: { nextCursor, limit } };
  }

  /** 404 unless the subject exists and the caller holds its read permission (or message.send) with a covering scope. */
  private async requireSubjectRead(tx: Tx, ctx: RequestContext, type: string, id: string): Promise<void> {
    const codes: Record<string, string> = {
      LEAD: 'lead.read',
      CUSTOMER: 'customer.read',
      LOAN_APPLICATION: 'application.read',
    };
    const r =
      type === 'LEAD'
        ? await sql<{
            b: string;
            o: string | null;
          }>`SELECT branch_id AS b, owner_user_id AS o FROM app.lead WHERE id = ${id}`.execute(tx)
        : type === 'CUSTOMER'
          ? await sql<{
              b: string;
              o: string | null;
            }>`SELECT home_branch_id AS b, created_by AS o FROM app.customer WHERE id = ${id}`.execute(tx)
          : await sql<{
              b: string;
              o: string | null;
            }>`SELECT branch_id AS b, sales_owner_id AS o FROM app.loan_application WHERE id = ${id}`.execute(
              tx,
            );
    const row = r.rows[0];
    const p = ctx.principal;
    const covers = (code: string) =>
      p.grants
        .filter((g) => g.code === code)
        .some(
          (g) =>
            g.scope === 'TENANT' ||
            (g.scope === 'BRANCH' && !!row && [...g.branchIds, p.primaryBranchId].includes(row.b)) ||
            (g.scope === 'TEAM' && !!row?.o && [p.id, ...p.managedTeamMemberIds].includes(row.o)) ||
            (g.scope === 'OWN' && row?.o === p.id),
        );
    if (!row || !(covers(codes[type] ?? '') || covers('message.send') || covers('config.manage'))) {
      throw AppError.of('NOT_FOUND', 'Subject not found');
    }
  }

  /**
   * Resolves a public webhook connection path to its configured tenant and provider (ENT-115).
   * Does NOT trust caller-supplied tenant identifiers.
   */
  async resolvePublicEntry(connectionPathId: string, provider: string): Promise<PublicEntryRecord | null> {
    if (this.txRunner) {
      try {
        const dummyCtx: RequestContext = {
          principal: {
            kind: 'SERVICE',
            id: 'SYSTEM:webhook_resolver',
            tenantId: 'ten_SYSTEM',
            primaryBranchId: null,
            managedTeamMemberIds: [],
            queueIds: [],
            grants: [],
            authTime: null,
          },
          correlationId: `corr_res_${connectionPathId}`,
          now: new Date(),
        };

        const resolved = await this.txRunner.withTenantTx(dummyCtx, async (tx) => {
          const dbRes = await sql<{
            tenant_id: string;
            provider: string;
            connection_id: string;
            signing_secret: string | null;
            status: string;
          }>`
            SELECT * FROM app.resolve_public_entry(${connectionPathId})
          `.execute(tx);
          const row = dbRes.rows[0];
          if (row && row.provider.toUpperCase() === provider.toUpperCase()) {
            return {
              connectionPathId,
              tenantId: row.tenant_id,
              provider: row.provider,
              connectionId: row.connection_id,
              signingSecret: row.signing_secret ?? undefined,
              status: row.status as 'ACTIVE' | 'INACTIVE',
            };
          }
          return null;
        });

        // With a database, the database is the only registry: an unknown path is unknown.
        return resolved;
      } catch (err: unknown) {
        if (!(err instanceof Error && err.message === 'No TxRunner configured for this test')) throw err;
      }
    }

    // Unit-test seam only (no database configured): the in-memory registry and the default test connection.

    const mem = MessagingService.memoryPublicEntries.get(connectionPathId);
    if (mem && mem.provider.toUpperCase() === provider.toUpperCase() && mem.status === 'ACTIVE') {
      return mem;
    }

    // Default test connection fallback for integration/unit tests. It has a synthetic signing secret like any real connection must (AUD-007):
    // a test posting to it signs its body with MessagingService.TEST_DEFAULT_SIGNING_SECRET.
    if (connectionPathId === 'conn_default') {
      return {
        connectionPathId: 'conn_default',
        tenantId: 'ten_01JTESTTENANT00000000000000',
        provider,
        connectionId: 'conn_default',
        signingSecret: MessagingService.TEST_DEFAULT_SIGNING_SECRET,
        status: 'ACTIVE',
      };
    }

    return null;
  }

  /**
   * P3-03: a WhatsApp provider's receipt or reply (POST /public/v1/webhooks/messaging/twilio/:connectionPathId). The tenant is the one the
   * callback path resolves to; the signature is checked by the provider port against the connection's own credential. Any failure to
   * resolve or verify answers the same 401, so a caller learns nothing about which part was wrong.
   */
  async handleWhatsAppCallback(
    provider: string,
    connectionPathId: string,
    params: Record<string, string>,
    signature: string | undefined,
  ): Promise<CallbackResult> {
    const port = this.options.whatsappPort;
    if (!port || !this.txRunner) throw AppError.of('UNAUTHENTICATED', 'The webhook could not be verified.');
    const entry = await this.resolvePublicEntry(connectionPathId, provider);
    if (!entry || entry.status !== 'ACTIVE')
      throw AppError.of('UNAUTHENTICATED', 'The webhook could not be verified.');
    return processWhatsAppCallback(
      {
        txRunner: this.txRunner,
        whatsappPort: port,
        ...(this.options.consentPort ? { consentPort: this.options.consentPort } : {}),
      },
      { tenantId: entry.tenantId, provider: entry.provider, connectionId: entry.connectionId },
      params,
      signature,
    );
  }

  /** P3-03: POST /v1/message-templates/:id/provider-sync. Asks the provider whether it has approved the template and records the answer. */
  async syncTemplateProvider(ctx: RequestContext, templateId: string): Promise<MessageTemplate> {
    if (!ctx.principal.grants.some((g) => withLegacy('message_template.manage').includes(g.code))) {
      throw AppError.of(
        'FORBIDDEN',
        'Principal requires message_template.manage permission to check a template with the provider',
      );
    }
    const port = this.options.whatsappPort;
    if (!port || !this.txRunner) {
      throw AppError.of('DEPENDENCY_UNAVAILABLE', 'WhatsApp is not configured on this server.');
    }
    return syncTemplateProvider({ txRunner: this.txRunner, whatsappPort: port }, ctx, templateId);
  }

  /**
   * API-MSG-005: Canonical Public Webhook Callback (POST /public/v1/webhooks/messaging/:provider/:connectionPathId)
   */
  async handlePublicWebhook(
    provider: string,
    connectionPathId: string,
    payload: {
      eventId?: string;
      providerMessageId?: string;
      status?: 'DELIVERED' | 'FAILED' | 'UNDELIVERED';
      timestamp?: string;
    },
    signature?: string,
    rawBody?: Buffer,
  ): Promise<{ received: boolean; processed: boolean; deduplicated: boolean }> {
    const entry = await this.resolvePublicEntry(connectionPathId, provider);
    if (!entry || entry.status !== 'ACTIVE') {
      throw AppError.of('NOT_FOUND', 'Unknown or inactive public webhook connection path');
    }

    // P3-03: the signature is CHECKED, not only required. It is the hex HMAC-SHA256 of the exact bytes received, keyed with the connection's
    // signing secret (an optional "sha256=" prefix is accepted), compared in constant time.
    // 9.1.2 AUD-007: fail closed. A connection with no signing secret cannot prove who is calling, so it takes no callback at all (before,
    // it took any unsigned one). Every refusal is the same 403, so a caller cannot tell a missing secret from a wrong signature.
    const refused = () => AppError.of('FORBIDDEN', 'The webhook signature could not be verified');
    if (!entry.signingSecret || !signature) throw refused();
    const expected = Buffer.from(
      crypto
        .createHmac('sha256', entry.signingSecret)
        .update(rawBody ?? Buffer.from(JSON.stringify(payload)))
        .digest('hex'),
    );
    const given = Buffer.from(signature.replace(/^sha256=/i, '').toLowerCase());
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw refused();

    const { eventId, providerMessageId, status, timestamp } = payload;
    if (!eventId || !providerMessageId || !status) {
      throw AppError.of('VALIDATION_ERROR', 'Malformed provider webhook payload', [
        { issue: 'MISSING_REQUIRED_FIELDS' },
      ]);
    }

    // Process delivery status against the verified tenant from public_entry_index
    const result = await this.handleWebhook(
      entry.tenantId,
      provider,
      eventId,
      providerMessageId,
      status,
      timestamp,
    );

    return { received: true, ...result };
  }

  /**
   * Delivery Status Webhook Handler (called with resolved tenant context)
   */
  async handleWebhook(
    tenantId: string,
    provider: string,
    eventId: string,
    providerMessageId: string,
    newStatus: 'DELIVERED' | 'FAILED' | 'UNDELIVERED',
    timestampIso?: string,
  ): Promise<{ processed: boolean; deduplicated: boolean }> {
    const timestamp = timestampIso ?? new Date().toISOString();

    const run = async (tx?: Tx) => {
      if (tx) {
        // Deduplication using ENT-116 dedupe_registry with namespace PROVIDER_MESSAGE
        const existing = await sql<{ ref_id: string }>`
          SELECT ref_id FROM app.dedupe_registry
          WHERE tenant_id = ${tenantId}
            AND namespace = 'PROVIDER_MESSAGE'
            AND key = ${`${provider}:${eventId}`}
        `.execute(tx);

        if (existing.rows.length > 0) {
          return { processed: true, deduplicated: true };
        }

        // Register deduplication entry
        await sql`
          INSERT INTO app.dedupe_registry (
            tenant_id, namespace, key, ref_id, created_at, expires_at
          ) VALUES (
            ${tenantId}, 'PROVIDER_MESSAGE', ${`${provider}:${eventId}`}, ${providerMessageId},
            now(), now() + interval '7 days'
          )
        `.execute(tx);

        // Update message status
        const updateRes = await sql<{ id: string; status_history: string }>`
          SELECT id, status_history FROM app.message
          WHERE tenant_id = ${tenantId}
            AND provider = ${provider}
            AND provider_message_id = ${providerMessageId}
          FOR UPDATE
        `.execute(tx);

        const row = updateRes.rows[0];
        if (row) {
          const history =
            typeof row.status_history === 'string' ? JSON.parse(row.status_history) : row.status_history;
          history.push({
            status: newStatus,
            timestamp,
            providerEventId: eventId,
          });

          await sql`
            UPDATE app.message
            SET status = ${newStatus},
                status_history = ${JSON.stringify(history)}::jsonb,
                updated_at = now()
            WHERE id = ${row.id}
          `.execute(tx);
        }

        return { processed: true, deduplicated: false };
      }

      return { processed: true, deduplicated: false };
    };

    if (this.txRunner) {
      const dummyCtx: RequestContext = {
        principal: {
          kind: 'SERVICE',
          id: 'SYSTEM:webhook',
          tenantId,
          primaryBranchId: null,
          managedTeamMemberIds: [],
          queueIds: [],
          grants: [],
          authTime: null,
        },
        correlationId: `corr_wh_${eventId}`,
        now: new Date(),
      };
      try {
        return await this.txRunner.withTenantTx(dummyCtx, (tx) => run(tx));
      } catch (err: unknown) {
        if (err instanceof Error && err.message === 'No TxRunner configured for this test') {
          return run();
        }
        throw err;
      }
    }
    return run();
  }
}
