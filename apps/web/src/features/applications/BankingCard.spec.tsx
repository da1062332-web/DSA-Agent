// P4-15 7.5 TEST-BANK-UI: the Banking card on the loan file. Owner: Vaibhav. Rendered to a string; no API calls.
import type { BankAnalysis, DocumentResource } from '@dsa/contracts';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BankingSummary } from './BankingCard';
import { bankConsentState, failureText, headline, rupees, statementChoicesOf } from './bank-analysis';

const base: BankAnalysis = {
  id: 'bsa_1',
  applicationId: 'app_1',
  status: 'COMPLETED',
  vendor: 'MOCK_BANKING',
  documentVersionIds: ['dvr_1', 'dvr_2'],
  failureCode: null,
  reportDocumentId: null,
  summary: {
    periodFrom: '2026-05-01',
    periodTo: '2026-10-31',
    averageBalance: { amount: '42300.00', currency: 'INR' },
    averageSalary: { amount: '85000.00', currency: 'INR' },
    emiDebits: { amount: '12500.00', currency: 'INR' },
    bounceCount: 3,
    cashDepositShare: '7.50',
    accountLast4: '4567',
  },
  submittedAt: '2026-11-30T05:00:00.000Z',
  completedAt: '2026-11-30T05:10:00.000Z',
  createdAt: '2026-11-30T05:00:00.000Z',
  lockVersion: 1,
};

const doc = (
  over: Partial<DocumentResource> & { scan?: 'CLEAN' | 'PENDING' | 'QUARANTINED' },
): DocumentResource => ({
  id: 'doc_1',
  ownerType: 'PARTY',
  ownerId: 'pty_1',
  applicationId: 'app_1',
  checklistItemId: 'chk_1',
  documentTypeCode: 'BANK_STATEMENT',
  status: 'ACTIVE',
  currentVersionId: 'dvr_2',
  versions: [
    {
      id: 'dvr_1',
      versionNo: 1,
      fileName: 'old.pdf',
      sha256: 'a',
      sizeBytes: 1,
      detectedMime: 'application/pdf',
      scanStatus: 'CLEAN',
      reviewStatus: 'SUPERSEDED',
      validUntil: null,
      uploadedBy: 'u',
      uploadedVia: 'STAFF',
      createdAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'dvr_2',
      versionNo: 2,
      fileName: 'hdfc-may-oct.pdf',
      sha256: 'b',
      sizeBytes: 1,
      detectedMime: 'application/pdf',
      scanStatus: over.scan ?? 'CLEAN',
      reviewStatus: 'PENDING',
      validUntil: null,
      uploadedBy: 'u',
      uploadedVia: 'STAFF',
      createdAt: '2026-11-02T00:00:00Z',
    },
  ],
  version: 1,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-02T00:00:00Z',
  ...over,
});

describe('P4-15 TEST-BANK-UI Banking card', () => {
  it('TEST-BANK-UI-01 acceptance: a completed analysis reads "Avg balance ₹42,300, 3 bounces" and shows only the account ending', () => {
    expect(headline(base)).toBe('Avg balance ₹42,300, 3 bounces');
    const html = renderToString(<BankingSummary analysis={base} />);
    expect(html).toContain('Avg balance ₹42,300, 3 bounces');
    expect(html).toContain('Completed');
    expect(html).toContain('ending <!-- -->4567');
    expect(html).toContain('₹85,000');
    expect(html).toContain('7.50<!-- -->%');
    expect(html).not.toContain('data-testid="application.banking.report"');
  });

  it('TEST-BANK-UI-02 in progress shows the chip and the statement count; failed shows the reason in words, never the raw code', () => {
    const running = renderToString(
      <BankingSummary analysis={{ ...base, status: 'SUBMITTED', summary: null, completedAt: null }} />,
    );
    expect(running).toContain('In progress');
    expect(running).toContain('analysing 2 statements.');
    const failed = renderToString(
      <BankingSummary
        analysis={{ ...base, status: 'FAILED', summary: null, failureCode: 'PASSWORD_PROTECTED' }}
      />,
    );
    expect(failed).toContain('The statement is password protected.');
    expect(failed).not.toContain('PASSWORD_PROTECTED');
    expect(failureText('SOMETHING_NEW')).toBe('The analysis failed.');
  });

  it('TEST-BANK-UI-03 the provider report link appears only when a report document is stored', () => {
    const html = renderToString(<BankingSummary analysis={{ ...base, reportDocumentId: 'doc_rep_1' }} />);
    expect(html).toContain('data-testid="application.banking.report"');
    expect(html).toContain('/documents/doc_rep_1');
  });

  it('TEST-BANK-UI-04 the picker offers only the current clean version of active bank-statement documents', () => {
    expect(statementChoicesOf([doc({})])).toEqual([
      { versionId: 'dvr_2', fileName: 'hdfc-may-oct.pdf', uploadedAt: '2026-11-02T00:00:00Z' },
    ]);
    expect(statementChoicesOf([doc({ scan: 'PENDING' })])).toEqual([]);
    expect(statementChoicesOf([doc({ scan: 'QUARANTINED' })])).toEqual([]);
    expect(statementChoicesOf([doc({ status: 'PURGED' })])).toEqual([]);
    expect(statementChoicesOf([doc({ documentTypeCode: 'SALARY_SLIP' })])).toEqual([]);
  });

  it('TEST-BANK-UI-05 rupees rounds to whole rupees in the Indian grouping and leaves a missing value empty', () => {
    expect(rupees({ amount: '1234567.89', currency: 'INR' })).toBe('₹12,34,568');
    expect(rupees(null)).toBeNull();
  });

  it('TC-WF3-024 a live BANK_STATEMENT_ANALYSIS consent counts as present; a missing, withdrawn or expired one does not', () => {
    const now = Date.parse('2026-12-05T00:00:00.000Z');
    const live = { purpose: 'BANK_STATEMENT_ANALYSIS', status: 'ACTIVE', expiresAt: null };
    expect(bankConsentState(undefined, now)).toBe('unknown');
    expect(bankConsentState([], now)).toBe('missing');
    expect(bankConsentState([live], now)).toBe('present');
    expect(bankConsentState([{ ...live, expiresAt: '2026-12-10T00:00:00.000Z' }], now)).toBe('present');
    expect(bankConsentState([{ ...live, expiresAt: '2026-12-01T00:00:00.000Z' }], now)).toBe('missing');
    expect(bankConsentState([{ ...live, status: 'WITHDRAWN' }], now)).toBe('missing');
    expect(bankConsentState([{ ...live, purpose: 'CONTACT' }], now)).toBe('missing');
  });
});
