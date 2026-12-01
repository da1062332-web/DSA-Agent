// TEST-LEAD-P301-U: the telecaller contracts (task P3-01): call outcome and handover inputs, and the India-time helpers.
import { describe, expect, it } from 'vitest';
import {
  CallOutcomeInputSchema,
  handoverFollowUpDueAt,
  istLocalToIso,
  LeadHandoverInputSchema,
  PREFERRED_LANGUAGE_LABELS,
  PREFERRED_LANGUAGES,
} from './telecalling';

describe('TEST-LEAD-P301-U telecaller contracts', () => {
  it('TEST-LEAD-P301-U01 a callback needs a time with an offset, and only a callback takes one', () => {
    expect(CallOutcomeInputSchema.safeParse({ outcomeCode: 'CALLBACK_REQUESTED' }).success).toBe(false);
    expect(
      CallOutcomeInputSchema.safeParse({
        outcomeCode: 'CALLBACK_REQUESTED',
        callbackAt: '2026-12-02T10:30:00',
      }).success,
    ).toBe(false);
    expect(
      CallOutcomeInputSchema.safeParse({
        outcomeCode: 'CALLBACK_REQUESTED',
        callbackAt: '2026-12-02T10:30:00+05:30',
      }).success,
    ).toBe(true);
    expect(
      CallOutcomeInputSchema.safeParse({ outcomeCode: 'BUSY', callbackAt: '2026-12-02T10:30:00+05:30' })
        .success,
    ).toBe(false);
    expect(CallOutcomeInputSchema.safeParse({ outcomeCode: 'INTERESTED' }).success).toBe(true);
    expect(CallOutcomeInputSchema.safeParse({ outcomeCode: 'MAYBE' }).success).toBe(false);
  });

  it('TEST-LEAD-P301-U02 note and reason refuse a PAN, and unknown fields are refused', () => {
    expect(
      CallOutcomeInputSchema.safeParse({ outcomeCode: 'OTHER', note: 'PAN is ABCDE1234F' }).success,
    ).toBe(false);
    expect(
      CallOutcomeInputSchema.safeParse({ outcomeCode: 'NOT_INTERESTED', reason: 'ABCDE1234F' }).success,
    ).toBe(false);
    expect(CallOutcomeInputSchema.safeParse({ outcomeCode: 'OTHER', tenantId: 'ten_x' }).success).toBe(false);
    expect(LeadHandoverInputSchema.safeParse({ note: 'ABCDE1234F' }).success).toBe(false);
    expect(LeadHandoverInputSchema.safeParse({}).success).toBe(true);
  });

  it('TEST-LEAD-P301-U03 the handover follow-up is due at 10:00 India time the next India day', () => {
    // 2026-12-01 20:00 UTC is 2026-12-02 01:30 in India, so "tomorrow" is 2026-12-03.
    expect(handoverFollowUpDueAt(new Date('2026-12-01T20:00:00Z')).toISOString()).toBe(
      '2026-12-03T04:30:00.000Z',
    );
    expect(handoverFollowUpDueAt(new Date('2026-12-01T06:00:00Z')).toISOString()).toBe(
      '2026-12-02T04:30:00.000Z',
    );
    expect(handoverFollowUpDueAt(new Date('2026-12-31T12:00:00Z')).toISOString()).toBe(
      '2027-01-01T04:30:00.000Z',
    );
  });

  it('TEST-LEAD-P301-U04 an India date and time becomes the right instant', () => {
    expect(new Date(istLocalToIso('2026-12-02', '10:30')).toISOString()).toBe('2026-12-02T05:00:00.000Z');
    expect(new Date(istLocalToIso('2026-12-02', '02:00')).toISOString()).toBe('2026-12-01T20:30:00.000Z');
  });

  it('TEST-LEAD-P301-U05 every language has a label', () => {
    for (const code of PREFERRED_LANGUAGES) expect(PREFERRED_LANGUAGE_LABELS[code]).toBeTruthy();
    expect(PREFERRED_LANGUAGES).toEqual(expect.arrayContaining(['HI', 'MR', 'KN', 'TA', 'EN']));
  });
});
