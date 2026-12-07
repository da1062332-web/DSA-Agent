// packages/contracts/src/contact-hours.spec.ts — RBI 101N (from 1 January 2027): customers are contacted only between 09:00 and 19:00.
import { describe, expect, it } from 'vitest';
import { CONTACT_HOURS_TEXT, hourIn, isOutsideContactHours } from './contact-hours';

// 2026-12-07; Asia/Kolkata is UTC+5:30.
const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 7, h - 6, m + 30));

describe('RBI 101N contact window', () => {
  it('TEST-CONTACT-HOURS-001 contact is allowed from 09:00 up to 18:59 IST and refused from 19:00 to 08:59, each edge to the minute', () => {
    expect(isOutsideContactHours(ist(8, 59))).toBe(true);
    expect(isOutsideContactHours(ist(9, 0))).toBe(false);
    expect(isOutsideContactHours(ist(12, 0))).toBe(false);
    expect(isOutsideContactHours(ist(18, 59))).toBe(false);
    expect(isOutsideContactHours(ist(19, 0))).toBe(true);
    expect(isOutsideContactHours(ist(20, 30))).toBe(true);
    expect(isOutsideContactHours(ist(0, 15))).toBe(true);
  });

  it('TEST-CONTACT-HOURS-002 the window is in the given time zone, and a zone that cannot be read refuses contact', () => {
    // 12:00 IST is 10:30 in Dubai (open) and 01:30 in New York (closed).
    expect(isOutsideContactHours(ist(12, 0), 'Asia/Dubai')).toBe(false);
    expect(isOutsideContactHours(ist(12, 0), 'America/New_York')).toBe(true);
    expect(hourIn(ist(12, 0), 'Not/AZone')).toBeNull();
    expect(isOutsideContactHours(ist(12, 0), 'Not/AZone')).toBe(true);
  });

  it('TEST-CONTACT-HOURS-003 the message names the window and nothing about the person', () => {
    expect(CONTACT_HOURS_TEXT).toBe('Customers can be contacted only between 9:00 AM and 7:00 PM.');
  });
});
