// P4-16: what the Risk card and the override form draw, rendered to a string from plain props (no network, no query client), the permission gate of the
// container with the check already in the query cache, and the calls it makes. Synthetic values only.
import type { FraudCheckResource } from '@dsa/contracts';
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

import { loadLatestFraudCheck, overrideFraudCheck, runFraudCheck } from './fraud-client';
import { OverrideFormView, RiskCard, RiskCardView, type RiskCardViewProps } from './RiskCard';

const check = (over: Partial<FraudCheckResource> = {}): FraudCheckResource => ({
  id: 'frc_1',
  applicationId: 'app_1',
  trigger: 'MANUAL',
  status: 'COMPLETE',
  band: 'HIGH',
  internalBand: 'HIGH',
  vendor: { status: 'NOT_CONFIGURED', provider: null, band: null, reference: null },
  hits: [
    {
      code: 'SAME_MOBILE',
      severity: 'HIGH',
      count: 2,
      reason: 'The same mobile number is on 2 other applications in the last 30 days.',
    },
    {
      code: 'NAME_MISMATCH',
      severity: 'MEDIUM',
      count: 60,
      reason: 'The name used for the PAN check matches the registered name only 60 out of 100.',
    },
  ],
  holdApplied: true,
  cleared: false,
  suppressedByCheckId: null,
  override: null,
  checkedAt: '2026-12-02T10:00:00.000Z',
  version: 0,
  ...over,
});
const view = (over: Partial<RiskCardViewProps> = {}) =>
  renderToString(
    <RiskCardView
      state="LOADED"
      check={check()}
      error={null}
      mayRun
      mayOverride
      running={false}
      runError={null}
      onRun={() => {}}
      onOverride={() => {}}
      onRetry={() => {}}
      formatTime={() => '2 Dec 2026, 3:30 pm'}
      {...over}
    />,
  ).replace(/<!-- -->/g, '');
const has = (html: string, testId: string) => html.includes(`data-testid="${testId}"`);

describe('P4-16 the Risk card', () => {
  it('TEST-FRD-WEB-020 a HIGH check shows its band, when it was checked, what it means, each hit with its reason, what the vendor said, and the override', () => {
    const html = view();
    for (const id of [
      'fraud.card',
      'fraud.band',
      'fraud.checked-at',
      'fraud.explanation',
      'fraud.hits',
      'fraud.hit.SAME_MOBILE',
      'fraud.hit.NAME_MISMATCH',
      'fraud.vendor',
      'fraud.run',
      'fraud.override',
    ]) {
      expect(has(html, id), id).toBe(true);
    }
    expect(html).toContain('High risk, on hold');
    expect(html).toContain('Checked 2 Dec 2026, 3:30 pm');
    expect(html).toContain('The same mobile number is on 2 other applications in the last 30 days.');
    expect(html).toContain('matches the registered name only 60 out of 100.');
    expect(html).toContain('This application was put on hold.');
    expect(html).toContain('Checked by the internal rules only');
    expect(html).toContain('Run again');
    expect(html).toContain('Override…');
  });

  it('TEST-FRD-WEB-021 a LOW check has no list of hits and no override; the buttons follow the permission', () => {
    const low = view({
      check: check({ band: 'LOW', hits: [], holdApplied: false, cleared: true }),
      mayOverride: false,
    });
    expect(has(low, 'fraud.hits')).toBe(false);
    expect(has(low, 'fraud.override')).toBe(false);
    expect(low).toContain('Low risk');
    expect(low).toContain('Nothing was found against this application.');
    const reader = view({ mayRun: false, mayOverride: false });
    expect(has(reader, 'fraud.run')).toBe(false);
    expect(has(reader, 'fraud.override')).toBe(false);
    expect(has(reader, 'fraud.band')).toBe(true);
  });

  it('TEST-FRD-WEB-022 a check whose vendor did not answer says it is not complete and is not a pass, and an overridden one says why', () => {
    const down = view({
      check: check({
        status: 'VENDOR_ERROR',
        band: 'MEDIUM',
        internalBand: 'LOW',
        vendor: { status: 'ERROR', provider: 'FRAUD_REST', band: null, reference: null },
        hits: [
          {
            code: 'VENDOR_UNAVAILABLE',
            severity: 'MEDIUM',
            reason: 'The fraud vendor did not give an answer, so this check is not complete. Run it again.',
          },
        ],
        holdApplied: false,
      }),
      mayOverride: false,
    });
    expect(down).toContain('Medium risk, not complete');
    expect(down).toContain('The fraud vendor did not answer.');
    expect(down).not.toContain('Nothing was found');
    const done = view({
      check: check({
        cleared: true,
        override: {
          reason: 'relative, verified',
          overriddenBy: 'usr_1',
          overriddenAt: '2026-12-02T11:00:00.000Z',
        },
      }),
      mayOverride: false,
    });
    expect(done).toContain('High risk, overridden');
    expect(done).toContain('Overridden with a reason: relative, verified');
  });

  it('TEST-FRD-WEB-023 a check not yet run is said so with a Run check button; a failed read is an error with a Retry button, never an empty card', () => {
    const empty = view({ state: 'EMPTY', check: null });
    expect(has(empty, 'fraud.empty')).toBe(true);
    expect(empty).toContain('No check has been run for this application yet.');
    expect(empty).toContain('Run check');
    const broken = view({ state: 'ERROR', check: null, error: 'The server did not answer.' });
    expect(has(broken, 'fraud.error')).toBe(true);
    expect(has(broken, 'fraud.retry')).toBe(true);
    expect(broken).toContain('The server did not answer.');
    expect(has(broken, 'fraud.empty')).toBe(false);
    expect(has(broken, 'fraud.run')).toBe(false);
    expect(view({ state: 'LOADING', check: null })).toContain('Loading…');
  });

  it('TEST-FRD-WEB-024 while a check runs its button is disabled and says so, and a failed run is shown in its own place', () => {
    const running = view({ running: true });
    expect(running).toContain('Checking…');
    expect(running).toMatch(
      /<button[^>]*disabled=""[^>]*data-testid="fraud.run"|<button[^>]*data-testid="fraud.run"[^>]*disabled=""/,
    );
    const failed = view({ runError: 'The fraud check is not available on this server.' });
    expect(has(failed, 'fraud.run-error')).toBe(true);
    expect(failed).toContain('The fraud check is not available on this server.');
  });
});

describe('P4-16 the override form', () => {
  const form = (over: Partial<Parameters<typeof OverrideFormView>[0]> = {}) =>
    renderToString(
      <OverrideFormView
        reason=""
        onReason={() => {}}
        pending={false}
        error={null}
        onSubmit={() => {}}
        onCancel={() => {}}
        {...over}
      />,
    ).replace(/<!-- -->/g, '');
  const disabled = (html: string, testId: string) =>
    new RegExp(
      `<button[^>]*disabled=""[^>]*data-testid="${testId}"|<button[^>]*data-testid="${testId}"[^>]*disabled=""`,
    ).test(html);

  it('TEST-FRD-WEB-030 a reason is required: the button stays off until it is 5 characters of plain words, and the help says where it is kept', () => {
    expect(disabled(form(), 'fraud.override-submit')).toBe(true);
    expect(disabled(form({ reason: 'ok' }), 'fraud.override-submit')).toBe(true);
    expect(disabled(form({ reason: 'PAN ABCDE1234F is theirs' }), 'fraud.override-submit')).toBe(true);
    expect(form({ reason: 'PAN ABCDE1234F is theirs' })).toContain('plain words');
    expect(disabled(form({ reason: 'relative, verified' }), 'fraud.override-submit')).toBe(false);
    expect(form()).toContain('kept in the audit trail');
    expect(form()).toContain('Override and lift the hold');
  });

  it('TEST-FRD-WEB-031 while it is sent both buttons are off and say so; an error is shown in its own place', () => {
    const pending = form({ reason: 'relative, verified', pending: true });
    expect(pending).toContain('Overriding…');
    expect(disabled(pending, 'fraud.override-submit')).toBe(true);
    expect(disabled(pending, 'fraud.override-cancel')).toBe(true);
    const failed = form({
      reason: 'relative, verified',
      error: 'Only the latest fraud check of an application can be overridden.',
    });
    expect(failed).toContain('data-testid="fraud.override-error"');
    expect(failed).toContain('Only the latest fraud check');
  });
});

describe('P4-16 the container', () => {
  it('TEST-FRD-WEB-040 it draws nothing for someone without fraud.read, and the card for someone with it (the check already in the cache); the override only with fraud.override', () => {
    const render = (...codes: string[]) => {
      me.grants = codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] }));
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      qc.setQueryData(['fraud-check', 'app_1'], check());
      return renderToString(
        <QueryClientProvider client={qc}>
          <RiskCard applicationId="app_1" />
        </QueryClientProvider>,
      ).replace(/<!-- -->/g, '');
    };
    expect(render('application.read')).toBe('');
    const reader = render('fraud.read');
    expect(has(reader, 'fraud.card')).toBe(true);
    expect(has(reader, 'fraud.run')).toBe(true);
    expect(has(reader, 'fraud.override')).toBe(false);
    const manager = render('fraud.read', 'fraud.override');
    expect(has(manager, 'fraud.override')).toBe(true);
    expect(manager).toContain('High risk, on hold');
  });
});

describe('P4-16 the calls', () => {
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
  const problem = (status: number, code: string, message: string) =>
    json(status, {
      error: { code, message, httpStatus: status, correlationId: 'c', details: [], retryable: false },
    });

  it('TEST-FRD-WEB-041 the latest check is one GET (the id encoded); no check yet reads as none, and any other failure is thrown for the card to show with a Retry', async () => {
    fetchMock.mockResolvedValueOnce(json(200, check({ band: 'LOW' }), { ETag: '"0"' }));
    expect((await loadLatestFraudCheck('app 1/x'))?.id).toBe('frc_1');
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'http://api.test/v1/applications/app%201%2Fx/fraud-check',
    );
    fetchMock.mockResolvedValueOnce(
      problem(404, 'NOT_FOUND', 'No fraud check has been run for this application.'),
    );
    expect(await loadLatestFraudCheck('app_1')).toBeNull();
    // An application that is not there is not "no check": it is an error.
    fetchMock.mockResolvedValueOnce(problem(404, 'NOT_FOUND', 'Application not found.'));
    await expect(loadLatestFraudCheck('app_x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    fetchMock.mockResolvedValueOnce(problem(503, 'DEPENDENCY_UNAVAILABLE', 'Down.'));
    await expect(loadLatestFraudCheck('app_1')).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });

  it('TEST-FRD-WEB-042 a run is one POST of an empty body with the key it was given, so the same click runs it once', async () => {
    fetchMock.mockResolvedValueOnce(json(201, check({ band: 'LOW' })));
    await runFraudCheck('app_1', 'idem_run_0001');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://api.test/v1/applications/app_1/fraud-checks');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({});
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('idem_run_0001');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer test-token');
  });

  it('TEST-FRD-WEB-043 an override is one POST with the reason, the version the check was read at as If-Match, and the key it was given', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ...check({ cleared: true }), holdReleased: true }));
    const result = await overrideFraudCheck('app_1', 'frc 1', 3, 'relative, verified', 'idem_override_0001');
    expect(result.holdReleased).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://api.test/v1/applications/app_1/fraud-checks/frc%201/override');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ reason: 'relative, verified' });
    const headers = new Headers(init.headers);
    expect(headers.get('If-Match')).toBe('"3"');
    expect(headers.get('Idempotency-Key')).toBe('idem_override_0001');
  });
});
