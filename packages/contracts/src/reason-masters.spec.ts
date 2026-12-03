// TEST-RSN-U: P4-01 reason master contracts (owner: Bhushan).
import { describe, expect, it } from 'vitest';
import { DOMAIN_EVENT_TYPES } from './events';
import { ID_PREFIXES } from './ids';
import {
  coarseDisqualificationReason,
  DEFAULT_REASON_MASTERS,
  REASON_TYPES,
  ReasonMasterCreateSchema,
  ReasonMasterPatchSchema,
} from './reason-masters';
import { CallOutcomeInputSchema } from './telecalling';

const RSN = `rsn_${'01JRATE'.padEnd(26, '0')}`;

describe('TEST-RSN-U P4-01 reason master contracts', () => {
  it('TEST-RSN-U01 every list has defaults with unique codes, including OTHER', () => {
    for (const t of REASON_TYPES) {
      const codes = DEFAULT_REASON_MASTERS.filter((d) => d.reasonType === t).map((d) => d.code);
      expect(codes.length, t).toBeGreaterThan(1);
      expect(new Set(codes).size, t).toBe(codes.length);
      expect(codes, t).toContain('OTHER');
    }
    expect(ID_PREFIXES).toContain('rsn');
    expect(ID_PREFIXES).toContain('leh');
    expect(DOMAIN_EVENT_TYPES).toContain('lead.enquiry_recorded');
  });

  it('TEST-RSN-U02 create refuses bad codes, PAN-bearing labels and unknown fields; patch needs a change', () => {
    const ok = { reasonType: 'NOT_INTERESTED', code: 'RATE_TOO_HIGH', label: 'Rate too high' };
    expect(ReasonMasterCreateSchema.parse(ok).sortOrder).toBe(100);
    expect(ReasonMasterCreateSchema.safeParse({ ...ok, code: 'rate high' }).success).toBe(false);
    expect(ReasonMasterCreateSchema.safeParse({ ...ok, label: 'PAN ABCDE1234F' }).success).toBe(false);
    expect(ReasonMasterCreateSchema.safeParse({ ...ok, reasonType: 'MAYBE' }).success).toBe(false);
    expect(ReasonMasterCreateSchema.safeParse({ ...ok, tenantId: 'ten_x' }).success).toBe(false);
    expect(ReasonMasterPatchSchema.safeParse({}).success).toBe(false);
    expect(ReasonMasterPatchSchema.safeParse({ active: false }).success).toBe(true);
    expect(ReasonMasterPatchSchema.safeParse({ code: 'NEW' }).success).toBe(false);
  });

  it('TEST-RSN-U03 the coarse disqualification code follows the reason', () => {
    expect(coarseDisqualificationReason('NOT_INTERESTED', 'RATE_TOO_HIGH')).toBe('NOT_INTERESTED');
    expect(coarseDisqualificationReason('DISQUALIFIED', 'LOW_CIBIL')).toBe('NOT_ELIGIBLE');
    expect(coarseDisqualificationReason('DISQUALIFIED', 'DUPLICATE')).toBe('DUPLICATE');
    expect(coarseDisqualificationReason('DISQUALIFIED', 'UNREACHABLE')).toBe('UNREACHABLE');
    expect(coarseDisqualificationReason('DISQUALIFIED', 'OTHER')).toBe('OTHER');
  });

  it('TEST-RSN-U04 a Not interested call needs a reason from the list, and only Not interested takes one', () => {
    expect(CallOutcomeInputSchema.safeParse({ outcomeCode: 'NOT_INTERESTED' }).success).toBe(false);
    expect(CallOutcomeInputSchema.safeParse({ outcomeCode: 'NOT_INTERESTED', reasonId: RSN }).success).toBe(
      true,
    );
    expect(CallOutcomeInputSchema.safeParse({ outcomeCode: 'INTERESTED', reasonId: RSN }).success).toBe(
      false,
    );
    expect(
      CallOutcomeInputSchema.safeParse({ outcomeCode: 'NOT_INTERESTED', reasonId: 'rsn_bad' }).success,
    ).toBe(false);
  });
});
