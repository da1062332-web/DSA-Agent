// TEST-SEC-001 cases for P4-12 internal support desk (owner: Dipanshu). Tenant A has a ticket on its own application and its own SLA
// hours. Tenant B, with every support permission, cannot read, change or move A's ticket (404), never sees it in its queue, cannot report
// a ticket against A's application (404, the same answer as an unknown id), and keeps its own default SLA hours.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CODES = ['support_ticket.create', 'support_ticket.manage'] as const;
const APP_A = 'app_iso_sup_a';
let ticketId = '';

beforeAll(async () => {
  env = await startIsolationEnv();
  const t = env.A;
  await env.admin.query(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ('cust_iso_sup_a', $1, 'INDIVIDUAL', 'Iso Support Borrower', $2, 'iso', 'iso')`,
    [t.tenantId, t.branchId],
  );
  await env.admin.query(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                       status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, 'cust_iso_sup_a', 'PL', 200000, 'SALARIED', 'DRAFT', $4, 'iso', 'iso')`,
    [APP_A, t.tenantId, t.branchId, t.userIds[0]],
  );
  const a = env.appAs(env.A, [...CODES]);
  const created = await request(a).post('/v1/support-tickets').set('Idempotency-Key', 'iso-sup-0001').send({
    referenceType: 'LOAN_APPLICATION',
    referenceId: APP_A,
    issueType: 'BUG',
    priority: 'P2',
    title: 'Isolation ticket',
    description: 'Only tenant A may see this ticket.',
  });
  ticketId = created.body.id;
  const sla = await request(a).get('/v1/support-tickets/sla-settings');
  await request(a)
    .put('/v1/support-tickets/sla-settings')
    .set('If-Match', String(sla.headers.etag))
    .send({ hours: { P1: 1, P2: 8, P3: 24 } });
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 P4-12 support desk isolation', () => {
  it('ISO-SUP-001 tenant B cannot read, change or move tenant A ticket: 404 each time', async () => {
    expect(ticketId).toMatch(/^stk_/);
    const b = env.appAs(env.B, [...CODES]);
    expect((await request(b).get(`/v1/support-tickets/${ticketId}`)).status).toBe(404);
    const patch = await request(b)
      .patch(`/v1/support-tickets/${ticketId}`)
      .set('If-Match', '"0"')
      .send({ priority: 'P1' });
    expect(patch.status).toBe(404);
    const move = await request(b)
      .post(`/v1/support-tickets/${ticketId}/transitions`)
      .set('Idempotency-Key', 'iso-sup-b-0001')
      .set('If-Match', '"0"')
      .send({ toStatus: 'IN_PROGRESS' });
    expect(move.status).toBe(404);
    const queue = await request(b).get('/v1/support-tickets?limit=200');
    expect(queue.status).toBe(200);
    expect(queue.body.data.map((t: { id: string }) => t.id)).not.toContain(ticketId);
  });

  it('ISO-SUP-002 tenant B cannot report against tenant A application (404) and keeps its own SLA hours', async () => {
    const b = env.appAs(env.B, [...CODES]);
    const res = await request(b).post('/v1/support-tickets').set('Idempotency-Key', 'iso-sup-b-0002').send({
      referenceType: 'LOAN_APPLICATION',
      referenceId: APP_A,
      issueType: 'BUG',
      title: 'Cross tenant',
      description: 'Should not find the record.',
    });
    expect(res.status).toBe(404);
    expect((await request(b).get('/v1/support-tickets/sla-settings')).body).toEqual({
      hours: { P1: 4, P2: 24, P3: 72 },
    });
    const unchanged = await env.admin.query(
      `select status, lock_version from app.support_ticket where id = $1`,
      [ticketId],
    );
    expect(unchanged.rows[0]).toEqual({ status: 'OPEN', lock_version: 0 });
  });
});
