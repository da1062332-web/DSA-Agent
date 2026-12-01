// P4-13 AUD-021: /v1 reads the access token from the Authorization header only, never from the query string (owner: Vaibhav).
// The verifier accepts any token, so a 401 proves the query value was not read at all.
import type { TokenVerifier } from '@dsa/kernel';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { supabaseAuth } from '../src/http/supabase-auth';
import { createTestApp, testPrincipal } from './support/fake-auth';

const principal = testPrincipal({ grants: [] });
const verifier: TokenVerifier = {
  verify: async () => ({ subject: 'sub-x', tenantId: principal.tenantId, aal: 'aal2', mfaVerifiedAt: null }),
};
const app = createTestApp({ auth: supabaseAuth({ verifier, resolver: { resolve: async () => principal } }) });

describe('P4-13 AUD-021 access token only in the Authorization header', () => {
  it('TEST-AUD-021-01 a token in ?token= or ?access_token= is refused with 401', async () => {
    for (const q of ['token', 'access_token']) {
      const res = await request(app).get(`/v1/me?${q}=aaa.bbb.ccc`);
      expect(res.status, q).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('TEST-AUD-021-02 the same token in the Authorization header is accepted', async () => {
    const res = await request(app).get('/v1/me').set('Authorization', 'Bearer aaa.bbb.ccc');
    expect(res.status).not.toBe(401);
  });
});
