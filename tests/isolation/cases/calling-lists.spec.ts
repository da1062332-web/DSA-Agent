// TEST-SEC-001 cases for crm/leads calling lists (migration 0195; owner: Bhushan), API-CALL-001..008. Tenant B holds both calling-list
// permissions and every lead permission, and still cannot see, share out, dial or close anything of tenant A: unknown (404), nothing
// written, nothing audited. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const LIST_A = `cls_${'0'.repeat(25)}A`;
const ENTRY_A = `cle_${'0'.repeat(25)}A`;
const MOBILE_A = '+919876502201';
const codes: PermissionCode[] = [
  ...ALL_ADMIN,
  'calling_list.manage',
  'calling_list.work',
  'lead.read',
  'lead.create',
  'lead.update',
  'activity.create',
];
const asB = () => request(env.appAs(env.B, codes));

beforeAll(async () => {
  env = await startIsolationEnv();
  const { tenantId, userIds } = env.A;
  await env.admin.query(
    `insert into app.calling_list (id, tenant_id, name, file_name, total_rows, added_count, created_by, updated_by)
     values ($1, $2, 'Tenant A list', 'a.csv', 1, 1, 'iso', 'iso')`,
    [LIST_A, tenantId],
  );
  await env.admin.query(
    `insert into app.calling_list_entry (id, tenant_id, list_id, row_number, full_name, mobile_e164, mobile_hash, assigned_user_id,
                                         assigned_at, created_by, updated_by)
     values ($1, $2, $3, 1, 'Synthetic Person', $4, decode('a1', 'hex'), $5, now(), 'iso', 'iso')`,
    [ENTRY_A, tenantId, LIST_A, MOBILE_A, userIds[0]],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const unchanged = async () => {
  const entry = await env.admin.query(
    `select status, assigned_user_id, lock_version, attempts, lead_id from app.calling_list_entry where id = $1`,
    [ENTRY_A],
  );
  expect(entry.rows[0]).toEqual({
    status: 'PENDING',
    assigned_user_id: env.A.userIds[0],
    lock_version: 0,
    attempts: 0,
    lead_id: null,
  });
};
const nothingLeaked = (body: unknown) => {
  const text = JSON.stringify(body);
  for (const secret of [ENTRY_A, LIST_A, 'Synthetic Person', '9876502201'])
    expect(text).not.toContain(secret);
};

describe('TEST-SEC-001 calling lists: tenants never cross', () => {
  it('API-CALL-001: a tenant B upload of a number tenant A holds is its own list, and leaves tenant A alone', async () => {
    const res = await asB()
      .post('/v1/calling-lists')
      .set('Idempotency-Key', 'iso_call_upload_b')
      .send({
        name: 'Tenant B list',
        fileName: 'b.csv',
        contentBase64: Buffer.from(`name,mobile\nB Person,${MOBILE_A}\n`).toString('base64'),
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ addedCount: 1, skipped: { alreadyListed: 0 } });
    const rows = await env.admin.query(
      `select tenant_id from app.calling_list_entry where mobile_e164 = $1 order by tenant_id`,
      [MOBILE_A],
    );
    expect(rows.rows.map((r) => r.tenant_id).sort()).toEqual([env.A.tenantId, env.B.tenantId].sort());
    await unchanged();
  });

  it('API-CALL-002: tenant B does not see the tenant A list', async () => {
    const res = await asB().get('/v1/calling-lists');
    expect(res.status).toBe(200);
    expect(res.body.data.map((l: { name: string }) => l.name)).toEqual(['Tenant B list']);
  });

  it('API-CALL-003: tenant B cannot read the entries of a tenant A list (404)', async () => {
    const res = await asB().get(`/v1/calling-lists/${LIST_A}/entries`);
    expect(res.status).toBe(404);
    nothingLeaked(res.body);
  });

  it('API-CALL-004: tenant B cannot share out a tenant A list (404, nothing written)', async () => {
    const res = await asB()
      .post(`/v1/calling-lists/${LIST_A}/assignments`)
      .set('Idempotency-Key', 'iso_call_assign_b')
      .send({ userIds: [env.B.userIds[0]], entryIds: [ENTRY_A] });
    expect(res.status).toBe(404);
    await unchanged();
  });

  it('API-CALL-005: tenant B is offered none of tenant A people', async () => {
    const res = await asB().get('/v1/calling-list-assignees');
    expect(res.status).toBe(200);
    for (const id of env.A.userIds) expect(JSON.stringify(res.body)).not.toContain(id);
  });

  it('API-CALL-006: tenant B does not get tenant A numbers in its own queue', async () => {
    for (const view of ['OPEN', 'DONE']) {
      const res = await asB().get(`/v1/calling-list-entries?view=${view}`);
      expect(res.status).toBe(200);
      nothingLeaked(res.body);
    }
  });

  it('API-CALL-007: tenant B cannot see the number of a tenant A entry (404, nothing audited)', async () => {
    const res = await asB().post(`/v1/calling-list-entries/${ENTRY_A}/phone-reveal`).send({});
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('9876502201');
    const audit = await env.admin.query(
      `select count(*)::int as n from app.audit_event where entity_id = $1`,
      [ENTRY_A],
    );
    expect(audit.rows[0].n).toBe(0);
  });

  it('API-CALL-008: tenant B cannot record an outcome on a tenant A entry (404, nothing written, no lead)', async () => {
    const res = await asB()
      .post(`/v1/calling-list-entries/${ENTRY_A}/outcomes`)
      .set('If-Match', '"0"')
      .set('Idempotency-Key', 'iso_call_outcome_b')
      .send({
        outcome: 'INTERESTED',
        lead: {
          fullName: 'Synthetic Person',
          branchId: env.B.branchId,
          productCategory: 'PL',
          consentGiven: true,
        },
      });
    expect(res.status, JSON.stringify(res.body)).toBe(404);
    await unchanged();
    const leads = await env.admin.query(`select count(*)::int as n from app.lead where mobile_e164 = $1`, [
      MOBILE_A,
    ]);
    expect(leads.rows[0].n).toBe(0);
  });
});
