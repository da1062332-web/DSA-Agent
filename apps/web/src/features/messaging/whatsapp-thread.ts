// apps/web/src/features/messaging/whatsapp-thread.ts — P3-03. The WhatsApp thread of a customer: what was sent, how far each message got, and
// what the customer replied. React-free so plain tests can check it.
//
// A message moves forward only: sent, delivered, read. The thread shows the furthest step a message reached, and a failure with its reason in
// words. A reply shows the REDACTED text the server kept (a PAN or an account number typed into a reply is already replaced). The number is
// never shown beyond its mask.
import type { MessageRecord, MessageStatus } from '@dsa/contracts';
import { isSimulatedProvider } from './simulated';

export type ThreadStep = 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ';

const STEPS: readonly ThreadStep[] = ['QUEUED', 'SENT', 'DELIVERED', 'READ'];

export const STEP_LABELS: Record<ThreadStep, string> = {
  QUEUED: 'Queued',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
};

/** Words for the reasons a message did not go, as the server records them. A code this does not know is shown as plain words, not hidden. */
const FAILURE_WORDS: Record<string, string> = {
  PROVIDER_REFUSED: 'The provider refused the message.',
  RATE_LIMITED: 'The provider was limiting requests. The message was not sent.',
  CONNECTION_UNUSABLE: 'The WhatsApp connection could not be used. The message was not sent.',
  NO_ACTIVE_CONNECTION: 'No WhatsApp connection was active. The message was not sent.',
  OUTCOME_UNKNOWN:
    'The provider did not answer in time. The message may or may not have been sent. Check before sending it again.',
  TEMPLATE_NOT_APPROVED: 'The template is not approved.',
  CONSENT_REQUIRED: 'The customer has not given consent.',
  CONSENT_WITHDRAWN: 'The customer withdrew consent.',
  OPT_OUT_CHANNEL: 'The customer opted out of WhatsApp.',
  QUIET_HOURS: 'Blocked during quiet hours.',
  FREQUENCY_CAPPED: 'Too many messages to this number this hour.',
};

export function failureText(reason: string | null | undefined): string {
  if (!reason) return 'The message did not go.';
  if (FAILURE_WORDS[reason]) return FAILURE_WORDS[reason]!;
  const providerCode = /^PROVIDER_ERROR_(\d{1,6})$/.exec(reason);
  if (providerCode) return `The provider reported a delivery problem (code ${providerCode[1]}).`;
  return `The message did not go (${reason.toLowerCase().replace(/_/g, ' ')}).`;
}

export type ThreadItem =
  | {
      kind: 'OUT';
      id: string;
      at: string;
      /** The furthest step reached, or null when the message did not go. */
      step: ThreadStep | null;
      /** Every step up to the furthest, for the progress line. */
      reached: ThreadStep[];
      failure: string | null;
      simulated: boolean;
    }
  | { kind: 'IN'; id: string; at: string; text: string };

const stepOf = (status: MessageStatus): ThreadStep | null =>
  (STEPS as readonly string[]).includes(status) ? (status as ThreadStep) : null;

/** The reason of the entry that made the message FAILED, BLOCKED or UNDELIVERED, from its history. */
const reasonOf = (m: MessageRecord): string | null =>
  m.blockedReason ?? [...m.statusHistory].reverse().find((h) => h.reason)?.reason ?? null;

/** The thread, oldest first. Only WhatsApp messages are in it. */
export function buildThread(messages: readonly MessageRecord[]): ThreadItem[] {
  return messages
    .filter((m) => m.channel === 'WHATSAPP')
    .map((m): ThreadItem => {
      if (m.direction === 'INBOUND') {
        return { kind: 'IN', id: m.id, at: m.createdAt, text: m.bodyRedacted?.trim() || '(no text)' };
      }
      const step = stepOf(m.status);
      const failed = step === null;
      return {
        kind: 'OUT',
        id: m.id,
        at: m.createdAt,
        step,
        reached: step === null ? [] : STEPS.slice(0, STEPS.indexOf(step) + 1),
        failure: failed ? failureText(reasonOf(m)) : null,
        simulated: isSimulatedProvider(m.provider),
      };
    })
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

/** The text of the empty and the error state: a failed read is never drawn as an empty thread. */
export const THREAD_EMPTY_TEXT = 'No WhatsApp messages with this customer yet.';
export const THREAD_FAILED_TEXT = 'The WhatsApp messages could not be read. Try again in a moment.';
