// packages/contracts/src/date-only.spec.ts — owner: Devyani (P4-10).
// TZ is forced in these tests on purpose. The bug they guard against is invisible in UTC, which is where CI runs,
// so a test that trusts the ambient zone would have passed all along while the screens showed the wrong day.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dateOnlyToDate, dateToDateOnly, isOverdue, todayDateOnly } from './date-only';

const AHEAD_OF_UTC = 'Asia/Kolkata'; // +05:30
const BEHIND_UTC = 'America/Chicago'; // -06:00

describe('date-only', () => {
  let previousTz: string | undefined;

  beforeEach(() => {
    previousTz = process.env.TZ;
  });
  afterEach(() => {
    process.env.TZ = previousTz;
  });

  it('TEST-CTR-DATE-01 reading a date column keeps its day in a zone ahead of UTC', () => {
    process.env.TZ = AHEAD_OF_UTC;
    // what a driver hands back for a `date` of 2026-11-30
    expect(dateToDateOnly(new Date(2026, 10, 30))).toBe('2026-11-30');
  });

  it('TEST-CTR-DATE-02 writing a date column keeps its day in a zone behind UTC', () => {
    process.env.TZ = BEHIND_UTC;
    const stored = dateOnlyToDate('2026-11-30');
    expect(stored.getFullYear()).toBe(2026);
    expect(stored.getMonth()).toBe(10);
    expect(stored.getDate()).toBe(30);
  });

  it('TEST-CTR-DATE-03 a day survives the round trip in both directions', () => {
    for (const zone of [AHEAD_OF_UTC, BEHIND_UTC, 'UTC']) {
      process.env.TZ = zone;
      for (const day of ['2026-01-01', '2026-11-30', '2026-12-31', '2028-02-29']) {
        expect(`${zone} ${dateToDateOnly(dateOnlyToDate(day))}`).toBe(`${zone} ${day}`);
      }
    }
  });

  it('TEST-CTR-DATE-04 todayDateOnly reports the local day, not the UTC one', () => {
    process.env.TZ = AHEAD_OF_UTC;
    // 20:00 UTC on the 29th is already the 30th in India
    expect(todayDateOnly(new Date('2026-11-29T20:00:00.000Z'))).not.toBe('2026-11-29');
  });

  it('TEST-CTR-DATE-05 overdue compares calendar days, so the due day itself is not late', () => {
    expect(isOverdue('2026-12-10', '2026-12-10')).toBe(false);
    expect(isOverdue('2026-12-10', '2026-12-11')).toBe(true);
    expect(isOverdue('2026-12-10', '2026-12-09')).toBe(false);
  });
});
