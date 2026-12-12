// TEST-CON-SPLIT-UI: the commission-share form rules (P2-03).
import { describe, expect, it } from 'vitest';
import {
  fractionToPercent,
  percentToFraction,
  shareError,
  sharePayload,
  shareSummary,
} from './connector-share-model';

describe('TEST-CON-SPLIT-UI connector share form', () => {
  it('TEST-CON-SPLIT-UI-01 percentages become fractions and back', () => {
    expect(percentToFraction('60')).toBe(0.6);
    expect(percentToFraction('12.5')).toBe(0.125);
    expect(percentToFraction('')).toBeNull();
    expect(percentToFraction('101')).toBeNaN();
    expect(percentToFraction('abc')).toBeNaN();
    expect(fractionToPercent(0.6)).toBe('60');
    expect(fractionToPercent(0.125)).toBe('12.5');
    expect(fractionToPercent(null)).toBe('');
  });

  it('TEST-CON-SPLIT-UI-02 an invalid share is flagged; empty and valid values are fine', () => {
    expect(shareError('120')).toMatch(/0 to 100/);
    expect(shareError('abc')).toMatch(/0 to 100/);
    expect(shareError('')).toBeNull();
    expect(shareError('60')).toBeNull();
    expect(shareError('100')).toBeNull();
  });

  it('TEST-CON-SPLIT-UI-03 the payload sends the fraction, or null when the field is empty or invalid', () => {
    expect(sharePayload('60')).toEqual({ splitShareRate: 0.6 });
    expect(sharePayload('')).toEqual({ splitShareRate: null });
    expect(sharePayload('x')).toEqual({ splitShareRate: null });
  });

  it('TEST-CON-SPLIT-UI-04 the summary says what the partner earns and what the DSA keeps', () => {
    expect(shareSummary(0.6)).toBe('Earns 60% of the banking partner commission. The DSA keeps 40%.');
    expect(shareSummary(null)).toBe('Standard share (70%). The DSA keeps 30%.');
  });
});
