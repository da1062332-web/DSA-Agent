// P3-02 a half-typed lead survives the switch to field mode (owner: Dipanshu). /leads/new holds what is typed here; when the signal
// goes and the shell switches to /field, field mode starts from it, and "Back to CRM" fills /leads/new with it again (unless the lead
// was saved in field mode meanwhile).
// Memory only, on purpose: names and mobiles are never written to browser storage by this; a reload or another user's sign-in drops
// it (each draft belongs to the user who typed it).
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useOptionalAuth } from '../auth/AuthProvider';
import { EMPTY_FIELD_LEAD, type FieldLeadForm } from './field-forms';

/** The page whose typing is carried over. */
export const LEAD_FORM_PATH = '/leads/new';

/** The fields both lead forms have: every field of /leads/new. The consent tick is not one: it is always confirmed again. */
export type LeadDraft = Omit<FieldLeadForm, 'consent'>;

/** Navigation state "Back to CRM" sends, so /leads/new knows to take the draft back. */
export type BackFromField = { fromField?: boolean };

let held: { owner: string; draft: LeadDraft } | null = null;

const isBlank = (d: LeadDraft) =>
  ![d.fullName, d.mobile, d.email, d.pincode, d.amount, d.preferredLanguage].some((v) => v.trim());

/** Keep `draft` as this user's lead being typed; a blank draft, or no user, keeps nothing. */
export function holdLeadDraft(owner: string | undefined, draft: LeadDraft): void {
  held = owner && !isBlank(draft) ? { owner, draft: { ...draft } } : null;
}

/** This user's lead being typed, if any. */
export function peekLeadDraft(owner: string | undefined): LeadDraft | null {
  return owner && held?.owner === owner ? { ...held.draft } : null;
}

export function clearLeadDraft(): void {
  held = null;
}

/** The path part of a `from` (no query or hash). */
const pathOf = (from: string | undefined) => (from ?? '').split(/[?#]/)[0];

/**
 * The field lead form to start from: the draft carried over when the shell switched here from /leads/new, else null. Consent is never
 * carried: the field user confirms it with the customer in person.
 */
export function fieldLeadFromDraft(
  owner: string | undefined,
  from: string | undefined,
): FieldLeadForm | null {
  if (pathOf(from) !== LEAD_FORM_PATH) return null;
  const d = peekLeadDraft(owner);
  if (!d) return null;
  return { ...EMPTY_FIELD_LEAD, ...d, productCategory: d.productCategory || 'PL', consent: false };
}

/** The field lead form as a draft, so edits made in field mode go back to /leads/new too. */
export function draftFromFieldLead(f: FieldLeadForm): LeadDraft {
  const { consent: _consent, ...draft } = f;
  return draft;
}

/**
 * For /leads/new. `initial` is the draft to fill the form with when the user came back from field mode, else null (and any old draft is
 * dropped, so a new lead starts empty). Call `hold` with the form on every change and `clear` once the lead is created.
 */
export function useLeadDraftHandoff() {
  const owner = useOptionalAuth()?.session?.user.id;
  const back = (useLocation().state as BackFromField | null)?.fromField === true;
  const [initial] = useState<LeadDraft | null>(() => {
    if (back) return peekLeadDraft(owner);
    clearLeadDraft();
    return null;
  });
  return {
    initial,
    hold: (draft: LeadDraft) => holdLeadDraft(owner, draft),
    clear: clearLeadDraft,
  };
}
