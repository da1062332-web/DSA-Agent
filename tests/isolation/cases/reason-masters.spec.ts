// TEST-SEC-001 cases for crm/leads, P4-01 reason masters and the follow-up thread (owner: Bhushan).
// API-RSN-001..003 and API-LEAD-018: tenant B holds every lead and configuration permission and still never sees, edits or uses
// tenant A's reasons, nor reads tenant A's follow-up thread; tenant A's rows stay exactly as they were.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const LEAD_A = 'lead_iso_p401_a';
const LEAD_B = 'lead_iso_p401_b';
const REASON_A = 'rsn_01JP401RSNA000000000000000';
const ENTRY_A = 'leh_01JP401ENTRYA0000000000000';
const codes: PermissionCode[] = [...ALL_ADMIN, 'lead.read', 'lead.update', 'lead.qualify'];
const key = () => `iso_p401_${Math.random().toString(36).slice(2, 10)}`;

async function seedLead(id: string, tenant: IsolationEnv['A'], n: number) {
  await env.admin.query(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                           created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Lead', $4, decode($5, 'hex'), 'PL', 'WEBSITE', $6, 'iso', 'iso')`,
    [
      id,
      tenant.tenantId,
      tenant.branchId,
      `+9198765021${String(n).padStart(2, '0')}`,
      `1${n}`,
      tenant.userIds[0],
    ],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
  await q(
    `insert into app.reason_master (id, tenant_id, reason_type, code, label, created_by, updated_by)
     values ($1, $2, 'NOT_INTERESTED', 'RATE_TOO_HIGH', 'Rate too high', 'iso', 'iso')`,
    [REASON_A, env.A.tenantId],
  );
  await seedLead(LEAD_A, env.A, 1);
  await seedLead(LEAD_B, env.B, 2);
  await q(`update app.lead set enquiry_outcome = 'NOT_INTERESTED', reason_id = $1 where id = $2`, [
    REASON_A,
    LEAD_A,
  ]);
  await q(
    `insert into app.lead_enquiry_history (id, tenant_id, lead_id, outcome, reason_id, source, actor)
     values ($1, $2, $3, 'NOT_INTERESTED', $4, 'LEAD_UPDATE', 'iso')`,
    [ENTRY_A, env.A.tenantId, LEAD_A, REASON_A],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const reasonA = async () =>
  (
    await env.admin.query(`select label, active, lock_version from app.reason_master where id = $1`, [
      REASON_A,
    ])
  ).rows[0];

describe('TEST-SEC-001 reason masters: tenants never cross', () => {
  it('API-RSN-001: tenant B lists only its own reasons (its defaults), never tenant A’s', async () => {
    const res = await request(env.appAs(env.B, codes)).get('/v1/reason-masters?includeRetired=true');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(REASON_A);
    expect(res.body.data.length).toBeGreaterThan(0);
    const owners = await env.admin.query(
      `select distinct tenant_id from app.reason_master where id = any($1::text[])`,
      [res.body.data.map((r: { id: string }) => r.id)],
    );
    expect(owners.rows).toEqual([{ tenant_id: env.B.tenantId }]);
  });

  it('API-RSN-003: tenant B cannot edit or retire a tenant A reason (404, unchanged)', async () => {
    const res = await request(env.appAs(env.B, codes))
      .patch(`/v1/reason-masters/${REASON_A}`)
      .set('If-Match', '"1"')
      .send({ active: false, label: 'Changed by B' });
    expect(res.status).toBe(404);
    expect(await reasonA()).toEqual({ label: 'Rate too high', active: true, lock_version: 1 });
  });

  it('API-RSN-002: a reason tenant B adds belongs to tenant B only', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post('/v1/reason-masters')
      .set('Idempotency-Key', key())
      .send({ reasonType: 'NOT_INTERESTED', code: 'ISO_B_ONLY', label: 'Tenant B reason' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const row = await env.admin.query(`select tenant_id from app.reason_master where id = $1`, [res.body.id]);
    expect(row.rows[0].tenant_id).toBe(env.B.tenantId);
    const listA = await request(env.appAs(env.A, codes)).get('/v1/reason-masters?includeRetired=true');
    expect(JSON.stringify(listA.body)).not.toContain(res.body.id);
  });

  it('API-LEAD-018: tenant B cannot read the follow-up thread of a tenant A lead (404, nothing echoed)', async () => {
    const res = await request(env.appAs(env.B, codes)).get(`/v1/leads/${LEAD_A}/enquiry-history`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(ENTRY_A);
    expect(JSON.stringify(res.body)).not.toContain(REASON_A);
  });

  it('API-LEAD-004: tenant B cannot use a tenant A reason on its own lead (422, nothing written)', async () => {
    const res = await request(env.appAs(env.B, codes))
      .patch(`/v1/leads/${LEAD_B}`)
      .set('If-Match', '"0"')
      .send({ enquiryOutcome: 'NOT_INTERESTED', reasonId: REASON_A });
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.details[0]).toMatchObject({ field: 'reasonId', issue: 'UNKNOWN' });
    const lead = await env.admin.query(`select reason_id, lock_version from app.lead where id = $1`, [
      LEAD_B,
    ]);
    expect(lead.rows[0]).toEqual({ reason_id: null, lock_version: 0 });
    const thread = await env.admin.query(
      `select count(*)::int as n from app.lead_enquiry_history where lead_id = $1`,
      [LEAD_B],
    );
    expect(thread.rows[0].n).toBe(0);
  });
});
