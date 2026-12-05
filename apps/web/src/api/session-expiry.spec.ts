// Re-test 2 of the manual test report (2026-12-03), AUTH-04 ("let a session expire, then click a menu item: redirected to sign-in, no
// blank page") was Not Run: it needs an hour's wait. The client half is checked here: a request refused because the token expired or
// was revoked calls the session-expired handler, which the AuthProvider registers to sign out and go to /login (auth/AuthProvider.tsx).
// A step-up request or a plain refusal must not sign anyone out.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, registerSessionExpiredHandler } from './client';

vi.mock('../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));
vi.mock('../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'a.b.c' } } }) },
  }),
}));

const refusal = (code: string, status: number) =>
  new Response(
    JSON.stringify({
      error: {
        code,
        message: 'Refused.',
        httpStatus: status,
        correlationId: 'corr-x',
        details: [],
        retryable: false,
      },
    }),
    { status },
  );

describe('an expired session (AUTH-04)', () => {
  afterEach(() => {
    registerSessionExpiredHandler(null);
    vi.unstubAllGlobals();
  });

  it('TEST-MTR2-AUTH-04a an expired or revoked token signs the person out (once) and still fails the request', async () => {
    for (const code of ['TOKEN_EXPIRED', 'UNAUTHENTICATED']) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => refusal(code, 401)),
      );
      const expired = vi.fn();
      registerSessionExpiredHandler(expired);
      await expect(apiFetch('/v1/leads')).rejects.toMatchObject({ code, httpStatus: 401 });
      expect(expired, code).toHaveBeenCalledTimes(1);
    }
  });

  it('TEST-MTR2-AUTH-04b a step-up request or a permission refusal does not sign the person out', async () => {
    for (const [code, status] of [
      ['STEP_UP_REQUIRED', 401],
      ['FORBIDDEN', 403],
      ['NOT_FOUND', 404],
    ] as const) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => refusal(code, status)),
      );
      const expired = vi.fn();
      registerSessionExpiredHandler(expired);
      await expect(apiFetch('/v1/leads')).rejects.toMatchObject({ code });
      expect(expired, code).not.toHaveBeenCalled();
    }
  });
});
