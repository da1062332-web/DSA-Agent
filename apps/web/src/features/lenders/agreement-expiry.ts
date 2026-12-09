// F-03 lender agreement expiry (owner: Dipanshu): how an agreement's end date reads on screen. Dates are India business dates, the same ones the
// API uses to refuse a case (the agreement is valid through its end date, inclusive).
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;

/** Today in India, YYYY-MM-DD. */
export const indiaToday = (now: Date = new Date()): string =>
  new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** Whole days from `today` to `validTo`; 0 on the last valid day, negative once it has passed. */
export const daysLeft = (validTo: string, today: string): number =>
  Math.round((Date.parse(`${validTo}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);

export interface ExpiryBadge {
  label: string;
  color: 'error' | 'warning' | 'info' | 'default';
}

/** The badge an agreement carries, or null when its end is far off (more than 60 days) or it has none. */
export function expiryBadge(
  a: { validTo: string | null; status: string; lapsed?: boolean },
  today: string = indiaToday(),
): ExpiryBadge | null {
  if (a.status === 'EXPIRED')
    return a.lapsed ? { label: 'Lapsed: renew to send cases', color: 'error' } : null;
  if (!a.validTo) return null;
  const d = daysLeft(a.validTo, today);
  if (d < 0) return { label: 'Ended: renew to send cases', color: 'error' };
  if (d === 0) return { label: 'Expires today', color: 'error' };
  if (d > 60) return null;
  const label = d === 1 ? 'Expires in 1 day' : `Expires in ${d} days`;
  return { label, color: d <= 7 ? 'error' : d <= 30 ? 'warning' : 'info' };
}

/** The day after `today`: the earliest end date that renews a lapsed agreement. */
export const dayAfter = (today: string): string =>
  new Date(Date.parse(`${today}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** Why an agreement cannot take a new case today, or null when it can. */
export function agreementBlockReason(
  a: { validFrom?: string | null; validTo?: string | null; status: string },
  today: string = indiaToday(),
): string | null {
  if (a.status !== 'ACTIVE') return `Agreement is ${a.status.toLowerCase()}`;
  if (a.validTo && today > a.validTo) return `Agreement ended on ${a.validTo}: ask for it to be renewed`;
  if (a.validFrom && today < a.validFrom) return `Agreement starts on ${a.validFrom}`;
  return null;
}
