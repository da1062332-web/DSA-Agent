// P4-11: what the lender API connection card draws, rendered to a string from plain props (no network, no query client), the permission gate of the container
// with the connection already in the query cache, and the calls it makes. Synthetic values only.
import type { LenderApiConnectionResource } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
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

import {
  ConnectionCardView,
  LenderApiConnectionCard,
  type ConnectionCardViewProps,
} from './LenderApiConnectionCard';
import {
  loadLenderApiConnection,
  saveLenderApiConnection,
  testLenderApiConnection,
} from './lender-api-client';
import { toPutBody, draftFrom } from './lender-api';

const resource = (over: Partial<LenderApiConnectionResource> = {}): LenderApiConnectionResource => ({
  id: 'lac_1',
  lenderId: 'lnd_1',
  provider: 'LENDER_REST',
  environment: 'SANDBOX',
  credentialsRef: 'vault://tenants/ten_demo_01/sandbox/lender-x/credentials',
  config: { apiEndpoint: 'https://api.lender-x.example.test' },
  statusMap: { Approved: 'SANCTIONED', 'In Process': 'UNDER_PROCESSING' },
  active: true,
  webhookPath: '/public/v1/lender-api/webhooks/lw_abcdefghijklmnopqrstuvwxyz',
  lastSyncAt: '2026-12-01T10:05:00.000Z',
  lastSyncOutcome: 'UPDATED',
  version: 2,
  ...over,
});
const view = (over: Partial<ConnectionCardViewProps> = {}) =>
  renderToString(
    <ConnectionCardView
      state="LOADED"
      resource={resource()}
      error={null}
      mayManage
      testing={false}
      testResult={null}
      testError={null}
      apiBase="https://api.dsa.example.test"
      onEdit={() => {}}
      onTest={() => {}}
      onRetry={() => {}}
      {...over}
    />,
  ).replace(/<!-- -->/g, '');
const has = (html: string, testId: string) => html.includes(`data-testid="${testId}"`);

describe('P4-11 banking partner API connection card', () => {
  it("TEST-LAC-WEB-040 a connection shows its state, provider, environment, address, what the banking partner's words mean, and the webhook address in full", () => {
    const html = view();
    for (const id of [
      'lenderApi.card',
      'lenderApi.status',
      'lenderApi.provider',
      'lenderApi.environment',
      'lenderApi.endpoint',
      'lenderApi.webhook',
      'lenderApi.map',
      'lenderApi.last-sync',
    ]) {
      expect(has(html, id), id).toBe(true);
    }
    expect(html).toContain('Active');
    expect(html).toContain('Banking partner REST API');
    expect(html).toContain('Sandbox');
    expect(html).toContain('https://api.lender-x.example.test');
    expect(html).toContain(
      'https://api.dsa.example.test/public/v1/lender-api/webhooks/lw_abcdefghijklmnopqrstuvwxyz',
    );
    expect(html).toContain('Approved');
    expect(html).toContain('→ Sanctioned');
    expect(html).toContain('→ Under processing');
    expect(html).toContain('Last synced');
    // A credential is never drawn, only a reference exists and it is not shown either.
    expect(html).not.toContain('vault://');
    expect(html).not.toMatch(/apiKey|apiSecret|password|Bearer/);
  });

  it('TEST-LAC-WEB-041 a switched-off connection says so, a failed sync is flagged, and a connection without words says it cannot be switched on', () => {
    expect(view({ resource: resource({ active: false }) })).toContain('Switched off');
    const failed = view({ resource: resource({ lastSyncOutcome: 'FAILED' }) });
    expect(failed).toContain('(failed)');
    expect(has(view({ resource: resource({ active: false, statusMap: {} }) }), 'lenderApi.map-empty')).toBe(
      true,
    );
    expect(view({ resource: resource({ lastSyncAt: null, lastSyncOutcome: null }) })).toContain(
      'Never synced.',
    );
  });

  it('TEST-LAC-WEB-042 the buttons follow the permission: manage sees add, edit and test, read sees none of them', () => {
    const manage = view();
    expect(has(manage, 'lenderApi.edit')).toBe(true);
    expect(has(manage, 'lenderApi.test')).toBe(true);
    expect(manage).toContain('Edit connection');
    const reader = view({ mayManage: false });
    expect(has(reader, 'lenderApi.edit')).toBe(false);
    expect(has(reader, 'lenderApi.test')).toBe(false);
    expect(has(reader, 'lenderApi.status')).toBe(true);
    const empty = view({ state: 'EMPTY', resource: null });
    expect(has(empty, 'lenderApi.empty')).toBe(true);
    expect(empty).toContain('Add connection');
    expect(has(empty, 'lenderApi.test')).toBe(false);
    expect(has(view({ state: 'EMPTY', resource: null, mayManage: false }), 'lenderApi.edit')).toBe(false);
  });

  it('TEST-LAC-WEB-043 a failed read is an error with a Retry button, never an empty card; a test in progress disables its button', () => {
    const broken = view({ state: 'ERROR', resource: null, error: 'The server did not answer.' });
    expect(has(broken, 'lenderApi.error')).toBe(true);
    expect(has(broken, 'lenderApi.retry')).toBe(true);
    expect(broken).toContain('The server did not answer.');
    expect(broken).toContain('Retry');
    expect(has(broken, 'lenderApi.empty')).toBe(false);
    expect(has(broken, 'lenderApi.edit')).toBe(false);
    expect(view({ state: 'LOADING', resource: null })).toContain('Loading…');
    const testing = view({ testing: true });
    expect(testing).toContain('Testing…');
    expect(testing).toMatch(
      /<button[^>]*disabled=""[^>]*data-testid="lenderApi.test"|<button[^>]*data-testid="lenderApi.test"[^>]*disabled=""/,
    );
  });

  it('TEST-LAC-WEB-044 the answer of the test button is shown as one sentence, healthy or not, and its error in its own place', () => {
    const ok = view({
      testResult: {
        healthy: true,
        message: 'The banking partner API answers.',
        latencyMs: 31,
        checkedAt: '2026-12-01T10:06:00Z',
      },
    });
    expect(has(ok, 'lenderApi.test-result')).toBe(true);
    expect(ok).toContain('The banking partner API answers (31 ms).');
    const down = view({
      testResult: {
        healthy: false,
        message: 'The banking partner API answered HTTP 503.',
        latencyMs: 5,
        checkedAt: '2026-12-01T10:06:00Z',
      },
    });
    expect(down).toContain('did not pass the test');
    const err = view({ testError: 'The banking partner API connector is not available.' });
    expect(has(err, 'lenderApi.test-error')).toBe(true);
    expect(has(view(), 'lenderApi.test-result')).toBe(false);
  });

  it('TEST-LAC-WEB-045 the container draws nothing for someone who may not read integrations, and the card for someone who may (the connection already in the cache)', () => {
    const render = (...codes: string[]) => {
      me.grants = codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] }));
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      qc.setQueryData(['lender-api-connection', 'lnd_1'], { resource: resource() });
      return renderToString(
        <QueryClientProvider client={qc}>
          <LenderApiConnectionCard lenderId="lnd_1" />
        </QueryClientProvider>,
      );
    };
    expect(render('lender.read')).toBe('');
    const reader = render('integration.read');
    expect(has(reader, 'lenderApi.card')).toBe(true);
    expect(has(reader, 'lenderApi.edit')).toBe(false);
    const manager = render('integration.manage');
    expect(has(manager, 'lenderApi.edit')).toBe(true);
    expect(manager).toContain('http://api.test/public/v1/lender-api/webhooks/lw_abcdefghijklmnopqrstuvwxyz');
  });
});

describe('P4-11 banking partner API connection calls', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
  const notFound = () =>
    json(404, {
      error: {
        code: 'NOT_FOUND',
        message: 'This banking partner has no API connection.',
        httpStatus: 404,
        correlationId: 'c',
        details: [],
        retryable: false,
      },
    });

  it('TEST-LAC-WEB-046 a banking partner with no connection reads as none (404 is not an error); any other failure is thrown for the card to show with a Retry', async () => {
    fetchMock.mockResolvedValueOnce(notFound());
    expect(await loadLenderApiConnection('lnd 1/x')).toEqual({ resource: null });
    expect(String(fetchMock.mock.calls[0]![0])).toBe('http://api.test/v1/lenders/lnd%201%2Fx/api-connection');
    fetchMock.mockResolvedValueOnce(json(200, resource(), { ETag: '"2"' }));
    expect((await loadLenderApiConnection('lnd_1')).resource?.version).toBe(2);
    fetchMock.mockResolvedValueOnce(
      json(503, {
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'Down.',
          httpStatus: 503,
          correlationId: 'c',
          details: [],
          retryable: true,
        },
      }),
    );
    await expect(loadLenderApiConnection('lnd_1')).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });

  it('TEST-LAC-WEB-047 saving sends the body of the form with the version it was loaded at (none when it creates), and the test sends the key it was given', async () => {
    fetchMock.mockResolvedValue(json(200, resource({ version: 3 })));
    const body = toPutBody(draftFrom(resource(), 'ten_demo_01'));
    await saveLenderApiConnection('lnd_1', body, 2);
    const [, update] = fetchMock.mock.calls[0]!;
    expect(update.method).toBe('PUT');
    expect(new Headers(update.headers).get('If-Match')).toBe('"2"');
    expect(JSON.parse(update.body as string)).toEqual(body);
    await saveLenderApiConnection('lnd_1', body, null);
    expect(new Headers(fetchMock.mock.calls[1]![1].headers).get('If-Match')).toBeNull();
    fetchMock.mockResolvedValue(
      json(200, { healthy: true, message: 'ok', latencyMs: 4, checkedAt: '2026-12-01T10:06:00Z' }),
    );
    await testLenderApiConnection('lnd_1', 'idem_test_0001');
    const [url, test] = fetchMock.mock.calls[2]!;
    expect(String(url)).toBe('http://api.test/v1/lenders/lnd_1/api-connection/test');
    expect(test.method).toBe('POST');
    expect(new Headers(test.headers).get('Idempotency-Key')).toBe('idem_test_0001');
    expect(new Headers(test.headers).get('Authorization')).toBe('Bearer test-token');
  });
});
