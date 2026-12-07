// apps/api/src/modules/crm/messaging/send-guard.ts — owner: Dev 1 / Dev 5
// CMP-MSG.04.1: Send-Eligibility Guard (MOD-MSG / SUB-MSG.04)
import crypto from 'node:crypto';
import {
  toE164Mobile,
  type BlockedReason,
  type MessageChannel,
  type MessageRecipient,
  type MessageTemplate,
  type RequestContext,
  type SendMessageInput,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ChannelAdapter } from './channel-adapter';
import { isOutsideContactHours } from '@dsa/contracts';
import { DEFAULT_QUIET_END_HOUR, DEFAULT_QUIET_START_HOUR, isQuietAt } from './quiet-hours';

export interface EligibilityResult {
  eligible: boolean;
  blockedReason?: BlockedReason;
  blockedMessage?: string;
  template?: MessageTemplate;
  recipientHash: string;
  recipientMasked: string;
  redactedVariables: Record<string, unknown>;
  evaluatedTime: string;
}

export interface GuardOptions {
  bypassQuietHoursForTest?: boolean;
  defaultTimezone?: string;
  quietHoursStartHour?: number; // 19 (7 PM), RBI 101N
  quietHoursEndHour?: number; // 9 (9 AM)
  frequencyCapPerHour?: number; // default 5
}

export interface TenantCalendarConfig {
  timezone?: string;
  quietHoursStartHour?: number;
  quietHoursEndHour?: number;
}

export interface MessageSubject {
  branchId: string;
  ownerUserId: string | null;
  leadId: string | null;
  customerId: string | null;
}

/**
 * The subject a message is about, with what scope and consent need: its branch and owner, and the lead and customer behind it. Null when it
 * does not exist in the caller's tenant (row-level security). Shared by the send-guard and the WhatsApp reply handler (P3-03).
 */
export async function findMessageSubject(tx: Tx, type: string, id: string): Promise<MessageSubject | null> {
  if (type === 'LEAD') {
    const r = await sql<{ branch_id: string; owner_user_id: string | null; customer_id: string | null }>`
      SELECT branch_id, owner_user_id, customer_id FROM app.lead WHERE id = ${id}`.execute(tx);
    const row = r.rows[0];
    return row
      ? { branchId: row.branch_id, ownerUserId: row.owner_user_id, leadId: id, customerId: row.customer_id }
      : null;
  }
  if (type === 'CUSTOMER') {
    const r = await sql<{
      home_branch_id: string;
    }>`SELECT home_branch_id FROM app.customer WHERE id = ${id}`.execute(tx);
    const row = r.rows[0];
    return row ? { branchId: row.home_branch_id, ownerUserId: null, leadId: null, customerId: id } : null;
  }
  if (type === 'LOAN_APPLICATION') {
    const r = await sql<{
      branch_id: string;
      sales_owner_id: string;
      customer_id: string;
      lead_id: string | null;
    }>`
      SELECT branch_id, sales_owner_id, customer_id, lead_id FROM app.loan_application WHERE id = ${id}`.execute(
      tx,
    );
    const row = r.rows[0];
    return row
      ? {
          branchId: row.branch_id,
          ownerUserId: row.sales_owner_id,
          leadId: row.lead_id,
          customerId: row.customer_id,
        }
      : null;
  }
  return null;
}

export class SendEligibilityGuard {
  private tenantCalendars = new Map<string, TenantCalendarConfig>();
  static memoryClaimedSlots = new Set<string>();

  constructor(private readonly options: GuardOptions = {}) {}

  setTenantCalendar(tenantId: string, config: TenantCalendarConfig): void {
    this.tenantCalendars.set(tenantId, config);
  }

  /** The subject with what scope and consent need (see findMessageSubject). */
  private findSubject(tx: Tx, type: string, id: string): Promise<MessageSubject | null> {
    return findMessageSubject(tx, type, id);
  }

  /** message.send (or config.manage) at TENANT scope, or BRANCH covering the subject's branch, or TEAM/OWN covering its owner. */
  private sendScopeCovers(
    ctx: RequestContext,
    subject: { branchId: string; ownerUserId: string | null },
  ): boolean {
    const p = ctx.principal;
    if (p.kind === 'SERVICE') return true;
    return p.grants
      .filter((g) => g.code === 'message.send' || g.code === 'config.manage')
      .some((g) => {
        if (g.scope === 'TENANT') return true;
        if (g.scope === 'BRANCH') return [...g.branchIds, p.primaryBranchId].includes(subject.branchId);
        if (g.scope === 'TEAM')
          return !!subject.ownerUserId && [p.id, ...p.managedTeamMemberIds].includes(subject.ownerUserId);
        if (g.scope === 'OWN') return subject.ownerUserId === p.id;
        return false;
      });
  }

  static resetMemorySlots(): void {
    SendEligibilityGuard.memoryClaimedSlots.clear();
  }

  /**
   * Hashes recipient identifier with SHA-256 (Contracts §12 / R-OPS)
   */
  static hashRecipient(recipient: MessageRecipient, channel?: MessageChannel): string {
    // A mobile channel (SMS, WhatsApp) is addressed by the mobile number, as E.164, so the same customer hashes the same whether the number
    // was typed with +91, 91 or nothing, and whether the hash is made when sending or when a reply comes in (P3-03). Email is by address.
    if ((channel === 'SMS' || channel === 'WHATSAPP') && recipient.mobile) {
      const mobile = recipient.mobile.trim();
      return crypto
        .createHash('sha256')
        .update(toE164Mobile(mobile) ?? mobile.toLowerCase())
        .digest('hex');
    }
    const raw = (recipient.email || recipient.mobile || '').trim().toLowerCase();
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  /**
   * Masks recipient identifier (S2 masking)
   */
  static maskRecipient(recipient: MessageRecipient, channel?: MessageChannel): string {
    // The same rule as hashRecipient: a mobile channel shows the mobile (masked), not an email that happens to be on the recipient too.
    const preferMobile = (channel === 'SMS' || channel === 'WHATSAPP') && !!recipient.mobile;
    if (recipient.email && !preferMobile) {
      const parts = recipient.email.trim().toLowerCase().split('@');
      if (parts.length === 2 && parts[0] && parts[1]) {
        const local = parts[0];
        const domain = parts[1];
        const maskedLocal =
          local.length <= 2
            ? `${local[0]}*`
            : `${local[0]}${'*'.repeat(local.length - 2)}${local[local.length - 1]}`;
        return `${maskedLocal}@${domain}`;
      }
      return '***@***.***';
    }

    if (recipient.mobile) {
      const clean = recipient.mobile.trim();
      if (clean.length > 7) {
        const start = clean.slice(0, 4);
        const end = clean.slice(-3);
        return `${start}****${end}`;
      }
      return '****';
    }

    return '***';
  }

  /**
   * Redacts sensitive variable keys from stored payloads
   */
  static redactVariables(vars: Record<string, unknown>): Record<string, unknown> {
    const sensitivePattern = /pass|pin|token|secret|otp|auth|aadhaar|pan|account/i;
    const redacted: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(vars)) {
      if (sensitivePattern.test(key)) {
        redacted[key] = '[REDACTED]';
      } else {
        redacted[key] = value;
      }
    }
    return redacted;
  }

  /**
   * Evaluates if the current evaluation time falls within quiet hours.
   * Default: 19:00 to 09:00 in tenant's configured timezone (RBI 101N contact window 09:00 to 19:00, from 1 January 2027).
   * A configured window can only add quiet time: the regulatory window applies whatever a calendar says.
   */
  isWithinQuietHours(
    now: Date,
    timezone = 'Asia/Kolkata',
    startHour = this.options.quietHoursStartHour ?? DEFAULT_QUIET_START_HOUR,
    endHour = this.options.quietHoursEndHour ?? DEFAULT_QUIET_END_HOUR,
  ): boolean {
    if (this.options.bypassQuietHoursForTest) {
      return false;
    }
    // One definition (quiet-hours.ts), shared with the jobs that book a message for the next time it is allowed. It fails closed.
    return isQuietAt(now, timezone, startHour, endHour) || isOutsideContactHours(now, timezone);
  }

  /**
   * Evaluates all 10 send-eligibility checks atomically before dispatch.
   */
  async evaluate(
    ctx: RequestContext,
    input: SendMessageInput,
    adapter: ChannelAdapter,
    tx?: Tx,
    templateOverride?: MessageTemplate,
    optOutOverrides?: Set<string>,
  ): Promise<EligibilityResult> {
    const tenantId = ctx.principal.tenantId;
    const recipientHash = SendEligibilityGuard.hashRecipient(input.recipient, input.channel);
    const recipientMasked = SendEligibilityGuard.maskRecipient(input.recipient, input.channel);
    const redactedVariables = SendEligibilityGuard.redactVariables(input.variables);
    const evaluatedTime = ctx.now.toISOString();

    // 1. Permission check
    const hasPermission =
      ctx.principal.grants.some((g) => g.code === 'message.send') ||
      ctx.principal.grants.some((g) => g.code === 'config.manage');
    if (!hasPermission) {
      return {
        eligible: false,
        blockedReason: 'UNAUTHORIZED',
        blockedMessage: 'Principal does not have message.send permission',
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    // 2. Channel recipient format check
    if (input.channel === 'EMAIL' && !input.recipient.email) {
      return {
        eligible: false,
        blockedReason: 'RECIPIENT_INVALID',
        blockedMessage: 'Email channel requires valid recipient email address',
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }
    if ((input.channel === 'SMS' || input.channel === 'WHATSAPP') && !input.recipient.mobile) {
      return {
        eligible: false,
        blockedReason: 'RECIPIENT_INVALID',
        blockedMessage: `${input.channel} channel requires valid recipient mobile phone number`,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    // 4. Opt-out / DND check
    if (optOutOverrides && optOutOverrides.has(`${tenantId}:${recipientHash}:${input.channel}`)) {
      return {
        eligible: false,
        blockedReason: 'OPT_OUT_CHANNEL',
        blockedMessage: `Recipient has opted out of communication on channel ${input.channel}`,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    // 4b. The same opt-out, from the database (P3-03): a customer who replied STOP is never messaged again on that channel. The key is the
    // recipient hash, which for a mobile channel is the E.164 number, so it matches however the number was typed.
    if (tx) {
      const optedOut = await sql<{ id: string }>`
        SELECT id FROM app.message_opt_out
         WHERE tenant_id = ${tenantId} AND channel = ${input.channel} AND recipient_hash = ${recipientHash} LIMIT 1
      `.execute(tx);
      if (optedOut.rows.length > 0) {
        return {
          eligible: false,
          blockedReason: 'OPT_OUT_CHANNEL',
          blockedMessage: `Recipient has opted out of communication on channel ${input.channel}`,
          recipientHash,
          recipientMasked,
          redactedVariables,
          evaluatedTime,
        };
      }
    }

    // 5. Quiet hours check (ENT-015 business calendar / tenant timezone)
    let tenantTimezone = this.options.defaultTimezone;
    let quietStart = this.options.quietHoursStartHour ?? DEFAULT_QUIET_START_HOUR;
    let quietEnd = this.options.quietHoursEndHour ?? DEFAULT_QUIET_END_HOUR;

    if (tx) {
      try {
        const tenantRes = await sql<{ timezone: string }>`
          SELECT timezone FROM app.tenant WHERE id = ${tenantId} LIMIT 1
        `.execute(tx);
        if (tenantRes.rows.length > 0 && tenantRes.rows[0]?.timezone) {
          tenantTimezone = tenantRes.rows[0].timezone;
        }
      } catch {
        // Fail closed if tenant timezone lookup fails
      }
    }

    const customCalendar = this.tenantCalendars.get(tenantId);
    if (customCalendar) {
      if (customCalendar.timezone) tenantTimezone = customCalendar.timezone;
      if (customCalendar.quietHoursStartHour !== undefined) quietStart = customCalendar.quietHoursStartHour;
      if (customCalendar.quietHoursEndHour !== undefined) quietEnd = customCalendar.quietHoursEndHour;
    }

    if (!tenantTimezone) {
      tenantTimezone = 'Asia/Kolkata'; // fallback to platform default
    }

    if (this.isWithinQuietHours(ctx.now, tenantTimezone, quietStart, quietEnd)) {
      return {
        eligible: false,
        blockedReason: 'QUIET_HOURS',
        blockedMessage: `Sending blocked during quiet hours (${quietStart}:00 - ${quietEnd}:00 in timezone ${tenantTimezone})`,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    // 6. Template validity & approval check
    let template = templateOverride;
    if (!template && tx) {
      const tmplRes = await sql<{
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
          AND code = ${input.templateCode}
          ${input.templateVersion ? sql`AND version = ${input.templateVersion}` : sql``}
        ORDER BY version DESC
        LIMIT 1
      `.execute(tx);

      const row = tmplRes.rows[0];
      if (row) {
        template = {
          id: row.id as MessageTemplate['id'],
          tenantId: row.tenant_id,
          code: row.code,
          channel: row.channel as MessageTemplate['channel'],
          language: row.language,
          category: row.category as MessageTemplate['category'],
          body: row.body,
          variables:
            typeof row.variables === 'string'
              ? JSON.parse(row.variables)
              : (row.variables as MessageTemplate['variables']),
          providerTemplateId: row.provider_template_id,
          version: row.version,
          status: row.status as MessageTemplate['status'],
          providerStatus: (row.provider_status ?? 'NOT_SUBMITTED') as NonNullable<
            MessageTemplate['providerStatus']
          >,
          providerStatusReason: row.provider_status_reason,
          providerStatusAt: row.provider_status_at ? new Date(row.provider_status_at).toISOString() : null,
          dltEntityId: row.dlt_entity_id,
          dltTemplateId: row.dlt_template_id,
          subject: row.subject,
          lockVersion: row.lock_version,
          createdAt: new Date(row.created_at).toISOString(),
          createdBy: row.created_by,
          updatedAt: new Date(row.updated_at).toISOString(),
          updatedBy: row.updated_by,
        };
      }
    }

    if (!template) {
      return {
        eligible: false,
        blockedReason: 'TEMPLATE_NOT_FOUND',
        blockedMessage: `Template code ${input.templateCode} not found in tenant`,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    if (template.status !== 'APPROVED') {
      return {
        eligible: false,
        blockedReason: 'TEMPLATE_NOT_APPROVED',
        blockedMessage: `Template ${template.code} version ${template.version} is ${template.status}, not APPROVED`,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    // A WhatsApp business-initiated message is a template the provider has approved, not only one this CRM has approved (P3-03).
    if (adapter.requiresProviderApproval) {
      if (!template.providerTemplateId) {
        return {
          eligible: false,
          blockedReason: 'TEMPLATE_NOT_APPROVED',
          blockedMessage: `Template ${template.code} version ${template.version} has no provider template id, so the provider has not approved it`,
          template,
          recipientHash,
          recipientMasked,
          redactedVariables,
          evaluatedTime,
        };
      }
      if (template.providerStatus !== 'APPROVED') {
        return {
          eligible: false,
          blockedReason: 'TEMPLATE_NOT_APPROVED',
          blockedMessage: `The provider has not approved template ${template.code} version ${template.version} (provider status ${template.providerStatus ?? 'NOT_SUBMITTED'})`,
          template,
          recipientHash,
          recipientMasked,
          redactedVariables,
          evaluatedTime,
        };
      }
    }

    // P4-08: in production an SMS needs the template's DLT registration; nothing is sent without it.
    if (adapter.requiresDltTemplate?.() && !template.dltTemplateId) {
      return {
        eligible: false,
        blockedReason: 'TEMPLATE_NOT_APPROVED',
        blockedMessage: `Template ${template.code} version ${template.version} has no DLT template id, which an SMS needs in production`,
        template,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    // Validate required template variables
    if (template.variables && Array.isArray(template.variables)) {
      for (const v of template.variables) {
        if (v.required && (input.variables[v.name] === undefined || input.variables[v.name] === null)) {
          return {
            eligible: false,
            blockedReason: 'TEMPLATE_VARIABLES_INVALID',
            blockedMessage: `Missing required template variable: ${v.name}`,
            template,
            recipientHash,
            recipientMasked,
            redactedVariables,
            evaluatedTime,
          };
        }
      }
    }

    // 7. The subject must exist in the tenant and be within the sender's message.send scope (404 semantics: blocked as
    // SUBJECT_NOT_FOUND, never revealing that it exists elsewhere).
    if (tx) {
      const blocked = (blockedReason: BlockedReason, blockedMessage: string): EligibilityResult => ({
        eligible: false,
        blockedReason,
        blockedMessage,
        template,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      });
      const subject = await this.findSubject(tx, input.subjectType, input.subjectId);
      if (!subject || !this.sendScopeCovers(ctx, subject)) {
        return blocked('SUBJECT_NOT_FOUND', `${input.subjectType} ${input.subjectId} was not found`);
      }

      // 8. Consent: an ACTIVE, unexpired consent for the purpose, held by the lead itself, or for a customer or application by
      // the customer or by a lead that converted into it (consents captured before conversion stay valid).
      const purpose = template.category === 'MARKETING' ? 'MARKETING' : 'CONTACT';
      const consentRes = await sql<{
        id: string;
        status: string;
        expires_at: Date | null;
        captured_at: Date;
      }>`
        SELECT c.id, c.status, c.expires_at, c.captured_at FROM app.consent_record c
         WHERE c.tenant_id = ${tenantId}
           AND c.purpose = ${purpose}
           AND (
             (c.subject_type = 'LEAD' AND c.subject_id = ${subject.leadId ?? null})
             OR (c.subject_type = 'CUSTOMER' AND c.subject_id = ${subject.customerId ?? null})
             OR (c.subject_type = 'LEAD' AND ${subject.customerId ?? null}::text IS NOT NULL
                 AND c.subject_id IN (SELECT l.id FROM app.lead l WHERE l.customer_id = ${subject.customerId ?? null}))
           )
         ORDER BY c.captured_at DESC, c.created_at DESC
         LIMIT 5
      `.execute(tx);

      const rows = consentRes.rows;
      if (!rows.length) {
        return blocked('CONSENT_REQUIRED', `Active consent record for purpose ${purpose} is required`);
      }
      const withdrawn = rows.find((r) => r.status === 'WITHDRAWN');
      const active = rows.find(
        (r) => r.status === 'ACTIVE' && (!r.expires_at || new Date(r.expires_at) >= ctx.now),
      );

      if (withdrawn && (!active || new Date(withdrawn.captured_at) >= new Date(active.captured_at))) {
        return blocked('CONSENT_WITHDRAWN', `Consent for purpose ${purpose} has been withdrawn`);
      }
      if (!active) {
        return blocked('CONSENT_REQUIRED', `Consent for purpose ${purpose} has expired or is inactive`);
      }
    }

    // 8b. Provider configured check (no fake providers). DEF-24 (manual re-test 8, 2026-12-03): it runs after the policy checks
    // (opt-out, quiet hours, template, subject, consent), so a send they refuse reports their reason even when no provider is set up,
    // and before the frequency cap, so a send that cannot go out does not use up a slot. A channel whose provider is configured per tenant (WhatsApp) is asked with the
    // caller's transaction and context: the tenant needs an ACTIVE connection that the production guard accepts.
    let providerConfigured = adapter.isConfigured();
    if (providerConfigured && adapter.isConfiguredFor) {
      providerConfigured = await adapter.isConfiguredFor(tx, ctx);
    }
    if (!providerConfigured) {
      return {
        eligible: false,
        blockedReason: 'PROVIDER_NOT_CONFIGURED',
        blockedMessage: `Provider for channel ${input.channel} is not configured`,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    // 9. Frequency caps check (R2) via ENT-116 dedupe_registry with namespace MESSAGE_FREQ
    const capPerHour = this.options.frequencyCapPerHour ?? 5;
    const hourBucket = `${ctx.now.getUTCFullYear()}-${String(ctx.now.getUTCMonth() + 1).padStart(2, '0')}-${String(ctx.now.getUTCDate()).padStart(2, '0')}T${String(ctx.now.getUTCHours()).padStart(2, '0')}`;
    const expiresAt = new Date(ctx.now.getTime() + 60 * 60 * 1000);
    let slotClaimed = false;

    if (tx) {
      for (let slot = 1; slot <= capPerHour; slot++) {
        const slotKey = `freq:${recipientHash}:${hourBucket}:s${slot}`;
        // ON CONFLICT DO NOTHING never throws for a taken slot; any other error leaves the transaction unusable and propagates.
        const insertRes = await sql`
          INSERT INTO app.dedupe_registry (tenant_id, namespace, key, ref_id, expires_at)
          VALUES (${tenantId}, 'MESSAGE_FREQ', ${slotKey}, ${input.subjectId}, ${expiresAt})
          ON CONFLICT (tenant_id, namespace, key) DO NOTHING
          RETURNING key
        `.execute(tx);
        if (insertRes.rows.length > 0) {
          slotClaimed = true;
          break;
        }
      }
    } else {
      for (let slot = 1; slot <= capPerHour; slot++) {
        const slotKey = `${tenantId}:freq:${recipientHash}:${hourBucket}:s${slot}`;
        if (!SendEligibilityGuard.memoryClaimedSlots.has(slotKey)) {
          SendEligibilityGuard.memoryClaimedSlots.add(slotKey);
          slotClaimed = true;
          break;
        }
      }
    }

    if (!slotClaimed) {
      return {
        eligible: false,
        blockedReason: 'FREQUENCY_CAPPED',
        blockedMessage: `Hourly frequency cap of ${capPerHour} messages exceeded for recipient`,
        template,
        recipientHash,
        recipientMasked,
        redactedVariables,
        evaluatedTime,
      };
    }

    return {
      eligible: true,
      template,
      recipientHash,
      recipientMasked,
      redactedVariables,
      evaluatedTime,
    };
  }
}
