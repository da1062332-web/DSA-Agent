// TEST-RSN-P401: reason masters and the lead's enquiry outcome (task P4-01, migration 0113) against a real database with the
// production wiring. A tenant created after the migration gets the default lists on first read; config.manage adds, renames and
// retires reasons (If-Match); a retired reason is refused on a new pick but still shows on the lead that carries it; a telecaller's
// "Not interested — rate too high" call writes the lead's outcome, reason and one thread row; Disqualify with a reason writes the
// status history with the reason code. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

let env: IsolationEnv;
const ADMIN: PermissionCode[] = ['config.manage', 'lead.read'];
const SALES: PermissionCode[] = [
  'lead.create',
  'lead.read',
  'lead.update',
  'lead.qualify',
  'activity.create',
  'task.read',
];
const key = (l: string) => `p401_${l}_${Math.random().toString(36).slice(2, 10)}`;
let mobileSeq = 0;

type Reason = {
  id: string;
  reasonType: string;
  code: string;
  label: string;
  active: boolean;
  lockVersion: number;
};

async function listReasons(includeRetired = false): Promise<Reason[]> {
  const res = await request(env.appAs(env.A, ADMIN)).get(
    `/v1/reason-masters${includeRetired ? '?includeRetired=true' : ''}`,
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data as Reason[];
}
const byCode = (rows: Reason[], type: string, code: string) =>
  rows.find((r) => r.reasonType === type && r.code === code)!;

async function createLead() {
  const res = await request(env.appAs(env.A, SALES))
    .post('/v1/leads')
    .set('Idempotency-Key', key('lead'))
    .send({
      fullName: 'Synthetic Reason Lead',
      mobile: `+9198765013${String(++mobileSeq).padStart(2, '0')}`,
      productCategory: 'PL',
      branchId: env.A.branchId,
      source: 'WEBSITE',
      consent: { purpose: 'CONTACT', noticeVersion: 'v1', channel: 'PHONE' },
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; lockVersion: number };
}

// TC-LEAD-WF2-020: a call can be logged only on a lead someone holds, so the calling user is made the owner first.
async function createAssignedLead() {
  const lead = await createLead();
  const assigned = await request(env.appAs(env.A, [...SALES, 'lead.assign']))
    .post(`/v1/leads/${lead.id}/assignments`)
    .set('If-Match', `"${lead.lockVersion}"`)
    .set('Idempotency-Key', key('asg'))
    .send({ toUserId: env.A.userIds[0], reasonCode: 'MANUAL' });
  expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
  return { id: lead.id, lockVersion: Number(String(assigned.headers.etag).replace(/"/g, '')) };
}

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-RSN-P401 reason masters and enquiry outcome', () => {
  it('TEST-RSN-P401-01 a tenant with no reasons gets the 24 defaults on first read, once', async () => {
    const before = await env.admin.query(
      `select count(*)::int as n from app.reason_master where tenant_id = $1`,
      [env.A.tenantId],
    );
    expect(before.rows[0].n).toBe(0);
    const rows = await listReasons();
    expect(rows).toHaveLength(24);
    expect(byCode(rows, 'NOT_INTERESTED', 'RATE_TOO_HIGH').label).toBe('Rate too high');
    await listReasons();
    const after = await env.admin.query(
      `select count(*)::int as n from app.reason_master where tenant_id = $1`,
      [env.A.tenantId],
    );
    expect(after.rows[0].n).toBe(24);
  });

  it('TEST-RSN-P401-02 config.manage adds a reason (201, idempotent); a duplicate code is 422; a sales user is 403', async () => {
    const admin = env.appAs(env.A, ADMIN);
    const k = key('add');
    const body = {
      reasonType: 'NOT_INTERESTED',
      code: 'BAD_SERVICE',
      label: 'Unhappy with earlier service',
      sortOrder: 60,
    };
    const res = await request(admin).post('/v1/reason-masters').set('Idempotency-Key', k).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers.etag).toBe('"1"');
    expect(res.body).toMatchObject({ code: 'BAD_SERVICE', active: true, sortOrder: 60 });
    const replay = await request(admin).post('/v1/reason-masters').set('Idempotency-Key', k).send(body);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(res.body.id);
    const dup = await request(admin).post('/v1/reason-masters').set('Idempotency-Key', key('dup')).send(body);
    expect(dup.status).toBe(422);
    const sales = await request(env.appAs(env.A, SALES))
      .post('/v1/reason-masters')
      .set('Idempotency-Key', key('sales'))
      .send({ ...body, code: 'NOT_ALLOWED' });
    expect(sales.status).toBe(403);
    const audit = await env.admin.query(
      `select count(*)::int as n from app.audit_event where entity_id = $1 and action = 'reason_master.created'`,
      [res.body.id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('TEST-RSN-P401-03 a call "Not interested — rate too high" sets the lead outcome and reason and writes one thread row', async () => {
    const lead = await createAssignedLead();
    const rate = byCode(await listReasons(), 'NOT_INTERESTED', 'RATE_TOO_HIGH');
    const res = await request(env.appAs(env.A, SALES))
      .post(`/v1/leads/${lead.id}/call-outcomes`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .set('Idempotency-Key', key('call'))
      .send({ outcomeCode: 'NOT_INTERESTED', reasonId: rate.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ enquiryOutcome: 'NOT_INTERESTED', reasonId: rate.id });
    const row = await env.admin.query(`select enquiry_outcome, reason_id from app.lead where id = $1`, [
      lead.id,
    ]);
    expect(row.rows[0]).toEqual({ enquiry_outcome: 'NOT_INTERESTED', reason_id: rate.id });
    const thread = await env.admin.query(
      `select outcome, reason_id, source, activity_id is not null as has_activity from app.lead_enquiry_history where lead_id = $1`,
      [lead.id],
    );
    expect(thread.rows).toEqual([
      { outcome: 'NOT_INTERESTED', reason_id: rate.id, source: 'CALL_OUTCOME', has_activity: true },
    ]);
    const missing = await request(env.appAs(env.A, SALES))
      .post(`/v1/leads/${lead.id}/call-outcomes`)
      .set('If-Match', `"${res.body.lockVersion}"`)
      .set('Idempotency-Key', key('call2'))
      .send({ outcomeCode: 'NOT_INTERESTED', reason: 'too costly' });
    expect(missing.status).toBe(422);
  });

  it('TEST-RSN-P401-04 a retired reason is refused on a new pick but stays visible on the lead that carries it', async () => {
    const admin = env.appAs(env.A, ADMIN);
    const lead = await createLead();
    const elsewhere = byCode(await listReasons(), 'NOT_INTERESTED', 'TOOK_LOAN_ELSEWHERE');
    const picked = await request(env.appAs(env.A, SALES))
      .patch(`/v1/leads/${lead.id}`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .send({ enquiryOutcome: 'NOT_INTERESTED', reasonId: elsewhere.id });
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);

    const stale = await request(admin)
      .patch(`/v1/reason-masters/${elsewhere.id}`)
      .set('If-Match', `"${elsewhere.lockVersion + 5}"`)
      .send({ active: false });
    expect(stale.status).toBe(409);
    const retired = await request(admin)
      .patch(`/v1/reason-masters/${elsewhere.id}`)
      .set('If-Match', `"${elsewhere.lockVersion}"`)
      .send({ active: false });
    expect(retired.status, JSON.stringify(retired.body)).toBe(200);
    expect(retired.body).toMatchObject({ active: false, lockVersion: elsewhere.lockVersion + 1 });

    expect((await listReasons()).some((r) => r.id === elsewhere.id)).toBe(false);
    expect(byCode(await listReasons(true), 'NOT_INTERESTED', 'TOOK_LOAN_ELSEWHERE').active).toBe(false);

    const other = await createLead();
    const refused = await request(env.appAs(env.A, SALES))
      .patch(`/v1/leads/${other.id}`)
      .set('If-Match', `"${other.lockVersion}"`)
      .send({ enquiryOutcome: 'NOT_INTERESTED', reasonId: elsewhere.id });
    expect(refused.status).toBe(422);
    expect(refused.body.error.details[0]).toMatchObject({ field: 'reasonId', issue: 'RETIRED' });

    const old = await request(env.appAs(env.A, SALES)).get(`/v1/leads/${lead.id}`);
    expect(old.body.reasonId).toBe(elsewhere.id);
    const thread = await request(env.appAs(env.A, SALES)).get(`/v1/leads/${lead.id}/enquiry-history`);
    expect(thread.status).toBe(200);
    expect(thread.body.data[0]).toMatchObject({
      reasonId: elsewhere.id,
      reasonLabel: 'Already took a loan elsewhere',
    });
  });

  it('TEST-RSN-P401-05 the last active reason of a list cannot be retired', async () => {
    const admin = env.appAs(env.A, ADMIN);
    const go = (await listReasons()).filter((r) => r.reasonType === 'GO_NOT_CONVERTED');
    for (const r of go.slice(1)) {
      const res = await request(admin)
        .patch(`/v1/reason-masters/${r.id}`)
        .set('If-Match', `"${r.lockVersion}"`)
        .send({ active: false });
      expect(res.status).toBe(200);
    }
    const last = await request(admin)
      .patch(`/v1/reason-masters/${go[0]!.id}`)
      .set('If-Match', `"${go[0]!.lockVersion}"`)
      .send({ active: false });
    expect(last.status).toBe(422);
    expect(last.body.error.details[0]).toMatchObject({ field: 'active', issue: 'LAST_ACTIVE' });
  });

  it('TEST-RSN-P401-06 Disqualify with a reason writes the coarse code, the status history reason and the thread', async () => {
    const lead = await createAssignedLead();
    // TC-LEAD-WF2-017: disqualifying needs contact to have been attempted first.
    const attempted = await request(env.appAs(env.A, SALES))
      .post(`/v1/leads/${lead.id}/transitions`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .set('Idempotency-Key', key('attempt'))
      .send({ transitionCode: 'T-LEAD-01' });
    expect(attempted.status, JSON.stringify(attempted.body)).toBe(200);
    const cibil = byCode(await listReasons(), 'DISQUALIFIED', 'LOW_CIBIL');
    const res = await request(env.appAs(env.A, SALES))
      .post(`/v1/leads/${lead.id}/transitions`)
      .set('If-Match', attempted.headers.etag as string)
      .set('Idempotency-Key', key('disq'))
      .send({ transitionCode: 'T-LEAD-05', reasonId: cibil.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      state: 'DISQUALIFIED',
      disqualificationReason: 'NOT_ELIGIBLE',
      reasonId: cibil.id,
    });
    const hist = await env.admin.query(
      `select reason_code from app.lead_status_history where lead_id = $1 and transition_code = 'T-LEAD-05'`,
      [lead.id],
    );
    expect(hist.rows).toEqual([{ reason_code: 'LOW_CIBIL' }]);
    const thread = await env.admin.query(
      `select outcome, reason_id, source from app.lead_enquiry_history where lead_id = $1`,
      [lead.id],
    );
    expect(thread.rows).toEqual([{ outcome: 'DISQUALIFIED', reason_id: cibil.id, source: 'TRANSITION' }]);
  });
});
