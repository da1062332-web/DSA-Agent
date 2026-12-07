// packages/contracts/src/contact-hours.ts — the hours in which a DSA may contact a customer, one definition for messages and calls.
// RBI (NBFC – Responsible Business Conduct) Second Amendment Directions, 2026, para 101N, in force from 1 January 2027: a DSA / DMA and its
// sub-agents contact customers only between 09:00 and 19:00, unless the customer asked otherwise. The messaging send-guard, the stage-message
// and drip jobs and the click-to-call service all use this, so no channel can reach a customer outside the window. Pure: no Node-only code.

/** Contact allowed from this hour (inclusive), in the tenant's time zone. */
export const CONTACT_WINDOW_START_HOUR = 9;
/** Contact allowed until this hour (exclusive): 19 means up to 18:59. */
export const CONTACT_WINDOW_END_HOUR = 19;
export const CONTACT_HOURS_DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** The hour (0 to 23) of `now` in `timezone`, or null when the zone cannot be resolved. */
export function hourIn(now: Date, timezone: string): number | null {
  try {
    const hour = parseInt(
      new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(now),
      10,
    );
    return Number.isNaN(hour) ? null : hour;
  } catch {
    return null;
  }
}

/**
 * True when `now` is outside the regulatory contact window (09:00 to 19:00) in `timezone`. A zone that cannot be resolved counts as outside,
 * so a fault never lets a contact through.
 */
export function isOutsideContactHours(now: Date, timezone: string = CONTACT_HOURS_DEFAULT_TIMEZONE): boolean {
  const hour = hourIn(now, timezone);
  if (hour === null) return true;
  return hour < CONTACT_WINDOW_START_HOUR || hour >= CONTACT_WINDOW_END_HOUR;
}

/** The words a person is shown when a contact is refused, made of fixed text only. */
export const CONTACT_HOURS_TEXT = 'Customers can be contacted only between 9:00 AM and 7:00 PM.';
