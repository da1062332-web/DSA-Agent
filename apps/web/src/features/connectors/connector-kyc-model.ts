// Connector KYC on the Verification tab (owner decision 2026-12-07, option A; migration 0169): the connector's consent, the KYC checks
// recorded against it, and what the activation needs. Pure helpers, so the rules the screen shows are tested without rendering it. The
// server checks the same rules again; nothing here can make a request succeed.
import { freeTextNoS3, type ConnectorKycConsent } from '@dsa/contracts';

export const CONSENT_CHANNEL_OPTIONS = [
  { value: 'DOCUMENT', label: 'Signed document (with the agreement)' },
  { value: 'IN_PERSON', label: 'In person' },
  { value: 'EMAIL', label: 'E-mail' },
  { value: 'WEB_FORM', label: 'Web form' },
  { value: 'OTP', label: 'OTP' },
  { value: 'PHONE', label: 'Phone' },
] as const;

/** The checks a connector's KYC is made of. */
export const KYC_CHECK_OPTIONS = [
  { value: 'PAN', label: 'PAN' },
  { value: 'IDENTITY_DOCUMENT', label: 'Identity document' },
  { value: 'ADDRESS', label: 'Address' },
  { value: 'GST', label: 'GST registration' },
] as const;

export const KYC_RESULT_OPTIONS = [
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'FLAGGED', label: 'Flagged for review' },
  { value: 'INCONCLUSIVE', label: 'Inconclusive' },
] as const;

export interface KycConsentForm {
  noticeVersion: string;
  channel: string;
  evidenceRef: string;
  /** yyyy-mm-dd from a date field, or empty. */
  expiresOn: string;
}

export interface KycCheckForm {
  checkType: string;
  result: string;
  statusDescription: string;
  maskedIdentifier: string;
  evidenceRef: string;
  /** yyyy-mm-dd, or empty. */
  validUntil: string;
  notes: string;
}

export const emptyConsentForm = (): KycConsentForm => ({
  noticeVersion: 'CON-KYC-V1',
  channel: 'DOCUMENT',
  evidenceRef: '',
  expiresOn: '',
});

export const emptyCheckForm = (): KycCheckForm => ({
  checkType: 'PAN',
  result: 'VERIFIED',
  statusDescription: '',
  maskedIdentifier: '',
  evidenceRef: '',
  validUntil: '',
  notes: '',
});

const NOTICE_VERSION = /^[A-Z0-9._-]{2,40}$/;
/** A masked identifier starts with at least four mask characters (X or *) and shows at most six characters after them: XXXXXX1234. */
const MASKED_IDENTIFIER = /^[Xx*]{4,}[A-Za-z0-9]{0,6}$/;
const S3_MESSAGE = 'Must not contain a PAN, Aadhaar, account number or date of birth.';

/** End of the chosen day in India, as an ISO instant; the day itself counts. */
const endOfDayIst = (day: string): string => new Date(`${day}T23:59:59+05:30`).toISOString();

export function consentFormErrors(
  form: KycConsentForm,
  now: Date,
): Partial<Record<keyof KycConsentForm, string>> {
  const errors: Partial<Record<keyof KycConsentForm, string>> = {};
  if (!NOTICE_VERSION.test(form.noticeVersion.trim().toUpperCase())) {
    errors.noticeVersion =
      'Use 2 to 40 letters, digits, dots, dashes or underscores, for example CON-KYC-V1.';
  }
  const evidence = form.evidenceRef.trim();
  if (evidence.length < 3 || evidence.length > 512) {
    errors.evidenceRef = 'Say where the signed consent is kept (3 to 512 characters).';
  } else if (freeTextNoS3(evidence)) {
    errors.evidenceRef = S3_MESSAGE;
  }
  if (form.expiresOn && new Date(endOfDayIst(form.expiresOn)).getTime() <= now.getTime()) {
    errors.expiresOn = 'The expiry must be a future date.';
  }
  return errors;
}

export function consentBody(form: KycConsentForm) {
  return {
    noticeVersion: form.noticeVersion.trim().toUpperCase(),
    channel: form.channel,
    evidenceRef: form.evidenceRef.trim(),
    ...(form.expiresOn ? { expiresAt: endOfDayIst(form.expiresOn) } : {}),
  };
}

export function checkFormErrors(form: KycCheckForm, now: Date): Partial<Record<keyof KycCheckForm, string>> {
  const errors: Partial<Record<keyof KycCheckForm, string>> = {};
  const description = form.statusDescription.trim();
  if (description.length < 3 || description.length > 255) {
    errors.statusDescription = 'Describe what was checked and seen (3 to 255 characters).';
  } else if (freeTextNoS3(description)) {
    errors.statusDescription = S3_MESSAGE;
  }
  if (form.maskedIdentifier.trim() && !MASKED_IDENTIFIER.test(form.maskedIdentifier.trim())) {
    errors.maskedIdentifier = 'Only the masked form, for example XXXXXX1234. Never the full number.';
  }
  const evidence = form.evidenceRef.trim();
  if (evidence.length < 3 || evidence.length > 512) {
    errors.evidenceRef = 'Say where the evidence is kept (3 to 512 characters).';
  } else if (freeTextNoS3(evidence)) {
    errors.evidenceRef = S3_MESSAGE;
  }
  if (form.validUntil && new Date(endOfDayIst(form.validUntil)).getTime() <= now.getTime()) {
    errors.validUntil = 'The validity must end on a future date.';
  }
  if (form.notes.length > 2000) errors.notes = 'At most 2000 characters.';
  else if (form.notes.trim() && freeTextNoS3(form.notes)) errors.notes = S3_MESSAGE;
  return errors;
}

export function checkBody(connectorId: string, consentId: string, form: KycCheckForm) {
  const masked = form.maskedIdentifier.trim().toUpperCase();
  return {
    subjectType: 'CONNECTOR',
    subjectId: connectorId,
    checkType: form.checkType,
    method: 'MANUAL',
    purpose: 'KYC',
    consentRecordId: consentId,
    result: form.result,
    minimalResult: {
      statusDescription: form.statusDescription.trim(),
      ...(masked ? { maskedIdentifier: masked } : {}),
    },
    evidenceRef: form.evidenceRef.trim(),
    ...(form.validUntil ? { validityExpiresAt: endOfDayIst(form.validUntil) } : {}),
    ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
  };
}

/** A recorded check of the connector, as GET /v1/verifications lists it. */
export interface KycCheckRow {
  id: string;
  checkType: string;
  result: string;
  performedBy: string;
  performedAt: string;
  validityExpiresAt: string | null;
  minimalResult?: { statusDescription?: string; maskedIdentifier?: string };
}

export type KycStep = 'CONSENT' | 'CHECK' | 'ACTIVATE' | 'DONE';

/**
 * Where the connector's KYC stands: the consent comes first, then a VERIFIED check that has not expired, then activation by a user other
 * than the one who recorded the check. An active connector is done.
 */
export function kycStep(
  status: string,
  consent: ConnectorKycConsent | null,
  checks: readonly KycCheckRow[],
  now: Date,
): KycStep {
  if (status === 'ACTIVE') return 'DONE';
  if (!consent) return 'CONSENT';
  const passed = checks.some(
    (c) =>
      c.result === 'VERIFIED' &&
      (c.validityExpiresAt === null || new Date(c.validityExpiresAt).getTime() > now.getTime()),
  );
  return passed ? 'ACTIVATE' : 'CHECK';
}

export const KYC_STEP_TEXT: Record<KycStep, string> = {
  CONSENT:
    "Step 1 of 3: record the connector's KYC consent, given with the onboarding agreement. No check can be recorded without it.",
  CHECK:
    'Step 2 of 3: record the KYC check (PAN, identity or address) against the consent, with the result you saw.',
  ACTIVATE:
    'Step 3 of 3: activate the connector on a VERIFIED check. A different user from the one who recorded the check must do it.',
  DONE: 'The connector is active.',
};
