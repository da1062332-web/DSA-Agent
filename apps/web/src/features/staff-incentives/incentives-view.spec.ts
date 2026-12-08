// Staff incentives (task F-04): the page's pure helpers.
import { describe, expect, it } from 'vitest';
import {
  adjustmentFromText,
  lastClosedMonth,
  metricValue,
  monthLabel,
  rupees,
  slabText,
  slabsFromDraft,
} from './incentives-view';

describe('TEST-INC-WEB-01 staff incentive view helpers', () => {
  it('formats rupees with Indian grouping and signs', () => {
    expect(rupees('125000.50')).toBe('₹1,25,000.50');
    expect(rupees('1200000.00')).toBe('₹12,00,000.00');
    expect(rupees('999.00')).toBe('₹999.00');
    expect(rupees('-250.00')).toBe('-₹250.00');
    expect(metricValue('LEAD_COUNT', '12')).toBe('12');
    expect(metricValue('DISBURSEMENT_AMOUNT', null)).toBe('—');
  });

  it('names months and picks the last closed month in UTC', () => {
    expect(monthLabel('2026-11')).toBe('Nov 2026');
    expect(lastClosedMonth(new Date('2026-12-08T10:00:00Z'))).toBe('2026-11');
    expect(lastClosedMonth(new Date('2027-01-01T02:00:00Z'))).toBe('2026-12');
  });

  it('turns slab rows into the API shape and reports the first problem', () => {
    expect(
      slabsFromDraft(
        [
          { minPct: '80', value: '2000' },
          { minPct: '100', value: '5000.5' },
        ],
        'FIXED',
      ),
    ).toEqual({
      slabs: [
        { minAchievementPct: 80, fixedAmount: '2000.00' },
        { minAchievementPct: 100, fixedAmount: '5000.50' },
      ],
      error: null,
    });
    expect(slabsFromDraft([{ minPct: '100', value: '0.5' }], 'RATE')).toEqual({
      slabs: [{ minAchievementPct: 100, rateBps: 50 }],
      error: null,
    });
    expect(slabsFromDraft([], 'FIXED').error).toMatch(/at least one/);
    expect(
      slabsFromDraft(
        [
          { minPct: '100', value: '1' },
          { minPct: '90', value: '2' },
        ],
        'FIXED',
      ).error,
    ).toMatch(/more achievement/);
    expect(slabsFromDraft([{ minPct: '100', value: 'abc' }], 'FIXED').error).toMatch(/rupees/);
    expect(slabsFromDraft([{ minPct: '100', value: '0' }], 'RATE').error).toMatch(/rate/);
    expect(slabText({ minAchievementPct: 100, rateBps: 50 })).toBe(
      'From 100%: 0.50% of the amount disbursed',
    );
  });

  it('reads an adjustment in rupees', () => {
    expect(adjustmentFromText('500')).toBe('500.00');
    expect(adjustmentFromText('-250.5')).toBe('-250.50');
    expect(adjustmentFromText('-0')).toBe('0.00');
    expect(adjustmentFromText('12.345')).toBeNull();
    expect(adjustmentFromText('ten')).toBeNull();
  });
});
