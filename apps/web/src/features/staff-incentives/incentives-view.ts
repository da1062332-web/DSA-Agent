// apps/web/src/features/staff-incentives/incentives-view.ts — staff incentives (task F-04): pure helpers for the page. No I/O.
import type { IncentiveMetricCode, IncentiveSlab } from '@dsa/contracts';

export const METRIC_LABEL: Record<IncentiveMetricCode, string> = {
  DISBURSEMENT_AMOUNT: 'Amount paid out',
  SANCTION_COUNT: 'Loan approvals',
  LEAD_COUNT: 'Leads created',
};

export const OUTCOME_LABEL: Record<string, string> = {
  EARNED: 'Earned',
  CAPPED: 'Capped',
  BELOW_SLAB: 'Below the first slab',
  NO_TARGET: 'No approved target',
};

export const RUN_STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  APPROVED: 'Approved',
  CANCELLED: 'Cancelled',
};

/** Roles an incentive is usually paid to. Any role code may be typed. */
export const COMMON_ROLES: { code: string; label: string }[] = [
  { code: 'ROLE-RM', label: 'Relationship manager' },
  { code: 'ROLE-SALES-EXEC', label: 'Sales executive / telecaller' },
  { code: 'ROLE-TEAM-MGR', label: 'Team manager' },
  { code: 'ROLE-BRANCH-MGR', label: 'Branch manager' },
];

/** Rupees with Indian digit grouping ("125000.50" -> "₹1,25,000.50"). */
export function rupees(amount: string): string {
  const negative = amount.startsWith('-');
  const [whole = '0', paise = '00'] = (negative ? amount.slice(1) : amount).split('.');
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${negative ? '-' : ''}₹${grouped}.${paise.padEnd(2, '0').slice(0, 2)}`;
}

/** A target or actual for display: rupees for the amount disbursed, a count otherwise. */
export function metricValue(metric: IncentiveMetricCode, v: string | null): string {
  if (v === null) return '—';
  return metric === 'DISBURSEMENT_AMOUNT' ? rupees(v) : v;
}

/** "2026-11" -> "Nov 2026". */
export function monthLabel(period: string): string {
  const [y, m] = period.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[Number(m) - 1] ?? m} ${y}`;
}

/** The latest month that can be prepared: the one before the current UTC month (the API counts months in UTC). */
export function lastClosedMonth(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** One slab as a sentence: "From 100%: ₹5,000.00" or "From 100%: 0.50% of the amount disbursed". */
export function slabText(s: IncentiveSlab): string {
  const pays =
    s.fixedAmount !== undefined
      ? rupees(s.fixedAmount)
      : `${((s.rateBps ?? 0) / 100).toFixed(2)}% of the amount paid out`;
  return `From ${s.minAchievementPct}%: ${pays}`;
}

export interface SlabDraft {
  minPct: string;
  /** Rupees for a fixed slab, per cent for a rate slab. */
  value: string;
}

/**
 * The slab rows as the API takes them, or the first problem. A rate is typed in per cent ("0.5") and sent in basis points (50);
 * a fixed amount is typed in rupees and sent with two decimals.
 */
export function slabsFromDraft(
  rows: SlabDraft[],
  kind: 'FIXED' | 'RATE',
): { slabs: IncentiveSlab[]; error: null } | { slabs: null; error: string } {
  if (rows.length === 0) return { slabs: null, error: 'Add at least one slab.' };
  const slabs: IncentiveSlab[] = [];
  for (const [i, r] of rows.entries()) {
    const min = Number(r.minPct);
    if (!Number.isInteger(min) || min < 1 || min > 1000) {
      return {
        slabs: null,
        error: `Slab ${i + 1}: the achievement must be a whole per cent from 1 to 1000.`,
      };
    }
    if (i > 0 && min <= slabs[i - 1]!.minAchievementPct) {
      return { slabs: null, error: `Slab ${i + 1} must need more achievement than slab ${i}.` };
    }
    if (kind === 'FIXED') {
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(r.value.trim()) || Number(r.value) <= 0) {
        return { slabs: null, error: `Slab ${i + 1}: enter the amount in rupees.` };
      }
      slabs.push({ minAchievementPct: min, fixedAmount: Number(r.value).toFixed(2) });
    } else {
      const bps = Math.round(Number(r.value) * 100);
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(r.value.trim()) || bps < 1 || bps > 10000) {
        return { slabs: null, error: `Slab ${i + 1}: the rate must be between 0.01% and 100%.` };
      }
      slabs.push({ minAchievementPct: min, rateBps: bps });
    }
  }
  return { slabs, error: null };
}

/** An adjustment typed in rupees ("-250", "500.5") as the API takes it ("-250.00"), or null when it is not an amount. */
export function adjustmentFromText(text: string): string | null {
  const t = text.trim();
  if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  const negative = t.startsWith('-');
  const abs = Number(negative ? t.slice(1) : t).toFixed(2);
  return negative && Number(abs) !== 0 ? `-${abs}` : abs;
}
