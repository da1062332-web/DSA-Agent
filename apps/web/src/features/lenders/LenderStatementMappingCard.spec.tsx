// P2-02 statement mapping card (owner: Devyani). Rendered with the mapping already in the query cache, so what each
// state of the card says can be checked: a lender with a stated format, a lender with none, and a user whose save
// the API would refuse.
import type { LenderStatementMappingResponse } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { LenderStatementMappingCard } from './LenderStatementMappingCard';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const LENDER = 'lnd_1';
const PATH = `/v1/lenders/${LENDER}/statement-mapping`;
const saved: LenderStatementMappingResponse = {
  id: 'lsm_1',
  lenderId: LENDER,
  columnMap: {
    'Loan A/c': 'loanAccount',
    Borrower: 'customerName',
    'Disbursed Amt': 'disbursedAmount',
    Payout: 'commissionAmount',
    'Paid On': 'paidOn',
  },
  dateFormat: 'DD-MM-YYYY',
  negativeNotation: 'BRACKETS',
  hasHeaderRow: true,
  sheetName: null,
  version: 3,
  lastImportAt: null,
  lockVersion: 2,
};

function setMe(codes: string[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: { id: 'usr_1', grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })) },
    isPending: false,
  } as unknown as ReturnType<typeof useMeModule.useMe>);
}

function render(mapping: LenderStatementMappingResponse | null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData([PATH], mapping);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <LenderStatementMappingCard lenderId={LENDER} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P2-02 lender statement mapping card', () => {
  beforeEach(() => setMe(['finance.reconcile']));

  it('TEST-WEB-REC-10 a stated format is shown field by field, with the reversal notation spelled out', () => {
    const html = render(saved);
    expect(html).toContain('Commission paid');
    expect(html).toContain('Payout');
    expect(html).toContain('DD-MM-YYYY');
    // The notation is the field most easily got wrong, so the card shows an example rather than the enum name.
    expect(html).toContain('(1,234.00)');
    expect(html).toContain('Edit format');
  });

  it('TEST-WEB-REC-11 a lender with no format stated says so, and says what happens meanwhile', () => {
    const html = render(null);
    expect(html).toContain('No format stated');
    expect(html).toContain('guessing');
    expect(html).toContain('State the format');
  });

  it('TEST-WEB-REC-12 the card is not shown to someone whose save the API would refuse', () => {
    // GET and PUT both check finance.reconcile, so showing this to an admin without it offers a 403.
    setMe(['config.manage', 'lender.manage']);
    expect(render(saved)).toBe('');
  });
});
