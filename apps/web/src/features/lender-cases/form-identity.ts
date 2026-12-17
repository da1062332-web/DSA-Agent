// The identity details of the bank application form (owner: Bhushan; 2026-12-16). The application PDF that heads a banking partner
// package shows PAN, mobile, email and date of birth masked, because that is all the customer screens ever return. A bank's own form carries
// them in full, so the package download asks POST /v1/lender-cases/{id}/form-identity for them: the API checks lender_case.submit and
// customer.reveal_sensitive, a reason, a fresh step-up (the api client opens the authenticator dialog on its own) and each person's consent
// to share with this banking partner, and audits the read by field name. This file asks, and lays what comes back over the snapshot.
//
// Nothing here can fail the download: a refusal (no second factor on the project, no step-up given, no permission) leaves the form masked
// and says why. A person the API withheld (no consent, or outside the caller's customer scope) stays masked with a note under their details.
// The clear values live only in this page's memory while the PDF is built; they are never stored, logged or put in a query cache.
import { FormIdentityResponse, type FormIdentityResponseView } from '@dsa/contracts';
import { apiFetch } from '../../api/client';
import type { ApplicationSummarySnapshot } from '../applications/file/DownloadApplicationButton';

/** The reason sent when the user did not write one (the row menu's Download package, or the Submit dialog left as it opens). */
export const DEFAULT_IDENTITY_REASON = 'Submission to the banking partner';
export const IDENTITY_REASON_MIN = 5;
export const IDENTITY_REASON_MAX = 200;

export const identityReasonProblem = (reason: string): string | null => {
  const text = reason.trim();
  if (text.length < IDENTITY_REASON_MIN) return `Write at least ${IDENTITY_REASON_MIN} characters.`;
  if (text.length > IDENTITY_REASON_MAX) return `Keep it to ${IDENTITY_REASON_MAX} characters.`;
  return null;
};

/** What happened to the identity details of one download. */
export type IdentityOutcome =
  | { state: 'SKIPPED' }
  | { state: 'FULL' }
  | { state: 'PARTIAL'; withheld: number }
  | { state: 'MASKED'; why: string };

export async function fetchFormIdentity(
  lenderCaseId: string,
  reason: string,
): Promise<FormIdentityResponseView> {
  const body = await apiFetch<unknown>(`/v1/lender-cases/${encodeURIComponent(lenderCaseId)}/form-identity`, {
    method: 'POST',
    body: JSON.stringify({ reason: reason.trim() }),
  });
  return FormIdentityResponse.parse(body);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1988-03-14" as "14 Mar 1988", from the text itself: a date of birth must never shift with the time zone. */
export function dateOfBirthText(iso: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return '';
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : '';
}

const WITHHELD_NOTE = {
  NO_CONSENT:
    'Identity details are shown masked: this person has not agreed to share them with this banking partner.',
  NOT_PERMITTED: 'Identity details are shown masked: your role may not reveal them for this person.',
} as const;

/**
 * Lays the clear values over the people they belong to, by application party. A person the response does not name, or names as
 * withheld, keeps the masked values. The snapshot given is not changed.
 */
export function applyFormIdentity(
  snapshot: ApplicationSummarySnapshot,
  response: FormIdentityResponseView,
): { snapshot: ApplicationSummarySnapshot; outcome: IdentityOutcome } {
  const byParty = new Map(response.people.map((p) => [p.partyId, p]));
  let shown = 0;
  let kept = 0;
  const parties = snapshot.parties.map((party) => {
    const person = party.partyId ? byParty.get(party.partyId) : undefined;
    if (!person) {
      kept += 1;
      return party;
    }
    if (person.withheld) {
      kept += 1;
      return { ...party, identityNote: WITHHELD_NOTE[person.withheld] };
    }
    shown += 1;
    return {
      ...party,
      identityShown: true,
      pan: person.pan ?? 'Not recorded',
      dateOfBirth: dateOfBirthText(person.dateOfBirth),
      birthYear: person.dateOfBirth ? person.dateOfBirth.slice(0, 4) : party.birthYear,
      mobile: person.mobile ?? 'Not recorded',
      email: person.email ?? 'Not recorded',
    };
  });
  const outcome: IdentityOutcome =
    kept === 0
      ? { state: 'FULL' }
      : shown === 0
        ? {
            state: 'MASKED',
            why: 'nobody on the file has agreed to share their details with this banking partner, or your role may not reveal them',
          }
        : { state: 'PARTIAL', withheld: kept };
  return { snapshot: { ...snapshot, parties }, outcome };
}

/** The sentence a download adds to its message, so the user knows what the form they are about to send carries. */
export function identityMessage(outcome: IdentityOutcome): string {
  switch (outcome.state) {
    case 'SKIPPED':
      return '';
    case 'FULL':
      return ' PAN, date of birth, mobile and email are filled in on the form.';
    case 'PARTIAL':
      return ` PAN, date of birth, mobile and email are filled in, except for ${outcome.withheld} ${outcome.withheld === 1 ? 'person' : 'people'} left masked (no consent to share, or your role may not reveal them).`;
    case 'MASKED':
      return ` PAN, date of birth, mobile and email could not be filled in (${outcome.why}), so the form shows them masked.`;
  }
}
