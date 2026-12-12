// P1-04 Lender matches card (owner: Dipanshu). Rendered with the prefill and the latest run already in the query cache, so the inputs,
// the ranked results, the reasons and the Create lender case button can be checked, and the card is hidden without lender_match.run.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { ApiError } from '../../api/client';
import { ApiError as LenderCaseApiError } from '../lender-cases/api';
import {
  CASE_ALREADY_OPEN,
  createCaseErrorText,
  LenderMatchesCard,
  OTHER_CASE_OPEN,
  openCaseFor,
} from './LenderMatchesCard';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const APP = 'app_01JD8Y3Z4K5M6N7P8Q9R0S1T2V';
const BASE = `/v1/applications/${APP}/lender-matches`;
const inputs = {
  requestedAmount: { amount: '1000000.00', currency: 'INR' },
  tenureMonths: 60,
  monthlyIncome: { amount: '60000.00', currency: 'INR' },
  monthlyObligations: { amount: '10000.00', currency: 'INR' },
  ageYears: null,
  pincode: '560034',
  bureauScore: 742,
  collateralValue: null,
  employmentType: 'SALARIED',
  constitution: null,
  vintageMonths: null,
};
const result = (over: Record<string, unknown>) => ({
  rank: 1,
  policyId: 'lpo_A',
  lenderId: 'lnd_A',
  lenderName: 'Banking partner A',
  productVersionId: 'prv_A',
  productName: 'Banking partner A PL',
  outcome: 'ELIGIBLE',
  reasons: [],
  missingFields: [],
  eligibleAmount: { amount: '899100.00', currency: 'INR' },
  limitedBy: 'FOIR',
  emiMin: { amount: '19325.10', currency: 'INR' },
  emiMax: { amount: '20000.00', currency: 'INR' },
  foirBps: 5000,
  processingFee: null,
  rateMinBps: 1050,
  rateMaxBps: 1200,
  ...over,
});
const none = { eligibleAmount: null, limitedBy: null, emiMin: null, emiMax: null, foirBps: null };
const run = {
  id: 'lmr_1',
  applicationId: APP,
  evaluatedAt: '2026-11-27T09:00:00.000Z',
  inputs,
  inputsHash: `sha256:${'0'.repeat(64)}`,
  policyCount: 3,
  eligibleCount: 1,
  results: [
    result({}),
    result({
      rank: 2,
      policyId: 'lpo_D',
      lenderName: 'Banking partner D',
      outcome: 'NEEDS_DATA',
      missingFields: ['collateralValue'],
      ...none,
    }),
    result({
      rank: 3,
      policyId: 'lpo_B',
      lenderName: 'Banking partner B',
      outcome: 'NOT_ELIGIBLE',
      reasons: ['BUREAU_SCORE_BELOW_MIN'],
      ...none,
    }),
  ],
  createdBy: 'usr_1',
};

function setMe(codes: string[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_1',
      permissions: codes,
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
    },
    isPending: false,
  } as unknown as ReturnType<typeof useMeModule.useMe>);
}

function render(latest: unknown = run, cases: { lenderId: string; status: string }[] = []) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['lender-cases', APP], cases);
  qc.setQueryData([BASE, 'inputs'], {
    applicationId: APP,
    inputs,
    sources: { requestedAmount: 'APPLICATION' },
  });
  qc.setQueryData([BASE, 'latest'], latest);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <LenderMatchesCard applicationId={APP} productCategory="PL" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P1-04 Banking partner matches card', () => {
  beforeEach(() => setMe(['lender_match.run', 'lender_case.submit']));

  it('P1-04 a box the file cannot fill keeps what was typed for the last run; a value from the file wins', () => {
    const html = render({
      ...run,
      inputs: { ...inputs, ageYears: 34, requestedAmount: { amount: '5.00', currency: 'INR' } },
    });
    const value = (field: string) =>
      new RegExp(`value="([^"]*)"[^>]*data-testid="lenderMatches.input.${field}"`).exec(html)?.[1] ??
      new RegExp(`data-testid="lenderMatches.input.${field}"[^>]*value="([^"]*)"`).exec(html)?.[1];
    expect(value('ageYears')).toBe('34');
    expect(value('requestedAmount')).toBe('1000000');
    expect(html).toContain('from your last match');
  });

  it('P1-04 a run that had no policy to check says why, instead of an empty table', () => {
    const html = render({ ...run, policyCount: 0, eligibleCount: 0, results: [] });
    expect(html).toContain('No banking partner could be checked');
    expect(html).toContain('lenderMatches.nothingToCheck');
    expect(html).not.toContain('0 of 0');
  });

  it('P1-04 shows the ranked results: amount, EMI band, EMI-to-income, what limited it, and why the others were not matched', () => {
    const html = render();
    expect(html).toContain('data-testid="lenderMatches.card"');
    expect(html).toContain('1 of 3 banking partner policies eligible');
    expect(html).toContain('₹8,99,100.00');
    expect(html).toContain('₹19,325.10 – ₹20,000.00');
    expect(html).toContain('50.00%');
    expect(html).toContain('Limited by the EMI limit');
    expect(html).toContain('Needs: Pledged asset value');
    expect(html).toContain('Credit score below the minimum');
    expect(html).toContain('not an offer or an approval');
  });

  it('P1-04 figures that do not apply to a row are left blank, not shown as "Not set"; a policy with no fee says None', () => {
    const html = render();
    expect(html).not.toContain('Not set');
    expect(html).toContain('None');
    setMe(['lender_match.run']); // no case button: the action cell is empty too
    expect(render()).not.toContain('Not set');
  });

  it('P1-04 only an ELIGIBLE row offers Create banking partner case, and only with lender_case.submit', () => {
    expect(render()).toContain('data-testid="lenderMatches.createCase.lpo_A"');
    expect(render()).not.toContain('lenderMatches.createCase.lpo_B');
    setMe(['lender_match.run']);
    expect(render()).not.toContain('lenderMatches.createCase');
  });

  it('P1-04 a banking partner that already has an open case on this file: the button is disabled and the reason is written out', () => {
    const html = render(run, [{ lenderId: 'lnd_A', status: 'PACKAGE_READY' }]);
    const button = html.match(/<button[^>]*data-testid="lenderMatches\.createCase\.lpo_A"[^>]*>/)?.[0] ?? '';
    expect(button).toContain('disabled');
    expect(html).toContain('data-testid="lenderMatches.createCase.lpo_A.open"');
    expect(html).toContain(CASE_ALREADY_OPEN);
  });

  it('P1-04 a closed case (withdrawn, rejected…) or another banking partner’s open case does not block the button', () => {
    for (const cases of [
      [{ lenderId: 'lnd_A', status: 'WITHDRAWN' }],
      [{ lenderId: 'lnd_OTHER', status: 'SUBMITTED' }],
    ]) {
      const html = render(run, cases);
      const button =
        html.match(/<button[^>]*data-testid="lenderMatches\.createCase\.lpo_A"[^>]*>/)?.[0] ?? '';
      expect(button, JSON.stringify(cases)).not.toContain('disabled');
      expect(html).not.toContain(CASE_ALREADY_OPEN);
    }
  });

  it('P1-04 openCaseFor counts exactly the statuses the one-open-case-per-banking-partner rule counts', () => {
    const open = [
      'DRAFT',
      'PACKAGE_READY',
      'SUBMITTED',
      'UNDER_PROCESSING',
      'QUERY_RAISED',
      'QUERY_RESPONDED',
    ];
    const closed = [
      'SANCTIONED',
      'REJECTED',
      'WITHDRAWN',
      'SANCTION_EXPIRED',
      'SANCTION_CANCELLED',
      'CLOSED',
    ];
    for (const status of open)
      expect(openCaseFor([{ lenderId: 'lnd_A', status }], 'lnd_A'), status).toBeDefined();
    for (const status of closed)
      expect(openCaseFor([{ lenderId: 'lnd_A', status }], 'lnd_A'), status).toBeUndefined();
  });

  it('P1-04 when another banking partner already has the file and parallel attempts are off, the reason is plain words with no case id', () => {
    const refused = new ApiError(
      'ACTIVE_CASE_EXISTS',
      409,
      'Parallel banking partner attempts are not permitted. Active case lcs_01SYNTHETIC0000000000000 exists.',
    );
    expect(createCaseErrorText(refused)).toBe(OTHER_CASE_OPEN);
    expect(createCaseErrorText(refused)).not.toMatch(/lcs_/);
    // The lender-case client's own error class, which is what the button really gets.
    const fromCaseClient = new LenderCaseApiError('ACTIVE_CASE_EXISTS', refused.message, 409);
    expect(createCaseErrorText(fromCaseClient)).toBe(OTHER_CASE_OPEN);
    // Any other refusal keeps the shared wording.
    expect(createCaseErrorText(new Error('No current empanelment.'))).toBe('No current empanelment.');
  });

  it('P1-04 the inputs are prefilled and say where they came from; no run yet shows the empty state', () => {
    const html = render(null);
    expect(html).toContain('data-testid="lenderMatches.input.requestedAmount"');
    expect(html).toContain('value="1000000"');
    expect(html).toContain('from the application');
    expect(html).toContain('data-testid="lenderMatches.run"');
    expect(html).toContain('No match has been run for this application yet.');
  });

  it('P1-04 without lender_match.run the card is not shown', () => {
    setMe(['application.read', 'application.update']);
    expect(render()).toBe('');
  });

  it('TC-WF3-014 a Not eligible row offers Override only with eligibility.override; an ELIGIBLE row never does', () => {
    setMe(['lender_match.run', 'eligibility.override']);
    expect(render()).toContain('data-testid="lenderMatches.override.lpo_B"');
    expect(render()).not.toContain('data-testid="lenderMatches.override.lpo_A"');
    setMe(['lender_match.run', 'lender_case.submit']);
    expect(render()).not.toContain('lenderMatches.override.lpo_B');
  });

  it('TC-WF3-014 an overridden row shows "Manager override" with the reason on hover, and offers no second override', () => {
    setMe(['lender_match.run', 'eligibility.override']);
    const overridden = {
      ...run,
      results: run.results.map((r) =>
        r.policyId === 'lpo_B'
          ? {
              ...r,
              override: {
                reason: 'Salary account with us',
                overriddenBy: 'usr_2',
                overriddenAt: '2026-12-05T00:00:00.000Z',
              },
            }
          : r,
      ),
    };
    const html = render(overridden);
    expect(html).toContain('data-testid="lenderMatches.overridden.lpo_B"');
    expect(html).toContain('Manager override');
    expect(html).not.toContain('data-testid="lenderMatches.override.lpo_B"');
    // The rule result is untouched: the outcome still reads Not eligible and the count is unchanged.
    expect(html).toContain('Not eligible');
    expect(html).toContain('1 of 3 banking partner policies eligible');
  });
});
