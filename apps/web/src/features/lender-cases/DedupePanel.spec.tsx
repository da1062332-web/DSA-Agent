// P4-03 (Bhushan): the Dedupe tab of a lender case. Synthetic data only.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DedupeResult } from '@dsa/contracts';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DedupePanel, dedupeQueryKey } from './DedupePanel';
import * as useMeModule from '../../api/useMe';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const CASE = 'lc_01JP403WEBCASE00000000000';
const RESULTS: DedupeResult[] = [
  {
    id: 'ddr_01JP403WEBRES000000000001',
    source: 'LENDER',
    subjectType: 'LENDER_CASE',
    subjectId: CASE,
    lenderCaseId: CASE,
    lenderId: 'lnd_web',
    outcome: 'MATCH',
    matchReasons: [],
    matchedIds: [],
    referenceMasked: '****2345',
    note: 'Lender portal answer',
    checkedAt: '2026-12-03T10:00:00.000Z',
    recordedBy: 'usr_web',
  },
  {
    id: 'ddr_01JP403WEBRES000000000002',
    source: 'INTERNAL',
    subjectType: 'LEAD',
    subjectId: 'lead_web_new',
    lenderCaseId: null,
    lenderId: null,
    outcome: 'MATCH',
    matchReasons: ['NAME_BIRTH_YEAR_PINCODE'],
    matchedIds: ['lead_web_old'],
    referenceMasked: null,
    note: null,
    checkedAt: '2026-12-02T10:00:00.000Z',
    recordedBy: 'usr_web',
  },
];

function render(status = 'SUBMITTED') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(dedupeQueryKey(CASE), RESULTS);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DedupePanel caseId={CASE} lenderId="lnd_web" status={status} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P4-03 lender case dedupe tab', () => {
  const mockUseMe = vi.mocked(useMeModule.useMe);
  const grant = (codes: string[]) =>
    mockUseMe.mockReturnValue({
      data: {
        id: 'usr_web',
        tenantId: 'ten_web',
        email: 'web@example.com',
        displayName: 'Web User',
        primaryBranchId: null,
        queueIds: [],
        grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
        mfaVerifiedAt: null,
      },
      isLoading: false,
      isError: false,
    } as any);
  beforeEach(() => vi.clearAllMocks());

  it('TEST-DDP-WEB-01 lists every match for the deal with the reason, and the lender reference only masked', () => {
    grant(['lender_case.read']);
    const html = render();
    expect(html).toContain('lender-case.dedupe.results');
    expect(html).toContain('****2345');
    expect(html).toContain('Same name, birth year and pincode');
    expect(html).toContain('/leads/lead_web_old');
    expect(html).toContain('CRM');
  });

  it('TEST-DDP-WEB-02 only lender_case.update_status sees the form, and never on a withdrawn case', () => {
    grant(['lender_case.read']);
    expect(render()).not.toContain('lender-case.dedupe.submit');
    grant(['lender_case.read', 'lender_case.update_status']);
    const html = render();
    expect(html).toContain('lender-case.dedupe.submit');
    expect(html).toContain('lender-case.dedupe.reference');
    expect(html).toContain('lender-case.dedupe.outcome');
    expect(render('WITHDRAWN')).not.toContain('lender-case.dedupe.submit');
  });
});
