// Manual test re-test 7 of 2026-12-03, AUTH-03 (DEF-23): after "Sign out other devices" the other browser kept working until its access
// token expired (up to an hour), because the API checked only the token's signature and expiry. The middleware now refuses the token of a
// signed-out session. Route tests with a fake checker; the database side (migration 0162, the real checker) is session-check.int.spec.ts.
import { ErrorEnvelope } from '@dsa/contracts';
import type { VerifiedToken } from '@dsa/kernel';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { SessionChecker } from '../src/http/session-check';
import { supabaseAuth } from '../src/http/supabase-auth';
import { createTestApp, testPrincipal } from './support/fake-auth';

const TOKEN = 'aaa.bbb.ccc';
const SESSION = '0b7d4c1e-5a3f-4e2b-9c8d-7f6e5d4c3b2a';
const SUB = '6f1c2b8e-1d2a-4c55-9a77-0d6b1e2f3a4b';
const token = (extra: Partial<VerifiedToken> = {}): VerifiedToken => ({
  subject: SUB,
  tenantId: 'ten_01JTESTTENANT00000000000000',
  aal: 'aal1',
  mfaVerifiedAt: null,
  sessionId: SESSION,
  ...extra,
});

function appWith(verified: VerifiedToken, answer: boolean | null) {
  const isActive = vi.fn<SessionChecker['isActive']>().mockResolvedValue(answer);
  const resolve = vi.fn().mockResolvedValue(testPrincipal());
  const app = createTestApp({
    auth: supabaseAuth({
      verifier: { verify: () => Promise.resolve(verified) },
      resolver: { resolve },
      sessions: { isActive },
    }),
  });
  return { app, isActive, resolve };
}

describe('re-test 7 2026-12-03: the token of a signed-out session is refused at once (AUTH-03, DEF-23)', () => {
  it('TEST-MTR7-AUTH-03a a signed-out session: 401 UNAUTHENTICATED with a plain message, before the user is even looked up', async () => {
    const { app, isActive, resolve } = appWith(token(), false);
    const res = await request(app).get('/v1/me').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(401);
    const { error } = ErrorEnvelope.parse(res.body);
    expect(error.code).toBe('UNAUTHENTICATED');
    expect(error.message).toBe('This session has been signed out. Sign in again.');
    expect(isActive).toHaveBeenCalledWith(SESSION, SUB);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('TEST-MTR7-AUTH-03b an open session goes on as before (authenticated, then no such route)', async () => {
    const { app, resolve } = appWith(token(), true);
    const res = await request(app).get('/v1/does-not-exist').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(404);
    expect(resolve).toHaveBeenCalledOnce();
  });

  it('TEST-MTR7-AUTH-03c "cannot tell" (migration 0162 missing, or not a Supabase database) lets the token through, as before 0162', async () => {
    const { app } = appWith(token(), null);
    const res = await request(app).get('/v1/does-not-exist').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(404);
  });

  it('TEST-MTR7-AUTH-03d a token without a session id (the local test tools) is not checked', async () => {
    const { app, isActive } = appWith(token({ sessionId: undefined }), false);
    const res = await request(app).get('/v1/does-not-exist').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(404);
    expect(isActive).not.toHaveBeenCalled();
  });

  it('TEST-MTR7-AUTH-03e the API wires the check into its real authentication', async () => {
    const { readFileSync } = await import('node:fs');
    const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
    expect(server).toMatch(/sessions: createSessionChecker\(db,/);
  });
});
