// What the application form says about each person and about the loan, written for a reader (owner: Bhushan; 2026-12-16). The
// application PDF that heads a banking partner package is laid out like a bank's own form: the people (with their identity, contact,
// addresses, work and income, bank account and consents), the loan asked for, any property, the existing loan a transfer takes over,
// the insurance, and the declaration to sign. Pure functions that turn what the API returns into those lines, so the PDF and its tests
// agree. Only what the API returns is used: PAN, mobile, email and account number arrive masked and stay masked, a date of birth
// arrives as the year only, and no Aadhaar is ever held, so none of them is ever shown in full here.
import type {
  BalanceTransfer,
  CustomerAddressView,
  CustomerBankAccountView,
  CustomerIdentityView,
  InsuranceLine,
} from '@dsa/contracts';
import type { ConsentResource } from '../../customers/types';
import { fileDate, formatInr, humanize } from '../loan-file';

const label = (
  map: Record<string, string>,
  code: string | null | undefined,
  empty = 'Not recorded',
): string => (code ? (map[code] ?? humanize(code)) : empty);

export const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  SALARIED: 'Salaried',
  SELF_EMPLOYED_PROFESSIONAL: 'Self-employed professional',
  SELF_EMPLOYED_BUSINESS: 'Self-employed business',
  RETIRED: 'Retired',
  HOMEMAKER: 'Homemaker',
  STUDENT: 'Student',
  OTHER: 'Other',
};

export const CONSTITUTION_LABELS: Record<string, string> = {
  INDIVIDUAL: 'Individual',
  PROPRIETORSHIP: 'Proprietorship',
  PARTNERSHIP: 'Partnership',
  LLP: 'LLP',
  PRIVATE_LIMITED: 'Private limited company',
  PUBLIC_LIMITED: 'Public limited company',
  TRUST: 'Trust',
  HUF: 'HUF',
};

const ADDRESS_TYPE_LABELS: Record<string, string> = {
  CURRENT: 'Current',
  PERMANENT: 'Permanent',
  OFFICE: 'Office',
};

const ADDRESS_OWNERSHIP_LABELS: Record<string, string> = {
  OWNED: 'Owned',
  RENTED: 'Rented',
  FAMILY_OWNED: 'Family owned',
  COMPANY_PROVIDED: 'Company provided',
  OTHER: 'Other',
};

const BANK_ACCOUNT_TYPE_LABELS: Record<string, string> = { SAVINGS: 'Savings', CURRENT: 'Current' };

const CONSENT_PURPOSE_LABELS: Record<string, string> = {
  CONTACT: 'Contact about the application',
  LOAN_PROCESSING: 'Process the loan application',
  SHARE_WITH_LENDER: 'Share details with a banking partner',
  VERIFICATION_CHECK: 'Verification checks',
  MARKETING: 'Marketing messages',
  BANK_STATEMENT_ANALYSIS: 'Bank statement analysis',
  BUREAU_PULL: 'Credit bureau report',
  CALL_RECORDING: 'Call recording',
  BANK_STATEMENT_AA: 'Bank statements through an Account Aggregator',
};

const CONSENT_CHANNEL_LABELS: Record<string, string> = {
  IN_PERSON: 'In person',
  PHONE: 'Phone',
  WEB_FORM: 'Web form',
  EMAIL: 'Email',
  OTP: 'One-time code',
  DOCUMENT: 'Signed document',
};

const CONSENT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Given',
  WITHDRAWN: 'Withdrawn',
  EXPIRED: 'Expired',
};

const VARIANT_LABELS: Record<string, string> = {
  FRESH: 'New loan',
  BALANCE_TRANSFER: 'Balance transfer',
  TOP_UP: 'Top-up',
};

const INSURANCE_LABELS: Record<string, string> = {
  CREDIT_LIFE: 'Credit life',
  HEALTH: 'Health',
  PROPERTY: 'Property',
};

const INCOME_SOURCE_LABELS: Record<string, string> = {
  APPLICANT_STATED: 'stated by the applicant',
  SALES_ESTIMATE: 'estimated by the sales team',
};

export interface AddressLine {
  type: string;
  address: string;
  ownership: string;
  years: string;
}

export interface BankDetails {
  holder: string;
  bank: string;
  accountNumber: string;
  ifsc: string;
  accountType: string;
}

export interface ConsentLine {
  consent: string;
  status: string;
  given: string;
  channel: string;
}

export const employmentLabel = (code: string | null | undefined): string =>
  label(EMPLOYMENT_TYPE_LABELS, code);
export const constitutionLabel = (code: string | null | undefined): string =>
  label(CONSTITUTION_LABELS, code);
export const variantLabel = (code: string | null | undefined): string => label(VARIANT_LABELS, code, '');

/** "Near the metro, Baner, Pune, Maharashtra 411045": the address on one line, the parts that exist. */
export function addressLine(a: CustomerAddressView): string {
  return [a.line1, a.line2, a.landmark ? `Near ${a.landmark}` : null, a.city, `${a.state} ${a.pincode}`]
    .filter((part): part is string => !!part && part.trim() !== '')
    .join(', ');
}

export function mapAddress(a: CustomerAddressView): AddressLine {
  return {
    type: label(ADDRESS_TYPE_LABELS, a.addressType),
    address: addressLine(a),
    ownership: label(ADDRESS_OWNERSHIP_LABELS, a.ownership, '-'),
    years:
      a.yearsAtAddress == null ? '-' : `${a.yearsAtAddress} ${a.yearsAtAddress === 1 ? 'year' : 'years'}`,
  };
}

/** Current address first, then permanent, then office. */
export function sortAddresses(addresses: CustomerAddressView[]): CustomerAddressView[] {
  const order = ['CURRENT', 'PERMANENT', 'OFFICE'];
  return [...addresses].sort((a, b) => order.indexOf(a.addressType) - order.indexOf(b.addressType));
}

/** The account as the API returns it: the number is masked there, and stays masked here. Null when nothing was recorded. */
export function mapBank(b: CustomerBankAccountView | null): BankDetails | null {
  if (!b || (!b.bankName && !b.ifscCode && !b.accountNumberMasked && !b.accountHolderName)) return null;
  return {
    holder: b.accountHolderName ?? '-',
    bank: b.bankName ?? '-',
    accountNumber: b.accountNumberMasked ?? (b.hasAccountNumber ? 'Recorded, not shown' : '-'),
    ifsc: b.ifscCode ?? '-',
    accountType: label(BANK_ACCOUNT_TYPE_LABELS, b.accountType, '-'),
  };
}

/** The PAN as the API masks it, and the year of birth. The full PAN and the date of birth are released only by the reveal flow. */
export function mapIdentity(i: CustomerIdentityView | null): { pan: string; birthYear: string } {
  return {
    pan: i?.panMasked ?? 'Not recorded',
    birthYear: i?.birthYear != null ? String(i.birthYear) : i?.hasDateOfBirth ? 'Recorded' : 'Not recorded',
  };
}

/** One consent as a line. A banking partner the consent names is shown by its name; `names` maps a banking partner id to it. */
export function mapConsent(c: ConsentResource, names: ReadonlyMap<string, string>): ConsentLine {
  const base = label(CONSENT_PURPOSE_LABELS, c.purpose);
  const target = c.purposeTarget ? (names.get(c.purposeTarget) ?? c.purposeTarget) : '';
  return {
    consent: target ? `${base} (${target})` : base,
    status: label(CONSENT_STATUS_LABELS, c.status),
    given: fileDate(c.capturedAt),
    channel: label(CONSENT_CHANNEL_LABELS, c.channel, '-'),
  };
}

export interface BalanceTransferLines {
  existingLender: string;
  outstanding: string;
  currentEmi: string;
  monthsPaid: string;
}

export function mapBalanceTransfer(bt: BalanceTransfer | null | undefined): BalanceTransferLines | null {
  if (!bt) return null;
  return {
    existingLender: bt.existingLenderName,
    outstanding: formatInr(bt.outstandingPrincipal.amount) || bt.outstandingPrincipal.amount,
    currentEmi: formatInr(bt.currentEmi.amount) || bt.currentEmi.amount,
    monthsPaid: `${bt.monthsPaid} ${bt.monthsPaid === 1 ? 'month' : 'months'}`,
  };
}

export interface InsuranceLineText {
  type: string;
  provider: string;
  premium: string;
}

export function mapInsurance(l: InsuranceLine): InsuranceLineText {
  return {
    type: label(INSURANCE_LABELS, l.insuranceType),
    provider: l.provider,
    premium: formatInr(l.premium.amount) || l.premium.amount,
  };
}

/** "₹60,000 (stated by the applicant)", or '' when no figure was recorded. */
export function incomeText(
  money: { amount: string } | null | undefined,
  source: string | null | undefined,
): string {
  const amount = formatInr(money?.amount);
  if (!amount) return '';
  return source ? `${amount} (${label(INCOME_SOURCE_LABELS, source)})` : amount;
}
