// Rules for the "Edit details" dialog on the lead page (owner: Bhushan; API-LEAD-004). Only what the user changed is checked and
// sent. The mobile number is not part of the update schema. The saved e-mail only reaches the browser masked, so its box starts
// empty and an empty box keeps it. The API stays the authority and re-checks everything.
import { containsS2SensitiveData } from '@dsa/contracts';
import type { LeadResource, UpdateLeadPayload } from './types';
import { normalizeAmount } from './validation';

export interface LeadEditForm {
  fullName: string;
  email: string;
  pincode: string;
  amount: string;
  priority: LeadResource['priority'];
  /** '' means not asked. */
  preferredLanguage: string;
}

export type LeadEditErrors = Partial<Record<keyof LeadEditForm, string>>;

export function toEditForm(lead: LeadResource): LeadEditForm {
  return {
    fullName: lead.fullName,
    email: '',
    pincode: lead.pincode ?? '',
    amount: lead.indicativeAmount?.amount ?? '',
    priority: lead.priority,
    preferredLanguage: lead.preferredLanguage ?? '',
  };
}

function changedFields(form: LeadEditForm, lead: LeadResource): Set<keyof LeadEditForm> {
  const base = toEditForm(lead);
  const changed = (Object.keys(base) as (keyof LeadEditForm)[]).filter(
    (k) => form[k].trim() !== base[k].trim(),
  );
  // "300000" and "300000.00" are the same amount.
  const same = form.amount.trim() !== '' && normalizeAmount(form.amount) === normalizeAmount(base.amount);
  return new Set(changed.filter((k) => !(k === 'amount' && same && normalizeAmount(base.amount) !== null)));
}

/** The same rules as the create form, applied to the changed fields only, so an old value never blocks another correction. */
export function validateLeadEdit(form: LeadEditForm, lead: LeadResource): LeadEditErrors {
  const changed = changedFields(form, lead);
  const e: LeadEditErrors = {};
  const name = form.fullName.trim();
  if (changed.has('fullName')) {
    if (name.length < 2) e.fullName = 'Enter the full name (at least 2 characters).';
    else if (name.length > 200) e.fullName = 'Keep the name under 200 characters.';
    else if (containsS2SensitiveData(name)) e.fullName = 'Do not enter PAN, Aadhaar or account numbers here.';
  }
  if (changed.has('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()))
    e.email = 'Enter a valid email address, or leave it blank.';
  if (changed.has('pincode') && form.pincode.trim() && !/^[1-9][0-9]{5}$/.test(form.pincode.trim()))
    e.pincode = 'Enter a 6-digit pincode that does not start with 0.';
  if (changed.has('amount') && form.amount.trim() && normalizeAmount(form.amount) === null)
    e.amount = 'Enter an amount greater than zero, for example 300000 or 300000.00.';
  return e;
}

/** The PATCH body: only the changed fields. An emptied pincode, amount or language is cleared with null. Call after validating. */
export function leadEditChanges(form: LeadEditForm, lead: LeadResource): UpdateLeadPayload {
  const changed = changedFields(form, lead);
  const body: UpdateLeadPayload = {};
  if (changed.has('fullName')) body.fullName = form.fullName.trim();
  if (changed.has('email')) body.email = form.email.trim();
  if (changed.has('pincode')) body.pincode = form.pincode.trim() || null;
  if (changed.has('amount')) {
    const amount = form.amount.trim() ? normalizeAmount(form.amount) : null;
    body.indicativeAmount = amount ? { amount, currency: lead.indicativeAmount?.currency ?? 'INR' } : null;
  }
  if (changed.has('priority')) body.priority = form.priority;
  if (changed.has('preferredLanguage')) body.preferredLanguage = form.preferredLanguage || null;
  return body;
}

/** After a version conflict: the user's own changes are kept, every field they left alone takes the latest saved value. */
export function rebaseEditForm(form: LeadEditForm, before: LeadResource, latest: LeadResource): LeadEditForm {
  const changed = changedFields(form, before);
  const next = toEditForm(latest);
  const kept = Object.fromEntries([...changed].map((k) => [k, form[k]]));
  return { ...next, ...kept };
}

/** Puts an API detail field (for example "indicativeAmount.amount") on the dialog's field. */
export function editFieldFor(apiField: string | undefined): keyof LeadEditForm | undefined {
  if (!apiField) return undefined;
  if (apiField.startsWith('indicativeAmount')) return 'amount';
  const fields = ['fullName', 'email', 'pincode', 'priority', 'preferredLanguage'] as const;
  return fields.find((f) => f === apiField);
}
