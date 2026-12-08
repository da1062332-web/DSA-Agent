// F-08 TEST-AA-WEB: the Account Aggregator part of the Banking card. Owner: Vaibhav (built by Bhushan). Rendered to a string; no API calls.
import type { AaConsentRequest, BankAnalysis } from '@dsa/contracts';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AaStatusLine } from './AaRequestPanel';
import { BankingSummary } from './BankingCard';
import { aaInProgress, aaRangeProblem, bankConsentState, defaultAaRange, failureText } from './bank-analysis';

const req = (over: Partial<AaConsentRequest> = {}): AaConsentRequest => ({
  id: 'aac_1',
  applicationId: 'app_1',
  status: 'PENDING',
  vendor: 'MOCK_AA',
  rangeFrom: '2026-06-01',
  rangeTo: '2026-11-30',
  expiresAt: '2026-12-15T00:00:00.000Z',
  decidedAt: null,
  fetchedAt: null,
  createdAt: '2026-12-08T00:00:00.000Z',
  lockVersion: 0,
  ...over,
});

describe('F-08 TEST-AA-WEB Account Aggregator on the Banking card', () => {
  it('TEST-AA-WEB-01 the chip names each of the four states, with the period and what happens next', () => {
    const cases: [AaConsentRequest, string, string][] = [
      [req(), 'Waiting for the customer', 'approves or rejects'],
      [
        req({ status: 'APPROVED', decidedAt: '2026-12-08T01:00:00.000Z' }),
        'Approved',
        'Fetching the statements',
      ],
      [
        req({
          status: 'APPROVED',
          decidedAt: '2026-12-08T01:00:00.000Z',
          fetchedAt: '2026-12-08T01:01:00.000Z',
        }),
        'Approved',
        'fetched and sent for analysis',
      ],
      [
        req({ status: 'REJECTED', decidedAt: '2026-12-08T01:00:00.000Z' }),
        'Rejected by the customer',
        'new request',
      ],
      [req({ status: 'EXPIRED', decidedAt: '2026-12-08T01:00:00.000Z' }), 'Expired', 'no longer be used'],
    ];
    for (const [r, chip, next] of cases) {
      const html = renderToString(<AaStatusLine request={r} />);
      expect(html).toContain('data-testid="application.banking.aa-status"');
      expect(html).toContain(chip);
      expect(html).toContain(next);
      expect(html).toContain('2026-06-01');
      expect(html).not.toContain('maa_'); // never a consent handle
    }
  });

  it('TEST-AA-WEB-02 a request is in progress while pending, or approved and not fetched', () => {
    expect(aaInProgress(null)).toBe(false);
    expect(aaInProgress(req())).toBe(true);
    expect(aaInProgress(req({ status: 'APPROVED' }))).toBe(true);
    expect(aaInProgress(req({ status: 'APPROVED', fetchedAt: '2026-12-08T01:01:00.000Z' }))).toBe(false);
    expect(aaInProgress(req({ status: 'REJECTED' }))).toBe(false);
    expect(aaInProgress(req({ status: 'EXPIRED' }))).toBe(false);
  });

  it('TEST-AA-WEB-03 the period is checked before it is sent: both days, in order, not after today, at most two years', () => {
    const today = '2026-12-08';
    expect(aaRangeProblem('2026-06-01', '2026-12-08', today)).toBeNull();
    expect(aaRangeProblem('', '2026-12-08', today)).toMatch(/both/);
    expect(aaRangeProblem('2026-12-08', '2026-06-01', today)).toMatch(/start on or before/);
    expect(aaRangeProblem('2026-06-01', '2026-12-09', today)).toMatch(/after today/);
    expect(aaRangeProblem('2024-01-01', '2026-12-08', today)).toMatch(/two years/);
    const d = defaultAaRange(new Date(2026, 11, 8));
    expect(d).toEqual({ rangeFrom: '2026-06-08', rangeTo: '2026-12-08' });
  });

  it('TEST-AA-WEB-04 the AA consent is a purpose of its own: an analysis consent does not count for it', () => {
    const now = Date.parse('2026-12-08T00:00:00Z');
    const analysisOnly = [{ purpose: 'BANK_STATEMENT_ANALYSIS', status: 'ACTIVE', expiresAt: null }];
    expect(bankConsentState(analysisOnly, now, 'BANK_STATEMENT_AA')).toBe('missing');
    expect(
      bankConsentState(
        [{ purpose: 'BANK_STATEMENT_AA', status: 'ACTIVE', expiresAt: null }],
        now,
        'BANK_STATEMENT_AA',
      ),
    ).toBe('present');
    expect(bankConsentState(analysisOnly, now)).toBe('present');
  });

  it('TEST-AA-WEB-05 an analysis of AA data in progress says so, without a statement count; a failed fetch is in words', () => {
    const a: BankAnalysis = {
      id: 'bsa_1',
      applicationId: 'app_1',
      status: 'SUBMITTED',
      vendor: 'MOCK_AA',
      documentVersionIds: [],
      failureCode: null,
      reportDocumentId: null,
      summary: null,
      submittedAt: '2026-12-08T01:01:00.000Z',
      completedAt: null,
      createdAt: '2026-12-08T01:01:00.000Z',
      lockVersion: 0,
    };
    const html = renderToString(<BankingSummary analysis={a} />);
    expect(html).toContain('fetched through the Account Aggregator');
    expect(html).not.toContain('analysing 0');
    expect(failureText('AA_FETCH_FAILED')).toMatch(/could not be fetched through the Account Aggregator/);
  });
});
