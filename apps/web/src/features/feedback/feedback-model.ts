// Feature: feedback — owner: Prathamesh (task F-07; built by Bhushan). The pure parts of the feedback screens: what the customer may send,
// the words for a score, and how a report row reads.
import { freeTextNoS3, type FEEDBACK_GROUP_BY, type FeedbackReportRow } from '@dsa/contracts';

export const SCORES = Array.from({ length: 11 }, (_, i) => i);

/** The words under the score row, as the customer sees them. */
export const SCORE_ENDS = { low: 'Not at all likely', high: 'Extremely likely' } as const;

export const GROUP_LABEL: Record<(typeof FEEDBACK_GROUP_BY)[number], string> = {
  BRANCH: 'Branch',
  RM: 'Relationship manager',
  LENDER: 'Banking partner',
  MONTH: 'Month',
};

/** Why the customer's answer cannot be sent yet, or null. The comment check is the shared S3 one, as the API's. */
export function answerProblem(score: number | null, comment: string): string | null {
  if (score === null) return 'Choose a score from 0 to 10.';
  const text = comment.trim();
  if (text.length > 500) return 'Keep the comment to 500 characters.';
  if (text && freeTextNoS3(text)) {
    return 'Please leave out PAN, Aadhaar, account numbers and dates of birth.';
  }
  return null;
}

/** The body the page sends: a comment only when there is one. */
export function answerBody(
  score: number,
  comment: string,
  honeypot: string,
): { score: number; comment?: string; website?: string } {
  const text = comment.trim();
  return { score, ...(text ? { comment: text } : {}), ...(honeypot ? { website: honeypot } : {}) };
}

/** NPS in the words the report uses. */
export function npsText(nps: number | null): string {
  if (nps === null) return '—';
  return nps > 0 ? `+${nps}` : String(nps);
}

/** How many of those sent answered, as a whole percentage, or a dash. */
export function responseRate(row: Pick<FeedbackReportRow, 'sent' | 'responses'>): string {
  if (!row.sent) return '—';
  return `${Math.round((Math.min(row.responses, row.sent) / row.sent) * 100)}%`;
}

/** A month key (YYYY-MM) as "Dec 2026"; other keys pass through. */
export function groupLabel(
  groupBy: (typeof FEEDBACK_GROUP_BY)[number],
  row: Pick<FeedbackReportRow, 'key' | 'label'>,
): string {
  if (groupBy !== 'MONTH') return row.label;
  const m = /^(\d{4})-(\d{2})$/.exec(row.key);
  if (!m) return row.label;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The address feedback links open: this web app's own origin, never typed. */
export function linkOrigin(location: Pick<Location, 'origin'>): string {
  return location.origin;
}
