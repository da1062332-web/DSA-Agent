// packages/contracts/src/ports/channel-provider-port.ts — owner: Prathamesh (MOD-INT Integrations provides; added 2026-11-30, additive,
// Contracts section 15, P4-08). Lets the messaging module send an SMS or an email without reading the integration tables or the vendor
// adapters; the WhatsApp equivalent is WhatsAppProviderPort. Both run inside the caller's transaction. A send is attempted ONCE and is never
// repeated after a timeout: a repeat could message the customer twice.
import type { RequestContext, Tx } from '../kernel';

export type ChannelProviderChannel = 'SMS' | 'EMAIL';

/** Why a message is known NOT to have been sent: the provider refused it, or nothing was called. */
export type ChannelNotSentReason =
  'NO_ACTIVE_CONNECTION' | 'CONNECTION_UNUSABLE' | 'PROVIDER_REFUSED' | 'RATE_LIMITED';

export type ChannelSendOutcome =
  /** The provider took the message. `providerMessageId` is what its receipts would name. */
  | { kind: 'ACCEPTED'; provider: string; providerMessageId: string; status: 'QUEUED' | 'SENT' }
  /** Known not sent: the message can be tried again. */
  | { kind: 'NOT_SENT'; provider: string | null; reason: ChannelNotSentReason }
  /** A timeout or a dropped connection: the provider may or may not have sent it. */
  | { kind: 'UNKNOWN'; provider: string };

export interface SmsSend {
  /** The customer's mobile as the CRM holds it. It goes to the provider and nowhere else. */
  mobile: string;
  /** The finished text. For an Indian commercial SMS it has to match the DLT-registered template. */
  body: string;
  /** The DLT registration of the template; required to send in production. */
  dltTemplateId: string | null;
  /** Stable for one Idempotency-Key. */
  correlationId: string;
}

/** A file sent with an email (P4-05, additive 2026-12-04: a scheduled report's CSV). Never logged. */
export interface EmailAttachment {
  filename: string;
  contentType: string;
  /** The file, base64-encoded. */
  contentBase64: string;
}

export interface EmailSend {
  /** The customer's address. It goes to the provider and nowhere else. */
  to: string;
  subject: string;
  /** Plain text. */
  body: string;
  correlationId: string;
  /** Optional files (P4-05). A provider that cannot attach refuses the email rather than sending it without them. */
  attachments?: EmailAttachment[];
}

export interface ChannelProviderPort {
  /**
   * True when the tenant has an ACTIVE connection for the channel that may serve this runtime: a production runtime uses PRODUCTION connections
   * only and never a development vault or a simulated provider, and a production SMS connection also needs its DLT entity id and sender id.
   * No provider is called.
   */
  isConfigured(tx: Tx, ctx: RequestContext, channel: ChannelProviderChannel): Promise<boolean>;
  sendSms(tx: Tx, ctx: RequestContext, request: SmsSend): Promise<ChannelSendOutcome>;
  sendEmail(tx: Tx, ctx: RequestContext, request: EmailSend): Promise<ChannelSendOutcome>;
}
