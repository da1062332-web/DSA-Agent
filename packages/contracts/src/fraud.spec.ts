// P4-16: the schemas of the fraud and risk check. Synthetic values only.
import { describe, expect, it } from 'vitest';
import {
  CreateNegativeListEntrySchema,
  DeactivateNegativeListEntrySchema,
  FRAUD_HIT_CODES,
  FraudCheckResourceSchema,
  FraudHitSchema,
  NegativeListQuerySchema,
  OverrideFraudCheckSchema,
  RunFraudCheckSchema,
  worstFraudBand,
} from './index';

const check = {
  id: 'frc_01JSYNTHETIC00000000000001',
  applicationId: 'app_01JSYNTHETIC00000000000001',
  trigger: 'MANUAL',
  status: 'COMPLETE',
  band: 'HIGH',
  internalBand: 'HIGH',
  vendor: { status: 'NOT_CONFIGURED', provider: null, band: null, reference: null },
  hits: [
    {
      code: 'SAME_MOBILE',
      severity: 'HIGH',
      reason: 'The same mobile number is on 2 other applications in the last 30 days.',
      count: 2,
    },
  ],
  holdApplied: true,
  cleared: false,
  suppressedByCheckId: null,
  override: null,
  checkedAt: '2026-12-01T10:00:00.000Z',
  version: 0,
};

describe('P4-16 fraud contracts', () => {
  it('TEST-FRD-001 the worst band is the highest of those given, and LOW when none is given', () => {
    expect(worstFraudBand()).toBe('LOW');
    expect(worstFraudBand('LOW', 'MEDIUM')).toBe('MEDIUM');
    expect(worstFraudBand('MEDIUM', 'HIGH', 'LOW')).toBe('HIGH');
    expect(worstFraudBand('LOW', 'LOW')).toBe('LOW');
  });

  it('TEST-FRD-002 a check resource is exactly its fields: no extra key, no identifier of the applicant, a closed set of hit codes', () => {
    expect(FraudCheckResourceSchema.safeParse(check).success).toBe(true);
    expect(FraudCheckResourceSchema.safeParse({ ...check, mobile: '+919999900001' }).success).toBe(false);
    expect(
      FraudCheckResourceSchema.safeParse({ ...check, hits: [{ ...check.hits[0], code: 'WHATEVER' }] })
        .success,
    ).toBe(false);
    expect(FraudHitSchema.safeParse({ ...check.hits[0], relatedApplicationIds: ['app_x'] }).success).toBe(
      false,
    );
    expect(FraudHitSchema.safeParse({ ...check.hits[0], severity: 'LOW' }).success).toBe(false);
    expect(FRAUD_HIT_CODES).toContain('VENDOR_UNAVAILABLE');
    const overridden = {
      ...check,
      cleared: true,
      override: {
        reason: 'relative, verified',
        overriddenBy: 'usr_1',
        overriddenAt: '2026-12-01T10:05:00.000Z',
      },
    };
    expect(FraudCheckResourceSchema.safeParse(overridden).success).toBe(true);
  });

  it('TEST-FRD-003 running a check takes no input, and nothing smuggled in', () => {
    expect(RunFraudCheckSchema.safeParse({}).success).toBe(true);
    expect(RunFraudCheckSchema.safeParse({ band: 'LOW' }).success).toBe(false);
  });

  it('TEST-FRD-004 an override needs a reason of at least five characters in plain words: no PAN, no account number, no date of birth', () => {
    expect(OverrideFraudCheckSchema.safeParse({ reason: 'relative, verified' }).success).toBe(true);
    expect(OverrideFraudCheckSchema.safeParse({ reason: 'ok' }).success).toBe(false);
    expect(OverrideFraudCheckSchema.safeParse({ reason: '     ' }).success).toBe(false);
    expect(OverrideFraudCheckSchema.safeParse({}).success).toBe(false);
    expect(OverrideFraudCheckSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(OverrideFraudCheckSchema.safeParse({ reason: 'PAN is ABCDE1234F, checked' }).success).toBe(false);
    expect(OverrideFraudCheckSchema.safeParse({ reason: 'account 123456789012 is theirs' }).success).toBe(
      false,
    );
    expect(OverrideFraudCheckSchema.safeParse({ reason: 'relative, verified', by: 'me' }).success).toBe(
      false,
    );
  });

  it('TEST-FRD-005 a negative-list entry is checked for its kind: a mobile, an e-mail, a PAN or an employer, and the reason is plain words', () => {
    const ok = (kind: string, value: string) =>
      CreateNegativeListEntrySchema.safeParse({ kind, value, reason: 'Known defaulter' }).success;
    expect(ok('MOBILE', '+91 98765 43210')).toBe(true);
    expect(ok('MOBILE', 'not a number')).toBe(false);
    expect(ok('EMAIL', 'someone@example.test')).toBe(true);
    expect(ok('EMAIL', 'someone-at-example')).toBe(false);
    expect(ok('PAN', 'ABCDE1234F')).toBe(true);
    expect(ok('PAN', 'abcde1234f')).toBe(true);
    expect(ok('PAN', 'ABCDE12345')).toBe(false);
    expect(ok('EMPLOYER', 'Acme Traders Private Limited')).toBe(true);
    expect(ok('EMPLOYER', 'Acme 123456789012 Traders')).toBe(false);
    expect(ok('EMPLOYER', 'ab')).toBe(false);
    expect(ok('AADHAAR', '123412341234')).toBe(false);
    expect(
      CreateNegativeListEntrySchema.safeParse({
        kind: 'MOBILE',
        value: '9876543210',
        reason: 'PAN ABCDE1234F misused',
      }).success,
    ).toBe(false);
    expect(
      CreateNegativeListEntrySchema.safeParse({ kind: 'MOBILE', value: '9876543210', reason: 'no' }).success,
    ).toBe(false);
    expect(
      CreateNegativeListEntrySchema.safeParse({
        kind: 'MOBILE',
        value: '9876543210',
        reason: 'Known defaulter',
        active: false,
      }).success,
    ).toBe(false);
  });

  it('TEST-FRD-006 deactivating needs a reason, and the list query takes the active flag, a kind and a bounded page', () => {
    expect(DeactivateNegativeListEntrySchema.safeParse({ reason: 'cleared by compliance' }).success).toBe(
      true,
    );
    expect(DeactivateNegativeListEntrySchema.safeParse({ reason: '' }).success).toBe(false);
    expect(NegativeListQuerySchema.parse({ active: 'true', kind: 'PAN', limit: '25' })).toEqual({
      active: true,
      kind: 'PAN',
      limit: 25,
    });
    expect(NegativeListQuerySchema.parse({}).limit).toBe(50);
    expect(NegativeListQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(NegativeListQuerySchema.safeParse({ kind: 'AADHAAR' }).success).toBe(false);
    expect(NegativeListQuerySchema.safeParse({ active: 'maybe' }).success).toBe(false);
  });
});
