// apps/api/src/modules/integrations/channel-port.ts
// Module 28: Integration Management (MOD-INT) — ChannelProviderPort implementation (P4-08). The messaging module sends an SMS or an email through
// this port. It finds the tenant's active connection for the channel and calls the adapter through the registry, so the production guard (no
// simulated provider, no development vault) applies to every call. It runs in the caller's transaction. (WhatsApp has its own port.)
//
// An accepted SMS or email is reported as SENT, never QUEUED: no delivery receipt is read for either channel in this task, so "handed to the
// provider" is as far as the message goes and QUEUED would never move.
import {
  AppError,
  type AdapterResult,
  type ChannelProviderPort,
  type ChannelSendOutcome,
} from '@dsa/contracts';
import { findActiveConnection, notSentReason } from './connection-lookup';
import type { IntegrationRegistry } from './integration-registry';
import type { EmailAdapterInput } from './providers/resend-email';
import type { SmsAdapterInput } from './providers/twilio-sms';
import type { WhatsAppFailureData, WhatsAppSendOutput } from './providers/twilio-whatsapp';

export const SMS_CAPABILITY = 'MESSAGING.SMS';
export const EMAIL_CAPABILITY = 'MESSAGING.EMAIL';

export interface ChannelProviderPortOptions {
  registry: IntegrationRegistry;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function outcomeOf(
  provider: string,
  result: AdapterResult<WhatsAppSendOutput | WhatsAppFailureData>,
): ChannelSendOutcome {
  if (result.success) {
    const data = result.data as Partial<WhatsAppSendOutput> | undefined;
    if (data && typeof data.providerMessageId === 'string' && data.providerMessageId !== '') {
      return { kind: 'ACCEPTED', provider, providerMessageId: data.providerMessageId, status: 'SENT' };
    }
    return { kind: 'UNKNOWN', provider };
  }
  const reason = notSentReason(result as AdapterResult<WhatsAppFailureData>);
  return reason ? { kind: 'NOT_SENT', provider, reason } : { kind: 'UNKNOWN', provider };
}

export function createChannelProviderPort(options: ChannelProviderPortOptions): ChannelProviderPort {
  const { registry } = options;

  async function send(
    tx: Parameters<ChannelProviderPort['sendSms']>[0],
    ctx: Parameters<ChannelProviderPort['sendSms']>[1],
    capability: string,
    input: SmsAdapterInput | EmailAdapterInput,
    correlationId: string,
  ): Promise<ChannelSendOutcome> {
    const connection = await findActiveConnection(registry, tx, ctx.principal.tenantId, capability);
    if (!connection) return { kind: 'NOT_SENT', provider: null, reason: 'NO_ACTIVE_CONNECTION' };
    const provider = connection.provider;
    if (registry.unusableReason(connection) !== null) {
      return { kind: 'NOT_SENT', provider, reason: 'CONNECTION_UNUSABLE' };
    }
    try {
      // The vendor call: the customer's number or address leaves here, and only here. The registry masks the input in its call log.
      const result = await registry.executeOperation<typeof input, WhatsAppSendOutput | WhatsAppFailureData>(
        connection,
        capability,
        input,
        { correlationId },
      );
      return outcomeOf(provider, result);
    } catch (err) {
      // The registry refuses (inactive, unknown provider, production guard, vault) before any call is made: surely not sent. Anything else
      // that throws may have thrown after the call, so it is unknown.
      return err instanceof AppError
        ? { kind: 'NOT_SENT', provider, reason: 'CONNECTION_UNUSABLE' }
        : { kind: 'UNKNOWN', provider };
    }
  }

  return {
    async isConfigured(tx, ctx, channel) {
      const capability = channel === 'SMS' ? SMS_CAPABILITY : EMAIL_CAPABILITY;
      const connection = await findActiveConnection(registry, tx, ctx.principal.tenantId, capability);
      if (connection === null || registry.unusableReason(connection) !== null) return false;
      // An email needs its sender; an SMS in production also needs the DLT principal entity id and the sender id (the registered header).
      if (channel === 'EMAIL') return text(connection.config.fromAddress) !== '';
      return (
        !registry.isProductionRuntime() ||
        (text(connection.config.senderId) !== '' && text(connection.config.dltEntityId) !== '')
      );
    },

    sendSms(tx, ctx, request) {
      const input: SmsAdapterInput = {
        kind: 'SEND_SMS',
        mobile: request.mobile,
        body: request.body,
        dltTemplateId: request.dltTemplateId,
        correlationId: request.correlationId,
      };
      return send(tx, ctx, SMS_CAPABILITY, input, request.correlationId);
    },

    sendEmail(tx, ctx, request) {
      const input: EmailAdapterInput = {
        kind: 'SEND_EMAIL',
        to: request.to,
        subject: request.subject,
        body: request.body,
        correlationId: request.correlationId,
        // P4-05: a scheduled report's CSV. The key `content` is one the registry's call-log masking omits, so the file never reaches a log.
        ...(request.attachments && request.attachments.length > 0
          ? {
              attachments: request.attachments.map((a) => ({
                filename: a.filename,
                contentType: a.contentType,
                content: a.contentBase64,
              })),
            }
          : {}),
      };
      return send(tx, ctx, EMAIL_CAPABILITY, input, request.correlationId);
    },
  };
}
