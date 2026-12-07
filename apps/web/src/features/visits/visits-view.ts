// apps/web/src/features/visits/visits-view.ts — field visit planning (task F-06): the plain rules the screens show, kept out of the
// components so they can be tested without rendering. No clock reads here except through the argument.
import type { VisitPlanResource, VisitSummaryRow } from '@dsa/contracts';

export type VisitStatus = VisitPlanResource['status'];

export const VISIT_STATUS_LABEL: Record<VisitStatus, string> = {
  PLANNED: 'Planned',
  DONE: 'Visited',
  MISSED: 'Missed',
  CANCELLED: 'Cancelled',
};

/** A chip colour for a status: done is green, missed is red, the rest are quiet. */
export function statusColor(status: VisitStatus): 'success' | 'error' | 'default' | 'primary' {
  switch (status) {
    case 'DONE':
      return 'success';
    case 'MISSED':
      return 'error';
    case 'PLANNED':
      return 'primary';
    default:
      return 'default';
  }
}

/** The calendar date in India for an instant, as the API reckons "today" for a visit. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

/** The date `days` after a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** "Mon, 7 Dec 2026" for a YYYY-MM-DD date, without time-zone drift. */
export function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00.000Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** A visit can be marked visited or missed once its day has come, and only while it is still planned. */
export function canMark(plan: Pick<VisitPlanResource, 'status' | 'visitDate'>, today: string): boolean {
  return plan.status === 'PLANNED' && plan.visitDate <= today;
}

/** A planned visit can be cancelled up to and including its day. */
export function canCancel(plan: Pick<VisitPlanResource, 'status'>): boolean {
  return plan.status === 'PLANNED';
}

/** A map link for a visit that has a recorded location; none otherwise (nothing is guessed from an address). */
export function visitMapHref(plan: Pick<VisitPlanResource, 'latitude' | 'longitude'>): string | null {
  if (plan.latitude === null || plan.longitude === null) return null;
  return `https://www.openstreetmap.org/?mlat=${plan.latitude}&mlon=${plan.longitude}#map=17/${plan.latitude}/${plan.longitude}`;
}

/** The summary line for a day: visited out of the visits that count (everything but cancelled). */
export function progressLabel(row: Pick<VisitSummaryRow, 'planned' | 'done' | 'missed'>): string {
  const total = row.planned + row.done + row.missed;
  return `${row.done} of ${total}`;
}

/** Totals across people, for the manager's header. */
export function totals(rows: VisitSummaryRow[]): {
  planned: number;
  done: number;
  missed: number;
  cancelled: number;
} {
  return rows.reduce(
    (t, r) => ({
      planned: t.planned + r.planned,
      done: t.done + r.done,
      missed: t.missed + r.missed,
      cancelled: t.cancelled + r.cancelled,
    }),
    { planned: 0, done: 0, missed: 0, cancelled: 0 },
  );
}
