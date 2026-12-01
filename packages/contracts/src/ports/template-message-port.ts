// packages/contracts/src/ports/template-message-port.ts — owner: Prathamesh (MOD-MSG provides; added 2026-11-30, additive,
// Contracts section 15, P4-08). Lets a module that must send "this template to this customer" (the automation step SEND_TEMPLATE_MESSAGE)
// do so without importing the messaging module or reading its tables. The send goes through the same guard a person's send does: consent,
// opt-out, quiet hours, the hourly cap, an approved template and a configured provider. A step never reports a send that did not happen.
import type { RequestContext, Tx } from '../kernel';

export type TemplateMessageSubject = 'LEAD' | 'CUSTOMER' | 'LOAN_APPLICATION';
export type TemplateMessageChannel = 'SMS' | 'EMAIL' | 'WHATSAPP';

export interface TemplateMessageRequest {
  subjectType: TemplateMessageSubject;
  subjectId: string;
  channel: TemplateMessageChannel;
  /** The tenant's template code: the newest approved English version on the channel is used. */
  templateCode: string;
  /** Names this message for ever: the same key returns the message already sent, so a retried step never sends twice. 8 to 128 of A-Z a-z 0-9 _ -. */
  idempotencyKey: string;
  correlationId: string;
}

export type TemplateMessageOutcome =
  /** The message exists. `status` is its status; for FAILED, `failureReason` says why (for example PROVIDER_REFUSED or OUTCOME_UNKNOWN). */
  | { kind: 'SENT'; messageId: string; status: string; failureReason: string | null; replayed: boolean }
  /** Nothing was sent and nothing will be: no consent, the customer opted out, no template, no number, and so on. `reason` is a fixed code. */
  | { kind: 'SKIPPED'; reason: string }
  /** Nothing was sent now (quiet hours or the hourly cap); it may be tried again at `runAt`. */
  | { kind: 'RESCHEDULE'; runAt: Date; reason: 'QUIET_HOURS' | 'FREQUENCY_CAPPED' };

export interface TemplateMessagePort {
  /** Throws only for what a retry can fix (a database error); every business outcome is a result. */
  sendTemplate(tx: Tx, ctx: RequestContext, request: TemplateMessageRequest): Promise<TemplateMessageOutcome>;
}
