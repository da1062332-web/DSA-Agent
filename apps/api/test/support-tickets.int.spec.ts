// P4-12 internal support desk against a real database (owner: Dipanshu). A throwaway PostgreSQL 16 container with every migration
// applied (0124 included), connected as dsa_api with the production dependencies. Synthetic data only.
//   Reporting: the record must exist in the tenant (404 otherwise); the due time follows the priority; the branch is the record's.
//   Visibility: a reporter sees only their own tickets and cannot change them (403); a manager sees the whole queue, most urgent first.
//   Transitions: resolve needs a root cause (422), CLOSED is final, reopening clears the resolution; the reporter's notice is queued.
//   SLA: a breach is marked once and raises exactly one task (application) or one alert (general); settings move new due times.
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { slaContext, sweepSupportBreaches } from '../src/modules/support/sla-job';

let env: IsolationEnv;
const APP_A = 'app_sup_a'; // tenant A, DRAFT
const APP_B = 'app_sup_b'; // tenant B
let n = 0;
const REPORT = ['support_ticket.create'] as const;
const MANAGER = ['support_ticket.create', 'support_ticket.manage'] as const;
const reporter = () => env.appAs(env.A, [...REPORT], 0);
const otherReporter = () => env.appAs(env.A, [...REPORT], 1);
const manager = () => env.appAs(env.A, [...MANAGER], 1);
const report = (app = reporter(), extra: Record<string, unknown> = {}) =>
  request(app)
    .post('/v1/support-tickets')
    .set('Idempotency-Key', `idem-sup-${++n}`)
    .send({
      referenceType: 'LOAN_APPLICATION',
      referenceId: APP_A,
      stageAtReport: 'DRAFT',
      issueType: 'LENDER_INTEGRATION',
      priority: 'P2',
      title: 'Lender case will not submit',
      description: 'The submit button spins and nothing happens.',
      ...extra,
    });
const move = (id: string, version: number, body: Record<string, unknown>, app = manager()) =>
  request(app)
    .post(`/v1/support-tickets/${id}/transitions`)
    .set('Idempotency-Key', `idem-sup-mv-${++n}`)
    .set('If-Match', `"${version}"`)
    .send(body);
const hours = (a: string, b: string) => (new Date(a).getTime() - new Date(b).getTime()) / 3_600_000;

beforeAll(async () => {
  env = await startIsolationEnv();
  for (const [t, app, cust] of [
    [env.A, APP_A, 'cust_sup_a'],
    [env.B, APP_B, 'cust_sup_b'],
  ] as const) {
    await env.admin.query(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', 'Synthetic Borrower', $3, 'iso', 'iso')`,
      [cust, t.tenantId, t.branchId],
    );
    await env.admin.query(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type,
                                         status, sales_owner_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'PL', 300000, 'SALARIED', 'DRAFT', $5, 'iso', 'iso')`,
      [app, t.tenantId, t.branchId, cust, t.userIds[0]],
    );
  }
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('P4-12 support desk against PostgreSQL', () => {
  it('TEST-SUP-INT-001 migration 0124 verifies: every check of 124.verify.sql passes', async () => {
    const verify = fs.readFileSync(
      path.resolve(__dirname, '../../../tools/sql/batch/124.verify.sql'),
      'utf8',
    );
    const rows = (await env.admin.query(verify)) as unknown as
      { rows?: { check: string; result: string }[] }[] | { rows: { check: string; result: string }[] };
    const result = Array.isArray(rows) ? rows[rows.length - 1]!.rows! : rows.rows;
    expect(result.length).toBeGreaterThanOrEqual(8);
    expect(result.filter((r) => r.result !== 'PASS')).toEqual([]);
  });

  it('TEST-SUP-INT-002 a report on an application gets the P2 due time and the application branch; an unknown or other-tenant record is 404; a replay returns the same ticket', async () => {
    const key = `idem-sup-replay-${++n}`;
    const body = {
      referenceType: 'LOAN_APPLICATION',
      referenceId: APP_A,
      stageAtReport: 'DRAFT',
      issueType: 'BUG',
      priority: 'P2',
      title: 'Checklist does not refresh',
      description: 'The checklist keeps the old items after an upload.',
    };
    const first = await request(reporter())
      .post('/v1/support-tickets')
      .set('Idempotency-Key', key)
      .send(body);
    expect(first.status).toBe(201);
    expect(first.headers.etag).toBe('"0"');
    expect(first.body).toMatchObject({
      status: 'OPEN',
      reporterId: env.A.userIds[0],
      assigneeId: null,
      breachedAt: null,
    });
    expect(hours(first.body.dueAt, first.body.createdAt)).toBeCloseTo(24, 5);
    const again = await request(reporter())
      .post('/v1/support-tickets')
      .set('Idempotency-Key', key)
      .send(body);
    expect(again.body.id).toBe(first.body.id);
    const stored = await env.admin.query(`select branch_id from app.support_ticket where id = $1`, [
      first.body.id,
    ]);
    expect(stored.rows[0].branch_id).toBe(env.A.branchId);

    for (const referenceId of ['app_sup_unknown', APP_B]) {
      const res = await report(reporter(), { referenceId });
      expect(res.status, referenceId).toBe(404);
    }
    const general = await report(reporter(), { referenceType: 'GENERAL', referenceId: null, priority: 'P1' });
    expect(general.status).toBe(201);
    expect(hours(general.body.dueAt, general.body.createdAt)).toBeCloseTo(4, 5);

    // The audit row keeps codes and ids, never the free text.
    const audit = await env.admin.query(
      `select after from app.audit_event where entity_id = $1 and action = 'support_ticket.created'`,
      [first.body.id],
    );
    expect(JSON.stringify(audit.rows)).not.toContain('Checklist');
  });

  it('TEST-SUP-INT-003 a reporter sees only their own tickets and cannot change them; a manager sees the queue, most urgent first', async () => {
    const mine = await report(reporter(), { priority: 'P3' });
    const p1 = await report(reporter(), { priority: 'P1', referenceType: 'GENERAL', referenceId: null });
    // Another reporter: 404 on someone else's ticket, and an own list without it.
    expect((await request(otherReporter()).get(`/v1/support-tickets/${mine.body.id}`)).status).toBe(404);
    const theirs = await request(otherReporter()).get('/v1/support-tickets');
    expect(theirs.body.data.map((t: { id: string }) => t.id)).not.toContain(mine.body.id);
    // The reporter reads their own but may not change it.
    expect((await request(reporter()).get(`/v1/support-tickets/${mine.body.id}`)).status).toBe(200);
    const patch = await request(reporter())
      .patch(`/v1/support-tickets/${mine.body.id}`)
      .set('If-Match', '"0"')
      .send({ priority: 'P1' });
    expect(patch.status).toBe(403);
    // The manager's queue is ordered by due time: the P1 comes before the P3.
    const queue = await request(manager()).get('/v1/support-tickets?status=OPEN&limit=200');
    const ids = queue.body.data.map((t: { id: string }) => t.id);
    expect(ids.indexOf(p1.body.id)).toBeLessThan(ids.indexOf(mine.body.id));
    // Another tenant sees nothing of it.
    expect(
      (await request(env.appAs(env.B, [...MANAGER])).get(`/v1/support-tickets/${mine.body.id}`)).status,
    ).toBe(404);
  });

  it('TEST-SUP-INT-004 transitions: resolve needs a root cause, the reporter is told, CLOSED is final, reopening clears the resolution', async () => {
    const t = await report();
    let res = await move(t.body.id, 0, { toStatus: 'IN_PROGRESS' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('IN_PROGRESS');
    const noCause = await move(t.body.id, res.body.version, { toStatus: 'RESOLVED' });
    expect(noCause.status).toBe(422);
    expect(noCause.body.error.details[0]).toMatchObject({ field: 'rootCause' });
    res = await move(t.body.id, res.body.version, {
      toStatus: 'RESOLVED',
      rootCause: 'Missing empanelment for the lender',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'RESOLVED', rootCause: 'Missing empanelment for the lender' });
    expect(res.body.resolvedBy).toBe(env.A.userIds[1]);
    const event = await env.admin.query(
      `select payload from app.outbox_event where subject_id = $1 and event_type = 'support_ticket.status_changed'
        order by created_at desc limit 1`,
      [t.body.id],
    );
    expect(event.rows[0].payload).toMatchObject({ toStatus: 'RESOLVED', reporterId: env.A.userIds[0] });
    expect(JSON.stringify(event.rows[0].payload)).not.toContain('empanelment');

    // Reopen: the resolution no longer stands.
    const reopened = await move(t.body.id, res.body.version, { toStatus: 'IN_PROGRESS' });
    expect(reopened.body).toMatchObject({ status: 'IN_PROGRESS', rootCause: null, resolvedAt: null });
    res = await move(t.body.id, reopened.body.version, {
      toStatus: 'RESOLVED',
      rootCause: 'Empanelment added for the lender',
    });
    res = await move(t.body.id, res.body.version, { toStatus: 'CLOSED' });
    expect(res.body.status).toBe('CLOSED');
    const after = await move(t.body.id, res.body.version, { toStatus: 'IN_PROGRESS' });
    expect(after.status).toBe(409);
    expect(after.body.error.code).toBe('INVALID_STATE');
    // A stale version is refused.
    expect((await move(t.body.id, 0, { toStatus: 'IN_PROGRESS' })).status).toBe(409);
  });

  it('TEST-SUP-INT-005 a breach is marked once and raises exactly one task (application) or one alert (general), never twice', async () => {
    const onApp = await report(reporter(), { priority: 'P1' });
    const general = await report(reporter(), { referenceType: 'GENERAL', referenceId: null, priority: 'P1' });
    // Assign both so the recipient is known, then move their due time into the past.
    for (const t of [onApp, general]) {
      const a = await request(manager())
        .patch(`/v1/support-tickets/${t.body.id}`)
        .set('If-Match', `"${t.body.version}"`)
        .send({ assigneeId: env.A.userIds[1] });
      expect(a.status).toBe(200);
    }
    await env.admin.query(
      `update app.support_ticket set due_at = now() - interval '1 minute' where id = any($1)`,
      [[onApp.body.id, general.body.id]],
    );
    // The create booked the SLA job.
    const jobs = await env.admin.query(
      `select count(*)::int as n from app.job_queue where tenant_id = $1 and job_type = 'SUPPORT_TICKET_SLA' and status = 'PENDING'`,
      [env.A.tenantId],
    );
    expect(jobs.rows[0].n).toBeGreaterThan(0);

    const runner = createTxRunner(env.db);
    const sweep = () =>
      runner.withTenantTx(slaContext(env.A.tenantId, new Date()), (tx) =>
        sweepSupportBreaches(tx, env.A.tenantId, env.deps),
      );
    const first = await sweep();
    expect(first.breached).toBeGreaterThanOrEqual(2);
    const second = await sweep();
    expect(second.breached).toBe(0);

    const tasks = await env.admin.query(
      `select owner_user_id, linked_type, linked_id from app.task where idempotency_key = $1`,
      [`stk_breach_${onApp.body.id}`],
    );
    expect(tasks.rows).toEqual([
      { owner_user_id: env.A.userIds[1], linked_type: 'LOAN_APPLICATION', linked_id: APP_A },
    ]);
    expect(
      (
        await env.admin.query(`select count(*)::int as n from app.task where idempotency_key = $1`, [
          `stk_breach_${general.body.id}`,
        ])
      ).rows[0].n,
    ).toBe(0);
    const alert = await env.admin.query(
      `select payload from app.outbox_event where subject_id = $1 and event_type = 'support_ticket.sla_breached'`,
      [general.body.id],
    );
    expect(alert.rows).toHaveLength(1);
    expect(alert.rows[0].payload).toMatchObject({ via: 'ALERT', alertUserId: env.A.userIds[1] });
    const viaTask = await env.admin.query(
      `select payload from app.outbox_event where subject_id = $1 and event_type = 'support_ticket.sla_breached'`,
      [onApp.body.id],
    );
    expect(viaTask.rows).toEqual([{ payload: expect.objectContaining({ via: 'TASK', alertUserId: null }) }]);
    const flagged = await request(manager()).get('/v1/support-tickets?breached=true&limit=200');
    expect(flagged.body.data.map((t: { id: string }) => t.id)).toEqual(
      expect.arrayContaining([onApp.body.id, general.body.id]),
    );
  });

  it('TEST-SUP-INT-006 SLA settings: defaults until set, If-Match guards the save, new tickets and re-prioritised ones use them, other tenants unaffected', async () => {
    const get = await request(manager()).get('/v1/support-tickets/sla-settings');
    expect(get.status).toBe(200);
    expect(get.body).toEqual({ hours: { P1: 4, P2: 24, P3: 72 } });
    const etag = String(get.headers.etag);
    const put = await request(manager())
      .put('/v1/support-tickets/sla-settings')
      .set('If-Match', etag)
      .send({ hours: { P1: 2, P2: 12, P3: 48 } });
    expect(put.status).toBe(200);
    expect(put.headers.etag).not.toBe(etag);
    const stale = await request(manager())
      .put('/v1/support-tickets/sla-settings')
      .set('If-Match', etag)
      .send({ hours: { P1: 1, P2: 12, P3: 48 } });
    expect(stale.status).toBe(409);

    const t = await report(reporter(), { priority: 'P3' });
    expect(hours(t.body.dueAt, t.body.createdAt)).toBeCloseTo(48, 5);
    const re = await request(manager())
      .patch(`/v1/support-tickets/${t.body.id}`)
      .set('If-Match', `"${t.body.version}"`)
      .send({ priority: 'P1' });
    expect(re.status).toBe(200);
    expect(hours(re.body.dueAt, t.body.createdAt)).toBeCloseTo(2, 5);
    const b = await request(env.appAs(env.B, [...MANAGER])).get('/v1/support-tickets/sla-settings');
    expect(b.body).toEqual({ hours: { P1: 4, P2: 24, P3: 72 } });
  });

  it('TEST-SUP-INT-007 an unassigned breach in a branch with no owner or administrator reaches the whole-tenant owner in head office', async () => {
    const q = (text: string, values: unknown[]) => env.admin.query(text, values);
    const t = env.A;
    await q(
      `insert into app.branch (id, tenant_id, organisation_id, code, name, pincode, created_by, updated_by)
       values ('br_sup_ho', $1, $2, 'SUPHO', 'Synthetic Head Office', '400001', 'iso', 'iso')`,
      [t.tenantId, t.orgId],
    );
    await q(
      `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
       values ('usr_sup_owner', $1, 'sub-sup-owner', 'sup-owner@iso-a.example.com', 'Synthetic Owner', 'br_sup_ho', 'iso', 'iso')`,
      [t.tenantId],
    );
    await q(
      `insert into app.role (id, tenant_id, code, name, created_by) values ('role_sup_owner', $1, 'ROLE-ORG-OWNER', 'DSA owner', 'iso')`,
      [t.tenantId],
    );
    await q(
      `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, created_by)
       values ('ura_sup_owner', $1, 'usr_sup_owner', 'role_sup_owner', 'TENANT', '{}', 'iso')`,
      [t.tenantId],
    );
    const onApp = await report(reporter(), { priority: 'P1' });
    const general = await report(reporter(), { referenceType: 'GENERAL', referenceId: null, priority: 'P1' });
    await q(`update app.support_ticket set due_at = now() - interval '1 minute' where id = any($1)`, [
      [onApp.body.id, general.body.id],
    ]);
    const runner = createTxRunner(env.db);
    await runner.withTenantTx(slaContext(t.tenantId, new Date()), (tx) =>
      sweepSupportBreaches(tx, t.tenantId, env.deps),
    );

    const raised = await q(
      `select subject_id, payload from app.outbox_event where event_type = 'support_ticket.sla_breached' and subject_id = any($1)`,
      [[onApp.body.id, general.body.id]],
    );
    const via = new Map(raised.rows.map((r) => [r.subject_id, r.payload]));
    expect(via.get(onApp.body.id)).toMatchObject({ via: 'TASK' });
    expect(via.get(general.body.id)).toMatchObject({ via: 'ALERT', alertUserId: 'usr_sup_owner' });
    const task = await q(`select owner_user_id from app.task where idempotency_key = $1`, [
      `stk_breach_${onApp.body.id}`,
    ]);
    expect(task.rows).toEqual([{ owner_user_id: 'usr_sup_owner' }]);
  });
});
