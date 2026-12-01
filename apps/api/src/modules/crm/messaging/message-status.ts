// apps/api/src/modules/crm/messaging/message-status.ts — owner: Prathamesh (P3-03)
// How a provider receipt moves an outbound message. Receipts arrive late, twice and out of order, so the status only ever moves FORWARD:
//   QUEUED -> SENT -> DELIVERED -> READ
// A failure (FAILED, UNDELIVERED) ends the message; it applies only while the message has not been delivered (a failure report after a
// delivery is a provider glitch and never undoes it). A message that has failed, or was blocked, is never moved again, and a late
// DELIVERED never replaces READ.
import type { MessageStatus } from '@dsa/contracts';

const FORWARD: Partial<Record<MessageStatus, number>> = { QUEUED: 1, SENT: 2, DELIVERED: 3, READ: 4 };
const FAILURES: ReadonlySet<MessageStatus> = new Set<MessageStatus>(['FAILED', 'UNDELIVERED']);

/** The status the message moves to for this receipt, or null when the receipt changes nothing. */
export function nextMessageStatus(
  current: MessageStatus,
  incoming: Exclude<MessageStatus, 'BLOCKED'>,
): MessageStatus | null {
  if (current === 'BLOCKED' || FAILURES.has(current)) return null;
  const from = FORWARD[current];
  if (from === undefined) return null;
  if (FAILURES.has(incoming)) return from < (FORWARD.DELIVERED as number) ? incoming : null;
  const to = FORWARD[incoming];
  return to !== undefined && to > from ? incoming : null;
}
