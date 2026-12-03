// P4-16: what the negative-list screen and its two forms draw, rendered to a string from plain props, the permission gate of the page with the list already in
// the query cache, and the calls it makes. Synthetic values only.
import type { NegativeListEntryResource } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../api/useMe';

const me = vi.hoisted(() => ({ grants: [] as { code: string; scope: string; branchIds: string[] }[] }));
vi.mock('../../api/useMe', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useMe: () => ({ data: { id: 'usr_me', tenantId: 'ten_demo_01', grants: me.grants } as Me }),
}));
vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
  }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));

import { addNegativeEntry, deactivateNegativeEntry, loadNegativeList } from './fraud-client';
import {
  EntryFormView,
  NegativeListPage,
  NegativeListView,
  SwitchOffFormView,
  type NegativeListViewProps,
} from './NegativeListPage';

const entry = (over: Partial<NegativeListEntryResource> = {}): NegativeListEntryResource => ({
  id: 'nlt_1',
  kind: 'MOBILE',
  displayHint: '+91 ****** 3210',
  reason: 'Chargeback fraud',
  source: 'MANUAL',
  active: true,
  deactivatedAt: null,
  deactivatedReason: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  version: 0,
  ...over,
});
const wrap = (node: React.ReactNode) =>
  renderToString(<MemoryRouter>{node}</MemoryRouter>).replace(/<!-- -->/g, '');
const view = (over: Partial<NegativeListViewProps> = {}) =>
  wrap(
    <NegativeListView
      state="LOADED"
      entries={[
        entry(),
        entry({ id: 'nlt_2', kind: 'PAN', displayHint: 'ABCDE****F', reason: 'Identity reuse' }),
        entry({ id: 'nlt_3', kind: 'EMPLOYER', displayHint: 'Acme Traders', source: 'INDUSTRY_LIST' }),
      ]}
      error={null}
      mayManage
      filter={{ status: 'ACTIVE', kind: '' }}
      hasMore={false}
      loadingMore={false}
      onFilter={() => {}}
      onAdd={() => {}}
      onSwitchOff={() => {}}
      onMore={() => {}}
      onRetry={() => {}}
      {...over}
    />,
  );
const has = (html: string, testId: string) => html.includes(`data-testid="${testId}"`);
const disabled = (html: string, testId: string) =>
  new RegExp(
    `<button[^>]*disabled=""[^>]*data-testid="${testId}"|<button[^>]*data-testid="${testId}"[^>]*disabled=""`,
  ).test(html);

describe('P4-16 the negative list screen', () => {
  it('TEST-FRD-WEB-050 each entry shows its kind and masked hint, its reason, when it was added and its state; nothing but a masked form of a number, address or PAN is drawn', () => {
    const html = view();
    expect(has(html, 'fraud.list-page')).toBe(true);
    expect(has(html, 'fraud.entry.nlt_1')).toBe(true);
    expect(html).toContain('Mobile number: +91 ****** 3210');
    expect(html).toContain('PAN: ABCDE****F');
    expect(html).toContain('Employer: Acme Traders');
    expect(html).toContain('Chargeback fraud');
    expect(html).toContain('industry list');
    expect(html).toContain('Active');
    expect(html).not.toMatch(/\d{10}|[A-Z]{5}\d{4}[A-Z]/);
  });

  it('TEST-FRD-WEB-051 add and switch off are for fraud.override only; a switched-off entry says when and why and cannot be switched off again', () => {
    const manager = view();
    expect(has(manager, 'fraud.add')).toBe(true);
    expect(manager).toContain('Switch off');
    const reader = view({ mayManage: false });
    expect(has(reader, 'fraud.add')).toBe(false);
    expect(has(reader, 'fraud.switch-off')).toBe(false);
    const off = view({
      entries: [
        entry({
          active: false,
          deactivatedAt: '2026-12-02T09:00:00.000Z',
          deactivatedReason: 'Cleared by compliance',
        }),
      ],
    });
    expect(off).toContain('Switched off');
    expect(off).toContain('Cleared by compliance');
    expect(has(off, 'fraud.switch-off')).toBe(false);
  });

  it('TEST-FRD-WEB-052 an empty list says so (and says when it is the filter), a failed read is an error with a Retry button, and more is offered only when there is more', () => {
    expect(view({ state: 'EMPTY', entries: [] })).toContain('Nothing is on the list for this filter.');
    expect(view({ state: 'EMPTY', entries: [], filter: { status: 'ALL', kind: '' } })).toContain(
      'Nothing is on the list.',
    );
    const broken = view({ state: 'ERROR', entries: [], error: 'The server did not answer.' });
    expect(has(broken, 'fraud.list-error')).toBe(true);
    expect(has(broken, 'fraud.list-retry')).toBe(true);
    expect(has(broken, 'fraud.list-empty')).toBe(false);
    expect(view({ state: 'LOADING', entries: [] })).toContain('Loading…');
    expect(has(view({ hasMore: true }), 'fraud.more')).toBe(true);
    expect(has(view(), 'fraud.more')).toBe(false);
    expect(disabled(view({ hasMore: true, loadingMore: true }), 'fraud.more')).toBe(true);
  });
});

describe('P4-16 the negative list forms', () => {
  const form = (over: Partial<Parameters<typeof EntryFormView>[0]> = {}) =>
    wrap(
      <EntryFormView
        draft={{ kind: 'MOBILE', value: '', reason: '' }}
        onDraft={() => {}}
        pending={false}
        error={null}
        onSubmit={() => {}}
        onCancel={() => {}}
        {...over}
      />,
    );

  it('TEST-FRD-WEB-053 the add button stays off until the value fits its kind and the reason is plain words; the hint says that only a masked form is kept', () => {
    expect(disabled(form(), 'fraud.entry-submit')).toBe(true);
    expect(
      disabled(form({ draft: { kind: 'MOBILE', value: '98765 43210', reason: 'no' } }), 'fraud.entry-submit'),
    ).toBe(true);
    expect(
      disabled(
        form({ draft: { kind: 'PAN', value: 'ABCDE12345', reason: 'Known defaulter' } }),
        'fraud.entry-submit',
      ),
    ).toBe(true);
    expect(form({ draft: { kind: 'PAN', value: 'ABCDE12345', reason: 'Known defaulter' } })).toContain(
      'five letters, four digits and a letter',
    );
    expect(
      disabled(
        form({ draft: { kind: 'PAN', value: 'ABCDE1234F', reason: 'Known defaulter' } }),
        'fraud.entry-submit',
      ),
    ).toBe(false);
    expect(
      disabled(
        form({ draft: { kind: 'MOBILE', value: '98765 43210', reason: 'Known defaulter' } }),
        'fraud.entry-submit',
      ),
    ).toBe(false);
    expect(form()).toContain('Only a masked form is kept.');
    expect(form({ draft: { kind: 'EMPLOYER', value: '', reason: '' } })).toContain('shown as typed');
  });

  it('TEST-FRD-WEB-054 while it is sent both buttons are off and say so, and an error is shown in its own place', () => {
    const pending = form({
      draft: { kind: 'EMAIL', value: 'someone@example.test', reason: 'Known defaulter' },
      pending: true,
    });
    expect(pending).toContain('Adding…');
    expect(disabled(pending, 'fraud.entry-submit')).toBe(true);
    expect(disabled(pending, 'fraud.entry-cancel')).toBe(true);
    expect(form({ error: 'This is already on the negative list.' })).toContain(
      'data-testid="fraud.entry-error"',
    );
  });

  it('TEST-FRD-WEB-055 switching off names the entry by its masked hint, needs a reason, and says it can be switched on again by adding it', () => {
    const off = (reason: string, over: Partial<Parameters<typeof SwitchOffFormView>[0]> = {}) =>
      wrap(
        <SwitchOffFormView
          entry={entry()}
          reason={reason}
          onReason={() => {}}
          pending={false}
          error={null}
          onSubmit={() => {}}
          onCancel={() => {}}
          {...over}
        />,
      );
    expect(off('')).toContain('Mobile number: +91 ****** 3210');
    expect(off('')).toContain('adding it again switches it back on');
    expect(disabled(off(''), 'fraud.off-submit')).toBe(true);
    expect(disabled(off('ab'), 'fraud.off-submit')).toBe(true);
    expect(disabled(off('cleared by compliance'), 'fraud.off-submit')).toBe(false);
    expect(off('cleared by compliance', { pending: true })).toContain('Switching off…');
    expect(off('cleared by compliance', { error: 'The entry was changed by someone else.' })).toContain(
      'data-testid="fraud.off-error"',
    );
  });
});

describe('P4-16 the negative list page', () => {
  it('TEST-FRD-WEB-056 the page says access is missing without fraud.read, and draws the list (already in the cache) with the add button only for fraud.override', () => {
    const render = (...codes: string[]) => {
      me.grants = codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] }));
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      qc.setQueryData(['negative-list', 'ACTIVE', ''], {
        pages: [{ data: [entry()], meta: { nextCursor: null, limit: 50 } }],
        pageParams: [undefined],
      });
      return wrap(
        <QueryClientProvider client={qc}>
          <NegativeListPage />
        </QueryClientProvider>,
      );
    };
    expect(has(render('application.read'), 'fraud.list-forbidden')).toBe(true);
    const reader = render('fraud.read');
    expect(has(reader, 'fraud.list')).toBe(true);
    expect(reader).toContain('Mobile number: +91 ****** 3210');
    expect(has(reader, 'fraud.add')).toBe(false);
    const manager = render('fraud.read', 'fraud.override');
    expect(has(manager, 'fraud.add')).toBe(true);
    expect(has(manager, 'fraud.switch-off')).toBe(true);
  });
});

describe('P4-16 the negative list calls', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('TEST-FRD-WEB-057 the list is one GET with the filters and the cursor as the API names them', async () => {
    fetchMock.mockResolvedValue(json(200, { data: [entry()], meta: { nextCursor: null, limit: 50 } }));
    await loadNegativeList({ active: true, kind: 'PAN', cursor: 'abc' });
    const first = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(first.pathname).toBe('/v1/fraud/negative-list');
    expect(Object.fromEntries(first.searchParams)).toEqual({
      active: 'true',
      kind: 'PAN',
      cursor: 'abc',
      limit: '50',
    });
    await loadNegativeList({});
    expect(Object.fromEntries(new URL(String(fetchMock.mock.calls[1]![0])).searchParams)).toEqual({
      limit: '50',
    });
    await loadNegativeList({ active: false });
    expect(new URL(String(fetchMock.mock.calls[2]![0])).searchParams.get('active')).toBe('false');
  });

  it('TEST-FRD-WEB-058 adding is one POST with the key it was given, and switching off is one POST with the reason, the version as If-Match and its key', async () => {
    fetchMock.mockResolvedValue(json(201, entry()));
    await addNegativeEntry(
      { kind: 'MOBILE', value: '9876543210', reason: 'Chargeback fraud' },
      'idem_add_0001',
    );
    const [url, add] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://api.test/v1/fraud/negative-list');
    expect(add.method).toBe('POST');
    expect(JSON.parse(add.body as string)).toEqual({
      kind: 'MOBILE',
      value: '9876543210',
      reason: 'Chargeback fraud',
    });
    expect(new Headers(add.headers).get('Idempotency-Key')).toBe('idem_add_0001');
    await deactivateNegativeEntry('nlt 1', 4, 'cleared by compliance', 'idem_off_0001');
    const [offUrl, off] = fetchMock.mock.calls[1]!;
    expect(String(offUrl)).toBe('http://api.test/v1/fraud/negative-list/nlt%201/deactivate');
    expect(off.method).toBe('POST');
    expect(JSON.parse(off.body as string)).toEqual({ reason: 'cleared by compliance' });
    expect(new Headers(off.headers).get('If-Match')).toBe('"4"');
    expect(new Headers(off.headers).get('Idempotency-Key')).toBe('idem_off_0001');
  });
});
