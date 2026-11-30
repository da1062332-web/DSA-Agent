// packages/contracts/src/date-only.ts — owner: Devyani (P4-10). A calendar day is not an instant.
//
// A Postgres `date` column holds a day with no zone attached. The driver hands one back as a JS Date at LOCAL
// midnight, so rendering it with toISOString() reports the day before in every zone ahead of UTC: a row saved for
// the 30th reads back as the 29th in IST, and a suite running in UTC never sees it. The mirror image bites going
// in — new Date('2026-11-30') is UTC midnight, which a server behind UTC writes as the 29th.
//
// These keep the day whole in both directions and round-trip exactly, in any zone. Use them for every `date`
// column rather than toISOString().slice(0, 10), which is the shape of the bug.
//
// Found in P2-01 (commission slab effective dates) and lifted here for P4-10, which dates every condition and
// document it tracks. One copy, so the fix cannot drift apart from its second user.
import { z } from 'zod';

/** A calendar day, as the API and the database both spell it. */
export const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const DateOnlySchema = z
  .string()
  .regex(DATE_ONLY_PATTERN, 'Use a calendar day in YYYY-MM-DD form.');
export type DateOnly = z.infer<typeof DateOnlySchema>;

/**
 * 'YYYY-MM-DD' to a Date at LOCAL midnight, which is how a driver represents a `date` column.
 *
 * Built from the parts rather than parsed from the string: new Date('2026-11-30') is UTC midnight, and a driver
 * west of UTC serialises that back to the 29th.
 */
export function dateOnlyToDate(value: string): Date {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year!, month! - 1, day!);
}

/**
 * A `date` column's Date to the calendar day it stands for.
 *
 * Reads the parts in the same zone the driver wrote them in, so the day survives. Never toISOString().
 */
export function dateToDateOnly(value: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** The calendar day an instant falls on, where this process is running. Defaults to now. */
export function todayDateOnly(at: Date = new Date()): string {
  return dateToDateOnly(at);
}

/** Whether a due day has passed, judged on calendar days rather than on the clock. */
export function isOverdue(dueDate: string, on: string = todayDateOnly()): boolean {
  return dueDate < on;
}
