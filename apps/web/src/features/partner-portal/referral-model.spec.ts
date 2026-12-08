import { describe, expect, it } from 'vitest';
import {
  EMPTY_ENQUIRY,
  enquiryBody,
  enquiryErrors,
  referralMessage,
  referralUrl,
  type EnquiryForm,
} from './referral-model';

const GOOD: EnquiryForm = {
  fullName: 'Synthetic Customer',
  mobile: '98765 43210',
  email: '',
  pincode: '',
  productCategory: 'PL',
  amount: '',
  consentGiven: true,
};

describe('TEST-PRL-WEB referral link and enquiry form', () => {
  it('TEST-PRL-WEB-01 the link is absolute and the message carries it', () => {
    const url = referralUrl('/apply/abc', 'https://crm.example.com/');
    expect(url).toBe('https://crm.example.com/apply/abc');
    expect(referralMessage(url)).toContain(url);
  });

  it('TEST-PRL-WEB-02 a name, a mobile number, a loan type and consent are enough; the rest is optional but must be right when given', () => {
    expect(enquiryErrors(GOOD)).toEqual({});
    expect(Object.keys(enquiryErrors(EMPTY_ENQUIRY)).sort()).toEqual(
      ['consentGiven', 'fullName', 'mobile', 'productCategory'].sort(),
    );
    expect(enquiryErrors({ ...GOOD, email: 'nope' }).email).toBeTruthy();
    expect(enquiryErrors({ ...GOOD, pincode: '12' }).pincode).toBeTruthy();
    expect(enquiryErrors({ ...GOOD, amount: '5 lakh' }).amount).toBeTruthy();
  });

  it('TEST-PRL-WEB-03 the body leaves out what was not given, sends the amount as money and the mobile as E.164', () => {
    expect(enquiryBody(GOOD, '')).toEqual({
      fullName: 'Synthetic Customer',
      mobile: '+919876543210',
      productCategory: 'PL',
      consentGiven: true,
    });
    const full = enquiryBody({ ...GOOD, email: 'A@B.com', pincode: '411001', amount: '300000' }, 'x');
    expect(full).toMatchObject({
      email: 'a@b.com',
      pincode: '411001',
      indicativeAmount: { amount: '300000', currency: 'INR' },
      website: 'x',
    });
  });
});
