// P2-05 DSA dashboards (owner: Dipanshu): display helpers, kept pure so they are tested without rendering.
import type { TurnaroundStage } from '@dsa/contracts';

/** The month containing `now` in India, YYYY-MM (the API's default period). */
export function thisMonth(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' })
    .format(now)
    .slice(0, 7);
}

/** "2026-11" → "Nov 2026". */
export function monthLabel(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** "+12", "−3" or "±0" against last month. */
export function delta(current: number, previous: number): string {
  const d = current - previous;
  return d > 0 ? `+${d}` : d < 0 ? `−${Math.abs(d)}` : '±0';
}

export const pctText = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)}%`);
export const daysText = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} working days`);

export const STAGE_LABELS: Record<TurnaroundStage, string> = {
  LEAD_TO_LOGIN: 'Lead → login',
  LOGIN_TO_SANCTION: 'Login → sanction',
  SANCTION_TO_DISBURSAL: 'Sanction → disbursal',
};

/** True when a money value is zero ("0.00"). */
export const isZero = (amount: string) => /^0+(\.0+)?$/.test(amount);
