// The server-side defects of the manual test report of 2026-12-02, against a real Postgres with every migration and the production
// dependencies (the isolation harness). Each case was failing before its fix. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

let env: IsolationEnv;
const ROOT = path.resolve(__dirname, '../../..');
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
const idem = () => `idem_mtr_${Date.now()}_${Math.random().toString(36).slice(2)}`;

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

async function seedTask(
  id: string,
  o: { owner?: string; status?: 'OPEN' | 'COMPLETED'; minutes: number; linkedId?: string },
) {
  const A = env.A;
  const owner = o.owner ?? A.userIds[0];
  const status = o.status ?? 'OPEN';
  await q(
    `insert into app.task (id, tenant_id, type, title, owner_user_id, linked_type, linked_id, branch_id, priority, status, due_at,
                           idempotency_key, created_by_source, created_by, updated_by, completed_at, completed_by)
     values ($1, $2, 'GENERAL', $3, $4, 'LEAD', $5, $6, 'MEDIUM', $7, now() + ($8 || ' minutes')::interval, $9, 'USER', $4, $4,
             case when $7 = 'COMPLETED' then now() end, case when $7 = 'COMPLETED' then $4 end)`,
    [
      id,
      A.tenantId,
      `Task ${id}`,
      owner,
      o.linkedId ?? 'lead_mtr_none',
      A.branchId,
      status,
      String(o.minutes),
      `idem_${id}`,
    ],
  );
}

describe('manual test report 2026-12-02: tasks', () => {
  it('TEST-MTR-TASK-01 DEF-07 "Load more" returns the next page, not page 1 again; the pages together hold every task once', async () => {
    for (let i = 0; i < 25; i++)
      await seedTask(`tsk_mtr_p${String(i).padStart(2, '0')}`, { minutes: 60 + i });
    const app = env.appAs(env.A, ['task.read']);
    const p1 = await request(app).get('/v1/tasks?view=ALL&limit=10');
    expect(p1.status).toBe(200);
    const p2 = await request(app).get(`/v1/tasks?view=ALL&limit=10&cursor=${p1.body.pagination.nextCursor}`);
    const p3 = await request(app).get(`/v1/tasks?view=ALL&limit=10&cursor=${p2.body.pagination.nextCursor}`);
    const ids = [...p1.body.data, ...p2.body.data, ...p3.body.data]
      .map((t: { id: string }) => t.id)
      .filter((id: string) => id.startsWith('tsk_mtr_p'));
    expect(p2.body.data[0].id).not.toBe(p1.body.data[0].id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(25);
    expect(p3.body.pagination.hasMore).toBe(false);
  });

  it('TEST-MTR-TASK-02 DEF-03 the Open filter answers 200 with open tasks only', async () => {
    await seedTask('tsk_mtr_done', { minutes: 5, status: 'COMPLETED' });
    for (const view of ['MINE', 'ALL']) {
      const res = await request(env.appAs(env.A, ['task.read'])).get(`/v1/tasks?view=${view}&status=OPEN`);
      expect(res.status, view).toBe(200);
      expect(
        res.body.data.every((t: { status: string }) => t.status === 'OPEN'),
        view,
      ).toBe(true);
    }
  });

  it('TEST-MTR-TASK-03 DEF-08 a completion note holding a PAN is refused (422) and the task stays open', async () => {
    await seedTask('tsk_mtr_pan', { minutes: 7 });
    const res = await request(env.appAs(env.A, ['task.read', 'task.update']))
      .post('/v1/tasks/tsk_mtr_pan/completion')
      .set('If-Match', '"0"')
      .set('Idempotency-Key', idem())
      .send({ outcomeCode: 'DONE', completionNote: 'Checked PAN ABCDE1234F with the customer' });
    expect(res.status).toBe(422);
    const row = await q(`select status, completion_note from app.task where id = 'tsk_mtr_pan'`);
    expect(row.rows[0]).toEqual({ status: 'OPEN', completion_note: null });
  });
});

describe('manual test report 2026-12-02: leads', () => {
  it("TEST-MTR-LEAD-01 DEF-05 disqualifying a lead cancels the owner's open tasks on it, with the reason; other people's tasks stay", async () => {
    const A = env.A;
    await q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id,
                             state, created_by, updated_by)
       values ('lead_mtr_dq', $1, $2, 'Synthetic Lead', '+919876501199', decode('99', 'hex'), 'PL', 'WEBSITE', $3, 'IN_PROGRESS', 'iso', 'iso')`,
      [A.tenantId, A.branchId, A.userIds[0]],
    );
    await seedTask('tsk_mtr_first', { minutes: 30, linkedId: 'lead_mtr_dq' });
    await seedTask('tsk_mtr_other', { minutes: 31, linkedId: 'lead_mtr_dq', owner: A.userIds[1] });
    const codes: PermissionCode[] = ['lead.read', 'lead.update', 'lead.qualify'];
    const res = await request(env.appAs(A, codes))
      .post('/v1/leads/lead_mtr_dq/transitions')
      .set('If-Match', '"0"')
      .set('Idempotency-Key', idem())
      .send({ transitionCode: 'T-LEAD-05', disqualificationReason: 'NOT_INTERESTED' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const tasks = await q(
      `select id, status, completion_note from app.task where linked_id = 'lead_mtr_dq' order by id`,
    );
    expect(tasks.rows).toEqual([
      { id: 'tsk_mtr_first', status: 'CANCELLED', completion_note: 'Lead disqualified' },
      { id: 'tsk_mtr_other', status: 'OPEN', completion_note: null },
    ]);
    const audit = await q(
      `select count(*)::int as n from app.audit_event where entity_id = 'tsk_mtr_first' and action = 'task.cancelled'`,
    );
    expect(audit.rows[0].n).toBe(1);
  });
});

describe('manual test report 2026-12-02: configuration', () => {
  const ADMIN: PermissionCode[] = ['config.manage', 'settings.manage' as PermissionCode];
  const body = (ops: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    organisationName: 'Same Name Pvt Ltd',
    constitution: 'PVT_LTD',
    timezone: 'Asia/Kolkata',
    operationalSettings: ops,
    ...extra,
  });

  it('TEST-MTR-CFG-01 ADM-02 saving the page (every field sent, time zone unchanged) succeeds and the values are there after a reload', async () => {
    const app = env.appAs(env.A, ADMIN);
    const before = await request(app).get('/v1/config');
    const saved = await request(app)
      .patch('/v1/config')
      .set('If-Match', String(before.headers.etag))
      .send(
        body({
          defaultSlaMinutes: 30,
          leadRoutingMode: 'MANUAL',
          businessHoursStart: '09:00',
          businessHoursEnd: '19:00',
          dataRetentionDays: 730,
        }),
      );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const after = await request(app).get('/v1/config');
    expect(after.body.operationalSettings).toEqual({
      defaultSlaMinutes: 30,
      leadRoutingMode: 'MANUAL',
      businessHoursStart: '09:00',
      businessHoursEnd: '19:00',
      dataRetentionDays: 730,
    });
    const rows = await q(
      `select key from app.setting where tenant_id = $1 and scope_type = 'TENANT' order by key`,
      [env.A.tenantId],
    );
    expect(rows.rows.map((r) => r.key)).toEqual(
      expect.arrayContaining([
        'ops.businessHoursEnd',
        'ops.businessHoursStart',
        'ops.dataRetentionDays',
        'ops.defaultSlaMinutes',
        'ops.leadRoutingMode',
      ]),
    );
    // The other tenant still reads the defaults.
    const other = await request(env.appAs(env.B, ADMIN)).get('/v1/config');
    expect(other.body.operationalSettings.defaultSlaMinutes).toBe(15);
  });

  it('TEST-MTR-CFG-02 ADM-03 an end of business before its start is refused (422) and nothing is stored', async () => {
    const app = env.appAs(env.A, ADMIN);
    const before = await request(app).get('/v1/config');
    const res = await request(app)
      .patch('/v1/config')
      .set('If-Match', String(before.headers.etag))
      .send(body({ businessHoursStart: '09:30', businessHoursEnd: '08:00' }));
    expect(res.status).toBe(422);
    const after = await request(app).get('/v1/config');
    expect(after.body.operationalSettings.businessHoursStart).toBe(
      before.body.operationalSettings.businessHoursStart,
    );
    expect(after.headers.etag).toBe(before.headers.etag);
  });

  it("TEST-MTR-CFG-03 ADM-02 a real time-zone change is saved (M-139 column grant), and only for the caller's tenant", async () => {
    const app = env.appAs(env.A, ADMIN);
    const before = await request(app).get('/v1/config');
    const res = await request(app)
      .patch('/v1/config')
      .set('If-Match', String(before.headers.etag))
      .send(body({}, { timezone: 'Asia/Dubai' }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const tz = await q(`select id, timezone from app.tenant where id in ($1, $2) order by id`, [
      env.A.tenantId,
      env.B.tenantId,
    ]);
    expect(tz.rows.find((r) => r.id === env.A.tenantId)!.timezone).toBe('Asia/Dubai');
    expect(tz.rows.find((r) => r.id === env.B.tenantId)!.timezone).toBe('Asia/Kolkata');
  });
});

describe('manual test report 2026-12-02: lenders and products', () => {
  const MANAGER: PermissionCode[] = [
    'config.manage',
    'lender.manage' as PermissionCode,
    'product.manage' as PermissionCode,
  ];

  it('TEST-MTR-LND-01 DEF-06 an empanelment and contacts that were saved are read back; the list counts the ACTIVE empanelments', async () => {
    const app = env.appAs(env.A, MANAGER);
    const lender = await request(app)
      .post('/v1/lenders')
      .set('Idempotency-Key', idem())
      .send({ name: 'Synthetic Bank', lenderType: 'BANK' });
    expect(lender.status, JSON.stringify(lender.body)).toBe(201);
    const id = lender.body.id as string;
    const emp = await request(app)
      .post(`/v1/lenders/${id}/empanelments`)
      .set('Idempotency-Key', idem())
      .send({ dsaCode: 'DSA-MTR-01', validFrom: '2026-12-01', permittedCategories: ['PL'] });
    expect(emp.status, JSON.stringify(emp.body)).toBe(201);
    const contacts = await request(app)
      .put(`/v1/lenders/${id}/contacts`)
      .set('If-Match', `"${lender.body.version}"`)
      .send({
        contacts: [
          {
            name: 'Synthetic Contact',
            role: 'RM',
            email: 'contact@example.com',
            phone: '+919800000001',
            channel: 'EMAIL',
            escalationLevel: 1,
          },
        ],
      });
    expect(contacts.status, JSON.stringify(contacts.body)).toBe(200);

    expect(
      (await request(app).get(`/v1/lenders/${id}/empanelments`)).body.data.map(
        (e: { dsaCode: string }) => e.dsaCode,
      ),
    ).toEqual(['DSA-MTR-01']);
    expect((await request(app).get(`/v1/lenders/${id}/contacts`)).body.data).toHaveLength(1);
    const list = await request(app).get('/v1/lenders?limit=50');
    expect(list.body.data.find((l: { id: string }) => l.id === id).activeEmpanelments).toBe(1);
  });

  it('TEST-MTR-PRD-01 DEF-10 a product is created with its own fields, then version 1 with the terms in the API shape', async () => {
    const app = env.appAs(env.A, MANAGER);
    const lender = await request(app)
      .post('/v1/lenders')
      .set('Idempotency-Key', idem())
      .send({ name: 'Synthetic NBFC', lenderType: 'NBFC' });
    const product = await request(app)
      .post('/v1/products')
      .set('Idempotency-Key', idem())
      .send({
        lenderId: lender.body.id,
        name: 'Home Loan Prime',
        category: 'HL',
        applicantTypes: ['SALARIED'],
        secured: true,
      });
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    const version = await request(app)
      .post(`/v1/products/${product.body.id}/versions`)
      .set('Idempotency-Key', idem())
      .send({
        amountMin: '500000.00',
        amountMax: '50000000.00',
        currency: 'INR',
        tenureMinMonths: 12,
        tenureMaxMonths: 240,
        illustrativeRateText: '8.50% - 11.00% p.a.',
        feeText: '0.5% + GST',
      });
    expect(version.status, JSON.stringify(version.body)).toBe(201);
    // The old screen's shape is what failed: the API refuses unknown keys.
    const old = await request(app)
      .post('/v1/products')
      .set('Idempotency-Key', idem())
      .send({
        lenderId: lender.body.id,
        name: 'Old Shape',
        category: 'HL',
        applicantTypes: ['SALARIED'],
        secured: true,
        amountMin: 1,
        tenureMin: 12,
      });
    expect(old.status).toBe(422);
  });
});

describe('manual test report 2026-12-02: messaging and migration 0139', () => {
  it('TEST-MTR-MSG-01 MSG-01 a template saves as a draft once migrations 0132 and 0135 are applied (the hosted 500 was their absence)', async () => {
    const res = await request(env.appAs(env.A, ['message_template.manage' as PermissionCode]))
      .post('/v1/message-templates')
      .set('Idempotency-Key', idem())
      .send({
        code: 'mtr.welcome',
        channel: 'EMAIL',
        body: 'Hello {{customerName}}.',
        variables: [{ name: 'customerName', required: true }],
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.status).toBe('DRAFT');
  });

  it('TEST-MTR-M139-01 tools/sql/0139/verify.sql passes on a database with every migration', async () => {
    const sqlText = readFileSync(path.join(ROOT, 'tools/sql/0139/verify.sql'), 'utf8');
    const res = await q(sqlText);
    const rows = (Array.isArray(res) ? res[res.length - 1] : res).rows as Array<{
      check_name: string;
      result: string;
    }>;
    expect(rows.length).toBe(3);
    for (const r of rows) expect(r.result, r.check_name).toBe('PASS');
  });
});
