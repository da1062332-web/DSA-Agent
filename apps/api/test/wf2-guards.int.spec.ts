// apps/api/test/wf2-guards.int.spec.ts — Workflow 2 refusals against a real database: qualify and disqualify before contact (TC-LEAD-WF2-017),
// a call on an unassigned lead (TC-LEAD-WF2-020), and re-running routing that cannot name a person (TC-LEAD-WF2-026). Each refusal leaves the lead
// as it was. Synthetic data only.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import type { PermissionCode } from '@dsa/contracts';

let env: IsolationEnv;
const STAFF: PermissionCode[] = ['lead.create', 'lead.read', 'lead.update', 'lead.assign', 'lead.qualify'];
const key = (l: string) => `wf2_${l}_${Math.random().toString(36).slice(2, 10)}`;
const consent = { purpose: 'CONTACT', noticeVersion: 'v1', channel: 'PHONE' };

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

/** Creates a lead through routing. In the integration environment routing gives a new lead to a queue, not a person. */
async function createLead(mobile: string): Promise<{ id: string; etag: string; ownerUserId: string | null }> {
  const app = env.appAs(env.A, STAFF);
  const res = await request(app).post('/v1/leads').set('Idempotency-Key', key('create')).send({
    fullName: 'Synthetic Lead',
    mobile,
    productCategory: 'PL',
    branchId: env.A.branchId,
    source: 'PHONE',
    consent,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return {
    id: res.body.id as string,
    etag: res.headers.etag as string,
    ownerUserId: res.body.ownerUserId ?? null,
  };
}

describe('TC-LEAD-WF2 refusals against the database (017, 020, 026)', () => {
  it('TC-LEAD-WF2-017 qualify is refused on a NEW lead, and the lead stays NEW', async () => {
    const app = env.appAs(env.A, STAFF);
    const lead = await createLead('+919876500921');
    const res = await request(app)
      .post(`/v1/leads/${lead.id}/transitions`)
      .set('If-Match', lead.etag)
      .set('Idempotency-Key', key('qualify'))
      .send({
        transitionCode: 'T-LEAD-04',
        qualification: {
          applicantType: 'SALARIED',
          requestedAmount: { amount: '450000.00', currency: 'INR' },
          tenureMonths: 36,
          purposeCode: 'PERSONAL_NEEDS',
        },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
    expect(res.body.error.message).toMatch(/Contact must be attempted before qualifying/);
    const row = await env.admin.query(`select state from app.lead where id = $1`, [lead.id]);
    expect(row.rows[0].state).toBe('NEW');
  });

  it('TC-LEAD-WF2-017 disqualify is refused on a NEW lead, and the lead stays NEW', async () => {
    const app = env.appAs(env.A, STAFF);
    const lead = await createLead('+919876500922');
    const res = await request(app)
      .post(`/v1/leads/${lead.id}/transitions`)
      .set('If-Match', lead.etag)
      .set('Idempotency-Key', key('disqualify'))
      .send({ transitionCode: 'T-LEAD-05', disqualificationReason: 'NOT_INTERESTED' });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
    expect(res.body.error.message).toMatch(/Contact must be attempted before disqualifying/);
    const row = await env.admin.query(`select state from app.lead where id = $1`, [lead.id]);
    expect(row.rows[0].state).toBe('NEW');
  });

  it('TC-LEAD-WF2-020 a call on an unassigned lead is refused, records nothing and the lead does not move', async () => {
    const app = env.appAs(env.A, STAFF);
    const lead = await createLead('+919876500923');
    expect(lead.ownerUserId).toBeNull();
    const res = await request(app)
      .post(`/v1/leads/${lead.id}/call-outcomes`)
      .set('If-Match', lead.etag)
      .set('Idempotency-Key', key('call'))
      .send({ outcomeCode: 'NO_ANSWER' });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    expect(res.body.error.message).toMatch(/Assign this lead to someone before logging a call/);
    const row = await env.admin.query(
      `select state, contact_attempts, owner_user_id from app.lead where id = $1`,
      [lead.id],
    );
    expect(row.rows[0]).toMatchObject({ state: 'NEW', contact_attempts: 0, owner_user_id: null });
  });

  it('TC-LEAD-WF2-026 re-running routing that cannot name a person is refused with a reason, and the lead keeps its queue', async () => {
    const app = env.appAs(env.A, STAFF);
    const lead = await createLead('+919876500924');
    const before = await env.admin.query(`select owner_user_id, owner_queue_id from app.lead where id = $1`, [
      lead.id,
    ]);
    const res = await request(app)
      .post(`/v1/leads/${lead.id}/reroute`)
      .set('Idempotency-Key', key('reroute'))
      .set('If-Match', lead.etag)
      .send({ reason: 'Try routing again' });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    expect(res.body.error.message).toMatch(/could not pick a person/i);
    const after = await env.admin.query(`select owner_user_id, owner_queue_id from app.lead where id = $1`, [
      lead.id,
    ]);
    expect(after.rows[0]).toEqual(before.rows[0]);
    const asg = await env.admin.query(
      `select count(*)::int as n from app.lead_assignment where lead_id = $1 and reason_code = 'AUTO_ROUTING' and actor = $2`,
      [lead.id, env.A.userIds[0]],
    );
    // Creation records one AUTO_ROUTING assignment; the refused re-run records none.
    expect(asg.rows[0].n).toBe(1);
  });
});
