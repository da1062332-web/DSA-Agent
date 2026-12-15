// TEST-LEAD-CONVNOW: converting an interested lead that is not qualified yet (convert-now.ts). Synthetic data only.
import { describe, expect, it, vi } from 'vitest';
import {
  convertNowProblems,
  qualifyAndConvert,
  startingAmount,
  twoDecimals,
  type ConvertNowApi,
  type ConvertNowForm,
} from './convert-now';
import type { ConversionResponse, LeadResource } from './types';

const form: ConvertNowForm = { applicantType: 'SALARIED', amount: '400000', income: '' };
const converted = { leadId: 'lead_1', customerId: 'cust_1', applicationId: 'app_1' } as ConversionResponse;

function fakeApi(opts: { failOn?: string } = {}) {
  const calls: string[] = [];
  const transitionLead = vi.fn(
    async (id: string, t: { transitionCode: string; qualification?: unknown }, ifMatch: string) => {
      calls.push(`${t.transitionCode}@${ifMatch}`);
      if (opts.failOn === t.transitionCode) throw new Error(`${t.transitionCode} refused`);
      const next = t.transitionCode === 'T-LEAD-02' ? 'IN_PROGRESS' : 'QUALIFIED';
      const version = Number(ifMatch) + 1;
      return { lead: { id, state: next } as LeadResource, etag: String(version) };
    },
  );
  const convertLead = vi.fn(async (_id: string, ifMatch: string) => {
    calls.push(`convert@${ifMatch}`);
    return converted;
  });
  return { api: { transitionLead, convertLead } as unknown as ConvertNowApi, calls, transitionLead };
}

describe('TEST-LEAD-CONVNOW qualifyAndConvert', () => {
  it('TEST-LEAD-CONVNOW-10 a New lead is marked in progress, qualified and converted, each step on the version the last one returned', async () => {
    const { api, calls } = fakeApi();
    const steps: string[] = [];
    const result = await qualifyAndConvert(
      { id: 'lead_1', state: 'NEW' },
      '1',
      form,
      (s) => steps.push(s.lead.state),
      api,
    );
    expect(result).toBe(converted);
    expect(calls).toEqual(['T-LEAD-02@1', 'T-LEAD-04@2', 'convert@3']);
    expect(steps).toEqual(['IN_PROGRESS', 'QUALIFIED']);
  });

  it('TEST-LEAD-CONVNOW-11 a lead already in progress skips the first step; a qualified one goes straight to convert', async () => {
    const a = fakeApi();
    await qualifyAndConvert({ id: 'lead_1', state: 'IN_PROGRESS' }, '5', form, undefined, a.api);
    expect(a.calls).toEqual(['T-LEAD-04@5', 'convert@6']);
    const b = fakeApi();
    await qualifyAndConvert({ id: 'lead_1', state: 'QUALIFIED' }, '7', form, undefined, b.api);
    expect(b.calls).toEqual(['convert@7']);
  });

  it('TEST-LEAD-CONVNOW-12 the qualification carries the applicant type, the amount with two decimals and the income only when given', async () => {
    const a = fakeApi();
    await qualifyAndConvert(
      { id: 'lead_1', state: 'IN_PROGRESS' },
      '1',
      { ...form, income: '75000' },
      undefined,
      a.api,
    );
    expect(a.transitionLead.mock.calls[0]![1]).toMatchObject({
      transitionCode: 'T-LEAD-04',
      qualification: {
        applicantType: 'SALARIED',
        requestedAmount: { amount: '400000.00', currency: 'INR' },
        monthlyIncome: 75000,
      },
    });
    const b = fakeApi();
    await qualifyAndConvert({ id: 'lead_1', state: 'IN_PROGRESS' }, '1', form, undefined, b.api);
    expect(b.transitionLead.mock.calls[0]![1].qualification).not.toHaveProperty('monthlyIncome');
  });

  it('TEST-LEAD-CONVNOW-13 a refused step stops the run: nothing after it is called', async () => {
    const { api, calls } = fakeApi({ failOn: 'T-LEAD-04' });
    await expect(
      qualifyAndConvert({ id: 'lead_1', state: 'NEW' }, '1', form, undefined, api),
    ).rejects.toThrow('T-LEAD-04 refused');
    expect(calls).toEqual(['T-LEAD-02@1', 'T-LEAD-04@2']);
  });
});

describe('TEST-LEAD-CONVNOW form rules', () => {
  it('TEST-LEAD-CONVNOW-20 the amount is needed and must be above zero; income is optional but must be above zero when given', () => {
    expect(convertNowProblems(form)).toEqual({});
    expect(convertNowProblems({ ...form, amount: '' }).amount).toBeTruthy();
    expect(convertNowProblems({ ...form, amount: '0' }).amount).toBeTruthy();
    expect(convertNowProblems({ ...form, income: '0' }).income).toBeTruthy();
    expect(convertNowProblems({ ...form, income: '60000' })).toEqual({});
  });

  it('TEST-LEAD-CONVNOW-21 the amount the customer entered is filled in without trailing zeros, and sent with two decimals', () => {
    expect(startingAmount({ amount: '400000.00' })).toBe('400000');
    expect(startingAmount({ amount: '250000.50' })).toBe('250000.50');
    expect(startingAmount(null)).toBe('');
    expect(twoDecimals('400000')).toBe('400000.00');
    expect(twoDecimals('1000.5')).toBe('1000.50');
    expect(twoDecimals('1000.55')).toBe('1000.55');
  });
});
