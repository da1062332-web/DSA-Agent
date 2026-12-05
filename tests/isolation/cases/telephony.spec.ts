// TEST-SEC-001 cases for crm/activities P4-14 telephony (owner: Bhushan). API-TEL-001, 003..008: tenant B holds every telephony, lead and
// settings permission and still never places a call to, reads, or opens the recording of tenant A's calls, nor reads or changes tenant A's
// agent numbers; tenant A's rows stay exactly as they were. The public callback resolves the tenant from the connection only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const LEAD_A = 'lead_iso_p414_a';
const CALL_A = 'tcl_01JP414CA11A0000000000000A';
const NUMBER_A = 'tan_01JP414NMBA00000000000000A';
const codes: PermissionCode[] = [
  ...ALL_ADMIN,
  'telephony.call',
  'call_recording.read',
  'lead.read',
  'customer.read',
];
const key = () => `iso_p414_${Math.random().toString(36).slice(2, 10)}`;

beforeAll(async () => {
  env = await startIsolationEnv();
  const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                           created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Lead', '+919876541401', decode('a1', 'hex'), 'PL', 'WEBSITE', $4, 'iso', 'iso')`,
    [LEAD_A, env.A.tenantId, env.A.branchId, env.A.userIds[0]],
  );
  await q(
    `insert into app.telephony_agent_number (id, tenant_id, user_id, phone_e164, created_by, updated_by)
     values ($1, $2, $3, '+919876541499', 'iso', 'iso')`,
    [NUMBER_A, env.A.tenantId, env.A.userIds[0]],
  );
  await q(
    `insert into app.telephony_call (id, tenant_id, direction, provider, connection_id, provider_call_id, agent_user_id, subject_type,
                                     subject_id, customer_number_masked, status, recording_ref, created_by)
     values ($1, $2, 'OUTBOUND', 'MOCK_TELEPHONY', 'itc_iso_tel_a', 'mock_a', $3, 'LEAD', $4, '+91 ****** 1401', 'COMPLETED',
             'mock-rec:a', 'iso')`,
    [CALL_A, env.A.tenantId, env.A.userIds[0], LEAD_A],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const callA = async () =>
  (
    await env.admin.query(
      `select status, lock_version, recording_ref from app.telephony_call where id = $1`,
      [CALL_A],
    )
  ).rows[0];
const numberA = async () =>
  (
    await env.admin.query(
      `select phone_e164, status, lock_version from app.telephony_agent_number where id = $1`,
      [NUMBER_A],
    )
  ).rows[0];

describe('TEST-SEC-001 telephony: tenants never cross', () => {
  it('API-TEL-001: tenant B cannot call tenant A’s lead (404, no call row)', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post('/v1/telephony/calls')
      .set('Idempotency-Key', key())
      .send({ subjectType: 'LEAD', subjectId: LEAD_A });
    expect(res.status, JSON.stringify(res.body)).toBe(404);
    const rows = await env.admin.query(
      `select count(*)::int as n from app.telephony_call where subject_id = $1`,
      [LEAD_A],
    );
    expect(rows.rows[0].n).toBe(1);
  });

  it('API-TEL-004: tenant B never lists tenant A’s call log', async () => {
    const res = await request(env.appAs(env.B, codes)).get(
      `/v1/telephony/calls?subjectType=LEAD&subjectId=${LEAD_A}`,
    );
    expect([200, 404]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toContain(CALL_A);
  });

  it('API-TEL-005 and API-TEL-003: tenant B cannot read a tenant A call or open its recording (404)', async () => {
    const before = await callA();
    const one = await request(env.appAs(env.B, codes)).get(`/v1/telephony/calls/${CALL_A}`);
    expect(one.status).toBe(404);
    const link = await request(env.appAs(env.B, codes)).get(`/v1/telephony/calls/${CALL_A}/recording-link`);
    expect(link.status).toBe(404);
    expect(JSON.stringify(link.body)).not.toContain('mock-rec');
    expect(await callA()).toEqual(before);
    const audited = await env.admin.query(
      `select count(*)::int as n from app.audit_event where entity_id = $1 and action like 'telephony.recording%'`,
      [CALL_A],
    );
    expect(audited.rows[0].n).toBe(0);
  });

  it('API-TEL-006 and API-TEL-008: tenant B never sees tenant A’s agent numbers', async () => {
    const all = await request(env.appAs(env.B, codes)).get('/v1/telephony/agent-numbers');
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(JSON.stringify(all.body)).not.toContain(NUMBER_A);
    expect(JSON.stringify(all.body)).not.toContain('1499');
    const me = await request(env.appAs(env.B, codes)).get('/v1/telephony/agent-numbers/me');
    expect(me.status).toBe(200);
    expect(me.body.configured).toBe(false);
  });

  it('API-TEL-007: tenant B cannot set a tenant A user’s number (404, unchanged)', async () => {
    const before = await numberA();
    const res = await request(env.appAs(env.B, codes))
      .put(`/v1/telephony/agent-numbers/${env.A.userIds[0]}`)
      .set('If-Match', '"0"')
      .send({ phoneNumber: '+919876541498' });
    expect(res.status, JSON.stringify(res.body)).toBe(404);
    expect(await numberA()).toEqual(before);
  });
});
