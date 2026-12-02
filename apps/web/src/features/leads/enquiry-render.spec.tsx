// TEST-RSN-W1x: the enquiry panel on the lead page and the Reason lists admin screen render (task P4-01). Synthetic data only.
import type { LeadEnquiryHistoryEntry, ReasonMaster } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { ReasonMastersPanel } from '../configuration/ReasonMastersPanel';
import { EnquiryPanel } from './EnquiryPanel';
import type { LeadResource } from './types';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});
vi.mock('../../shell/display', () => ({ UserName: () => 'Synthetic User' }));

const me = (codes: string[]) =>
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_sneha',
      tenantId: 'ten_test',
      email: 'sneha@example.com',
      displayName: 'Sneha',
      primaryBranchId: 'br_pune',
      queueIds: [],
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      mfaVerifiedAt: null,
    },
    isLoading: false,
    isError: false,
  } as never);

const reason = (
  id: string,
  reasonType: ReasonMaster['reasonType'],
  label: string,
  active = true,
): ReasonMaster => ({
  id,
  reasonType,
  code: id.toUpperCase(),
  label,
  active,
  sortOrder: 10,
  lockVersion: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
});
const reasons = [
  reason('rate', 'NOT_INTERESTED', 'Rate too high'),
  reason('old', 'NOT_INTERESTED', 'Old reason', false),
  reason('cibil', 'DISQUALIFIED', 'Low CIBIL score'),
];
const lead = (over: Partial<LeadResource> = {}) =>
  ({
    id: 'lead_x',
    fullName: 'Synthetic Lead',
    state: 'IN_PROGRESS',
    nextFollowUpAt: null,
    enquiryOutcome: 'NOT_INTERESTED',
    reasonId: 'old',
    lockVersion: 3,
    ...over,
  }) as LeadResource;
const entry: LeadEnquiryHistoryEntry = {
  id: 'leh_1',
  leadId: 'lead_x',
  outcome: 'NOT_INTERESTED',
  reasonId: 'old',
  reasonType: 'NOT_INTERESTED',
  reasonCode: 'OLD',
  reasonLabel: 'Old reason',
  nextFollowUpAt: null,
  note: 'Customer compared rates',
  source: 'CALL_OUTCOME',
  actorId: 'usr_sneha',
  occurredAt: '2026-12-02T05:00:00Z',
};

function render(ui: React.ReactElement, seed: (qc: QueryClient) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(qc);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-RSN-W1 P4-01 screens', () => {
  it('TEST-RSN-W11 the lead shows its outcome with a retired reason marked, the outcome buttons and the thread', () => {
    me(['lead.read', 'lead.update']);
    const html = render(<EnquiryPanel lead={lead()} etag={'"3"'} />, (qc) => {
      qc.setQueryData(['reason-masters', 'all'], reasons);
      qc.setQueryData(['lead-enquiry-history', 'lead_x'], [entry]);
    });
    expect(html).toContain('Not interested');
    expect(html).toContain('Old reason (retired)');
    expect(html).toContain('data-testid="lead.enquiry.outcome.FOLLOW_UP"');
    expect(html).toContain('Customer compared rates');
    expect(html).toContain('Logged call');
  });

  it('TEST-RSN-W12 a reader without lead.update, or a closed lead, gets no outcome buttons', () => {
    me(['lead.read']);
    const seed = (qc: QueryClient) => {
      qc.setQueryData(['reason-masters', 'all'], reasons);
      qc.setQueryData(['lead-enquiry-history', 'lead_x'], []);
    };
    expect(render(<EnquiryPanel lead={lead()} etag={'"3"'} />, seed)).not.toContain('lead.enquiry.outcome.');
    me(['lead.read', 'lead.update']);
    const closed = render(<EnquiryPanel lead={lead({ state: 'CONVERTED' })} etag={'"3"'} />, seed);
    expect(closed).not.toContain('lead.enquiry.outcome.');
    expect(closed).toContain('Nothing recorded yet.');
  });

  it('TEST-RSN-W13 the Reason lists screen shows the list with retired rows, and the add form only to config.manage', () => {
    const seed = (qc: QueryClient) => qc.setQueryData(['reason-masters', 'admin'], { data: reasons });
    me(['config.manage']);
    const admin = render(<ReasonMastersPanel />, seed);
    expect(admin).toContain('Reason lists');
    expect(admin).toContain('data-testid="reasons.row.RATE"');
    expect(admin).toContain('Retired');
    expect(admin).toContain('data-testid="reasons.add"');
    expect(admin).not.toContain('Low CIBIL score');
    me(['lead.read']);
    expect(render(<ReasonMastersPanel />, seed)).not.toContain('data-testid="reasons.add"');
  });
});
