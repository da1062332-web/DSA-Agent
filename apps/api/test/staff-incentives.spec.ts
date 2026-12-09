// Staff incentives (task F-04): the pure calculation and the request schemas. No database: runs in `npm test`. Synthetic values only.
import {
  AdjustIncentiveLineSchema,
  CreateIncentivePlanSchema,
  IncentiveSlabsSchema,
  type IncentiveSlab,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  bpsToPct,
  calculateIncentive,
  formatSignedPaise,
  parseSignedPaise,
  utcMonth,
} from '../src/modules/finance/staff-incentive-calc';
import { monthBounds } from '../src/modules/reporting/staff-performance-port';

const FIXED: IncentiveSlab[] = [
  { minAchievementPct: 80, fixedAmount: '2000.00' },
  { minAchievementPct: 100, fixedAmount: '5000.00' },
  { minAchievementPct: 120, fixedAmount: '8000.00' },
];
const calc = (over: Partial<Parameters<typeof calculateIncentive>[0]>) =>
  calculateIncentive({
    metricCode: 'LEAD_COUNT',
    slabs: FIXED,
    capAmount: null,
    targetValue: '50',
    actualValue: '50',
    ...over,
  });

describe('staff incentive calculation (TEST-INC-U)', () => {
  it('TEST-INC-U01 the highest slab reached is paid', () => {
    expect(calc({ actualValue: '40' })).toMatchObject({
      outcome: 'EARNED',
      achievementBps: 8000,
      amountPaise: 200000n,
    });
    expect(calc({ actualValue: '50' })).toMatchObject({
      outcome: 'EARNED',
      achievementBps: 10000,
      amountPaise: 500000n,
    });
    expect(calc({ actualValue: '75' })).toMatchObject({
      outcome: 'EARNED',
      achievementBps: 15000,
      amountPaise: 800000n,
    });
    expect(calc({ actualValue: '75' }).slab).toEqual(FIXED[2]);
  });

  it('TEST-INC-U02 below the first slab nothing is paid, and achievement is rounded down', () => {
    expect(calc({ actualValue: '39' })).toMatchObject({
      outcome: 'BELOW_SLAB',
      achievementBps: 7800,
      slab: null,
      amountPaise: 0n,
    });
    // 2 of 3 is 66.666…%: rounded down to 6666 basis points, never up into a slab.
    expect(calc({ targetValue: '3', actualValue: '2' }).achievementBps).toBe(6666);
    expect(calc({ targetValue: '5', actualValue: '0' })).toMatchObject({
      outcome: 'BELOW_SLAB',
      achievementBps: 0,
    });
  });

  it('TEST-INC-U03 no approved target, or a target of zero, pays nothing', () => {
    expect(calc({ targetValue: null })).toEqual({
      outcome: 'NO_TARGET',
      achievementBps: null,
      slab: null,
      amountPaise: 0n,
    });
    expect(calc({ targetValue: '0' })).toMatchObject({ outcome: 'NO_TARGET', achievementBps: null });
  });

  it('TEST-INC-U04 a rate slab pays basis points of the amount disbursed, rounded half up to the paisa', () => {
    const r = calculateIncentive({
      metricCode: 'DISBURSEMENT_AMOUNT',
      slabs: [{ minAchievementPct: 100, rateBps: 25 }],
      capAmount: null,
      targetValue: '1000000.00',
      actualValue: '1234567.89',
    });
    // 0.25% of 1,234,567.89 = 3,086.4197… -> 3,086.42
    expect(r).toMatchObject({ outcome: 'EARNED', achievementBps: 12345, amountPaise: 308642n });
  });

  it('TEST-INC-U05 the cap limits the amount', () => {
    expect(calc({ actualValue: '75', capAmount: '6000.00' })).toMatchObject({
      outcome: 'CAPPED',
      amountPaise: 600000n,
    });
    expect(calc({ actualValue: '50', capAmount: '6000.00' })).toMatchObject({
      outcome: 'EARNED',
      amountPaise: 500000n,
    });
  });

  it('TEST-INC-U06 signed amounts, per cent and the UTC month', () => {
    expect(formatSignedPaise(-15050n)).toBe('-150.50');
    expect(formatSignedPaise(0n)).toBe('0.00');
    expect(parseSignedPaise('-150.50')).toBe(-15050n);
    expect(parseSignedPaise('2000.00')).toBe(200000n);
    expect(bpsToPct(10450)).toBe('104.50');
    expect(bpsToPct(5)).toBe('0.05');
    expect(bpsToPct(null)).toBeNull();
    // 2026-12-01 03:00 in India is still November in UTC.
    expect(utcMonth(new Date('2026-11-30T21:30:00Z'))).toBe('2026-11');
    expect(utcMonth(new Date('2026-12-01T00:00:00Z'))).toBe('2026-12');
    expect(monthBounds('2026-12')).toEqual({
      startDate: '2026-12-01',
      endDate: '2027-01-01',
      startIso: '2026-12-01T00:00:00.000Z',
      endIso: '2027-01-01T00:00:00.000Z',
    });
  });
});

describe('staff incentive schemas (TEST-INC-U)', () => {
  const plan = {
    name: 'RM leads',
    roleCode: 'ROLE-RM',
    metricCode: 'LEAD_COUNT',
    slabs: FIXED,
    effectiveFrom: '2026-10',
  };

  it('TEST-INC-U07 a plan is accepted; a rate on a count metric, a backwards month range and an identifier in the name are not', () => {
    expect(CreateIncentivePlanSchema.safeParse(plan).success).toBe(true);
    expect(
      CreateIncentivePlanSchema.safeParse({ ...plan, slabs: [{ minAchievementPct: 100, rateBps: 10 }] })
        .success,
    ).toBe(false);
    expect(
      CreateIncentivePlanSchema.safeParse({
        ...plan,
        metricCode: 'DISBURSEMENT_AMOUNT',
        slabs: [{ minAchievementPct: 100, rateBps: 10 }],
      }).success,
    ).toBe(true);
    expect(CreateIncentivePlanSchema.safeParse({ ...plan, effectiveTo: '2026-09' }).success).toBe(false);
    expect(CreateIncentivePlanSchema.safeParse({ ...plan, name: 'Plan ABCDE1234F' }).success).toBe(false);
    expect(CreateIncentivePlanSchema.safeParse({ ...plan, tenantId: 'ten_x' }).success).toBe(false);
  });

  it('TEST-INC-U08 slabs must rise and pay one thing each', () => {
    expect(IncentiveSlabsSchema.safeParse([]).success).toBe(false);
    expect(IncentiveSlabsSchema.safeParse([FIXED[1], FIXED[0]]).success).toBe(false);
    expect(IncentiveSlabsSchema.safeParse([{ minAchievementPct: 100 }]).success).toBe(false);
    expect(
      IncentiveSlabsSchema.safeParse([{ minAchievementPct: 100, fixedAmount: '1.00', rateBps: 5 }]).success,
    ).toBe(false);
    expect(IncentiveSlabsSchema.safeParse([{ minAchievementPct: 100, fixedAmount: '1000' }]).success).toBe(
      false,
    );
  });

  it('TEST-INC-U09 an adjustment needs a reason unless it is zero', () => {
    expect(AdjustIncentiveLineSchema.safeParse({ adjustmentAmount: '-500.00' }).success).toBe(false);
    expect(
      AdjustIncentiveLineSchema.safeParse({ adjustmentAmount: '-500.00', reason: 'Late reversal' }).success,
    ).toBe(true);
    expect(AdjustIncentiveLineSchema.safeParse({ adjustmentAmount: '0.00' }).success).toBe(true);
    expect(AdjustIncentiveLineSchema.safeParse({ adjustmentAmount: '12.5', reason: 'Bonus' }).success).toBe(
      false,
    );
  });
});
