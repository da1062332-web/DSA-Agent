// P3-03: the small pure rules around WhatsApp messages: how a reply is redacted, which replies are an opt-out, how a receipt moves a message,
// and how a number becomes the one key a send, a reply and an opt-out share. Synthetic data only.
import { toE164Mobile } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  MAX_REPLY_CHARS,
  REDACTED,
  isOptOutText,
  redactInboundText,
} from '../src/modules/crm/messaging/inbound-text';
import { nextMessageStatus } from '../src/modules/crm/messaging/message-status';
import { SendEligibilityGuard } from '../src/modules/crm/messaging/send-guard';
import { recipientHashCandidates } from '../src/modules/crm/messaging/whatsapp-flows';
import crypto from 'node:crypto';

describe('P3-03 reply text', () => {
  it('TEST-MSG-WA-040 a PAN, an Aadhaar number, an account number and a date of birth are replaced, wherever they sit, however many times', () => {
    const text =
      'PAN abcde1234f again ABCDE1234F, aadhaar 1234 5678 9012, account 123456789012345, dob: 12/05/1990 bye';
    const out = redactInboundText(text);
    expect(out).toBe(
      `PAN ${REDACTED} again ${REDACTED}, aadhaar ${REDACTED}, account ${REDACTED}, ${REDACTED} bye`,
    );
    for (const raw of ['abcde1234f', 'ABCDE1234F', '1234 5678 9012', '123456789012345', '12/05/1990'])
      expect(out).not.toContain(raw);
  });

  it('TEST-MSG-WA-041 an ordinary reply is kept, control characters are dropped, and the length is capped after redaction', () => {
    expect(redactInboundText('  Thanks, call me tomorrow\u0000 ')).toBe('Thanks, call me tomorrow');
    expect(redactInboundText('line one\nline two')).toBe('line one\nline two');
    const long = `${'a'.repeat(MAX_REPLY_CHARS - 5)} ABCDE1234F ${'b'.repeat(50)}`;
    const out = redactInboundText(long);
    expect(out.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
    expect(out).not.toMatch(/ABCDE1234F|ABCDE/); // a PAN cut by the cap is never left half visible
  });

  it('TEST-MSG-WA-042 only a message that is just an opt-out word is an opt-out', () => {
    for (const word of [
      'STOP',
      'stop',
      ' Stop. ',
      'S T O P',
      'stopall',
      'UNSUBSCRIBE',
      'Cancel',
      'END',
      'quit',
      'STOP!!!',
    ]) {
      expect(isOptOutText(word), word).toBe(true);
    }
    for (const text of [
      'please stop calling',
      'do not stop',
      'stop it now',
      'ok',
      '',
      'start',
      'ending soon',
      'yes',
    ]) {
      expect(isOptOutText(text), text).toBe(false);
    }
  });
});

describe('P3-03 how a receipt moves a message', () => {
  it('TEST-MSG-WA-043 the status only moves forward; a failure ends it only before delivery; a failed or blocked message never moves', () => {
    expect(nextMessageStatus('QUEUED', 'SENT')).toBe('SENT');
    expect(nextMessageStatus('QUEUED', 'READ')).toBe('READ');
    expect(nextMessageStatus('SENT', 'DELIVERED')).toBe('DELIVERED');
    expect(nextMessageStatus('DELIVERED', 'READ')).toBe('READ');
    // Backwards and sideways are ignored.
    expect(nextMessageStatus('READ', 'DELIVERED')).toBeNull();
    expect(nextMessageStatus('READ', 'SENT')).toBeNull();
    expect(nextMessageStatus('DELIVERED', 'DELIVERED')).toBeNull();
    expect(nextMessageStatus('SENT', 'QUEUED')).toBeNull();
    // A failure before delivery ends the message.
    expect(nextMessageStatus('QUEUED', 'FAILED')).toBe('FAILED');
    expect(nextMessageStatus('SENT', 'UNDELIVERED')).toBe('UNDELIVERED');
    // After delivery a failure report is a provider glitch.
    expect(nextMessageStatus('DELIVERED', 'FAILED')).toBeNull();
    expect(nextMessageStatus('READ', 'UNDELIVERED')).toBeNull();
    // A message that has failed, or was blocked, is finished.
    expect(nextMessageStatus('FAILED', 'DELIVERED')).toBeNull();
    expect(nextMessageStatus('UNDELIVERED', 'READ')).toBeNull();
    expect(nextMessageStatus('BLOCKED', 'SENT')).toBeNull();
  });
});

describe('P3-03 one number, one key', () => {
  it('TEST-MSG-WA-044 the same customer is the same E.164 number however it was typed, and a number that cannot be one is refused', () => {
    for (const typed of [
      '9876543210',
      '09876543210',
      '919876543210',
      '+919876543210',
      '+91 98765 43210',
      '+91-98765-43210',
      '(+91) 98765 43210',
    ]) {
      expect(toE164Mobile(typed), typed).toBe('+919876543210');
    }
    expect(toE164Mobile('+14155238886')).toBe('+14155238886');
    expect(toE164Mobile('14155238886')).toBe('+14155238886');
    for (const bad of ['', '12345', '98765', 'abc', '+0123456789012', '5876543210123456789']) {
      expect(toE164Mobile(bad), bad).toBeNull();
    }
  });

  it('TEST-MSG-WA-045 a WhatsApp or SMS message is hashed by its mobile number as E.164 (an email on the recipient does not change it); email is hashed by address', () => {
    const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
    const typed = SendEligibilityGuard.hashRecipient(
      { mobile: '9876543210', email: 'a@example.test' },
      'WHATSAPP',
    );
    expect(typed).toBe(sha('+919876543210'));
    expect(SendEligibilityGuard.hashRecipient({ mobile: '+91 98765 43210' }, 'WHATSAPP')).toBe(typed);
    expect(SendEligibilityGuard.hashRecipient({ mobile: '9876543210' }, 'SMS')).toBe(typed);
    expect(SendEligibilityGuard.hashRecipient({ email: 'A@Example.test ' }, 'EMAIL')).toBe(
      sha('a@example.test'),
    );
    // Without a channel the old rule holds (email first, as typed, lower case).
    expect(SendEligibilityGuard.hashRecipient({ mobile: '9876543210', email: 'a@example.test' })).toBe(
      sha('a@example.test'),
    );
    expect(
      SendEligibilityGuard.maskRecipient({ mobile: '+919876543210', email: 'a@example.test' }, 'WHATSAPP'),
    ).toBe('+919****210');
  });

  it('TEST-MSG-WA-046 a reply finds an earlier message by every form its number may have been hashed in', () => {
    const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
    const candidates = recipientHashCandidates('+919876543210');
    expect(candidates).toEqual(
      expect.arrayContaining([sha('+919876543210'), sha('919876543210'), sha('9876543210')]),
    );
    expect(candidates).toHaveLength(3);
  });
});
