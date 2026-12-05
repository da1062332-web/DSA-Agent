// TEST-SEC-001 cases for F-01 tax on partner payouts (CON-GET/PUT-CONNECTORS-BY-ID-TAX-PROFILE, FIN-GET-TDS-REGISTER).
// Tenant B holds every admin and finance permission and still can neither read nor change tenant A's partner tax profile,
// and its TDS register never lists a tenant A line.
import crypto from 'node:crypto';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const h = (s: string) => crypto.createHash('sha256').update(s).digest();
const codes: PermissionCode[] = [
  ...ALL_ADMIN,
  'connector.read',
  'connector.manage',
  'invoice.view',
  'export.run',
];

beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ('con_iso_tax_a', $1, 'INDIVIDUAL', 'Synthetic Tax Partner', 'Synthetic Person', '+919876500801', $2,
             'tax-a@iso.example.com', $3, $4, $5, 'XXXXX1234X', $6, $7, 'ACTIVE', 'iso', 'iso')`,
    [
      env.A.tenantId,
      h('m-tax-a'),
      h('e-tax-a'),
      Buffer.from('synthetic'),
      h('p-tax-a'),
      env.A.branchId,
      env.A.userIds[0],
    ],
  );
  await env.admin.query(
    `insert into app.connector_tax_profile (id, tenant_id, connector_id, gst_registered, pan_operative, lock_version,
                                            created_by, updated_by)
     values ('ctp_iso_tax_a', $1, 'con_iso_tax_a', true, true, 1, 'iso', 'iso')`,
    [env.A.tenantId],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 partner tax: tenants never cross', () => {
  it('CON-GET-CONNECTORS-BY-ID-TAX-PROFILE: tenant B finds tenant A’s partner unknown', async () => {
    const own = await request(env.appAs(env.A, codes)).get('/v1/connectors/con_iso_tax_a/tax-profile');
    expect(own.status).toBe(200);
    expect(own.body.gstRegistered).toBe(true);
    const other = await request(env.appAs(env.B, codes)).get('/v1/connectors/con_iso_tax_a/tax-profile');
    expect(other.status).toBe(404);
  });

  it('CON-PUT-CONNECTORS-BY-ID-TAX-PROFILE: tenant B cannot change tenant A’s profile', async () => {
    const res = await request(env.appAs(env.B, codes))
      .put('/v1/connectors/con_iso_tax_a/tax-profile')
      .set('If-Match', '"1"')
      .send({ gstRegistered: false });
    expect(res.status).toBe(404);
    const row = await env.admin.query(
      `select gst_registered from app.connector_tax_profile where id = 'ctp_iso_tax_a'`,
    );
    expect(row.rows[0].gst_registered).toBe(true);
  });

  it('FIN-GET-TDS-REGISTER: tenant B’s register names no tenant A partner', async () => {
    const res = await request(env.appAs(env.B, codes)).get('/v1/finance/tds-register?quarter=2026-Q3');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('Synthetic Tax Partner');
  });
});
