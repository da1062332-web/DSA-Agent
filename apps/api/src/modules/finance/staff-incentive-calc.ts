// The staff incentive calculation (task F-04; finance lane, owner Devyani, built by Bhushan). Pure: no I/O and no clock. Every amount is whole
// paise in bigint, so a rupee never passes through a float.
import {
  computeAmountWithBps,
  formatPaiseToMoney,
  parseMoneyToPaise,
  type IncentiveMetricCode,
  type IncentiveSlab,
} from '@dsa/contracts';

export type IncentiveOutcome = 'EARNED' | 'CAPPED' | 'BELOW_SLAB' | 'NO_TARGET';

export interface IncentiveCalcInput {
  metricCode: IncentiveMetricCode;
  slabs: IncentiveSlab[];
  capAmount: string | null;
  /** The approved target as a decimal string, or null. */
  targetValue: string | null;
  actualValue: string;
}

export interface IncentiveCalcResult {
  outcome: IncentiveOutcome;
  /** Achievement in basis points of the target (10000 = 100%), rounded down; null without a target. */
  achievementBps: number | null;
  slab: IncentiveSlab | null;
  amountPaise: bigint;
}

/** A decimal string as hundredths (counts and rupees alike), so a ratio of two values is exact. */
const hundredths = (v: string) => parseMoneyToPaise(v.trim());

/**
 * The line for one user and one plan:
 *  - no approved target, or a target of zero: NO_TARGET, nothing paid;
 *  - otherwise the achievement is actual / target, rounded down to a basis point, and the slab paid is the highest one whose
 *    minAchievementPct is reached (BELOW_SLAB when none is);
 *  - a fixed slab pays its amount; a rate slab pays rateBps of the amount disbursed, rounded half up to the paisa;
 *  - the plan's cap, if any, limits the amount (CAPPED).
 */
export function calculateIncentive(input: IncentiveCalcInput): IncentiveCalcResult {
  if (input.targetValue === null)
    return { outcome: 'NO_TARGET', achievementBps: null, slab: null, amountPaise: 0n };
  const target = hundredths(input.targetValue);
  if (target <= 0n) return { outcome: 'NO_TARGET', achievementBps: null, slab: null, amountPaise: 0n };
  const actual = hundredths(input.actualValue);
  const achievementBps = Number((actual * 10_000n) / target);

  let slab: IncentiveSlab | null = null;
  for (const s of input.slabs) {
    if (achievementBps >= s.minAchievementPct * 100) slab = s;
  }
  if (!slab) return { outcome: 'BELOW_SLAB', achievementBps, slab: null, amountPaise: 0n };

  let amount =
    slab.fixedAmount !== undefined
      ? parseMoneyToPaise(slab.fixedAmount)
      : input.metricCode === 'DISBURSEMENT_AMOUNT'
        ? computeAmountWithBps(actual, slab.rateBps ?? 0, 'ROUND_HALF_UP')
        : 0n;
  if (input.capAmount !== null) {
    const cap = parseMoneyToPaise(input.capAmount);
    if (amount > cap) return { outcome: 'CAPPED', achievementBps, slab, amountPaise: cap };
  }
  if (amount < 0n) amount = 0n;
  return { outcome: 'EARNED', achievementBps, slab, amountPaise: amount };
}

/** Paise to a signed rupee string with two decimals ("-150.50"). */
export function formatSignedPaise(paise: bigint): string {
  return paise < 0n ? `-${formatPaiseToMoney(-paise)}` : formatPaiseToMoney(paise);
}

/** A signed rupee string ("-150.50") to paise. */
export function parseSignedPaise(v: string): bigint {
  const t = v.trim();
  return t.startsWith('-') ? -parseMoneyToPaise(t.slice(1)) : parseMoneyToPaise(t);
}

/** Basis points as a per-cent string with two decimals (10450 -> "104.50"). */
export function bpsToPct(bps: number | null): string | null {
  if (bps === null) return null;
  return `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}`;
}

/**
 * The month a moment falls in, in UTC, as YYYY-MM. The actuals are counted by UTC calendar month (as the target-achievement report does), and
 * UTC is behind India, so a month is over for the calculation only once it is over in UTC.
 */
export function utcMonth(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}
