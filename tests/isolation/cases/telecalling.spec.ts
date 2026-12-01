// TEST-SEC-001 cases for crm/leads, P3-01 telecaller flow (owner: Bhushan).
// API-LEAD-015 (call outcomes) and API-LEAD-016 (handover): tenant B holds every lead permission and still finds tenant A's lead
// unknown (404) on both, and nothing changes on it: no activity, no task, no new owner, the same version.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const LEAD_A = 'lead_iso_p301_a';
const LEAD_B = 'lead_iso_p301_b';
const codes: PermissionCode[] = [...ALL_ADMIN, 'lead.read', 'lead.update', 'lead.assign', 'activity.create'];

async function seedLead(id: string, tenant: IsolationEnv['A'], n: number) {
  await env.admin.query(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                           preferred_language, created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Lead', $4, decode($5, 'hex'), 'PL', 'WEBSITE', $6, 'MR', 'iso', 'iso')`,
    [
      id,
      tenant.tenantId,
      tenant.branchId,
      `+9198765011${String(n).padStart(2, '0')}`,
      `0${n}`,
      tenant.userIds[0],
    ],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedLead(LEAD_A, env.A, 1);
  await seedLead(LEAD_B, env.B, 2);
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const unchanged = async () => {
  const lead = await env.admin.query(
    `select owner_user_id, lock_version, contact_attempts from app.lead where id = $1`,
    [LEAD_A],
  );
  expect(lead.rows[0]).toEqual({ owner_user_id: env.A.userIds[0], lock_version: 0, contact_attempts: 0 });
  const acts = await env.admin.query(`select count(*)::int as n from app.activity where subject_id = $1`, [
    LEAD_A,
  ]);
  const tasks = await env.admin.query(`select count(*)::int as n from app.task where linked_id = $1`, [
    LEAD_A,
  ]);
  expect([acts.rows[0].n, tasks.rows[0].n]).toEqual([0, 0]);
};

describe('TEST-SEC-001 telecaller flow: tenants never cross', () => {
  it('API-LEAD-015: tenant B cannot log a call outcome on a tenant A lead (404, nothing written)', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/leads/${LEAD_A}/call-outcomes`)
      .set('If-Match', '"0"')
      .set('Idempotency-Key', 'iso_p301_call_b')
      .send({ outcomeCode: 'INTERESTED' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    await unchanged();
  });

  it('API-LEAD-016: tenant B cannot hand over a tenant A lead (404, nothing written)', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/leads/${LEAD_A}/handover`)
      .set('If-Match', '"0"')
      .set('Idempotency-Key', 'iso_p301_ho_b')
      .send({ toUserId: env.A.userIds[1] });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    await unchanged();
  });

  it('API-LEAD-017: tenant B cannot see the number of a tenant A lead (404, nothing audited)', async () => {
    const res = await request(env.appAs(env.B, codes)).post(`/v1/leads/${LEAD_A}/phone-reveal`).send({});
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('98765011');
    const audit = await env.admin.query(
      `select count(*)::int as n from app.audit_event where entity_id = $1 and action = 'lead.phone_revealed'`,
      [LEAD_A],
    );
    expect(audit.rows[0].n).toBe(0);
  });

  it('API-LEAD-015: tenant B logs a call on its own lead, and tenant A sees no activity of it', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/leads/${LEAD_B}/call-outcomes`)
      .set('If-Match', '"0"')
      .set('Idempotency-Key', 'iso_p301_call_own')
      .send({ outcomeCode: 'NO_ANSWER' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ state: 'CONTACT_ATTEMPTED', contactAttempts: 1 });
    const timeline = await request(env.appAs(env.A, [...codes, 'activity.read']))
      .get('/v1/timeline')
      .query({ subjectType: 'LEAD', subjectId: LEAD_B });
    expect([403, 404]).toContain(timeline.status);
    await unchanged();
  });
});
