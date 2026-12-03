// TEST-LSC-MAP: lead-source connectors, the pure part (task P4-02): per-provider signatures, event extraction, field mapping with the
// connector's defaults, and what is kept of an event. Synthetic data only.
import crypto from 'node:crypto';
import { DEFAULT_LEAD_FIELD_MAPPINGS } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  amountFromText,
  extractProviderFields,
  languageFromText,
  mapLeadFields,
  maskedFields,
  productFromText,
  verifyProviderCall,
  type ConnectorConfig,
} from './lead-source-mapping';

const SECRET = 'synthetic_secret_0123456789abcdef';
const NOW = 1_800_000_000;
const raw = (body: unknown) => Buffer.from(JSON.stringify(body));
const hmac = (...parts: string[]) => {
  const h = crypto.createHmac('sha256', SECRET);
  for (const p of parts) h.update(p);
  return h.digest('hex');
};

const fbLead = {
  id: 'fb_lead_1001',
  field_data: [
    { name: 'full_name', values: ['Amit Synthetic'] },
    { name: 'phone_number', values: ['+91 98765 00101'] },
    { name: 'email', values: ['amit@example.test'] },
    { name: 'post_code', values: ['411001'] },
    { name: 'loan_type', values: ['Personal Loan'] },
    { name: 'loan_amount', values: ['3 lakh'] },
    { name: 'date_of_birth', values: ['1990-01-01'] },
  ],
};
const connector = (over: Partial<ConnectorConfig> = {}): ConnectorConfig => ({
  id: 'lsc_01JP402CONNECTOR000000000A',
  name: 'Facebook Pune PL',
  provider: 'FACEBOOK',
  branchId: 'br_mum01',
  productCategory: null,
  campaign: 'Diwali PL',
  noticeVersion: 'FB-2026-10',
  fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS.FACEBOOK,
  ...over,
});

describe('TEST-LSC-MAP signatures', () => {
  it('TEST-LSC-MAP-01 Facebook: X-Hub-Signature-256 over the raw body; a changed body or another secret fails', () => {
    const body = raw(fbLead);
    const call = {
      headers: { 'x-hub-signature-256': `sha256=${hmac(body.toString())}` },
      rawBody: body,
      body: fbLead,
      nowSeconds: NOW,
    };
    expect(verifyProviderCall('FACEBOOK', SECRET, call)).toBe(true);
    expect(verifyProviderCall('FACEBOOK', 'another_secret_000000000000', call)).toBe(false);
    expect(verifyProviderCall('FACEBOOK', SECRET, { ...call, rawBody: raw({ ...fbLead, id: 'x' }) })).toBe(
      false,
    );
    expect(verifyProviderCall('FACEBOOK', SECRET, { ...call, headers: {} })).toBe(false);
  });

  it('TEST-LSC-MAP-02 Google Ads: the body google_key must equal the secret', () => {
    const body = { lead_id: 'g1', google_key: SECRET, user_column_data: [] };
    expect(
      verifyProviderCall('GOOGLE_ADS', SECRET, { headers: {}, rawBody: raw(body), body, nowSeconds: NOW }),
    ).toBe(true);
    const wrong = { ...body, google_key: 'nope' };
    expect(
      verifyProviderCall('GOOGLE_ADS', SECRET, {
        headers: {},
        rawBody: raw(wrong),
        body: wrong,
        nowSeconds: NOW,
      }),
    ).toBe(false);
    expect(
      verifyProviderCall('GOOGLE_ADS', SECRET, { headers: {}, rawBody: raw({}), body: {}, nowSeconds: NOW }),
    ).toBe(false);
  });

  it('TEST-LSC-MAP-03 JustDial and generic: v1 HMAC over timestamp.body, within 5 minutes', () => {
    const body = raw({ name: 'Synthetic' });
    const sign = (ts: number) => ({
      'x-webhook-timestamp': String(ts),
      'x-webhook-signature': `v1=${hmac(`${ts}.`, body.toString())}`,
      'x-webhook-id': 'jd_1',
    });
    for (const p of ['JUSTDIAL', 'GENERIC'] as const) {
      expect(
        verifyProviderCall(p, SECRET, { headers: sign(NOW), rawBody: body, body: {}, nowSeconds: NOW }),
      ).toBe(true);
      expect(
        verifyProviderCall(p, SECRET, { headers: sign(NOW - 301), rawBody: body, body: {}, nowSeconds: NOW }),
      ).toBe(false);
      expect(
        verifyProviderCall(p, SECRET, {
          headers: { ...sign(NOW), 'x-webhook-signature': 'v1=00' },
          rawBody: body,
          body: {},
          nowSeconds: NOW,
        }),
      ).toBe(false);
    }
  });
});

describe('TEST-LSC-MAP extraction and mapping', () => {
  it('TEST-LSC-MAP-04 Facebook field_data (and the change notification shape) flatten to fields with the lead id as event id', () => {
    const e = extractProviderFields('FACEBOOK', { headers: {}, body: fbLead, rawBody: raw(fbLead) });
    expect(e.eventId).toBe('fb_lead_1001');
    expect(e.fields.full_name).toBe('Amit Synthetic');
    const wrapped = {
      entry: [{ changes: [{ value: { leadgen_id: 'fb_lead_2002', field_data: fbLead.field_data } }] }],
    };
    expect(
      extractProviderFields('FACEBOOK', { headers: {}, body: wrapped, rawBody: raw(wrapped) }).eventId,
    ).toBe('fb_lead_2002');
  });

  it('TEST-LSC-MAP-05 Google user_column_data by column id; is_test marks a test event; no id falls back to the body hash', () => {
    const body = {
      lead_id: 'g_77',
      is_test: true,
      user_column_data: [
        { column_id: 'FULL_NAME', string_value: 'Priya Synthetic' },
        { column_id: 'PHONE_NUMBER', string_value: '9876500102' },
      ],
    };
    const e = extractProviderFields('GOOGLE_ADS', { headers: {}, body, rawBody: raw(body) });
    expect(e).toMatchObject({ eventId: 'g_77', isTest: true, fields: { FULL_NAME: 'Priya Synthetic' } });
    const noId = extractProviderFields('GENERIC', {
      headers: {},
      body: { name: 'A' },
      rawBody: raw({ name: 'A' }),
    });
    expect(noId.eventId).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('TEST-LSC-MAP-06 the mapping makes a lead input: source FACEBOOK, consent source-declared, product and amount read from words', () => {
    const e = extractProviderFields('FACEBOOK', { headers: {}, body: fbLead, rawBody: raw(fbLead) });
    const m = mapLeadFields(connector(), e);
    expect(m.errors).toEqual([]);
    expect(m.input).toMatchObject({
      fullName: 'Amit Synthetic',
      mobile: '+919876500101',
      email: 'amit@example.test',
      pincode: '411001',
      productCategory: 'PL',
      indicativeAmount: { amount: '300000.00', currency: 'INR' },
      branchId: 'br_mum01',
      source: 'FACEBOOK',
      subSource: 'Facebook Pune PL',
      campaign: 'Diwali PL',
      consent: {
        purpose: 'CONTACT',
        noticeVersion: 'FB-2026-10',
        channel: 'WEB_FORM',
        evidenceRef: 'source-declared:FACEBOOK:lsc_01JP402CONNECTOR000000000A:fb_lead_1001',
      },
    });
  });

  it('TEST-LSC-MAP-07 mapping errors are listed, never thrown: no mobile, no name, no product and no default, consent refused', () => {
    const m = mapLeadFields(connector(), {
      eventId: 'e1',
      fields: { loan_type: 'Spaceship loan', consent: 'No' },
    });
    expect(m.input).toBeNull();
    expect(m.errors).toEqual(
      expect.arrayContaining([
        { field: 'fullName', issue: 'REQUIRED' },
        { field: 'mobile', issue: 'REQUIRED' },
        { field: 'productCategory', issue: 'REQUIRED' },
        { field: 'productCategory', issue: 'UNKNOWN' },
      ]),
    );
    const withConsent = mapLeadFields(
      connector({
        fieldMapping: [
          ...DEFAULT_LEAD_FIELD_MAPPINGS.FACEBOOK,
          { sourceField: 'consent', target: 'consent' },
        ],
      }),
      {
        eventId: 'e2',
        fields: { full_name: 'A B', phone_number: '9876500103', loan_type: 'PL', consent: 'No' },
      },
    );
    expect(withConsent.errors).toContainEqual({ field: 'consent', issue: 'CONSENT_NOT_GIVEN' });
    expect(JSON.stringify(m.errors)).not.toMatch(/Spaceship/);
  });

  it('TEST-LSC-MAP-08 a bad optional field is dropped with a warning and the lead is still made; the default product fills in', () => {
    const m = mapLeadFields(connector({ productCategory: 'BL' }), {
      eventId: 'e3',
      fields: {
        full_name: 'A B',
        phone_number: '9876500104',
        email: 'not-an-email',
        post_code: '12',
        loan_amount: 'soon',
      },
    });
    expect(m.input).toMatchObject({
      productCategory: 'BL',
      email: null,
      pincode: null,
      indicativeAmount: null,
    });
    expect(m.errors).toEqual([
      { field: 'email', issue: 'INVALID_DROPPED' },
      { field: 'pincode', issue: 'INVALID_DROPPED' },
      { field: 'amount', issue: 'INVALID_DROPPED' },
    ]);
  });

  it('TEST-LSC-MAP-09 first and last name join; utm_* fields become the UTM tags; field names match in any case', () => {
    const m = mapLeadFields(
      connector({
        provider: 'GENERIC',
        productCategory: 'HL',
        fieldMapping: [
          { sourceField: 'First_Name', target: 'firstName' },
          { sourceField: 'last_name', target: 'lastName' },
          { sourceField: 'phone', target: 'mobile' },
        ],
      }),
      {
        eventId: 'e4',
        fields: {
          first_name: 'Amit',
          LAST_NAME: 'Synthetic',
          phone: '09876500105',
          utm_source: 'fb',
          utm_campaign: 'diwali',
        },
      },
    );
    expect(m.input).toMatchObject({
      fullName: 'Amit Synthetic',
      mobile: '09876500105',
      source: 'API',
      utm: { utm_source: 'fb', utm_campaign: 'diwali' },
    });
  });

  it('TEST-LSC-MAP-10 words: products, amounts and languages', () => {
    expect(
      ['Personal Loan', 'home_loan', 'Loan against property', 'car loan', 'gold', 'xyz'].map(productFromText),
    ).toEqual(['PL', 'HL', 'LAP', 'VL', 'GL', null]);
    expect(['5,00,000', 'Rs 250000', '5 lakh', '5L', '1.2 crore', 'soon', '0'].map(amountFromText)).toEqual([
      '500000.00',
      '250000.00',
      '500000.00',
      '500000.00',
      '12000000.00',
      null,
      null,
    ]);
    expect(['Hindi', 'MR', 'klingon'].map(languageFromText)).toEqual(['HI', 'MR', null]);
  });

  it('TEST-LSC-MAP-11 what is kept: names, mobile and e-mail masked, unmapped values (a date of birth) not kept', () => {
    const e = extractProviderFields('FACEBOOK', { headers: {}, body: fbLead, rawBody: raw(fbLead) });
    const kept = maskedFields(DEFAULT_LEAD_FIELD_MAPPINGS.FACEBOOK, e.fields);
    expect(kept).toEqual({
      full_name: 'A*** S***',
      phone_number: '******0101',
      email: 'a***@example.test',
      post_code: '411001',
      loan_type: 'Personal Loan',
      loan_amount: '3 lakh',
      date_of_birth: '[not kept]',
    });
    expect(JSON.stringify(kept)).not.toMatch(/Amit|98765|1990/);
  });
});
