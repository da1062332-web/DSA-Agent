// TEST-LEAD-P301-W1x: the call queue screen and the telecaller buttons render (task P3-01). Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { CallQueuePage } from './CallQueuePage';
import { TelecallerActions } from './TelecallerActions';
import type { LeadResource } from './types';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const lead = (id: string, over: Partial<LeadResource> = {}): LeadResource =>
  ({
    id,
    fullName: `Synthetic ${id}`,
    mobileMasked: '+91******3210',
    state: 'NEW',
    priority: 'MEDIUM',
    contactAttempts: 0,
    nextFollowUpAt: null,
    preferredLanguage: 'MR',
    pincode: '411045',
    ownerUserId: 'usr_sneha',
    ownerQueueId: null,
    lockVersion: 0,
    createdAt: '2026-12-01T04:00:00Z',
    ...over,
  }) as LeadResource;

function render(ui: React.ReactElement, leads?: LeadResource[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (leads)
    qc.setQueryData(['leads', 'call-queue'], { data: leads, meta: { nextCursor: null, limit: 200 } });
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-LEAD-P301-W1 call queue rendering', () => {
  beforeEach(() => {
    vi.mocked(useMeModule.useMe).mockReturnValue({
      data: {
        id: 'usr_sneha',
        tenantId: 'ten_test',
        email: 'sneha@example.com',
        displayName: 'Sneha',
        primaryBranchId: 'br_pune',
        queueIds: ['wq_mr'],
        grants: [{ code: 'lead.update', scope: 'OWN', branchIds: [] }],
        mfaVerifiedAt: null,
      },
      isLoading: false,
      isError: false,
    } as never);
  });

  it('TEST-LEAD-P301-W11 lists own and queued leads with language and a Log call button, and offers Next lead', () => {
    const html = render(<CallQueuePage />, [
      lead('lead_own'),
      lead('lead_queued', { ownerUserId: null, ownerQueueId: 'wq_mr', preferredLanguage: 'HI' }),
      lead('lead_other', { ownerUserId: 'usr_amit' }),
    ]);
    expect(html).toContain('Call queue');
    expect(html).toContain('data-testid="leads.call-queue.next"');
    expect(html).toContain('Synthetic lead_own');
    expect(html).toContain('Synthetic lead_queued');
    expect(html).not.toContain('Synthetic lead_other');
    expect(html).toContain('Marathi');
    expect(html).toContain('Hindi');
    expect(html).toContain('In queue');
    expect(html).toContain('data-testid="leads.call-queue.log.lead_own"');
  });

  it('TEST-LEAD-P301-W12 an empty queue says so', () => {
    const html = render(<CallQueuePage />, []);
    expect(html).toContain('Nothing to call right now.');
  });

  it('TEST-LEAD-P301-W13 an open lead shows Call and Hand over to RM but no separate Log call; a converted one shows none', () => {
    const noop = () => undefined;
    const open = render(
      <TelecallerActions
        lead={lead('lead_x')}
        etag={'"0"'}
        onLogged={noop}
        onHandedOver={noop}
        onError={noop}
      />,
    );
    expect(open).toContain('data-testid="leads.action.call"');
    expect(open).not.toContain('data-testid="leads.action.log-call"');
    expect(open).toContain('Hand over to RM');
    const closed = render(
      <TelecallerActions
        lead={lead('lead_y', { state: 'CONVERTED' })}
        etag={'"3"'}
        onLogged={noop}
        onHandedOver={noop}
        onError={noop}
      />,
    );
    expect(closed).not.toContain('Hand over to RM');
  });

  it('TEST-LEAD-CONVNOW-30 an interested lead shows no Call button but keeps Hand over to RM', () => {
    const noop = () => undefined;
    const html = render(
      <TelecallerActions
        lead={lead('lead_z')}
        etag={'"0"'}
        onLogged={noop}
        onHandedOver={noop}
        onError={noop}
        showCall={false}
      />,
    );
    expect(html).not.toContain('data-testid="leads.action.call"');
    expect(html).toContain('Hand over to RM');
  });
});
