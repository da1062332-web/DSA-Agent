// packages/contracts/src/ports/whatsapp-port.ts — owner: Prathamesh (MOD-INT Integrations provides; added 2026-11-30, additive, Contracts §15, P3-03).
// Lets the messaging module send a WhatsApp template and ask for a template's approval without reading the integration tables or the vendor
// adapters. Both run inside the caller's transaction. Nothing here carries a message body: a WhatsApp business-initiated message is a
// pre-approved template, so what leaves is the provider's template id and the variable values.
import type { RequestContext, Tx } from '../kernel';
import type { MessageStatus, TemplateProviderStatus } from '../messaging';

export interface WhatsAppTemplateSend {
  /** The customer's mobile as the CRM holds it. The adapter turns it into E.164. It goes to the provider and nowhere else. */
  mobile: string;
  /** The provider's id for the approved template (for Twilio, the Content SID). */
  providerTemplateId: string;
  language: string;
  /** The variable values in the order the template declares its variables: the first value is position 1. */
  variables: string[];
  /** Stable for one Idempotency-Key. */
  correlationId: string;
}

/** Why a message is known NOT to have been sent: the provider refused it, or nothing was called. */
export type WhatsAppNotSentReason =
  'NO_ACTIVE_CONNECTION' | 'CONNECTION_UNUSABLE' | 'PROVIDER_REFUSED' | 'RATE_LIMITED';

export type WhatsAppSendOutcome =
  /** The provider took the message. `providerMessageId` is what its receipts will name. */
  | { kind: 'ACCEPTED'; provider: string; providerMessageId: string; status: 'QUEUED' | 'SENT' }
  /** Known not sent: the message can be tried again. */
  | { kind: 'NOT_SENT'; provider: string | null; reason: WhatsAppNotSentReason }
  /** A timeout or a dropped connection: the provider may or may not have sent it. It is never repeated automatically. */
  | { kind: 'UNKNOWN'; provider: string };

/** One provider callback, read and checked. A callback that is neither a receipt nor a reply (or that cannot be read) is IGNORED. */
export type WhatsAppCallback =
  | {
      kind: 'RECEIPT';
      /** The id the provider gave the message when it took it (the same as WhatsAppSendOutcome.providerMessageId). */
      providerMessageId: string;
      status: Exclude<MessageStatus, 'BLOCKED'>;
      /** The provider's numeric error code, digits only, when it gave one. */
      errorCode: string | null;
    }
  | {
      kind: 'REPLY';
      /** The provider's id of the inbound message. */
      providerMessageId: string;
      /** The customer's number as the provider gives it. It is hashed at once and never stored or logged. */
      from: string;
      /** The raw text. The caller redacts it before anything is stored. */
      body: string;
    }
  | { kind: 'IGNORED' };

export interface WhatsAppProviderPort {
  /**
   * True when the tenant has an ACTIVE WhatsApp connection that may serve this runtime: a production runtime uses PRODUCTION connections
   * only, and never a development vault or a simulated provider. No provider is called.
   */
  isConfigured(tx: Tx, ctx: RequestContext): Promise<boolean>;

  /**
   * Sends one approved template. It never throws for what the provider answers (refused, rate limited, unavailable, timed out): that is
   * the outcome. A send is attempted once.
   */
  sendTemplate(tx: Tx, ctx: RequestContext, request: WhatsAppTemplateSend): Promise<WhatsAppSendOutcome>;

  /**
   * Checks the signature of a provider callback addressed to the named connection and reads it. `valid` is false for anything that is not
   * a genuine callback of an ACTIVE WhatsApp connection of the caller's tenant: an unknown connection, another capability, a missing
   * credential, a wrong or missing signature. Nothing is thrown for a bad signature. `params` are the form fields exactly as received.
   */
  readCallback(
    tx: Tx,
    ctx: RequestContext,
    request: { connectionId: string; params: Record<string, string>; signature: string | undefined },
  ): Promise<{ valid: false } | { valid: true; provider: string; callback: WhatsAppCallback }>;

  /**
   * The provider's approval state of one template. Everything that is not an answer is thrown as an AppError: no active connection
   * (422 VALIDATION_ERROR), an unavailable provider (503 DEPENDENCY_UNAVAILABLE), a rate limit (429), a refused credential or an
   * answer it does not recognise (500). A state is never guessed.
   */
  templateStatus(
    tx: Tx,
    ctx: RequestContext,
    request: { providerTemplateId: string },
  ): Promise<{ provider: string; status: TemplateProviderStatus; reason: string | null }>;
}
