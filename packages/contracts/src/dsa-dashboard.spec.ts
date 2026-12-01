// P2-05 DSA dashboards (owner: Dipanshu): the default bank calendar and the working-day count the turnaround card uses.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BANK_CALENDAR,
  DEFAULT_BANK_WEEKLY_HOURS,
  DsaDashboardQuerySchema,
  calendarFromHours,
  defaultBankHolidays,
  workingDaysBetween,
} from './dsa-dashboard';

describe('P2-05 default bank calendar and working days', () => {
  it('TEST-DSA-001 the default holidays are the 2nd and 4th Saturdays, the fixed national holidays and Good Friday', () => {
    const h2026 = defaultBankHolidays(2026);
    expect(h2026).toContain('2026-01-10'); // 2nd Saturday
    expect(h2026).toContain('2026-01-24'); // 4th Saturday
    expect(h2026).not.toContain('2026-01-17'); // 3rd Saturday works
    expect(h2026).not.toContain('2026-01-31'); // 5th Saturday works
    for (const d of ['2026-01-26', '2026-08-15', '2026-10-02', '2026-12-25', '2026-04-03'])
      expect(h2026).toContain(d);
    expect(defaultBankHolidays(2027)).toContain('2027-03-26'); // Good Friday 2027
    expect(h2026).toEqual([...h2026].sort());
    // Two years fit the calendar's 100-holiday limit, so provision-tenant can seed this year and the next.
    expect(h2026.length + defaultBankHolidays(2027).length).toBeLessThanOrEqual(100);
  });

  it('TEST-DSA-002 working days skip Sundays, off Saturdays and holidays; the same day is 0 and an earlier end is 0', () => {
    const cal = DEFAULT_BANK_CALENDAR;
    expect(workingDaysBetween('2026-01-09', '2026-01-12', cal)).toBe(1); // Sat 10 off (2nd), Sun off, Mon counts
    expect(workingDaysBetween('2026-01-16', '2026-01-19', cal)).toBe(2); // Sat 17 works (3rd), Sun off, Mon
    expect(workingDaysBetween('2026-01-23', '2026-01-27', cal)).toBe(1); // Sat 24 off, Sun, Mon 26 Republic Day, Tue counts
    expect(workingDaysBetween('2026-01-12', '2026-01-12', cal)).toBe(0);
    expect(workingDaysBetween('2026-01-12', '2026-01-05', cal)).toBe(0);
  });

  it("TEST-DSA-003 a tenant's calendar uses its own weekly hours and holiday list", () => {
    const monFri = calendarFromHours({ ...DEFAULT_BANK_WEEKLY_HOURS, SAT: [] }, ['2026-11-09']);
    expect(monFri.isWorkingDay('2026-11-07')).toBe(false); // Saturday closed
    expect(monFri.isWorkingDay('2026-11-09')).toBe(false); // listed holiday
    expect(monFri.isWorkingDay('2026-11-10')).toBe(true);
    expect(workingDaysBetween('2026-11-06', '2026-11-11', monFri)).toBe(2); // Tue 10, Wed 11
  });

  it('TEST-DSA-004 the query takes a month, a branch and a user only; a tenant id or a bad month is refused', () => {
    expect(DsaDashboardQuerySchema.parse({ period: '2026-11', branchId: 'br_1' })).toEqual({
      period: '2026-11',
      branchId: 'br_1',
    });
    expect(DsaDashboardQuerySchema.safeParse({ tenantId: 'ten_x' }).success).toBe(false);
    expect(DsaDashboardQuerySchema.safeParse({ period: '2026-13' }).success).toBe(false);
    expect(DsaDashboardQuerySchema.safeParse({ period: '2026-Q4' }).success).toBe(false);
  });
});
