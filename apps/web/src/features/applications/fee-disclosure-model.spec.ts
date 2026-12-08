// Fee and interest disclosure model (RBI 101N; migration 0174).
import { describe, expect, it } from 'vitest';
import type { LenderMatchRun } from '@dsa/contracts';
import {
  disclosureBody,
  disclosureFormErrors,
  emptyDisclosureForm,
  matchedLenders,
} from './fee-disclosure-model';

const L1 = 'lnd_01JZ0000000000000000000001';

describe('fee disclosure model', () => {
  it('TEST-FDC-UI-01 without manual figures the body has no terms; with them, percentages become basis points', () => {
    const base = { ...emptyDisclosureForm(L1), evidenceRef: 'synthetic-sheet' };
    expect(disclosureBody(base)).toEqual({
      lenderId: L1,
      channel: 'IN_PERSON',
      evidenceRef: 'synthetic-sheet',
    });
    expect(
      disclosureBody({
        ...base,
        manual: true,
        rateMinPercent: '10.5',
        rateMaxPercent: '14',
        processingFeeRupees: '4,500',
      }),
    ).toMatchObject({
      terms: {
        rateMinBps: 1050,
        rateMaxBps: 1400,
        processingFeeBps: null,
        processingFee: { amount: '4500.00', currency: 'INR' },
      },
    });
  });

  it('TEST-FDC-UI-02 errors: no lender, no evidence, a highest rate below the lowest', () => {
    expect(Object.keys(disclosureFormErrors(emptyDisclosureForm())).sort()).toEqual([
      'evidenceRef',
      'lenderId',
    ]);
    const backwards = disclosureFormErrors({
      ...emptyDisclosureForm(L1),
      evidenceRef: 'synthetic-sheet',
      manual: true,
      rateMinPercent: '14',
      rateMaxPercent: '10',
    });
    expect(backwards).toEqual({ rateMaxPercent: 'The highest rate cannot be below the lowest.' });
  });

  it('TEST-FDC-UI-03 the lenders offered are the eligible or overridden ones of the latest match, once each', () => {
    const r = (lenderId: string, outcome: string, override: unknown = null) => ({
      lenderId,
      lenderName: lenderId.slice(-1),
      productName: 'PL',
      outcome,
      override,
    });
    const run = {
      results: [
        r('lnd_A', 'ELIGIBLE'),
        r('lnd_A', 'ELIGIBLE'),
        r('lnd_B', 'NOT_ELIGIBLE'),
        r('lnd_C', 'NOT_ELIGIBLE', { reason: 'x' }),
      ],
    } as unknown as LenderMatchRun;
    expect(matchedLenders(run).map((l) => l.lenderId)).toEqual(['lnd_A', 'lnd_C']);
    expect(matchedLenders(null)).toEqual([]);
  });
});
