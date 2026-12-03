import { describe, expect, it } from 'vitest';
import { duplicateFlagLabel, moneyLabel, productLabel, sentenceCase, sourceLabel } from './lead-labels';

describe('lead-labels: the lead page shows names, not API codes', () => {
  it('TEST-LEAD-UI-LBL-01 product and source codes use the create form names', () => {
    expect(productLabel('PL')).toBe('Personal loan (PL)');
    expect(sourceLabel('WALK_IN')).toBe('Walk-in');
  });

  it('TEST-LEAD-UI-LBL-02 an unknown or missing code falls back to sentence case', () => {
    expect(productLabel('CREDIT_CARD')).toBe('Credit card');
    expect(sentenceCase('MEDIUM')).toBe('Medium');
    expect(sentenceCase('MANUAL')).toBe('Manual');
    expect(sentenceCase(null)).toBe('');
  });

  it('TC-LEAD-WF2-022 a disqualification code with no reason on file reads as words, not the raw code', () => {
    expect(sentenceCase('NOT_INTERESTED')).toBe('Not interested');
  });
});

describe('lead-labels: amounts and duplicate flags', () => {
  it('TEST-LEAD-UI-LBL-03 an INR amount uses Indian grouping and drops zero paise', () => {
    expect(moneyLabel({ amount: '300000.00', currency: 'INR' })).toBe('₹3,00,000');
    expect(moneyLabel({ amount: '3750000.50', currency: 'INR' })).toBe('₹37,50,000.50');
    expect(moneyLabel({ amount: '999', currency: 'USD' })).toBe('USD 999');
    expect(moneyLabel(null)).toBeNull();
    expect(moneyLabel({ amount: 'abc', currency: 'INR' })).toBeNull();
  });

  it('TEST-LEAD-UI-LBL-04 a duplicate flag reads as words, and NONE as nothing', () => {
    expect(duplicateFlagLabel('POSSIBLE')).toBe('Possible duplicate');
    expect(duplicateFlagLabel('EXACT')).toBe('Exact duplicate');
    expect(duplicateFlagLabel('ATTRIBUTION_CONFLICT')).toBe('Attribution conflict');
    expect(duplicateFlagLabel('NONE')).toBe('');
  });
});
