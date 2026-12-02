import { describe, expect, it } from 'vitest';
import { productLabel, sentenceCase, sourceLabel } from './lead-labels';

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
});
