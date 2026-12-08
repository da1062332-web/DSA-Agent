// Fee disclosure (RBI 101N) and KFS receipt contracts (migration 0174).
import { describe, expect, it } from 'vitest';
import { RecordFeeDisclosureSchema, RecordKfsReceiptSchema } from './disclosure';
import { ID_PREFIXES } from './ids';

const lenderId = 'lnd_01JZ0000000000000000000001';

describe('fee disclosure and KFS receipt contracts', () => {
  it('TEST-FDC-CTR-001 a disclosure needs a lender, a channel and evidence; terms are optional and checked', () => {
    expect(
      RecordFeeDisclosureSchema.safeParse({ lenderId, channel: 'IN_PERSON', evidenceRef: 'synthetic-sheet' })
        .success,
    ).toBe(true);
    expect(
      RecordFeeDisclosureSchema.safeParse({
        lenderId,
        channel: 'WHATSAPP',
        evidenceRef: 'synthetic-message-1',
        terms: { rateMinBps: 1050, rateMaxBps: 1400, processingFee: { amount: '4500.00', currency: 'INR' } },
      }).success,
    ).toBe(true);
    const backwards = RecordFeeDisclosureSchema.safeParse({
      lenderId,
      channel: 'IN_PERSON',
      evidenceRef: 'synthetic-sheet',
      terms: { rateMinBps: 1400, rateMaxBps: 1050 },
    });
    expect(backwards.success).toBe(false);
    expect(backwards.error?.issues[0]?.path).toEqual(['terms', 'rateMaxBps']);
    expect(
      RecordFeeDisclosureSchema.safeParse({ lenderId, channel: 'FAX', evidenceRef: 'synthetic-sheet' })
        .success,
    ).toBe(false);
    expect(
      RecordFeeDisclosureSchema.safeParse({
        lenderId,
        channel: 'IN_PERSON',
        evidenceRef: 'sheet of ABCDE1234F',
      }).success,
    ).toBe(false);
    expect(
      RecordFeeDisclosureSchema.safeParse({
        lenderId,
        channel: 'IN_PERSON',
        evidenceRef: 'synthetic-sheet',
        extra: 1,
      }).success,
    ).toBe(false);
    expect(ID_PREFIXES).toEqual(expect.arrayContaining(['fdc', 'kfr']));
  });

  it('TEST-FDC-CTR-002 a KFS receipt needs a calendar day, a channel and evidence', () => {
    expect(
      RecordKfsReceiptSchema.safeParse({
        receivedOn: '2026-12-08',
        channel: 'EMAIL',
        evidenceRef: 'synthetic-kfs-mail',
      }).success,
    ).toBe(true);
    expect(
      RecordKfsReceiptSchema.safeParse({
        receivedOn: '08-12-2026',
        channel: 'EMAIL',
        evidenceRef: 'synthetic-kfs-mail',
      }).success,
    ).toBe(false);
    expect(
      RecordKfsReceiptSchema.safeParse({ receivedOn: '2026-12-08', channel: 'EMAIL', evidenceRef: 'x' })
        .success,
    ).toBe(false);
  });
});
