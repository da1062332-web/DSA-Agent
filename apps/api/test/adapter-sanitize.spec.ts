// The call-log masking of provider payloads (sanitizeProviderPayload), closed out with the integrations lane: a name, an e-mail address, a mobile number
// and a street address are masked by key as a PAN, an Aadhaar number, an account number and a date of birth already were, an e-mail address is masked
// wherever it is written, and a file sent as text is replaced by its length. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { sanitizeProviderPayload } from '../src/modules/integrations/adapter';

const clean = (value: unknown) => sanitizeProviderPayload(value) as Record<string, unknown>;

describe('sanitizeProviderPayload (lane close-out)', () => {
  it('TEST-INT-SAN-001 a name is masked by its key to the first letter of each word, in any of the usual spellings, and a company name is left', () => {
    const out = clean({
      name: 'Ravi Kumar Sharma',
      fullName: 'Asha Rao',
      customerName: 'Synthetic Person',
      applicantName: 'Synthetic Applicant',
      holder_name: 'Account Holder',
      beneficiaryName: 'Bene Ficiary',
      nameOnPan: 'RAVI KUMAR SHARMA',
      businessName: 'Acme Traders Private Limited',
      companyName: 'Acme Traders Private Limited',
      productName: 'Personal Loan',
    });
    expect(out.name).toBe('R*** K*** S***');
    expect(out.fullName).toBe('A*** R***');
    expect(out.customerName).toBe('S*** P***');
    expect(out.applicantName).toBe('S*** A***');
    expect(out.holder_name).toBe('A*** H***');
    expect(out.beneficiaryName).toBe('B*** F***');
    expect(out.nameOnPan).toBe('R*** K*** S***');
    // An organisation, a product and a file are not a person.
    expect(out.businessName).toBe('Acme Traders Private Limited');
    expect(out.companyName).toBe('Acme Traders Private Limited');
    expect(out.productName).toBe('Personal Loan');
    expect(JSON.stringify(out)).not.toContain('Ravi');
    expect(JSON.stringify(out)).not.toContain('Synthetic');
  });

  it('TEST-INT-SAN-002 an e-mail address is masked by its key, and wherever it is written in text, whatever the key', () => {
    const out = clean({
      email: 'synthetic.person@example.test',
      emailAddress: 'a@example.test',
      customerEmail: 'someone@mail.example.test',
      note: 'send it to someone.else@example.test please',
      list: ['first.last@example.test', 'no address here'],
    });
    expect(out.email).toBe('s***@example.test');
    expect(out.emailAddress).toBe('a***@example.test');
    expect(out.customerEmail).toBe('s***@mail.example.test');
    expect(out.note).toBe('send it to s***@example.test please');
    expect(out.list).toEqual(['f***@example.test', 'no address here']);
    expect(JSON.stringify(out)).not.toMatch(/synthetic\.person|someone|first\.last/);
    // A value under an e-mail key that is not an address at all is not kept either.
    expect(clean({ email: 'not an address' }).email).toBe('[REDACTED]');
  });

  it('TEST-INT-SAN-003 a mobile or phone number is masked to its last four digits by its key, with or without a plus, spaces or a country code, as a string or a number', () => {
    const out = clean({
      mobile: '+919999900001',
      mobileNo: '99999 00002',
      phoneNumber: '098765-43210',
      msisdn: 919999900003,
      customerMobile: '9999900004',
      phone: '12',
    });
    expect(out.mobile).toBe('********0001');
    expect(out.mobileNo).toBe('******0002');
    expect(out.phoneNumber).toBe('*******3210');
    expect(out.msisdn).toBe('********0003');
    expect(out.customerMobile).toBe('******0004');
    expect(out.phone).toBe('[REDACTED]');
    expect(JSON.stringify(out)).not.toMatch(/99999000|98765/);
  });

  it('TEST-INT-SAN-004 a street address is masked by its key; a pincode, a city and a state are left, because they identify nobody alone', () => {
    const out = clean({
      address: '12 Quiet Lane, Camp',
      addressLine1: 'Flat 4, Green Park',
      line2: 'Behind the market',
      street: 'MG Road',
      landmark: 'Near the temple',
      homeAddress: 'Somewhere 1',
      pincode: '411001',
      city: 'Pune',
      state: 'Maharashtra',
    });
    for (const key of ['address', 'addressLine1', 'line2', 'street', 'landmark', 'homeAddress'])
      expect(out[key], key).toBe('[ADDRESS]');
    expect(out).toMatchObject({ pincode: '411001', city: 'Pune', state: 'Maharashtra' });
  });

  it('TEST-INT-SAN-005 the keys are found at any depth, in arrays, and in an object under a key like applicant', () => {
    const out = clean({
      reference: 'app_1',
      applicant: {
        name: 'Synthetic Person',
        mobile: '+919999900001',
        email: 'synthetic.person@example.test',
        pincode: '411001',
      },
      loan: { productCategory: 'PL', requestedAmount: '300000.00' },
      parties: [{ fullName: 'Co Applicant', address: { line1: 'Flat 1', city: 'Pune' } }],
    });
    expect(out).toEqual({
      reference: 'app_1',
      applicant: { name: 'S*** P***', mobile: '********0001', email: 's***@example.test', pincode: '411001' },
      loan: { productCategory: 'PL', requestedAmount: '300000.00' },
      parties: [{ fullName: 'C*** A***', address: { line1: '[ADDRESS]', city: 'Pune' } }],
    });
  });

  it('TEST-INT-SAN-006 a string over 500 characters (a file or a package sent as text) is replaced by its length; an ordinary field is kept', () => {
    const out = clean({ contentBase64: 'QUJD'.repeat(300), note: 'a short note', fileName: 'pack.zip' });
    expect(out.contentBase64).toBe('[1200 characters omitted]');
    expect(out.note).toBe('a short note');
    expect(out.fileName).toBe('pack.zip');
    expect(clean({ note: 'x'.repeat(500) }).note).toBe('x'.repeat(500));
    expect(clean({ note: 'x'.repeat(501) }).note).toBe('[501 characters omitted]');
  });

  it('TEST-INT-SAN-008 the text of a message is kept out of the summary (only its length is said), and an authorization value of any name is redacted', () => {
    const out = clean({
      body: 'Dear Synthetic Person, your OTP is 482913',
      text: 'a text',
      htmlBody: '<p>hello</p>',
      subject: 'Your sanction letter',
      authorization: 'Bearer abc.def.ghi',
      authorizationRef: 'dl_auth_0001',
      authorizationCode: 'code-1',
    });
    expect(out.body).toBe('[41 characters omitted]');
    expect(out.text).toBe('[6 characters omitted]');
    expect(out.htmlBody).toBe('[12 characters omitted]');
    expect(out.subject).toBe('[20 characters omitted]');
    for (const key of ['authorization', 'authorizationRef', 'authorizationCode'])
      expect(out[key], key).toBe('[REDACTED]');
    expect(JSON.stringify(out)).not.toMatch(/OTP|482913|Synthetic/);
  });

  it('TEST-INT-SAN-007 what it masked before is still masked: PAN, Aadhaar, account numbers, a date of birth, secrets and tokens; and the original payload is not changed', () => {
    const original = {
      pan: 'ABCDE1234F',
      aadhaarNumber: '123456789012',
      accountNumber: '123456789012345',
      dateOfBirth: '1990-01-01',
      apiKey: 'sk_live_0123456789',
      authorization: 'Bearer abc.def.ghi',
      token: 'tok_1',
      password: 'pw',
      note: 'PAN ABCDE1234F and account 123456789012345',
      amount: '300000.00',
      name: 'Synthetic Person',
    };
    const snapshot = JSON.stringify(original);
    const out = clean(original);
    expect(out.pan).toBe('ABCDE****F');
    expect(out.aadhaarNumber).toBe('XXXXXXXX9012');
    expect(out.accountNumber).toBe('***********2345');
    expect(out.dateOfBirth).toBe('[REDACTED]');
    for (const key of ['apiKey', 'authorization', 'token', 'password'])
      expect(out[key], key).toBe('[REDACTED]');
    expect(out.note).toBe('PAN ABCDE****F and account ***********2345');
    expect(out.amount).toBe('300000.00');
    expect(JSON.stringify(original)).toBe(snapshot);
    expect(sanitizeProviderPayload(null)).toBeNull();
    expect(sanitizeProviderPayload(undefined)).toBeUndefined();
    expect(sanitizeProviderPayload(42)).toBe(42);
  });
});
