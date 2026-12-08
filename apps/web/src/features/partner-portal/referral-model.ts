// The partner's referral link and the customer's enquiry form (task F-09, owner Bhushan): the rules the two screens share, kept apart so they
// can be tested. The API checks everything again.
import { normaliseMobile } from './signup-model';

/** The loan types the enquiry form offers, with the code the API takes. */
export const ENQUIRY_CATEGORIES: { code: string; label: string }[] = [
  { code: 'PL', label: 'Personal loan' },
  { code: 'BL', label: 'Business loan' },
  { code: 'MSME', label: 'MSME loan' },
  { code: 'LAP', label: 'Loan against property' },
  { code: 'HL', label: 'Home loan' },
  { code: 'VL', label: 'Vehicle loan' },
  { code: 'GL', label: 'Gold loan' },
  { code: 'EL', label: 'Education loan' },
  { code: 'OTHER', label: 'Something else' },
];

/** The link a customer opens, from the web path the API returns. */
export function referralUrl(path: string, origin: string): string {
  return `${origin.replace(/\/$/, '')}${path}`;
}

/** The message a partner can paste into WhatsApp. */
export function referralMessage(url: string): string {
  return `Looking for a loan? Tell us what you need and we will call you back: ${url}`;
}

export interface EnquiryForm {
  fullName: string;
  mobile: string;
  email: string;
  pincode: string;
  productCategory: string;
  amount: string;
  consentGiven: boolean;
}

export const EMPTY_ENQUIRY: EnquiryForm = {
  fullName: '',
  mobile: '',
  email: '',
  pincode: '',
  productCategory: '',
  amount: '',
  consentGiven: false,
};

export type EnquiryErrors = Partial<Record<keyof EnquiryForm, string>>;

/** What is wrong with the enquiry, field by field. Email, pincode and amount are optional but must be right when given. */
export function enquiryErrors(f: EnquiryForm): EnquiryErrors {
  const e: EnquiryErrors = {};
  if (f.fullName.trim().length < 2) e.fullName = 'Enter your name.';
  if (!normaliseMobile(f.mobile)) e.mobile = 'Enter a mobile number with 10 digits.';
  if (f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim()))
    e.email = 'That e-mail address does not look right.';
  if (f.pincode.trim() && !/^[1-9]\d{5}$/.test(f.pincode.trim())) e.pincode = 'A pincode has 6 digits.';
  if (f.amount.trim() && !/^\d{4,12}$/.test(f.amount.trim()))
    e.amount = 'Enter the amount in rupees, digits only.';
  if (!f.productCategory) e.productCategory = 'Choose the kind of loan.';
  if (!f.consentGiven) e.consentGiven = 'Please agree to be contacted.';
  return e;
}

/** The body the API takes. Only call it when enquiryErrors is empty. */
export function enquiryBody(f: EnquiryForm, honeypot: string) {
  return {
    fullName: f.fullName.trim(),
    mobile: normaliseMobile(f.mobile)!,
    ...(f.email.trim() ? { email: f.email.trim().toLowerCase() } : {}),
    ...(f.pincode.trim() ? { pincode: f.pincode.trim() } : {}),
    productCategory: f.productCategory,
    ...(f.amount.trim() ? { indicativeAmount: { amount: f.amount.trim(), currency: 'INR' as const } } : {}),
    consentGiven: true as const,
    ...(honeypot ? { website: honeypot } : {}),
  };
}
