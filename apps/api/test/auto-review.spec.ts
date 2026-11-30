// TEST-APP-AUTO automatic credit review routes, unit level: permissions and headers are checked before any database call.
import { ErrorEnvelope, type PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const as = (...codes: PermissionCode[]) =>
  createTestApp({
    auth: fakeAuth(
      testPrincipal({ grants: codes.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })) }),
    ),
  });
const APP = 'app_01HZX0000000000000000000AA';
const code = (res: request.Response) => ErrorEnvelope.parse(res.body).error.code;

describe('TEST-APP-AUTO automatic credit review routes', () => {
  it('TEST-APP-AUTO-05 reading needs application.read; starting needs application.update (403 without)', async () => {
    expect(code(await request(as('lead.read')).get(`/v1/applications/${APP}/auto-review`))).toBe('FORBIDDEN');
    const start = await request(as('application.read'))
      .post(`/v1/applications/${APP}/auto-review`)
      .set('Idempotency-Key', 'arv-unit-0001');
    expect(start.status).toBe(403);
  });

  it('TEST-APP-AUTO-06 starting without an Idempotency-Key is 400 MALFORMED_REQUEST', async () => {
    const res = await request(as('application.update')).post(`/v1/applications/${APP}/auto-review`);
    expect(res.status).toBe(400);
    expect(code(res)).toBe('MALFORMED_REQUEST');
  });
});
