// apps/api/src/modules/crm/messaging/quiet-hours.ts — owner: Prathamesh (P4-08, messaging lane)
// When a customer may be messaged: not between 21:00 and 09:00 in the tenant's time zone (CMP-MSG.04.1). One definition, used by the send-guard
// to refuse a message and by the stage-message and drip jobs to book it for the next time it will be allowed, so the two never disagree.
export const DEFAULT_QUIET_START_HOUR = 21;
export const DEFAULT_QUIET_END_HOUR = 9;
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** True when `now` falls in the quiet window in `timezone`. A time zone that cannot be resolved fails closed (quiet). */
export function isQuietAt(
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
  startHour: number = DEFAULT_QUIET_START_HOUR,
  endHour: number = DEFAULT_QUIET_END_HOUR,
): boolean {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hourCycle: 'h23',
    });
    const hour = parseInt(formatter.format(now), 10);
    // Overnight quiet period: 21 to 24 and 0 to 9.
    if (startHour > endHour) return hour >= startHour || hour < endHour;
    return hour >= startHour && hour < endHour;
  } catch {
    return true;
  }
}

/**
 * The first moment at or after `now` that is not quiet, found in 5-minute steps (so it is on a five-minute mark, at most five minutes late).
 * When the window never opens (a zone that cannot be resolved) it answers 24 hours from now rather than loop.
 */
export function nextOpenTime(
  now: Date,
  timezone: string = DEFAULT_TIMEZONE,
  startHour: number = DEFAULT_QUIET_START_HOUR,
  endHour: number = DEFAULT_QUIET_END_HOUR,
): Date {
  if (!isQuietAt(now, timezone, startHour, endHour)) return now;
  const STEP_MS = 5 * 60_000;
  const aligned = Math.ceil(now.getTime() / STEP_MS) * STEP_MS;
  for (let i = 0; i <= (24 * 60) / 5; i++) {
    const candidate = new Date(aligned + i * STEP_MS);
    if (!isQuietAt(candidate, timezone, startHour, endHour)) return candidate;
  }
  return new Date(now.getTime() + 24 * 60 * 60_000);
}
