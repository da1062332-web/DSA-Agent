// The connector KYC panel's rules (owner decision 2026-12-07, option A): the consent and check forms refuse identity numbers, the
// bodies are what the API takes, and the step shown follows consent, then a VERIFIED check, then activation. TEST-CKYC-UI.
import { describe, expect, it } from 'vitest';
import type { ConnectorKycConsent } from '@dsa/contracts';
import {
  checkBody,
  checkFormErrors,
  consentBody,
  consentFormErrors,
  emptyCheckForm,
  emptyConsentForm,
  kycStep,
  type KycCheckRow,
} from './connector-kyc-model';

const NOW = new Date('2026-12-07T06:00:00Z');
const consent: ConnectorKycConsent = {
  consentId: 'cnst_01JZ0000000000000000000001',
  connectorId: 'con_01JZ0000000000000000000001',
  noticeVersion: 'CON-KYC-V1',
  channel: 'DOCUMENT',
  evidenceRef: 'onboarding pack',
  capturedBy: 'usr_1',
  capturedAt: '2026-12-01T00:00:00.000Z',
  expiresAt: null,
};
const check = (over: Partial<KycCheckRow>): KycCheckRow => ({
  id: 'ver_1',
  checkType: 'PAN',
  result: 'VERIFIED',
  performedBy: 'usr_1',
  performedAt: '2026-12-02T00:00:00.000Z',
  validityExpiresAt: null,
  ...over,
});

describe('connector KYC panel (TEST-CKYC-UI)', () => {
  it('TEST-CKYC-UI-01 the consent form needs evidence, refuses a PAN in it and a past expiry; the notice version is upper-cased', () => {
    expect(consentFormErrors(emptyConsentForm(), NOW)).toHaveProperty('evidenceRef');
    const pan = { ...emptyConsentForm(), evidenceRef: 'copy of ABCDE1234F' };
    expect(consentFormErrors(pan, NOW).evidenceRef).toMatch(/PAN/);
    const past = { ...emptyConsentForm(), evidenceRef: 'onboarding pack 7', expiresOn: '2026-12-06' };
    expect(consentFormErrors(past, NOW)).toHaveProperty('expiresOn');
    const ok = {
      ...emptyConsentForm(),
      noticeVersion: 'con-kyc-v2',
      evidenceRef: 'onboarding pack 7',
      expiresOn: '2027-12-31',
    };
    expect(consentFormErrors(ok, NOW)).toEqual({});
    expect(consentBody(ok)).toEqual({
      noticeVersion: 'CON-KYC-V2',
      channel: 'DOCUMENT',
      evidenceRef: 'onboarding pack 7',
      expiresAt: '2027-12-31T18:29:59.000Z',
    });
  });

  it('TEST-CKYC-UI-02 the check form takes only a masked identifier and no identity number in free text', () => {
    const base = {
      ...emptyCheckForm(),
      statusDescription: 'PAN card seen, name matches',
      evidenceRef: 'scan in onboarding pack',
    };
    expect(checkFormErrors(base, NOW)).toEqual({});
    expect(checkFormErrors({ ...base, maskedIdentifier: 'ABCDE1234F' }, NOW)).toHaveProperty(
      'maskedIdentifier',
    );
    expect(checkFormErrors({ ...base, maskedIdentifier: 'XXXXXX1234' }, NOW)).toEqual({});
    expect(checkFormErrors({ ...base, notes: 'aadhaar 2345 6789 0123' }, NOW)).toHaveProperty('notes');
    expect(checkFormErrors({ ...base, statusDescription: 'PAN ABCDE1234F ok' }, NOW)).toHaveProperty(
      'statusDescription',
    );
  });

  it('TEST-CKYC-UI-03 the check body is a MANUAL KYC verification of the connector against its consent', () => {
    const body = checkBody(consent.connectorId, consent.consentId, {
      ...emptyCheckForm(),
      statusDescription: ' PAN card seen ',
      maskedIdentifier: 'xxxxxx1234',
      evidenceRef: 'scan 1',
    });
    expect(body).toEqual({
      subjectType: 'CONNECTOR',
      subjectId: consent.connectorId,
      checkType: 'PAN',
      method: 'MANUAL',
      purpose: 'KYC',
      consentRecordId: consent.consentId,
      result: 'VERIFIED',
      minimalResult: { statusDescription: 'PAN card seen', maskedIdentifier: 'XXXXXX1234' },
      evidenceRef: 'scan 1',
    });
  });

  it('TEST-CKYC-UI-04 the step: consent first, then a VERIFIED unexpired check, then activation; an active connector is done', () => {
    expect(kycStep('PENDING_VERIFICATION', null, [], NOW)).toBe('CONSENT');
    expect(kycStep('PENDING_VERIFICATION', consent, [], NOW)).toBe('CHECK');
    expect(kycStep('PENDING_VERIFICATION', consent, [check({ result: 'REJECTED' })], NOW)).toBe('CHECK');
    expect(
      kycStep(
        'PENDING_VERIFICATION',
        consent,
        [check({ validityExpiresAt: '2026-12-01T00:00:00.000Z' })],
        NOW,
      ),
    ).toBe('CHECK');
    expect(kycStep('DRAFT', consent, [check({})], NOW)).toBe('ACTIVATE');
    expect(kycStep('ACTIVE', null, [], NOW)).toBe('DONE');
  });
});
