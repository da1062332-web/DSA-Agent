import { describe, expect, it } from 'vitest';
import type { PartnerSignup } from '@dsa/contracts';
import {
  absoluteInviteUrl,
  decisionBlock,
  EMPTY_SIGNUP,
  inviteMessage,
  normaliseMobile,
  signupBody,
  signupErrors,
  type SignupForm,
} from './signup-model';

const GOOD: SignupForm = {
  connectorType: 'INDIVIDUAL',
  legalName: 'Synthetic Partner',
  contactPerson: 'Synthetic Person',
  mobile: '98765 43210',
  email: 'Partner@Example.com',
  pan: 'abcde1234f',
  gstin: '',
  addressLine: '12 Synthetic Street, Pune',
  pincode: '411001',
  accountNumber: '123456789012',
  accountNumberAgain: '123456789012',
  ifsc: 'synt0000001',
  agreementAccepted: true,
};

describe('TEST-PSU-WEB partner sign-up form', () => {
  it('TEST-PSU-WEB-01 a mobile number is read as E.164, a bare 10-digit one as Indian, and anything else is refused', () => {
    expect(normaliseMobile('98765 43210')).toBe('+919876543210');
    expect(normaliseMobile('+91 98765-43210')).toBe('+919876543210');
    expect(normaliseMobile('919876543210')).toBe('+919876543210');
    expect(normaliseMobile('12345')).toBeNull();
    expect(normaliseMobile('1234567890')).toBeNull();
  });

  it('TEST-PSU-WEB-02 a complete form has no errors and an empty one names every required field', () => {
    expect(signupErrors(GOOD)).toEqual({});
    expect(Object.keys(signupErrors(EMPTY_SIGNUP)).sort()).toEqual(
      [
        'accountNumber',
        'addressLine',
        'agreementAccepted',
        'contactPerson',
        'email',
        'ifsc',
        'legalName',
        'mobile',
        'pan',
        'pincode',
      ].sort(),
    );
  });

  it('TEST-PSU-WEB-03 the account number must be typed twice the same, and a GSTIN is checked only when given', () => {
    expect(signupErrors({ ...GOOD, accountNumberAgain: '123456789013' }).accountNumberAgain).toMatch(
      /do not match/,
    );
    expect(signupErrors({ ...GOOD, gstin: 'nope' }).gstin).toBeTruthy();
    expect(signupErrors({ ...GOOD, gstin: '27ABCDE1234F1Z5' }).gstin).toBeUndefined();
  });

  it('TEST-PSU-WEB-04 the body is cleaned for the API: upper-case PAN and IFSC, lower-case e-mail, E.164 mobile, no repeat of the account', () => {
    const body = signupBody('tok', 'PARTNER-2026-12', GOOD);
    expect(body).toMatchObject({
      pan: 'ABCDE1234F',
      ifsc: 'SYNT0000001',
      email: 'partner@example.com',
      mobileE164: '+919876543210',
      gstin: null,
      agreementAccepted: true,
    });
    expect(Object.keys(body)).not.toContain('accountNumberAgain');
  });
});

describe('TEST-PSU-WEB invite and queue helpers', () => {
  it('TEST-PSU-WEB-10 the invite link is absolute and the message says it works once and when it ends', () => {
    const url = absoluteInviteUrl('/partner-signup/abc', 'https://crm.example.com/');
    expect(url).toBe('https://crm.example.com/partner-signup/abc');
    const msg = inviteMessage(url, '2026-12-20T10:00:00.000Z');
    expect(msg).toContain(url);
    expect(msg).toMatch(/works once/);
    expect(msg).toMatch(/2026/);
  });

  it('TEST-PSU-WEB-11 only a pending sign-up can be decided, and only by the approver', () => {
    const s = { status: 'PENDING' } as PartnerSignup;
    expect(decisionBlock(s, true)).toBeNull();
    expect(decisionBlock(s, false)).toMatch(/Only the DSA owner/);
    expect(decisionBlock({ ...s, status: 'APPROVED' }, true)).toMatch(/already approved/);
  });
});
