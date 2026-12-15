// TEST-LEAD-CONVNOW-4x: what the lead page shows for a lead that has already said yes (2026-12-15). Rendering is static (no browser).
// Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
  }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));
vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

import * as useMeModule from '../../api/useMe';
import { LeadDetail } from './LeadDetail';
import type { LeadResource } from './types';

const lead = (over: Partial<LeadResource> = {}): LeadResource => ({
  id: 'lead_x',
  branchId: 'br_pune',
  fullName: 'Synthetic Lead',
  mobileMasked: '+91 ****** 3210',
  emailMasked: 's***d@example.com',
  productCategory: 'PL',
  indicativeAmount: { amount: '400000.00', currency: 'INR' },
  pincode: '411001',
  preferredLanguage: 'MR',
  source: 'WEBSITE',
  subSource: 'APPLY_LINK',
  campaign: null,
  utm: null,
  connectorId: null,
  referredAt: null,
  state: 'NEW',
  subStageId: null,
  ownerUserId: 'usr_owner',
  ownerQueueId: null,
  priority: 'MEDIUM',
  customerId: null,
  mergedIntoId: null,
  duplicateFlag: 'NONE',
  tags: [],
  nextFollowUpAt: null,
  contactAttempts: 0,
  qualMonthlyIncome: null,
  qualApplicantType: null,
  qualRequestedAmount: null,
  disqualificationReason: null,
  lockVersion: 0,
  createdAt: '2026-12-15T00:00:00Z',
  updatedAt: '2026-12-15T00:00:00Z',
  ...over,
});

const ALL = ['lead.read', 'lead.update', 'lead.qualify', 'application.create'];

function page(seed: LeadResource, codes: string[] = ALL) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_test',
      tenantId: 'ten_test',
      email: 'user@example.com',
      displayName: 'Test User',
      primaryBranchId: 'br_pune',
      queueIds: [],
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      mfaVerifiedAt: null,
    },
    isLoading: false,
    isError: false,
  } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['lead', seed.id], { lead: seed, etag: `"${seed.lockVersion}"` });
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/leads/lead_x']}>
        <Routes>
          <Route path="/leads/:id" element={<LeadDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-LEAD-CALLS-5 the Calls panel on the lead page (no calling system is connected)', () => {
  it('TEST-LEAD-CALLS-50 a converted lead has no Call button; the panel says it is not called from here', () => {
    const html = page(lead({ state: 'CONVERTED', customerId: 'cus_x' }));
    expect(html).toContain('data-testid="telephony.panel"');
    expect(html).not.toContain('data-testid="telephony.call"');
    expect(html).not.toContain('data-testid="leads.show-number"');
    expect(html).toContain('This lead is converted, so it is not called from here.');
    expect(html).not.toContain('Your phone');
    expect(html).not.toContain('not set up for calling');
  });

  it('TEST-LEAD-CALLS-51 an open lead gets Show number in the panel, and still no click-to-call', () => {
    const html = page(lead({ source: 'WALK_IN', subSource: null, state: 'IN_PROGRESS' }));
    expect(html).toContain('data-testid="leads.show-number"');
    expect(html).not.toContain('data-testid="telephony.call"');
    expect(html).not.toContain('is not called from here');
  });

  it('TEST-LEAD-CALLS-52 an interested lead (Convert instead of Call at the top) still shows its number in the panel', () => {
    const html = page(lead());
    expect(html).toContain('data-testid="lead.action.convert-now"');
    expect(html).toContain('data-testid="leads.show-number"');
  });

  it('TEST-LEAD-CALLS-53 without lead.update there is no Show number, since the number is not revealed to that user', () => {
    const html = page(lead({ state: 'IN_PROGRESS' }), ['lead.read']);
    expect(html).not.toContain('data-testid="leads.show-number"');
    expect(html).not.toContain('data-testid="telephony.call"');
  });
});

describe('TEST-LEAD-CONVNOW-4 lead page for an interested lead', () => {
  it('TEST-LEAD-CONVNOW-40 an apply-link lead in New shows Convert to Loan Application, with no Call, Log call or Qualify', () => {
    const html = page(lead());
    expect(html).toContain('data-testid="lead.action.convert-now"');
    expect(html).toContain('Convert to Loan Application');
    expect(html).not.toContain('data-testid="leads.action.call"');
    expect(html).not.toContain('leads.action.log-call');
    expect(html).not.toContain('data-testid="lead.action.qualify"');
    expect(html).toContain('data-testid="lead.action.edit"');
  });

  it('TEST-LEAD-CONVNOW-41 a lead marked Interested by a call is treated the same', () => {
    const html = page(
      lead({
        source: 'PHONE',
        subSource: 'CALLING_LIST',
        enquiryOutcome: 'INTERESTED',
        state: 'IN_PROGRESS',
      }),
    );
    expect(html).toContain('data-testid="lead.action.convert-now"');
    expect(html).not.toContain('data-testid="leads.action.call"');
  });

  it('TEST-LEAD-CONVNOW-42 an interested lead that is Qualified shows the usual Convert, not the new button, and no Call', () => {
    const html = page(lead({ state: 'QUALIFIED', qualApplicantType: 'SALARIED' }));
    expect(html).toContain('data-testid="lead.action.convert"');
    expect(html).not.toContain('lead.action.convert-now');
    expect(html).not.toContain('data-testid="leads.action.call"');
  });

  it('TEST-LEAD-CONVNOW-43 a lead that has not said yes keeps Call, and gets no Convert before it is qualified', () => {
    const html = page(lead({ source: 'WALK_IN', subSource: null, state: 'IN_PROGRESS' }));
    expect(html).toContain('data-testid="leads.action.call"');
    expect(html).not.toContain('lead.action.convert-now');
    expect(html).toContain('data-testid="lead.action.qualify"');
  });

  it('TEST-LEAD-CONVNOW-44 without application.create the user cannot convert, so an apply-link lead keeps Call', () => {
    const html = page(lead(), ['lead.read', 'lead.update', 'lead.qualify']);
    expect(html).toContain('data-testid="leads.action.call"');
    expect(html).not.toContain('lead.action.convert-now');
  });
});
