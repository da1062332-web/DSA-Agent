// Partner sign-up (task F-09, owner Bhushan): the rules the public sign-up form and the approval queue share, kept apart from the screens so
// they can be tested. The API checks everything again; these only tell the person what to fix before they send.
import type { PartnerSignup } from '@dsa/contracts';

/** A phone number as the person typed it → E.164, or null when it cannot be one. A bare 10-digit number is read as Indian. */
export function normaliseMobile(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, '');
  if (/^\+[1-9]\d{6,14}$/.test(digits)) return digits;
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  return null;
}

export interface SignupForm {
  connectorType: string;
  legalName: string;
  contactPerson: string;
  mobile: string;
  email: string;
  pan: string;
  gstin: string;
  addressLine: string;
  pincode: string;
  accountNumber: string;
  accountNumberAgain: string;
  ifsc: string;
  agreementAccepted: boolean;
}

export const EMPTY_SIGNUP: SignupForm = {
  connectorType: 'INDIVIDUAL',
  legalName: '',
  contactPerson: '',
  mobile: '',
  email: '',
  pan: '',
  gstin: '',
  addressLine: '',
  pincode: '',
  accountNumber: '',
  accountNumberAgain: '',
  ifsc: '',
  agreementAccepted: false,
};

export type SignupErrors = Partial<Record<keyof SignupForm, string>>;

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** What is wrong with the form, field by field. An empty object means it can be sent. */
export function signupErrors(f: SignupForm): SignupErrors {
  const e: SignupErrors = {};
  if (f.legalName.trim().length < 3) e.legalName = 'Enter the name as on your PAN or firm registration.';
  if (f.contactPerson.trim().length < 2) e.contactPerson = 'Enter the name of the person we should speak to.';
  if (!normaliseMobile(f.mobile)) e.mobile = 'Enter a mobile number with 10 digits.';
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'Enter a valid e-mail address.';
  if (!PAN.test(f.pan.trim().toUpperCase())) e.pan = 'A PAN looks like ABCDE1234F.';
  if (f.gstin.trim() && !GSTIN.test(f.gstin.trim().toUpperCase()))
    e.gstin = 'That GSTIN does not look right.';
  if (f.addressLine.trim().length < 5) e.addressLine = 'Enter your address.';
  if (!/^[1-9]\d{5}$/.test(f.pincode.trim())) e.pincode = 'A pincode has 6 digits.';
  if (!/^\d{9,18}$/.test(f.accountNumber.trim())) e.accountNumber = 'An account number has 9 to 18 digits.';
  else if (f.accountNumber.trim() !== f.accountNumberAgain.trim())
    e.accountNumberAgain = 'The two account numbers do not match.';
  if (!IFSC.test(f.ifsc.trim().toUpperCase())) e.ifsc = 'An IFSC looks like HDFC0001234.';
  if (!f.agreementAccepted) e.agreementAccepted = 'Accept the code of conduct to continue.';
  return e;
}

/** The body the API takes. Only call it when signupErrors is empty. */
export function signupBody(token: string, version: string, f: SignupForm) {
  return {
    token,
    connectorType: f.connectorType,
    legalName: f.legalName.trim(),
    contactPerson: f.contactPerson.trim(),
    mobileE164: normaliseMobile(f.mobile)!,
    email: f.email.trim().toLowerCase(),
    pan: f.pan.trim().toUpperCase(),
    gstin: f.gstin.trim() ? f.gstin.trim().toUpperCase() : null,
    addressLine: f.addressLine.trim(),
    pincode: f.pincode.trim(),
    accountNumber: f.accountNumber.trim(),
    ifsc: f.ifsc.trim().toUpperCase(),
    agreementAccepted: true as const,
    agreementVersion: version,
  };
}

/** The partner code of conduct as short points. The agreement version the API checks is PARTNER_AGREEMENT_VERSION. */
export const CODE_OF_CONDUCT: string[] = [
  'I refer customers only with their knowledge and consent, and never share a customer’s details without it.',
  'I do not promise a loan, a rate or an approval; only the banking partner decides.',
  'I do not collect money from a customer in the name of the DSA or any banking partner.',
  'I give true details about myself, and I will tell the DSA if they change.',
  'The DSA may pause or end this arrangement, and commission is paid only as the agreed rate card says.',
];

/** The link a person opens, from the path the API returns. */
export function absoluteInviteUrl(path: string, origin: string): string {
  return `${origin.replace(/\/$/, '')}${path}`;
}

/** The message a sender can paste into WhatsApp or e-mail. */
export function inviteMessage(url: string, expiresAt: string): string {
  const day = new Date(expiresAt).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `You are invited to join as a partner. Fill in your details here: ${url} (the link works once and expires on ${day}).`;
}

export const SIGNUP_STATUS_LABEL: Record<PartnerSignup['status'], string> = {
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

/** Why the Approve and Reject buttons are unavailable, or null when they can be used. */
export function decisionBlock(s: PartnerSignup, canApprove: boolean): string | null {
  if (s.status !== 'PENDING') return `This sign-up was already ${s.status.toLowerCase()}.`;
  if (!canApprove) return 'Only the DSA owner can approve or reject a sign-up.';
  return null;
}
