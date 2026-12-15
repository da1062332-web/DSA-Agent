// TC-WF3-005 the customer page's Edit Profile button. Rendered on the server with the customer seeded, so no network is used.
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { CustomerDetailPage } from './CustomerDetailPage';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const ID = 'cust_ui_5';
const mockUseMe = vi.mocked(useMeModule.useMe);
const grant = (codes: string[]) =>
  mockUseMe.mockReturnValue({
    data: {
      id: 'usr_1',
      tenantId: 'ten_1',
      email: 'user@example.com',
      displayName: 'User',
      primaryBranchId: null,
      queueIds: [],
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
    },
  } as never);

function render(seedStatus: 'ACTIVE' | 'INACTIVE' = 'ACTIVE', over: Record<string, unknown> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['customer', ID], {
    customer: {
      id: ID,
      fullName: 'Synthetic Customer',
      status: seedStatus,
      homeBranchId: null,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
      ...over,
    },
    etag: '"1"',
  } as never);
  return renderToString(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/customers/${ID}`]}>
        <Routes>
          <Route path="/customers/:id" element={<CustomerDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TC-WF3-005 customer page: Edit Profile', () => {
  it('TC-WF3-005 the relationship manager (customer.update) sees Edit Profile, which points to the profile fields', () => {
    grant(['customer.read', 'customer.update']);
    const html = render();
    expect(html).toContain('customer.edit-profile');
    expect(html).toContain('Edit Profile');
    expect(html).toContain('customer.edit-name-branch');
  });

  it('TC-WF3-007 the page offers jump links to Consents and Applications, and Applications only with application.read', () => {
    grant(['customer.read', 'application.read']);
    const withApps = render();
    expect(withApps).toContain('customer.section.consents');
    expect(withApps).toContain('customer.section.applications');

    grant(['customer.read']);
    const withoutApps = render();
    expect(withoutApps).toContain('customer.section.consents');
    expect(withoutApps).not.toContain('customer.section.applications');
  });

  it('TC-WF3-005 a user without customer.update does not see Edit Profile', () => {
    grant(['customer.read']);
    const html = render();
    expect(html).not.toContain('customer.edit-profile');
    expect(html).not.toContain('customer.edit-name-branch');
  });

  it('TEST-CUST-PHONE-WEB-01 a user with customer.update sees Show number beside the masked mobile, and the page never holds the full number', () => {
    grant(['customer.read', 'customer.update']);
    const html = render('ACTIVE', { primaryMobileMasked: '+91 ******3210' });
    expect(html).toContain('data-testid="customer.show-number"');
    expect(html).toContain('Show number');
    expect(html).not.toMatch(/\d{10}/);
  });

  it('TEST-CUST-PHONE-WEB-02 without customer.update, without a mobile, or for a customer that is not active, there is no Show number', () => {
    grant(['customer.read']);
    expect(render('ACTIVE', { primaryMobileMasked: '+91 ******3210' })).not.toContain('customer.show-number');
    grant(['customer.read', 'customer.update']);
    expect(render('ACTIVE')).not.toContain('customer.show-number');
    expect(render('INACTIVE', { primaryMobileMasked: '+91 ******3210' })).not.toContain(
      'customer.show-number',
    );
  });

  it('removes the Calls / call log panel from Customer Profile and keeps the Bank Account jump link', () => {
    grant(['customer.read', 'customer.update', 'telephony.call', 'call_recording.read']);
    const html = render();
    expect(html).not.toContain('telephony.panel');
    expect(html).toContain('customer.section.bank-account');
  });
});
