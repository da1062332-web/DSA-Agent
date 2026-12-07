// P3-02 offline field forms, the pure part (owner: Dipanshu). Checks what the user typed and builds the exact request body the API
// takes (POST /v1/leads, POST /v1/activities), so a queued item is the same request it would have been online. The API re-checks it.
import { freeTextNoS3, type ACTIVITY_KINDS, type ACTIVITY_OUTCOME_CODES } from '@dsa/contracts';
import { isValidMobile, normalizeAmount, validateLead } from '../features/leads/validation';

/**
 * The offline lead: every field of the online form (/leads/new). Branch and connector are chosen from the lists kept on the phone the
 * last time field mode had a connection (field-reference.ts); a blank branch is the user's home branch, filled when the lead is sent.
 */
export interface FieldLeadForm {
  fullName: string;
  mobile: string;
  /** Optional. */
  email: string;
  pincode: string;
  /** A PREFERRED_LANGUAGES code, or '' when not asked. With the pincode it routes the lead to a telecaller who speaks it (P3-01). */
  preferredLanguage: string;
  productCategory: string;
  amount: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  /** '' = the user's home branch, filled at send time (runtime.ts prepareItem). */
  branchId: string;
  source: string;
  subSource: string;
  campaign: string;
  /** '' = no connector. */
  connectorId: string;
  consentPurpose: string;
  noticeVersion: string;
  consentChannel: string;
  evidenceRef: string;
  consent: boolean;
}

export type Errors<F> = Partial<Record<keyof F, string>>;

/** The notice the customer is shown in person: the same version the online lead form starts with. */
export const FIELD_NOTICE_VERSION = 'v1.0';

/** A new field lead: the online form's defaults, with the source marked as captured in the field. */
export const EMPTY_FIELD_LEAD: FieldLeadForm = {
  fullName: '',
  mobile: '',
  email: '',
  pincode: '',
  preferredLanguage: '',
  productCategory: 'PL',
  amount: '',
  priority: 'MEDIUM',
  branchId: '',
  source: 'WALK_IN',
  subSource: 'FIELD_APP',
  campaign: '',
  connectorId: '',
  consentPurpose: 'CONTACT',
  noticeVersion: FIELD_NOTICE_VERSION,
  consentChannel: 'IN_PERSON',
  evidenceRef: '',
  consent: false,
};

const NO_S3 = 'Leave out PAN, Aadhaar and account numbers.';

/** The online form's rules (validateLead), plus: no identity numbers in any free text, and the customer's consent confirmed. */
export function checkLead(f: FieldLeadForm): Errors<FieldLeadForm> {
  // A blank branch is allowed here: the home branch is filled when the lead is sent.
  const online = validateLead({
    fullName: f.fullName,
    mobile: f.mobile,
    email: f.email,
    pincode: f.pincode,
    amount: f.amount,
    branchId: f.branchId || 'home',
    subSource: f.subSource,
    campaign: f.campaign,
    noticeVersion: f.noticeVersion,
    evidenceRef: f.evidenceRef,
  });
  const e: Errors<FieldLeadForm> = { ...online };
  if (!e.fullName && freeTextNoS3(f.fullName))
    e.fullName = 'A name cannot contain a PAN, Aadhaar or account number.';
  if (!e.mobile && !isValidMobile(f.mobile))
    e.mobile = 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.';
  if (!e.subSource && freeTextNoS3(f.subSource)) e.subSource = NO_S3;
  if (!e.campaign && freeTextNoS3(f.campaign)) e.campaign = NO_S3;
  if (!e.evidenceRef && freeTextNoS3(f.evidenceRef)) e.evidenceRef = NO_S3;
  if (!f.consent) e.consent = 'The customer must give this consent before you save the lead.';
  return e;
}

/** POST /v1/leads, the same body the online form sends. Without a branch the sync fills the user's home branch. */
export function leadBody(f: FieldLeadForm): Record<string, unknown> {
  const amount = f.amount.trim() ? normalizeAmount(f.amount) : null;
  return {
    fullName: f.fullName.trim(),
    mobile: f.mobile.trim(),
    email: f.email.trim() || null,
    productCategory: f.productCategory,
    indicativeAmount: amount ? { amount, currency: 'INR' } : null,
    pincode: f.pincode.trim() || null,
    ...(f.branchId ? { branchId: f.branchId } : {}),
    source: f.source,
    subSource: f.subSource.trim() || null,
    campaign: f.campaign.trim() || null,
    connectorId: f.connectorId || null,
    priority: f.priority,
    preferredLanguage: f.preferredLanguage || null,
    consent: {
      purpose: f.consentPurpose,
      noticeVersion: f.noticeVersion.trim(),
      channel: f.consentChannel,
      evidenceRef: f.evidenceRef.trim() || null,
    },
  };
}

/** A saved lead's request body back in the form, to correct it before it is sent. The consent it was saved with stays ticked. */
export function leadFormFromBody(body: Record<string, unknown>): FieldLeadForm {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const consent = (body.consent ?? {}) as Record<string, unknown>;
  const amount = body.indicativeAmount as { amount?: unknown } | null | undefined;
  return {
    fullName: s(body.fullName),
    mobile: s(body.mobile),
    email: s(body.email),
    pincode: s(body.pincode),
    preferredLanguage: s(body.preferredLanguage),
    productCategory: s(body.productCategory) || EMPTY_FIELD_LEAD.productCategory,
    amount: s(amount?.amount),
    priority: (s(body.priority) || EMPTY_FIELD_LEAD.priority) as FieldLeadForm['priority'],
    branchId: s(body.branchId),
    source: s(body.source) || EMPTY_FIELD_LEAD.source,
    subSource: s(body.subSource),
    campaign: s(body.campaign),
    connectorId: s(body.connectorId),
    consentPurpose: s(consent.purpose) || EMPTY_FIELD_LEAD.consentPurpose,
    noticeVersion: s(consent.noticeVersion) || EMPTY_FIELD_LEAD.noticeVersion,
    consentChannel: s(consent.channel) || EMPTY_FIELD_LEAD.consentChannel,
    evidenceRef: s(consent.evidenceRef),
    consent: true,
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
