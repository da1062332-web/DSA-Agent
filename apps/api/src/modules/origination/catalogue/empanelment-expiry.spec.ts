// F-03 lender agreement expiry: the date arithmetic the nightly job and the lender-case check rest on. No database.
import { describe, expect, it } from 'vitest';
import {
  coversDate,
  daysUntil,
  indiaDate,
  nextNightlyRun,
  reminderThreshold,
  reminderTitle,
} from './empanelment-expiry';

describe('F-03 lender agreement expiry dates', () => {
  it('TEST-EMPEXP-001 India business date: 19:00 UTC is already the next day in India', () => {
    expect(indiaDate(new Date('2027-01-31T18:29:59Z'))).toBe('2027-01-31');
    expect(indiaDate(new Date('2027-01-31T18:30:00Z'))).toBe('2027-02-01');
  });

  it('TEST-EMPEXP-002 days until the end date count the last valid day as 0 and a passed date as negative', () => {
    expect(daysUntil('2027-01-31', '2026-12-02')).toBe(60);
    expect(daysUntil('2027-01-31', '2027-01-01')).toBe(30);
    expect(daysUntil('2027-01-31', '2027-01-24')).toBe(7);
    expect(daysUntil('2027-01-31', '2027-01-31')).toBe(0);
    expect(daysUntil('2027-01-31', '2027-02-01')).toBe(-1);
  });

  it('TEST-EMPEXP-003 only the nearest threshold is due: 60, 30 or 7 days before, never three at once', () => {
    expect(reminderThreshold(61)).toBeNull();
    expect(reminderThreshold(60)).toBe(60);
    expect(reminderThreshold(45)).toBe(60);
    expect(reminderThreshold(30)).toBe(30);
    expect(reminderThreshold(8)).toBe(30);
    expect(reminderThreshold(7)).toBe(7);
    expect(reminderThreshold(0)).toBe(7);
    expect(reminderThreshold(-1)).toBeNull();
  });

  it('TEST-EMPEXP-004 the workflow example: HDFC ends 31 Jan, reminders fall on 2 Dec, 1 Jan and 24 Jan', () => {
    const due = (today: string) => reminderThreshold(daysUntil('2027-01-31', today));
    expect(due('2026-12-01')).toBeNull();
    expect(due('2026-12-02')).toBe(60);
    expect(due('2027-01-01')).toBe(30);
    expect(due('2027-01-24')).toBe(7);
  });

  it('TEST-EMPEXP-005 the end date is inclusive and an open end never ends', () => {
    expect(coversDate('2026-02-01', '2027-01-31', '2027-01-31')).toBe(true);
    expect(coversDate('2026-02-01', '2027-01-31', '2027-02-01')).toBe(false);
    expect(coversDate('2026-02-01', null, '2099-12-31')).toBe(true);
    expect(coversDate('2026-02-01', null, '2026-01-31')).toBe(false);
  });

  it('TEST-EMPEXP-006 the next run is 00:30 India time after now', () => {
    expect(nextNightlyRun(new Date('2027-01-31T10:00:00Z')).toISOString()).toBe('2027-01-31T19:00:00.000Z');
    expect(nextNightlyRun(new Date('2027-01-31T19:00:00Z')).toISOString()).toBe('2027-02-01T19:00:00.000Z');
    expect(nextNightlyRun(new Date('2027-01-31T18:00:00Z')).toISOString()).toBe('2027-01-31T19:00:00.000Z');
  });

  it('TEST-EMPEXP-007 the reminder title names the agreement and fits the task title limit', () => {
    const t = reminderTitle('L'.repeat(300), 'DSA-HDFC-01', '2027-01-31', 7);
    expect(t).toContain('DSA-HDFC-01');
    expect(t).toContain('2027-01-31');
    expect(t.length).toBeLessThanOrEqual(200);
  });
});
