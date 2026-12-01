// TEST-SEC-001 cases for origination/connectors, P2-03 commission share (owner: Bhushan).
// API-CON-003 (the splitShareRate field): tenant B holds every admin permission and still can neither change nor read tenant A's
// connector share.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

async function seedConnector(id: string, tenant: IsolationEnv['A'], n: number, share: number | null) {
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                split_share_rate, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Person', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, 'ACTIVE', $12, 'iso', 'iso')`,
    [
      id,
      tenant.tenantId,
      `Split ${id}`,
      `+9198765009${String(n).padStart(2, '0')}`,
      h(`m${id}`),
      `${id}@iso.example.com`,
      h(`e${id}`),
      Buffer.from('synthetic'),
      h(`p${id}`),
      tenant.branchId,
      tenant.userIds[0],
      share,
    ],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedConnector('con_spl_a', env.A, 11, 0.6);
  await seedConnector('con_spl_b', env.B, 21, null);
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 connector commission share: tenants never cross', () => {
  const codes: PermissionCode[] = [...ALL_ADMIN, 'connector.read', 'connector.manage'];

  it('API-CON-003: tenant A reads and changes its own connector share; tenant B finds the connector unknown', async () => {
    const own = await request(env.appAs(env.A, codes)).get('/v1/connectors/con_spl_a');
    expect(own.status).toBe(200);
    expect(own.body.splitShareRate).toBe(0.6);

    const other = await request(env.appAs(env.B, codes)).get('/v1/connectors/con_spl_a');
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe('NOT_FOUND');
  });

  it('API-CON-003: tenant B cannot change the share of a tenant A connector', async () => {
    const res = await request(env.appAs(env.B, codes))
      .patch('/v1/connectors/con_spl_a')
      .set('If-Match', '"0"')
      .send({ splitShareRate: 0.01 });
    expect(res.status).toBe(404);
    const row = await env.admin.query(
      `select split_share_rate::text as s from app.connector where id = 'con_spl_a'`,
    );
    expect(row.rows[0].s).toBe('0.600000');
  });

  it('API-CON-003: tenant B changes only its own connector', async () => {
    const res = await request(env.appAs(env.B, codes))
      .patch('/v1/connectors/con_spl_b')
      .set('If-Match', '"0"')
      .send({ splitShareRate: 0.5 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.splitShareRate).toBe(0.5);
    const a = await env.admin.query(
      `select split_share_rate::text as s from app.connector where id = 'con_spl_a'`,
    );
    expect(a.rows[0].s).toBe('0.600000');
  });
});
