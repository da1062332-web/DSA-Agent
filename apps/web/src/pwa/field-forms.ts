// P3-02 offline field forms, the pure part (owner: Dipanshu). Checks what the user typed and builds the exact request body the API
// takes (POST /v1/leads, POST /v1/activities), so a queued item is the same request it would have been online. The API re-checks it.
import { freeTextNoS3, type ACTIVITY_KINDS, type ACTIVITY_OUTCOME_CODES } from '@dsa/contracts';
import { isValidMobile, normalizeAmount } from '../features/leads/validation';

export interface FieldLeadForm {
  fullName: string;
  mobile: string;
  productCategory: string;
  amount: string;
  pincode: string;
  /** Optional. */
  email: string;
  /** A PREFERRED_LANGUAGES code, or '' when not asked. With the pincode it routes the lead to a telecaller who speaks it (P3-01). */
  preferredLanguage: string;
  consent: boolean;
  /** Set only when the lead was carried over from /leads/new with a branch chosen there; otherwise the sync uses the home branch. */
  branchId?: string;
}

export type Errors<F> = Partial<Record<keyof F, string>>;

// The same check as the online lead form (features/leads/validation.ts); the API has the last word.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The notice the customer is shown in person: the same version the online lead form sends. */
export const FIELD_NOTICE_VERSION = 'v1.0';

export function checkLead(f: FieldLeadForm): Errors<FieldLeadForm> {
  const e: Errors<FieldLeadForm> = {};
  if (f.fullName.trim().length < 2) e.fullName = 'Enter the customer name.';
  else if (freeTextNoS3(f.fullName)) e.fullName = 'A name cannot contain a PAN, Aadhaar or account number.';
  if (!isValidMobile(f.mobile)) e.mobile = 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.';
  if (f.email.trim() && !EMAIL.test(f.email.trim()))
    e.email = 'Enter a valid email address, or leave it blank.';
  if (f.amount.trim() && !normalizeAmount(f.amount)) e.amount = 'Enter the amount in rupees, e.g. 300000.';
  if (f.pincode.trim() && !/^[1-9][0-9]{5}$/.test(f.pincode.trim())) e.pincode = 'Enter a 6-digit pincode.';
  if (!f.consent) e.consent = 'The customer must agree to be contacted before you save the lead.';
  return e;
}

/** POST /v1/leads. Without a carried-over branch the sync fills the user's home branch (runtime.ts prepareItem). */
export function leadBody(f: FieldLeadForm): Record<string, unknown> {
  const amount = f.amount.trim() ? normalizeAmount(f.amount) : null;
  return {
    fullName: f.fullName.trim(),
    mobile: f.mobile.trim(),
    productCategory: f.productCategory,
    indicativeAmount: amount ? { amount, currency: 'INR' } : null,
    pincode: f.pincode.trim() || null,
    email: f.email.trim() || null,
    preferredLanguage: f.preferredLanguage || null,
    ...(f.branchId ? { branchId: f.branchId } : {}),
    source: 'WALK_IN',
    subSource: 'FIELD_APP',
    priority: 'MEDIUM',
    consent: { purpose: 'CONTACT', noticeVersion: FIELD_NOTICE_VERSION, channel: 'IN_PERSON' },
  };
}

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export type OutcomeCode = (typeof ACTIVITY_OUTCOME_CODES)[number];

export interface FieldActivityForm {
  /** 'queued:<queue item id>' for a lead saved offline, or a record id typed by the user (lead_…, cust_…, app_…). */
  subject: string;
  kind: ActivityKind;
  outcome: OutcomeCode | '';
  /** datetime-local value in the device's time zone. */
  occurredAt: string;
  minutes: string;
  note: string;
}

const SUBJECT_PREFIX: Record<string, 'LEAD' | 'CUSTOMER' | 'LOAN_APPLICATION'> = {
  lead: 'LEAD',
  cust: 'CUSTOMER',
  app: 'LOAN_APPLICATION',
};

/** LEAD, CUSTOMER or LOAN_APPLICATION from a typed id's prefix; null when it is none of them. */
export function subjectTypeOf(id: string): 'LEAD' | 'CUSTOMER' | 'LOAN_APPLICATION' | null {
  const m = /^([a-z]+)_[0-9A-Za-z]{6,}$/.exec(id.trim());
  return m ? (SUBJECT_PREFIX[m[1]!] ?? null) : null;
}

export function checkActivity(f: FieldActivityForm, now: Date = new Date()): Errors<FieldActivityForm> {
  const e: Errors<FieldActivityForm> = {};
  if (!f.subject.startsWith('queued:') && !subjectTypeOf(f.subject))
    e.subject = 'Choose a lead saved on this phone, or enter a lead, customer or application ID.';
  if (f.kind === 'CALL' && !f.outcome) e.outcome = 'Choose how the call went.';
  const at = new Date(f.occurredAt);
  if (Number.isNaN(at.getTime())) e.occurredAt = 'Enter when it happened.';
  else if (at.getTime() > now.getTime() + 5 * 60_000) e.occurredAt = 'It cannot be in the future.';
  if (f.minutes.trim() && !/^\d{1,4}$/.test(f.minutes.trim())) e.minutes = 'Enter whole minutes.';
  if (f.note.length > 4000) e.note = 'Keep the note under 4,000 characters.';
  else if (freeTextNoS3(f.note))
    e.note = 'Remove the PAN, Aadhaar, account number or date of birth from the note.';
  return e;
}

/** POST /v1/activities. For a lead saved offline the subject is filled when that lead is created (sync.ts). */
export function activityBody(f: FieldActivityForm): {
  body: Record<string, unknown>;
  dependsOn: string | null;
} {
  const queued = f.subject.startsWith('queued:') ? f.subject.slice('queued:'.length) : null;
  const body: Record<string, unknown> = {
    kind: f.kind,
    occurredAt: new Date(f.occurredAt).toISOString(),
    outcomeCode: f.kind === 'CALL' ? f.outcome || null : null,
    durationSeconds: f.minutes.trim() ? Number(f.minutes.trim()) * 60 : null,
    note: f.note.trim() || null,
  };
  if (!queued) {
    body.subjectType = subjectTypeOf(f.subject);
    body.subjectId = f.subject.trim();
  }
  return { body, dependsOn: queued };
}

/** "2026-11-30T15:04" for a datetime-local input, in the device's time zone. */
export function localDateTime(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
