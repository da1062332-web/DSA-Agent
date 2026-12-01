// P3-03: the WhatsApp thread model: what was sent and how far it got, why it did not go, and the redacted replies, oldest first.
import type { MessageRecord } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { buildThread, failureText } from './whatsapp-thread';

let n = 0;
const msg = (over: Partial<MessageRecord> = {}): MessageRecord => {
  n += 1;
  return {
    id: `msg_${String(n).padStart(2, '0')}` as MessageRecord['id'],
    tenantId: 'ten_1',
    direction: 'OUTBOUND',
    channel: 'WHATSAPP',
    subjectType: 'CUSTOMER',
    subjectId: 'cust_1',
    templateVersionId: 'tmpl_1',
    recipientHash: 'h'.repeat(64),
    recipientMasked: '+919****210',
    variablesRedacted: {},
    provider: 'TWILIO',
    providerMessageId: 'SM1',
    status: 'DELIVERED',
    statusHistory: [{ status: 'DELIVERED', timestamp: '2026-11-30T10:00:00.000Z' }],
    blockedReason: null,
    bodyRedacted: null,
    lockVersion: 0,
    createdAt: `2026-11-30T10:${String(n).padStart(2, '0')}:00.000Z`,
    createdBy: 'usr_1',
    updatedAt: '2026-11-30T10:00:00.000Z',
    updatedBy: 'usr_1',
    ...over,
  };
};

describe('P3-03 WhatsApp thread', () => {
  it('TEST-MSG-WA-070 a sent message shows every step it reached, up to the furthest, and no failure', () => {
    const [queued, sent, delivered, read] = buildThread([
      msg({ status: 'QUEUED' }),
      msg({ status: 'SENT' }),
      msg({ status: 'DELIVERED' }),
      msg({ status: 'READ' }),
    ]);
    expect(queued).toMatchObject({ kind: 'OUT', step: 'QUEUED', reached: ['QUEUED'], failure: null });
    expect(sent).toMatchObject({ step: 'SENT', reached: ['QUEUED', 'SENT'] });
    expect(delivered).toMatchObject({ step: 'DELIVERED', reached: ['QUEUED', 'SENT', 'DELIVERED'] });
    expect(read).toMatchObject({ step: 'READ', reached: ['QUEUED', 'SENT', 'DELIVERED', 'READ'] });
  });

  it('TEST-MSG-WA-071 a message that did not go says why in words, from the history or the block reason', () => {
    const [failed, blocked, glitch, unknownCode] = buildThread([
      msg({
        status: 'FAILED',
        providerMessageId: null,
        statusHistory: [{ status: 'FAILED', timestamp: 't', reason: 'OUTCOME_UNKNOWN' }],
      }),
      msg({
        status: 'BLOCKED',
        blockedReason: 'OPT_OUT_CHANNEL',
        statusHistory: [{ status: 'BLOCKED', timestamp: 't', reason: 'OPT_OUT_CHANNEL' }],
      }),
      msg({
        status: 'UNDELIVERED',
        statusHistory: [{ status: 'UNDELIVERED', timestamp: 't', reason: 'PROVIDER_ERROR_63016' }],
      }),
      msg({
        status: 'FAILED',
        statusHistory: [{ status: 'FAILED', timestamp: 't', reason: 'SOMETHING_NEW' }],
      }),
    ]);
    expect(failed).toMatchObject({ step: null, reached: [] });
    expect((failed as { failure: string }).failure).toContain('may or may not have been sent');
    expect((blocked as { failure: string }).failure).toBe('The customer opted out of WhatsApp.');
    expect((glitch as { failure: string }).failure).toBe(
      'The provider reported a delivery problem (code 63016).',
    );
    expect((unknownCode as { failure: string }).failure).toBe('The message did not go (something new).');
    expect(failureText(null)).toBe('The message did not go.');
  });

  it('TEST-MSG-WA-072 a reply shows the redacted text the server kept; an empty reply is said to have no text', () => {
    const items = buildThread([
      msg({ direction: 'INBOUND', templateVersionId: null, bodyRedacted: 'My PAN is [REDACTED]' }),
      msg({ direction: 'INBOUND', templateVersionId: null, bodyRedacted: '  ' }),
    ]);
    expect(items[0]).toMatchObject({ kind: 'IN', text: 'My PAN is [REDACTED]' });
    expect(items[1]).toMatchObject({ kind: 'IN', text: '(no text)' });
  });

  it('TEST-MSG-WA-073 the thread is oldest first, holds only WhatsApp messages, and marks a simulated one', () => {
    const late = msg({ createdAt: '2026-11-30T12:00:00.000Z' });
    const early = msg({ createdAt: '2026-11-30T09:00:00.000Z' });
    const email = msg({ channel: 'EMAIL' });
    const simulated = msg({
      provider: 'DEV_SIMULATED_META',
      status: 'SENT',
      createdAt: '2026-11-30T10:30:00.000Z',
    });
    const items = buildThread([late, email, simulated, early]);
    expect(items.map((i) => i.id)).toEqual([early.id, simulated.id, late.id]);
    expect(items.find((i) => i.id === simulated.id)).toMatchObject({ simulated: true });
    expect(items.find((i) => i.id === early.id)).toMatchObject({ simulated: false });
  });

  it('TEST-MSG-WA-074 no item carries a number, a hash or a template body', () => {
    const text = JSON.stringify(
      buildThread([msg(), msg({ direction: 'INBOUND', templateVersionId: null, bodyRedacted: 'ok' })]),
    );
    expect(text).not.toContain('+919');
    expect(text).not.toContain('hhhhhhhh');
    expect(text).not.toContain('recipient');
  });
});
