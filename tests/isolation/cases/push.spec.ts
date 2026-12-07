// TEST-SEC-001 cases for P3-02 push subscriptions (owner: Dipanshu). Tenant A's user subscribes a browser. Tenant B, with every
// permission, sees none of it, cannot delete it (404), and subscribing the very same endpoint makes a row in tenant B only.
import { PERMISSION_CODES, type PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
let aSubId = '';
const ENDPOINT = 'https://push.example.test/iso-a';
const KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};
const b = () => env.appAs(env.B, [...PERMISSION_CODES] as PermissionCode[]);

beforeAll(async () => {
  env = await startIsolationEnv();
  const res = await request(env.appAs(env.A))
    .post('/v1/me/push-subscriptions')
    .set('Idempotency-Key', 'iso-push-a-0001')
    .send({ endpoint: ENDPOINT, keys: KEYS });
  aSubId = res.body.id;
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 P3-02 push subscriptions', () => {
  it('TEST-SEC-001-PUSH-01 tenant B lists none of tenant A subscriptions', async () => {
    expect(aSubId).toMatch(/^psb_/);
    const res = await request(b()).get('/v1/me/push-subscriptions');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it("TEST-SEC-001-PUSH-02 tenant B deleting tenant A's subscription is 404 and the row stays", async () => {
    expect((await request(b()).delete(`/v1/me/push-subscriptions/${aSubId}`)).status).toBe(404);
    const { rows } = await env.admin.query(`select tenant_id from app.push_subscription where id = $1`, [
      aSubId,
    ]);
    expect(rows).toEqual([{ tenant_id: env.A.tenantId }]);
  });

  it('TEST-SEC-001-PUSH-03 tenant B subscribing the same endpoint creates its own row and leaves tenant A untouched', async () => {
    const res = await request(b())
      .post('/v1/me/push-subscriptions')
      .set('Idempotency-Key', 'iso-push-b-0001')
      .send({ endpoint: ENDPOINT, keys: KEYS });
    expect(res.status).toBe(201);
    expect(res.body.id).not.toBe(aSubId);
    const { rows } = await env.admin.query(
      `select tenant_id, user_id from app.push_subscription where endpoint = $1 order by tenant_id = $2 desc`,
      [ENDPOINT, env.A.tenantId],
    );
    expect(rows).toEqual([
      { tenant_id: env.A.tenantId, user_id: env.A.userIds[0] },
      { tenant_id: env.B.tenantId, user_id: env.B.userIds[0] },
    ]);
  });
});
