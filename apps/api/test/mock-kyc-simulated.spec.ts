// apps/api/test/mock-kyc-simulated.spec.ts — DEF-28 (manual test report of 2026-12-07). The MOCK provider answered VERIFICATION.PAN, .GST and
// .BANK with a bare acknowledgement, so no provider check could be run locally: the database refused the empty result AFTER the vendor call.
// The MOCK provider now gives a simulated answer in the Karza shape, and the KYC port refuses any answer without a decision. No database,
// no network. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { hasDecision } from '../src/modules/integrations/kyc-port';
import type { KycCheckOutput } from '../src/modules/integrations/providers/karza-adapter';
import { MockTestAdapter } from '../src/modules/integrations/providers/mock-adapter';

const adapter = new MockTestAdapter();
const meta = { correlationId: 'case_unit_0001', tenantId: 'ten_demo_01' };

async function check(capability: string, input: Record<string, unknown>, config = {}) {
  const result = await adapter.execute<unknown, KycCheckOutput>(capability, input, config, {} as never, meta);
  expect(result.success).toBe(true);
  return result.data!;
}

describe('DEF-28 the MOCK provider answers PAN, GST and bank checks', () => {
  it('TEST-INT-MOCKKYC-001 a valid PAN with the simulated holder name is VERIFIED, masked, with a full name score', async () => {
    const out = await check('VERIFICATION.PAN', { idNumber: 'ABCDE1234F', name: 'RAJESH SHARMA' });
    expect(out.verificationResult).toBe('VERIFIED');
    expect(out.identifierMasked).toBe('ABCDE****F');
    expect(out.minimalResult.maskedIdentifier).toBe('ABCDE****F');
    expect(out.minimalResult.nameMatchScore).toBe(100);
    expect(out.minimalResult.providerReference).toBe('MOCK_KYC_case_unit_0001');
    expect(hasDecision(out)).toBe(true);
  });

  it('TEST-INT-MOCKKYC-002 another name is a MISMATCH, stored as REJECTED with NAME_MISMATCH', async () => {
    const out = await check('VERIFICATION.PAN', { idNumber: 'ABCDE1234F', name: 'PRIYA NAIR' });
    expect(out.outcome).toBe('MISMATCH');
    expect(out.verificationResult).toBe('REJECTED');
    expect(out.minimalResult.discrepancies).toEqual(['NAME_MISMATCH']);
  });

  it('TEST-INT-MOCKKYC-003 no name asked for: VERIFIED with no score', async () => {
    const out = await check('VERIFICATION.PAN', { idNumber: 'ABCDE1234F' });
    expect(out.verificationResult).toBe('VERIFIED');
    expect(out.matchScore).toBeNull();
    expect(out.minimalResult.nameMatchScore).toBeUndefined();
  });

  it('TEST-INT-MOCKKYC-004 a PAN with the digits 0000 is not found, stored as INCONCLUSIVE', async () => {
    const out = await check('VERIFICATION.PAN', { idNumber: 'ABCDE0000F', name: 'RAJESH SHARMA' });
    expect(out.verificationResult).toBe('INCONCLUSIVE');
    expect(out.minimalResult.discrepancies).toEqual(['NOT_FOUND']);
  });

  it('TEST-INT-MOCKKYC-005 a GSTIN is masked; the digits 0000 mean the registration is not active', async () => {
    const ok = await check('VERIFICATION.GST', { idNumber: '27ABCDE1234F1Z5' });
    expect(ok.verificationResult).toBe('VERIFIED');
    expect(ok.identifierMasked).toBe('27ABCDE****F1Z5');
    const inactive = await check('VERIFICATION.GST', { idNumber: '27ABCDE0000F1Z5' });
    expect(inactive.minimalResult.discrepancies).toEqual(['GST_NOT_ACTIVE']);
  });

  it('TEST-INT-MOCKKYC-006 a penny drop masks the account; an account ending 0000 is a failed transfer', async () => {
    const ok = await check('VERIFICATION.BANK', {
      accountNumber: '123456789012',
      ifsc: 'HDFC0000123',
      name: 'RAJESH SHARMA',
    });
    expect(ok.verificationResult).toBe('VERIFIED');
    expect(ok.identifierMasked).toBe('********9012');
    const failed = await check('VERIFICATION.BANK', { accountNumber: '123456780000', ifsc: 'HDFC0000123' });
    expect(failed.verificationResult).toBe('INCONCLUSIVE');
    expect(failed.minimalResult.discrepancies).toEqual(['BANK_TXN_FAILED']);
  });

  it('TEST-INT-MOCKKYC-007 nothing typed comes back: no full PAN, account number or name in the answer', async () => {
    const shown = JSON.stringify([
      await check('VERIFICATION.PAN', { idNumber: 'ABCDE1234F', name: 'PRIYA NAIR' }),
      await check('VERIFICATION.BANK', {
        accountNumber: '123456789012',
        ifsc: 'HDFC0000123',
        name: 'PRIYA NAIR',
      }),
    ]);
    for (const secret of ['ABCDE1234F', '123456789012', 'PRIYA NAIR']) expect(shown).not.toContain(secret);
  });

  it('TEST-INT-MOCKKYC-008 an identifier in the wrong format is ID_INVALID and shows no identifier', async () => {
    const out = await check('VERIFICATION.PAN', { idNumber: 'INVALID123' });
    expect(out.verificationResult).toBe('INCONCLUSIVE');
    expect(out.identifierMasked).toBe('***');
    expect(out.minimalResult.discrepancies).toEqual(['ID_INVALID']);
  });
});

describe('DEF-28 the KYC port stores only an answer that holds a decision', () => {
  it('TEST-INT-MOCKKYC-010 a bare acknowledgement, an ERROR or a missing result is not a decision', () => {
    expect(hasDecision(undefined)).toBe(false);
    expect(hasDecision({ mocked: true } as unknown as KycCheckOutput)).toBe(false);
    expect(
      hasDecision({
        outcome: 'ERROR',
        verificationResult: null,
        minimalResult: { statusDescription: 'x' },
      } as never),
    ).toBe(false);
    expect(
      hasDecision({
        outcome: 'VERIFIED',
        verificationResult: 'MATCH',
        minimalResult: { statusDescription: 'x' },
      } as never),
    ).toBe(false);
    expect(hasDecision({ outcome: 'VERIFIED', verificationResult: 'VERIFIED' } as never)).toBe(false);
  });
});
