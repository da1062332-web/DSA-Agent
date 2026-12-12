// Rules for the customer search box (owner: Bhushan, 2026-11-28). They mirror POST /v1/customers/search, so the box never sends a
// term the API refuses: at least 2 characters of a name. Numbers (mobile, PAN, Aadhaar or account numbers) are never sent.

import { hasRestrictedNumber } from './rules';

const compact = (raw: string) => raw.trim().replace(/[\s\-()]/g, '');

/** True for an Indian mobile number in any of the usual forms. */
export const isMobileTerm = (raw: string): boolean => /^(\+?91|0)?[6-9][0-9]{9}$/.test(compact(raw));

/** Why the term cannot be searched, or null when it can or nothing is typed. */
export function searchProblem(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (/^\+?\d+$/.test(compact(t)) || /\d{5,}/.test(compact(t)) || hasRestrictedNumber(t)) {
    return 'Search by customer name. Do not enter mobile, PAN, Aadhaar or account numbers.';
  }
  if (t.length < 2) return 'Type at least 2 letters of the name.';
  return null;
}

/** What the box says while waiting for more input, or null. */
export function searchHint(raw: string): string | null {
  const t = raw.trim();
  if (!t) return 'Type at least 2 letters of the customer name.';
  return null;
}

/** The term to send, or null when nothing should be searched. */
export function searchTerm(raw: string): string | null {
  const t = raw.trim();
  if (!t || searchProblem(t)) return null;
  return t;
}
