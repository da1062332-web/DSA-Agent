// apps/web/src/features/sanctions/post-sanction-view.ts — owner: Devyani (P4-10).
// What the tab derives for display, kept out of the component so it can be tested without a DOM: this repo's web
// specs render with renderToString, which runs no effects and dispatches no clicks.
import type { OtcPddItem, PostSanctionTabData, SanctionCondition } from './post-sanction-api';

/**
 * How many rows are past their due day.
 *
 * Counted from the server's own `overdue` flag, never recomputed from the browser's clock: the API decides it on
 * calendar days in one place, and a laptop in another zone must not disagree with the task the sweep raised.
 */
export function overdueCount(data: Pick<PostSanctionTabData, 'conditions' | 'items'>): number {
  return data.conditions.filter((c) => c.overdue).length + data.items.filter((i) => i.overdue).length;
}

export function statusColour(
  status: string,
  overdue: boolean,
): 'error' | 'success' | 'warning' | 'default' {
  if (overdue) return 'error';
  if (status === 'MET' || status === 'RECEIVED') return 'success';
  if (status === 'WAIVED') return 'default';
  return 'warning';
}

/** The line under each row. Overdue is stated in words as well as colour, for anyone who cannot see the colour. */
export function dueLabel(row: Pick<SanctionCondition | OtcPddItem, 'dueDate' | 'overdue'>): string {
  if (!row.dueDate) return 'No due date';
  return row.overdue ? `Due ${row.dueDate} — overdue` : `Due ${row.dueDate}`;
}

/** Only an open row can still be closed; a met, waived or received row offers no action. */
export function isActionable(status: string): boolean {
  return status === 'OPEN' || status === 'PENDING';
}
