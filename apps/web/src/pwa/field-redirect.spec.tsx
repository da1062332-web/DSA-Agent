// P3-02 field mode opens by itself with no signal (owner: Dipanshu): the shell sends a page opened offline straight to /field (the
// profile request is paused offline, so waiting for it would spin forever), a page in use goes there only after the grace period, and
// /field offers the way back to a safe in-app page.
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as AuthModule from '../auth/AuthProvider';
import * as MeModule from '../api/useMe';
import { AppLayout } from '../shell/AppLayout';
import { FieldPage } from './FieldPage';
import { ApiError } from '../api/client';
import {
  answers,
  checkServers,
  probeTargets,
  watchConnectivity,
  type Connection,
  type ProbeTarget,
} from './connectivity';
import { fieldReturnPath } from './field-redirect';

const navigateTo = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('react-router-dom');
  return {
    ...actual,
    Navigate: (props: { to: string; state?: unknown }) => {
      navigateTo(props);
      return <div data-testid="navigate" data-to={props.to} />;
    },
  };
});
vi.mock('../auth/AuthProvider', async () => {
  const actual = await vi.importActual<typeof AuthModule>('../auth/AuthProvider');
  return { ...actual, useAuth: vi.fn(), useOptionalAuth: vi.fn() };
});
vi.mock('../api/useMe', async () => {
  const actual = await vi.importActual<typeof MeModule>('../api/useMe');
  return { ...actual, useMe: vi.fn(), useTenant: vi.fn() };
});

const session = { user: { id: 'usr_field_1', app_metadata: { tenant_id: 'ten_field_1' } } } as never;

function renderShell(path: string) {
  // The shell reads the unread notifications (sidebar dots) through a query client, as it does in the app.
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="*" element={<div>CRM page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P3-02 field mode opens by itself with no signal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(AuthModule.useAuth).mockReturnValue({
      session,
      aal: { current: 'aal2', next: 'aal2' },
      recovering: false,
      refreshAal: vi.fn(),
      signOut: vi.fn(),
    } as never);
    vi.mocked(AuthModule.useOptionalAuth).mockReturnValue({ session } as never);
    // Offline, TanStack Query pauses /v1/me: it stays pending and never fails.
    vi.mocked(MeModule.useMe).mockReturnValue({ data: undefined, isPending: true, isError: false } as never);
    vi.mocked(MeModule.useTenant).mockReturnValue({
      data: undefined,
      isPending: true,
      isError: false,
    } as never);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('TEST-PWA-AUTO-001 a CRM page opened with no signal goes straight to /field, remembering the page, instead of spinning', () => {
    vi.stubGlobal('navigator', { onLine: false });
    const html = renderShell('/leads?view=mine');
    expect(html).toContain('data-to="/field"');
    expect(navigateTo).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/field', replace: true, state: { from: '/leads?view=mine' } }),
    );
  });

  it('TEST-PWA-AUTO-002 with signal the shell does not switch (it waits for the profile as before)', () => {
    vi.stubGlobal('navigator', { onLine: true });
    const html = renderShell('/leads');
    expect(html).not.toContain('data-to="/field"');
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('TEST-PWA-AUTO-003 the browser saying offline switches after the 3 s confirmation; a short drop or a return cancels it', async () => {
    vi.useFakeTimers();
    const target = new EventTarget();
    let online = true;
    const changes: Connection[] = [];
    const stop = watchConnectivity({
      target,
      browserOnline: () => online,
      probe: async () => 'ONLINE',
      visible: () => true,
      onChange: (state) => changes.push(state),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(changes).toEqual(['ONLINE']);

    // A two-second drop: no switch.
    online = false;
    target.dispatchEvent(new Event('offline'));
    await vi.advanceTimersByTimeAsync(2_000);
    online = true;
    target.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(changes).not.toContain('NO_SIGNAL');

    // Gone for good: switches after three seconds, not before.
    online = false;
    target.dispatchEvent(new Event('offline'));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(changes).not.toContain('NO_SIGNAL');
    await vi.advanceTimersByTimeAsync(1);
    expect(changes.at(-1)).toBe('NO_SIGNAL');

    // Back: the next check passes.
    online = true;
    target.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(changes.at(-1)).toBe('ONLINE');
    stop();
  });

  it('TEST-PWA-AUTO-006 the browser still says online but the checks fail: reported after confirmation, cleared by one passed check', async () => {
    vi.useFakeTimers();
    const target = new EventTarget();
    let answer: Connection = 'ONLINE';
    const probes: number[] = [];
    const changes: Connection[] = [];
    const stop = watchConnectivity({
      target,
      browserOnline: () => true, // never fires 'offline'
      probe: async () => (probes.push(Date.now()), answer),
      visible: () => true,
      onChange: (state) => changes.push(state),
      everyMs: 10_000,
      confirmMs: 3_000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(changes).toEqual(['ONLINE']);

    // Wi-Fi off beside a virtual adapter: sign-in stops answering too.
    answer = 'NO_SIGNAL';
    await vi.advanceTimersByTimeAsync(10_000); // the regular check fails once: not yet
    expect(changes).toEqual(['ONLINE']);
    await vi.advanceTimersByTimeAsync(3_000); // confirmed
    expect(changes.at(-1)).toBe('NO_SIGNAL');

    // The internet comes back but the CRM server is still down: reported as that, not as no signal.
    answer = 'SERVER_DOWN';
    await vi.advanceTimersByTimeAsync(3_000);
    expect(changes.at(-1)).toBe('SERVER_DOWN');

    answer = 'ONLINE';
    await vi.advanceTimersByTimeAsync(3_000); // checked again soon while there is a problem
    expect(changes.at(-1)).toBe('ONLINE');

    // Stopped: no more checks.
    stop();
    const n = probes.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probes.length).toBe(n);
  });

  it('TEST-PWA-AUTO-007 a server answers with any HTTP status to a CORS request with no credentials; API down with sign-in up is SERVER_DOWN, both down is NO_SIGNAL', async () => {
    expect(
      probeTargets({
        VITE_API_BASE_URL: 'http://localhost:3000/',
        VITE_SUPABASE_URL: 'https://synthetic.supabase.co',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic',
      }),
    ).toEqual([
      { kind: 'API', url: 'http://localhost:3000/health' },
      {
        kind: 'AUTH',
        url: 'https://synthetic.supabase.co/auth/v1/health',
        headers: { apikey: 'sb_publishable_synthetic' },
      },
    ]);
    expect(probeTargets({})).toEqual([]);
    const targets: ProbeTarget[] = [
      { kind: 'API', url: 'https://api.example/health' },
      { kind: 'AUTH', url: 'https://auth.example/auth/v1/health' },
    ];
    const seen: RequestInit[] = [];
    // An error status still proves the server can be reached.
    const up = (async (_url: string, init?: RequestInit) => (
      seen.push(init!),
      new Response(null, { status: 401 })
    )) as typeof fetch;
    expect(await checkServers(targets, up)).toBe('ONLINE');
    // CORS, not no-cors: Chrome refuses an opaque answer from the API (Cross-Origin-Resource-Policy: same-origin).
    expect(seen[0]).toMatchObject({ mode: 'cors', cache: 'no-store', credentials: 'omit' });
    const down = (host: string) =>
      (async (url: string) => {
        if (url.includes(host)) throw new TypeError('Failed to fetch');
        return new Response(null);
      }) as typeof fetch;
    expect(await checkServers(targets, down('api.example'))).toBe('SERVER_DOWN');
    expect(await checkServers(targets, down('.example'))).toBe('NO_SIGNAL');
    expect(await checkServers(targets, down('auth.example'))).toBe('NO_SIGNAL');
    // No answer in time counts as unreachable.
    const hangs = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
      )) as typeof fetch;
    expect(await answers(targets[0]!, hangs, 20)).toBe(false);
  });

  it('TEST-PWA-AUTO-008 the CRM server down (profile unreachable) with the internet working: no switch to field mode; it says so and offers retry and field mode', () => {
    vi.stubGlobal('navigator', { onLine: true });
    vi.mocked(MeModule.useMe).mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      error: new ApiError('DEPENDENCY_UNAVAILABLE', 0, 'Cannot reach the API.'),
      refetch: vi.fn(),
    } as never);
    const html = renderShell('/leads');
    expect(navigateTo).not.toHaveBeenCalled();
    expect(html).toContain('data-testid="shell.profileError"');
    expect(html).toContain('data-testid="shell.retry"');
    expect(html).toContain('data-testid="shell.openField"');
  });

  it('TEST-PWA-AUTO-004 the way back is only ever an in-app page; anything else is Home', () => {
    expect(fieldReturnPath({ from: '/leads?view=mine' })).toBe('/leads?view=mine');
    expect(fieldReturnPath({ from: '/applications/app_1#docs' })).toBe('/applications/app_1#docs');
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'leads',
      '/field',
      '/login?x=1',
      7,
    ]) {
      expect(fieldReturnPath({ from: bad }), String(bad)).toBe('/');
    }
    expect(fieldReturnPath(null)).toBe('/');
    expect(fieldReturnPath(undefined)).toBe('/');
  });

  it('TEST-PWA-AUTO-005 /field reached from the shell says why and points Open CRM back at the page the user was on', () => {
    vi.stubGlobal('navigator', { onLine: false });
    const html = renderToString(
      <MemoryRouter initialEntries={[{ pathname: '/field', state: { from: '/tasks' } }]}>
        <FieldPage />
      </MemoryRouter>,
    );
    expect(html).toContain('data-testid="field.switched"');
    expect(html).toMatch(
      /href="\/tasks"[^>]*data-testid="field.openCrm"|data-testid="field.openCrm"[^>]*href="\/tasks"/,
    );
  });
});
