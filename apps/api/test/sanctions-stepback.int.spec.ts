// Cancelling or returning a payout against a real database (owner: Dev 3, MOD-SND). The banking partner case and the application
// step back to what is still paid out: the case history, the application's ROLLUP-4/5 history and state event, and the
// constraints on both tables are all exercised. Synthetic data only.
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv, type TenantFixture } from '../../../tests/isolation/harness';

let env: IsolationEnv;
beforeAll(async () => {
  env = await startIsolationEnv();
}, 180_000);
afterAll(async () => {
  await env?.stop();
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A submitted application with one submitted case, ready for its approval. */
async function seed(t: TenantFixture): Promise<{ appId: string; caseId: string }> {
  const by = t.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ('cust_step', $1, 'INDIVIDUAL', 'Step Back Customer', $2, $3, $3)`,
    [t.tenantId, t.branchId, by],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by)
     values ('lnd_step', $1, 'Step Back Lender', 'NBFC', $2, $2)`,
    [t.tenantId, by],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ('prd_step', $1, 'lnd_step', 'Step Back Product', 'PL', '{SALARIED}', false, 'ACTIVE', $2, $2)`,
    [t.tenantId, by],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ('prv_step', $1, 'prd_step', 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $2)`,
    [t.tenantId, by],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status,
                                  created_by, updated_by)
     values ('emp_step', $1, $3, 'lnd_step', 'DSA_STEP', daterange(current_date - 30, current_date + 365), '{PL}',
             'ACTIVE', $2, $2)`,
    [t.tenantId, by, t.orgId],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id,
        requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ('app_step', $1, $2, 'cust_step', 'PL', 'prv_step', 400000, 'SALARIED', 'SUBMITTED', $3, $3, $3)`,
    [t.tenantId, t.branchId, by],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no,
        status, submission_channel, submitted_at, created_by, updated_by)
     values ('lcs_step', $1, 'app_step', 'lnd_step', 'prv_step', 'emp_step', 1, 'UNDER_PROCESSING', 'PORTAL', now(), $2, $2)`,
    [t.tenantId, by],
  );
  return { appId: 'app_step', caseId: 'lcs_step' };
}

describe('a payout that stops counting, on a real database', () => {
  it('TEST-SND-STEP-101 cancel, replace and return move the case and the application back', async () => {
    const t = env.A;
    const { appId, caseId } = await seed(t);
    const recorder = env.appAs(t, ['sanction.record', 'disbursement.record', 'application.read']);
    const verifier = env.appAs(t, ['disbursement.verify', 'application.read'], 1);
    const statuses = async () => {
      const r = await env.admin.query(
        `select (select status from app.lender_case where id = $1) as kase,
                (select status from app.loan_application where id = $2) as app`,
        [caseId, appId],
      );
      return [r.rows[0].kase, r.rows[0].app];
    };

    const sanction = await request(recorder)
      .post(`/v1/lender-cases/${caseId}/sanctions`)
      .send({
        amount: 400000,
        tenureMonths: 36,
        rateValue: 12.5,
        rateType: 'FIXED',
        sanctionDate: day(-10),
        validUntil: day(90),
      });
    expect(sanction.status).toBe(201);
    const pay = async (amount: number) => {
      const res = await request(recorder)
        .post(`/v1/sanctions/${sanction.body.id}/tranches`)
        .set('Idempotency-Key', `step-${randomUUID()}`)
        .send({ amount, disbursedOn: day(-2) });
      expect(res.status).toBe(201);
      return res.body.tranche.id as string;
    };
    const cancel = async (trancheId: string, replacement?: number) => {
      const res = await request(recorder)
        .post(`/v1/tranches/${trancheId}/void`)
        .send({
          reason: 'Entered against the wrong file',
          createReplacement: replacement !== undefined,
          ...(replacement !== undefined && { replacement: { amount: replacement, disbursedOn: day(-1) } }),
        });
      expect(res.status).toBe(200);
      return res.body.replacementTranche?.id as string;
    };

    const first = await pay(400000);
    expect(await statuses()).toEqual(['DISBURSED', 'DISBURSED']);

    // The reported case (422 before): the payout used the whole approval and is replaced, here by half of it.
    const second = await cancel(first, 200000);
    expect(await statuses()).toEqual(['PARTIALLY_DISBURSED', 'PARTIALLY_DISBURSED']);

    await cancel(second);
    expect(await statuses()).toEqual(['SANCTIONED', 'SANCTIONED']);

    const third = await pay(400000);
    expect(await statuses()).toEqual(['DISBURSED', 'DISBURSED']);
    const returned = await request(verifier)
      .post(`/v1/tranches/${third}/verification`)
      .send({ decision: 'RETURN', comment: 'Payout date does not match the letter' });
    expect(returned.status).toBe(200);
    expect(await statuses()).toEqual(['SANCTIONED', 'SANCTIONED']);

    const history = await env.admin.query(
      `select from_status, to_status, transition_code from app.application_status_history
        where application_id = $1 order by occurred_at, id`,
      [appId],
    );
    expect(history.rows.at(-1)).toEqual({
      from_status: 'DISBURSED',
      to_status: 'SANCTIONED',
      transition_code: 'ROLLUP-4',
    });
    const caseHistory = await env.admin.query(
      `select to_status, reason_text from app.lender_case_status_history
        where lender_case_id = $1 and reason_text like 'Payout #%' and reason_text not like '%recorded'
        order by occurred_at, id`,
      [caseId],
    );
    expect(caseHistory.rows).toEqual([
      { to_status: 'PARTIALLY_DISBURSED', reason_text: 'Payout #1 cancelled' },
      { to_status: 'SANCTIONED', reason_text: 'Payout #2 cancelled' },
      { to_status: 'SANCTIONED', reason_text: 'Payout #3 returned at verification' },
    ]);
  });
});
