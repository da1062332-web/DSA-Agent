// TEST-DDP-CTR: P4-03 dedupe contracts (owner: Bhushan). Synthetic values only.
import { describe, expect, it } from 'vitest';
import { LenderDedupeResultCreateSchema, maskLenderReference, normalisedNameKey } from './dedupe';
import { DOMAIN_EVENT_TYPES } from './events';
import { ID_PREFIXES } from './ids';

describe('TEST-DDP-CTR dedupe contracts', () => {
  it('TEST-DDP-CTR-01 the name key drops titles, accents, punctuation and word order', () => {
    expect(normalisedNameKey('Dr. Amit  KUMAR')).toBe('amit kumar');
    expect(normalisedNameKey('kumar, amit')).toBe('amit kumar');
    expect(normalisedNameKey('Smt. Ánita Désai')).toBe('anita desai');
    expect(normalisedNameKey('Mr.')).toBeNull();
  });

  it('TEST-DDP-CTR-02 a lender reference keeps at most its last four characters, and only when it is long enough', () => {
    expect(maskLenderReference('HDFC/DD/2026/0012345')).toBe('****2345');
    expect(maskLenderReference('AB-123')).toBe('****');
    expect(maskLenderReference('HDFC/DD/2026/0012345')).not.toContain('HDFC');
  });

  it('TEST-DDP-CTR-03 the lender answer: outcome required, strict, notes refuse identity numbers', () => {
    expect(LenderDedupeResultCreateSchema.safeParse({ outcome: 'CLEAR' }).success).toBe(true);
    expect(LenderDedupeResultCreateSchema.safeParse({}).success).toBe(false);
    expect(LenderDedupeResultCreateSchema.safeParse({ outcome: 'MATCH', lenderId: 'lnd_x' }).success).toBe(
      false,
    );
    expect(
      LenderDedupeResultCreateSchema.safeParse({ outcome: 'MATCH', note: 'PAN ABCDE1234F on file' }).success,
    ).toBe(false);
    expect(
      LenderDedupeResultCreateSchema.safeParse({ outcome: 'MATCH', lenderReference: 'ref with spaces' })
        .success,
    ).toBe(false);
  });

  it('TEST-DDP-CTR-04 the new id prefixes and events are registered', () => {
    expect(ID_PREFIXES).toEqual(expect.arrayContaining(['cdr', 'ddr']));
    expect(DOMAIN_EVENT_TYPES).toEqual(
      expect.arrayContaining(['customer.duplicate_suspected', 'lender_case.dedupe_recorded']),
    );
  });
});
