// TEST-APP-AUTO-INT automatic credit review against a real database, with the production wiring (2026-11-28; migration 0155). The
// job handler is called directly (the test has no background worker). Synthetic data only.
import type { PermissionCode, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createAutoReviewHandler } from '../src/modules/origination/applications/auto-review';

let env: IsolationEnv;
const CODES: PermissionCode[] = ['application.read', 'application.update'];
const key = (l: string) => `arv_${l}_${Math.random().toString(36).slice(2, 10)}`;

const worker = (tenantId: string): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:background-worker',
    tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: 'test_worker',
  now: new Date(),
});

/** A file at Credit review; `complete` controls whether every check can pass. */
async function file(id: string, opts: { docsAccepted: boolean; match: boolean; income: boolean }) {
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  const cust = `cust_${id}`;
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Auto Review Borrower', $3, $4, $4)`,
    [cust, a.tenantId, a.branchId, u],
  );
  if (opts.income) {
    await q(
      `insert into app.customer_profile (tenant_id, customer_id, monthly_income, created_by, updated_by)
       values ($1, $2, 60000.00, $3, $3)`,
      [a.tenantId, cust, u],
    );
  }
  await q(
    `insert into app.customer_bank_account (tenant_id, customer_id, account_holder_name, bank_name, account_number_ciphertext, account_number_masked, ifsc_code, account_type, lock_version, created_by, updated_by)
     values ($1, $2, 'Auto Review Borrower', 'HDFC Bank', '\\x0201', '********9012', 'HDFC0001234', 'SAVINGS', 1, $3, $3)`,
    [a.tenantId, cust, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months,
        applicant_type, status, product_version_id, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', 500000.00, 46, 'SALARIED', 'DRAFT', null, $5, $5, $5)`,
    [id, a.tenantId, a.branchId, cust, u],
  );
  // UNDER_REVIEW needs a product version (T-APP-01 guard): a synthetic product for the test.
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ($1, $2, $4, 'NBFC', $3, $3)`,
    [`lnd_${id}`, a.tenantId, u, `Auto Review Lender ${id}`],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ($1, $2, $3, $5, 'PL', '{SALARIED}', false, 'ACTIVE', $4, $4)`,
    [`prd_${id}`, a.tenantId, `lnd_${id}`, u, `Auto Review PL ${id}`],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $4)`,
    [`prv_${id}`, a.tenantId, `prd_${id}`, u],
  );
  await q(`update app.loan_application set status = 'UNDER_REVIEW', product_version_id = $2 where id = $1`, [
    id,
    `prv_${id}`,
  ]);
  await q(
    `insert into app.application_party (id, tenant_id, application_id, customer_id, role, party_type, created_by)
     values ($1, $2, $3, $4, 'PRIMARY', 'INDIVIDUAL', $5)`,
    [`pty_${id}`, a.tenantId, id, cust, u],
  );
  await q(
    `insert into app.checklist_item (id, tenant_id, application_id, party_id, document_type_code, mandatory, status,
        source_decision_id, reviewed_by, reviewed_at, created_by, updated_by)
     values ($1, $2, $3, $4, 'PAN_CARD', true, $5, 'dr_test', $6, $7, $6, $6),
            ($8, $2, $3, $4, 'SALARY_SLIP', true, 'ACCEPTED', 'dr_test', $6, now(), $6, $6)`,
    [
      `chk_${id}_1`,
      a.tenantId,
      id,
      `pty_${id}`,
      opts.docsAccepted ? 'ACCEPTED' : 'PENDING',
      u,
      opts.docsAccepted ? new Date() : null,
      `chk_${id}_2`,
    ],
  );
  if (opts.match) {
    await q(
      `insert into app.lender_match_run (id, tenant_id, application_id, inputs, inputs_hash, evaluated_at, policy_count,
          eligible_count, created_by)
       values ($1, $2, $3, $4::jsonb, $5, now(), 3, 2, $6)`,
      [
        `lmr_${id}`,
        a.tenantId,
        id,
        JSON.stringify({ requestedAmount: { amount: '500000.00', currency: 'INR' }, tenureMonths: 46 }),
        `sha256:${'a'.repeat(64)}`,
        u,
      ],
    );
  }
}

const runJob = (runId: string) =>
  env.deps.txRunner.withTenantTx(worker(env.A.tenantId), (tx) =>
    createAutoReviewHandler(env.deps)(tx, env.A.tenantId, { runId }),
  );

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-APP-AUTO-INT automatic credit review', () => {
  it('TEST-APP-AUTO-INT-01 off for the tenant: starting a run is refused (403 MODULE_NOT_ENABLED); the state says it is off', async () => {
    await file('app_arv_off', { docsAccepted: true, match: true, income: true });
    const app = env.appAs(env.A, CODES);
    const state = await request(app).get('/v1/applications/app_arv_off/auto-review');
    expect(state.status).toBe(200);
    expect(state.body).toEqual({ enabled: false, latest: null });
    const start = await request(app)
      .post('/v1/applications/app_arv_off/auto-review')
      .set('Idempotency-Key', key('off'));
    expect(start.status).toBe(403);
    expect(start.body.error.code).toBe('MODULE_NOT_ENABLED');
  });

  it('TEST-APP-AUTO-INT-02 every check passes: the system marks the file ready, with history, outbox and audit as the system', async () => {
    await env.admin.query(
      `insert into app.tenant_feature_flag (tenant_id, key, value, updated_by) values ($1, 'application.auto_credit_review', true, 'test')
       on conflict (tenant_id, key) do update set value = true`,
      [env.A.tenantId],
    );
    await file('app_arv_ok', { docsAccepted: true, match: true, income: true });
    const app = env.appAs(env.A, CODES);
    const start = await request(app)
      .post('/v1/applications/app_arv_ok/auto-review')
      .set('Idempotency-Key', key('ok'));
    expect(start.status, JSON.stringify(start.body)).toBe(202);
    expect(start.body).toMatchObject({ status: 'QUEUED', checks: [] });
    expect(start.body.planned.map((p: { code: string }) => p.code)).toContain('ELIGIBLE_LENDER');
    // A second start while it is open returns the same run.
    const again = await request(app)
      .post('/v1/applications/app_arv_ok/auto-review')
      .set('Idempotency-Key', key('ok2'));
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(start.body.id);
    const job = await env.admin.query(
      `select job_type, payload->>'runId' as run from app.job_queue where tenant_id = $1 and job_type = 'APPLICATION_AUTO_REVIEW'`,
      [env.A.tenantId],
    );
    expect(job.rows.map((r) => r.run)).toContain(start.body.id);

    await runJob(start.body.id);

    const state = await request(app).get('/v1/applications/app_arv_ok/auto-review');
    expect(state.body.latest).toMatchObject({ id: start.body.id, status: 'APPROVED' });
    expect(state.body.latest.checks.every((c: { result: string }) => c.result === 'PASS')).toBe(true);
    const row = await env.admin.query(
      `select status, last_completeness_result from app.loan_application where id = 'app_arv_ok'`,
    );
    expect(row.rows[0]).toEqual({ status: 'READY_FOR_SUBMISSION', last_completeness_result: 'COMPLETE' });
    const hist = await env.admin.query(
      `select from_status, to_status, transition_code, reason_code, actor from app.application_status_history
        where application_id = 'app_arv_ok' order by occurred_at desc limit 1`,
    );
    expect(hist.rows[0]).toEqual({
      from_status: 'UNDER_REVIEW',
      to_status: 'READY_FOR_SUBMISSION',
      transition_code: 'T-APP-04',
      reason_code: 'AUTO_REVIEW',
      actor: 'SYSTEM:auto-review',
    });
    const audit = await env.admin.query(
      `select action from app.audit_event where entity_id = 'app_arv_ok' and action like 'application.auto_review%' order by occurred_at`,
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'application.auto_review_requested',
      'application.auto_review_approved',
    ]);
  });

  it('TEST-APP-AUTO-INT-03 a failed check holds the file for a reviewer, with the reason; nothing moves', async () => {
    await file('app_arv_held', { docsAccepted: false, match: false, income: true });
    const app = env.appAs(env.A, CODES);
    const start = await request(app)
      .post('/v1/applications/app_arv_held/auto-review')
      .set('Idempotency-Key', key('held'));
    expect(start.status).toBe(202);
    await runJob(start.body.id);
    const state = await request(app).get('/v1/applications/app_arv_held/auto-review');
    expect(state.body.latest.status).toBe('HELD');
    const failed = state.body.latest.checks
      .filter((c: { result: string }) => c.result === 'FAIL')
      .map((c: { code: string }) => c.code);
    expect(failed).toEqual(['DOCUMENTS_COMPLETE', 'ELIGIBLE_LENDER']);
    const row = await env.admin.query(`select status from app.loan_application where id = 'app_arv_held'`);
    expect(row.rows[0].status).toBe('UNDER_REVIEW');
    // The checks never carry a personal figure.
    expect(JSON.stringify(state.body)).not.toMatch(/60000|Auto Review Borrower/);
  });

  it('TEST-APP-AUTO-INT-04 a file not at Credit review cannot start a run (409); another tenant gets 404', async () => {
    const app = env.appAs(env.A, CODES);
    const ready = await request(app)
      .post('/v1/applications/app_arv_ok/auto-review')
      .set('Idempotency-Key', key('ready'));
    expect(ready.status).toBe(409);
    const b = env.appAs(env.B, CODES);
    expect((await request(b).get('/v1/applications/app_arv_held/auto-review')).status).toBe(404);
    expect(
      (await request(b).post('/v1/applications/app_arv_held/auto-review').set('Idempotency-Key', key('b')))
        .status,
    ).toBe(404);
  });
});
