// TEST-SEC-001 cases for origination/connectors, P2-03 sub-DSA chain (owner: Bhushan).
// CON-GET-CONNECTORS-BY-ID-DOWNLINE and API-CON-003 (parent and split fields): tenant B holds every admin permission and still can
// neither read tenant A's downline nor attach a tenant A connector as the parent of its own.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();

async function seedConnector(id: string, tenant: IsolationEnv['A'], n: number, parent: string | null) {
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                parent_connector_id, split_share_rate, parent_override_rate, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Person', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, 'ACTIVE', $12, $13, $14, 'iso', 'iso')`,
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
      parent,
      parent ? 0.6 : null,
      parent ? 0.1 : null,
    ],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedConnector('con_spl_a_top', env.A, 11, null);
  await seedConnector('con_spl_a_sub', env.A, 12, 'con_spl_a_top');
  await seedConnector('con_spl_b_top', env.B, 21, null);
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 connector sub-agent chain: tenants never cross', () => {
  const codes: PermissionCode[] = [...ALL_ADMIN, 'connector.read', 'connector.manage'];

  it('CON-GET-CONNECTORS-BY-ID-DOWNLINE: tenant A reads its downline; tenant B finds the connector unknown', async () => {
    const own = await request(env.appAs(env.A, codes)).get('/v1/connectors/con_spl_a_top/downline');
    expect(own.status).toBe(200);
    expect(own.body.data.map((d: { id: string }) => d.id)).toEqual(['con_spl_a_sub']);

    const other = await request(env.appAs(env.B, codes)).get('/v1/connectors/con_spl_a_top/downline');
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe('NOT_FOUND');
    // Tenant B's own connector has no downline, and tenant A's never leaks into it.
    const mine = await request(env.appAs(env.B, codes)).get('/v1/connectors/con_spl_b_top/downline');
    expect(mine.status).toBe(200);
    expect(mine.body.data).toEqual([]);
  });

  it('API-CON-003: a tenant A connector cannot be the parent of a tenant B connector, and the refusal names nothing of tenant A', async () => {
    const res = await request(env.appAs(env.B, codes))
      .patch('/v1/connectors/con_spl_b_top')
      .set('If-Match', '"0"')
      .send({ parentConnectorId: 'con_spl_a_top', splitShareRate: 0.5, parentOverrideRate: 0.1 });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain('Split con_spl_a_top');
    const row = await env.admin.query(
      `select parent_connector_id from app.connector where id = 'con_spl_b_top'`,
    );
    expect(row.rows[0].parent_connector_id).toBeNull();
  });

  it('API-CON-003: tenant B cannot change the parent or split of a tenant A connector', async () => {
    const res = await request(env.appAs(env.B, codes))
      .patch('/v1/connectors/con_spl_a_sub')
      .set('If-Match', '"0"')
      .send({ parentConnectorId: null });
    expect(res.status).toBe(404);
    const row = await env.admin.query(
      `select parent_connector_id from app.connector where id = 'con_spl_a_sub'`,
    );
    expect(row.rows[0].parent_connector_id).toBe('con_spl_a_top');
  });
});
