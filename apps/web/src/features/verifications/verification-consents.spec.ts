// apps/web/src/features/verifications/verification-consents.spec.ts — DEF-26: the rules of the consent picker. Synthetic ids only.
import { describe, expect, it } from 'vitest';
import type { ConsentResource } from '../customers/types';
import {
  connectorConsentAsConsent,
  consentOptionLabel,
  isCompleteSubjectId,
  pickConsent,
  recordVerificationConsentPath,
  usableVerificationConsents,
} from './verification-consents';

const NOW = new Date('2026-12-07T06:00:00.000Z');
const consent = (over: Partial<ConsentResource> = {}): ConsentResource => ({
  id: 'cnst_01M909Y5Q3BBTA16SQYBX8VR78',
  tenantId: 'ten_demo_01',
  subjectType: 'CUSTOMER',
  subjectId: 'cust_01M908DG9HT9V9GCSG2RH0MXMX',
  purpose: 'VERIFICATION_CHECK',
  purposeTarget: 'QA Test Agency',
  noticeVersion: 'V1.0',
  channel: 'IN_PERSON',
  evidenceRef: null,
  capturedBy: 'usr_demo_01',
  capturedAt: '2026-12-04T10:00:00.000Z',
  status: 'ACTIVE',
  withdrawnAt: null,
  withdrawnBy: null,
  withdrawalReason: null,
  expiresAt: null,
  createdAt: '2026-12-04T10:00:00.000Z',
  ...over,
});

describe('DEF-26 which consents can back a verification', () => {
  it('TEST-VER-CONSENT-001 only ACTIVE, unexpired VERIFICATION_CHECK consents are offered, newest first', () => {
    const list = [
      consent({ id: 'cnst_A', capturedAt: '2026-12-01T00:00:00.000Z' }),
      consent({ id: 'cnst_B', capturedAt: '2026-12-05T00:00:00.000Z' }),
      consent({ id: 'cnst_contact', purpose: 'CONTACT' }),
      consent({ id: 'cnst_withdrawn', status: 'WITHDRAWN' }),
      consent({ id: 'cnst_expired', expiresAt: '2026-12-06T00:00:00.000Z' }),
      consent({
        id: 'cnst_future',
        expiresAt: '2027-01-01T00:00:00.000Z',
        capturedAt: '2026-11-01T00:00:00.000Z',
      }),
    ];
    expect(usableVerificationConsents(list, NOW).map((c) => c.id)).toEqual([
      'cnst_B',
      'cnst_A',
      'cnst_future',
    ]);
    expect(usableVerificationConsents(undefined, NOW)).toEqual([]);
  });

  it('TEST-VER-CONSENT-002 an option says when and how the consent was given, the agency, and the end of its id', () => {
    expect(consentOptionLabel(consent())).toBe('Given 4 Dec 2026 · in person · QA Test Agency · …X8VR78');
    expect(consentOptionLabel(consent({ purposeTarget: null, channel: 'OTP' }))).toBe(
      'Given 4 Dec 2026 · by OTP · …X8VR78',
    );
  });
});

describe('DEF-26 which consent is shown as chosen', () => {
  const a = consent({ id: 'cnst_A' });
  const b = consent({ id: 'cnst_B' });

  it('TEST-VER-CONSENT-003 the only consent on offer is chosen for the person', () => {
    expect(pickConsent([a], '')).toBe('cnst_A');
  });

  it('TEST-VER-CONSENT-004 a choice still on offer is kept; with several on offer nothing is guessed', () => {
    expect(pickConsent([a, b], 'cnst_B')).toBe('cnst_B');
    expect(pickConsent([a, b], '')).toBe('');
  });

  it('TEST-VER-CONSENT-005 a consent of another subject (no longer on offer) is dropped', () => {
    expect(pickConsent([a, b], 'cnst_other_subject')).toBe('');
    expect(pickConsent([], 'cnst_A')).toBe('');
  });
});

describe('DEF-26 ids and links', () => {
  it('TEST-VER-CONSENT-006 the picker asks the server only once a whole id of the right kind is there', () => {
    expect(isCompleteSubjectId('CUSTOMER', 'cust_01M908DG9HT9V9GCSG2RH0MXMX')).toBe(true);
    expect(isCompleteSubjectId('CUSTOMER', ' cust_01M908DG9HT9V9GCSG2RH0MXMX ')).toBe(true);
    expect(isCompleteSubjectId('CUSTOMER', 'cust_01M908DG9HT9')).toBe(false);
    expect(isCompleteSubjectId('CUSTOMER', 'lead_01M92PPD29R7NHV26RQ68VARTE')).toBe(false);
    expect(isCompleteSubjectId('LOAN_APPLICATION', 'app_01M908DG9HT9V9GCSG2RH0MXMX')).toBe(true);
    expect(isCompleteSubjectId('LEAD', 'lead_01M92PPD29R7NHV26RQ68VARTE')).toBe(true);
  });

  it('TEST-VER-CONSENT-007 "Record one" opens the customer consents page with the verification consent dialog', () => {
    expect(recordVerificationConsentPath('cust_01M908DG9HT9V9GCSG2RH0MXMX')).toBe(
      '/customers/cust_01M908DG9HT9V9GCSG2RH0MXMX/consents?record=VERIFICATION_CHECK',
    );
  });
});

describe('DEF-26 a connector subject (migration 0169)', () => {
  it('TEST-VER-CONSENT-008 a connector id is recognised, and its KYC consent counts as a verification consent', () => {
    expect(isCompleteSubjectId('CONNECTOR', 'con_01M908DG9HT9V9GCSG2RH0MXMX')).toBe(true);
    expect(isCompleteSubjectId('CONNECTOR', 'cust_01M908DG9HT9V9GCSG2RH0MXMX')).toBe(false);
    const asConsent = connectorConsentAsConsent({
      consentId: 'cnst_01M909Y5Q3BBTA16SQYBX8VR78',
      connectorId: 'con_01M908DG9HT9V9GCSG2RH0MXMX',
      noticeVersion: 'V1.0',
      channel: 'IN_PERSON',
      evidenceRef: null,
      capturedBy: 'usr_demo_01',
      capturedAt: '2026-12-04T10:00:00.000Z',
      expiresAt: null,
    });
    expect(usableVerificationConsents([asConsent], NOW).map((c) => c.id)).toEqual([
      'cnst_01M909Y5Q3BBTA16SQYBX8VR78',
    ]);
    expect(consentOptionLabel(asConsent)).toBe('Given 4 Dec 2026 · in person · …X8VR78');
  });
});
