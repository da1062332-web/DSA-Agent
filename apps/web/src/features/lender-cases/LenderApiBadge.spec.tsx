// P4-11: what the live status badge of a lender case draws, from plain props, and the calls behind it. Synthetic values only.
import type { LenderCaseApiStatus } from '@dsa/contracts';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
  }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));

import { ApiBadgeView, type ApiBadgeViewProps } from './LenderApiBadge';
import { fetchLenderCaseApiStatus, pushLenderCaseAgain } from './lender-api-status-client';

const status = (over: Partial<LenderCaseApiStatus> = {}): LenderCaseApiStatus => ({
  connected: true,
  provider: 'LENDER_REST',
  environment: 'SANDBOX',
  lastSyncAt: '2026-12-01T10:05:00.000Z',
  lastSyncOutcome: 'UPDATED',
  statusSource: 'LENDER_API',
  lastStatusAt: '2026-12-01T10:05:00.000Z',
  status: 'UNDER_PROCESSING',
  ...over,
});
const view = (over: Partial<ApiBadgeViewProps> = {}) =>
  renderToString(
    <ApiBadgeView
      state="LOADED"
      status={status()}
      error={null}
      mayPush={false}
      pushing={false}
      pushed={false}
      pushError={null}
      onPush={() => {}}
      onRetry={() => {}}
      {...over}
    />,
  ).replace(/<!-- -->/g, '');
const has = (html: string, testId: string) => html.includes(`data-testid="${testId}"`);

describe('P4-11 the case badge on screen', () => {
  it("TEST-LAC-WEB-060 a case fed by its banking partner's API shows the live badge, what that means and when it last synced", () => {
    const html = view();
    expect(has(html, 'lender-case.api-badge')).toBe(true);
    expect(html).toContain('Live from the banking partner&#x27;s API');
    expect(has(html, 'lender-case.api-text')).toBe(true);
    expect(has(html, 'lender-case.api-last-sync')).toBe(true);
    expect(html).toContain('Last synced');
    expect(html).toContain('(status updated)');
    expect(has(html, 'lender-case.api-push')).toBe(false);
  });

  it("TEST-LAC-WEB-061 a case the banking partner's API has nothing to do with shows nothing at all, and so does a read that is still loading", () => {
    expect(view({ status: status({ connected: false, statusSource: 'MANUAL' }) })).toBe('');
    expect(view({ state: 'LOADING', status: null })).toBe('');
    expect(view({ status: null })).toBe('');
  });

  it('TEST-LAC-WEB-062 a failed last sync is said in words, in the explanation and in the last-sync line', () => {
    const html = view({ status: status({ lastSyncOutcome: 'FAILED' }) });
    expect(html).toContain('(failed)');
    expect(html).toContain('failed');
    expect(html).toContain('Live from the banking partner&#x27;s API');
  });

  it('TEST-LAC-WEB-063 push again is a button only when it is allowed; while it runs it says so, once booked it says so and cannot be pressed again', () => {
    const idle = view({ mayPush: true });
    expect(has(idle, 'lender-case.api-push')).toBe(true);
    expect(idle).toContain('Push again');
    const running = view({ mayPush: true, pushing: true });
    expect(running).toContain('Pushing…');
    expect(running).toMatch(
      /<button[^>]*disabled=""[^>]*data-testid="lender-case.api-push"|<button[^>]*data-testid="lender-case.api-push"[^>]*disabled=""/,
    );
    const booked = view({ mayPush: true, pushed: true });
    expect(booked).toContain('Push booked');
    expect(has(booked, 'lender-case.api-pushed')).toBe(true);
    expect(view({ mayPush: true, pushError: 'The banking partner has no active API connection here.' })).toContain(
      'The banking partner has no active API connection here.',
    );
    expect(has(view({ mayPush: true, pushError: 'x' }), 'lender-case.api-push-error')).toBe(true);
  });

  it('TEST-LAC-WEB-064 a failed read is an error with a Retry button, not an empty line', () => {
    const html = view({ state: 'ERROR', status: null, error: 'The server did not answer.' });
    expect(has(html, 'lender-case.api-error')).toBe(true);
    expect(has(html, 'lender-case.api-retry')).toBe(true);
    expect(html).toContain('The server did not answer.');
    expect(html).toContain('Retry');
  });
});

describe('P4-11 the case badge calls', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('TEST-LAC-WEB-065 the status is one GET of the case (encoded), and a push is one POST with the key it was given, so the same click books it once', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(status()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect((await fetchLenderCaseApiStatus('lcs 1/x')).connected).toBe(true);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'http://api.test/v1/lender-cases/lcs%201%2Fx/api-status',
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ queued: true }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await pushLenderCaseAgain('lcs_1', 'idem_push_0001');
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(String(url)).toBe('http://api.test/v1/lender-cases/lcs_1/api-push');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('idem_push_0001');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer test-token');
  });
});
