// TEST-DDP-INT: P4-03 dedupe depth against a real database (owner: Bhushan; migration 0115). Lead capture flags a possible repeat
// borrower by name, birth year and pincode and queues it with the reason; a PAN held by two customers becomes one customer review,
// confirmed or dismissed and never merged; a lender's dedupe answer is stored with its reference masked everywhere; the deal view
// lists every match; and the capture-time match stays fast on 10,000 leads. Synthetic data only.
import type { PermissionCode, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCustomerDuplicateSubscriber } from '../src/modules/crm/leads/customer-duplicates';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

let env: IsolationEnv;
const key = (l: string) => `p403_${l}_${Math.random().toString(36).slice(2, 10)}`;
const RAW_REFERENCE = 'HDFC/DD/2026/0012345';
const CASE = 'lc_ddp_a1';
const CUST_1 = 'cust_ddp_a1';
const CUST_2 = 'cust_ddp_a2';
const LEAD_OF_CASE = 'lead_ddp_case';

const as = (codes: PermissionCode[]) => env.appAs(env.A, codes);
const createLead = (over: Record<string, unknown>) =>
  request(as(['lead.create', 'lead.read']))
    .post('/v1/leads')
    .set('Idempotency-Key', key('lead'))
    .send({
      fullName: 'Priya Sharma',
      mobile: '+91 98765 43001',
      productCategory: 'PL',
      branchId: env.A.branchId,
      source: 'WEBSITE',
      pincode: '411038',
      birthYear: 1992,
      consent: { purpose: 'CONTACT', noticeVersion: 'v1.0', channel: 'WEB_FORM' },
      ...over,
    });
const rows = async (text: string, values: unknown[] = []) => (await env.admin.query(text, values)).rows;

const suspectedEvent = (customerId: string, others: string[]) => ({
  id: `evt_${Math.random().toString(36).slice(2, 12)}`,
  type: 'customer.duplicate_suspected' as const,
  version: 1,
  tenantId: env.A.tenantId,
  occurredAt: new Date().toISOString(),
  correlationId: 'corr_p403',
  causationId: null,
  chainDepth: 0,
  subject: { type: 'CUSTOMER', id: customerId },
  data: { match: 'PAN', otherCustomerIds: others },
});
const relayCtx = (): RequestContext => ({
  principal: {
    kind: 'SERVICE',
    id: 'SYSTEM:outbox-relay',
    tenantId: env.A.tenantId,
    primaryBranchId: null,
    managedTeamMemberIds: [],
    queueIds: [],
    grants: [],
    authTime: null,
  },
  correlationId: 'corr_p403',
  now: new Date(),
});

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  for (const [id, name] of [
    [CUST_1, 'Synthetic Pan Holder'],
    [CUST_2, 'Synthetic Pan Holder Two'],
  ]) {
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', $3, $4, $5, $5)`,
      [id, a.tenantId, name, a.branchId, u],
    );
  }
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source,
                           owner_user_id, created_by, updated_by)
     values ($1, $2, $3, 'Deal Lead', '+919876543099', decode('000000000000000000000000000403aa', 'hex'), 'PL', 'PHONE', $4, $4, $4)`,
    [LEAD_OF_CASE, a.tenantId, a.branchId, u],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ('lnd_ddp_a1', $1, 'Dedupe Lender', 'NBFC', $2, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ('prd_ddp_a1', $1, 'lnd_ddp_a1', 'Dedupe Product', 'PL', '{SALARIED}', false, 'ACTIVE', $2, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ('prv_ddp_a1', $1, 'prd_ddp_a1', 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                  status, created_by, updated_by)
     values ('emp_ddp_a1', $1, $2, 'lnd_ddp_a1', 'DSA_DDP_A1', daterange(current_date - 30, current_date + 365), array['PL'],
             'ACTIVE', $3, $3)`,
    [a.tenantId, a.orgId, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, product_version_id,
                                       requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ('app_ddp_a1', $1, $2, $3, $4, 'PL', 'prv_ddp_a1', 300000, 'SALARIED', 'DOCUMENTS_PENDING', $5, $5, $5)`,
    [a.tenantId, a.branchId, CUST_1, LEAD_OF_CASE, u],
  );
  await q(
    `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no,
                                  status, created_by, updated_by)
     values ($1, $2, 'app_ddp_a1', 'lnd_ddp_a1', 'prv_ddp_a1', 'emp_ddp_a1', 1, 'DRAFT', $3, $3)`,
    [CASE, a.tenantId, u],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-DDP-INT dedupe depth', () => {
  it('TEST-DDP-INT-01 another mobile, same name, birth year and pincode: a POSSIBLE review with that reason; nothing merged', async () => {
    const first = await createLead({});
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await createLead({ fullName: 'Sharma Priya', mobile: '+91 98765 43002' });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body.duplicateFlag).toBe('POSSIBLE');

    const reviews = await rows(
      `select left_id, right_id, classification, status, match_reasons from app.duplicate_review where right_id = $1`,
      [second.body.id],
    );
    expect(reviews).toEqual([
      {
        left_id: first.body.id,
        right_id: second.body.id,
        classification: 'POSSIBLE',
        status: 'OPEN',
        match_reasons: ['NAME_BIRTH_YEAR_PINCODE'],
      },
    ]);
    expect(
      await rows(
        `select source, subject_type, outcome, match_reasons, matched_ids from app.dedupe_result where subject_id = $1`,
        [second.body.id],
      ),
    ).toEqual([
      {
        source: 'INTERNAL',
        subject_type: 'LEAD',
        outcome: 'MATCH',
        match_reasons: ['NAME_BIRTH_YEAR_PINCODE'],
        matched_ids: [first.body.id],
      },
    ]);
    expect(
      await rows(`select state, merged_into_id from app.lead where id = any($1) order by created_at`, [
        [first.body.id, second.body.id],
      ]),
    ).toEqual([
      { state: 'NEW', merged_into_id: null },
      { state: 'NEW', merged_into_id: null },
    ]);

    const queue = await request(as(['lead.merge', 'lead.read'])).get('/v1/duplicate-reviews');
    expect(queue.status).toBe(200);
    const mine = queue.body.data.find((r: { rightId: string }) => r.rightId === second.body.id);
    expect(mine).toEqual(
      expect.objectContaining({
        subjectType: 'LEAD',
        classification: 'POSSIBLE',
        matchReasons: ['NAME_BIRTH_YEAR_PINCODE'],
      }),
    );
  });

  it('TEST-DDP-INT-02 a review written before 0115 reads as a mobile match', async () => {
    const [first] = (await rows(
      `select id from app.lead where tenant_id = $1 and full_name = 'Priya Sharma'`,
      [env.A.tenantId],
    )) as { id: string }[];
    await env.admin.query(
      `insert into app.duplicate_review (id, tenant_id, left_id, right_id, classification, pair_hash, created_by, updated_by)
       values ('dup_legacy_p403', $1, $2, $3, 'EXACT', 'legacy-pair-p403', 'iso', 'iso')`,
      [env.A.tenantId, LEAD_OF_CASE, first!.id],
    );
    expect(await rows(`select match_reasons from app.duplicate_review where id = 'dup_legacy_p403'`)).toEqual(
      [{ match_reasons: ['MOBILE'] }],
    );
  });

  it('TEST-DDP-INT-03 a PAN held by two customers: one review per pair, idempotent; confirmed, never merged; never reopened', async () => {
    const subscriber = createCustomerDuplicateSubscriber(env.deps);
    await subscriber(relayCtx(), suspectedEvent(CUST_2, [CUST_1]));
    await subscriber(relayCtx(), suspectedEvent(CUST_2, [CUST_1])); // a retried event
    await subscriber(relayCtx(), suspectedEvent(CUST_1, [CUST_2])); // the other side of the same pair
    const reviews = await rows(
      `select id, left_customer_id, right_customer_id, match_reasons, status from app.customer_duplicate_review where tenant_id = $1`,
      [env.A.tenantId],
    );
    expect(reviews).toEqual([
      expect.objectContaining({
        left_customer_id: CUST_1,
        right_customer_id: CUST_2,
        match_reasons: ['PAN'],
        status: 'OPEN',
      }),
    ]);
    expect(
      await rows(
        `select count(*)::int as n from app.dedupe_result where subject_type = 'CUSTOMER' and tenant_id = $1`,
        [env.A.tenantId],
      ),
    ).toEqual([{ n: 1 }]);

    const manager = as(['lead.merge', 'lead.read']);
    const list = await request(manager).get('/v1/duplicate-reviews?subject=CUSTOMER');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({
        id: reviews[0]!.id,
        subjectType: 'CUSTOMER',
        matchReasons: ['PAN'],
        status: 'OPEN',
      }),
    ]);

    const merge = await request(manager)
      .post(`/v1/duplicate-reviews/${reviews[0]!.id}/resolution`)
      .set('Idempotency-Key', key('merge'))
      .send({ action: 'MERGE', reason: 'Trying to merge customers' });
    expect(merge.status).toBe(422);
    const confirm = await request(manager)
      .post(`/v1/duplicate-reviews/${reviews[0]!.id}/resolution`)
      .set('Idempotency-Key', key('confirm'))
      .send({ action: 'CONFIRM', reason: 'Same person, two files' });
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    expect(confirm.body).toEqual(expect.objectContaining({ status: 'CONFIRMED', resolution: 'CONFIRM' }));
    expect(
      await rows(`select status from app.customer where id = any($1) order by id`, [[CUST_1, CUST_2]]),
    ).toEqual([{ status: 'ACTIVE' }, { status: 'ACTIVE' }]);

    await subscriber(relayCtx(), suspectedEvent(CUST_2, [CUST_1]));
    expect(
      await rows(`select status from app.customer_duplicate_review where tenant_id = $1`, [env.A.tenantId]),
    ).toEqual([{ status: 'CONFIRMED' }]);
  });

  it('TEST-DDP-INT-04 a lender answer: 201, the reference masked in every table, replay-safe; 403 without the permission', async () => {
    const updater = as(['lender_case.update_status', 'lender_case.read']);
    const idem = key('lender');
    const body = {
      outcome: 'MATCH',
      lenderReference: RAW_REFERENCE,
      note: 'Existing borrower with the lender',
    };
    const res = await request(updater)
      .post(`/v1/lender-cases/${CASE}/dedupe-results`)
      .set('Idempotency-Key', idem)
      .send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual(
      expect.objectContaining({
        source: 'LENDER',
        subjectType: 'LENDER_CASE',
        lenderCaseId: CASE,
        lenderId: 'lnd_ddp_a1',
        outcome: 'MATCH',
        referenceMasked: '****2345',
      }),
    );
    const again = await request(updater)
      .post(`/v1/lender-cases/${CASE}/dedupe-results`)
      .set('Idempotency-Key', idem)
      .send(body);
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(res.body.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(
      await rows(`select count(*)::int as n from app.dedupe_result where lender_case_id = $1`, [CASE]),
    ).toEqual([{ n: 1 }]);

    // The full reference is nowhere: not the result, the audit, the outbox or the idempotency record.
    for (const table of ['dedupe_result', 'audit_event', 'outbox_event', 'idempotency_key']) {
      const dump = JSON.stringify(
        await rows(`select * from app.${table} where tenant_id = $1`, [env.A.tenantId]),
      );
      expect(dump, table).not.toContain('0012345');
      expect(dump, table).not.toContain('HDFC/DD');
    }

    const forbidden = await request(as(['lender_case.read']))
      .post(`/v1/lender-cases/${CASE}/dedupe-results`)
      .set('Idempotency-Key', key('noperm'))
      .send({ outcome: 'CLEAR' });
    expect(forbidden.status).toBe(403);
    const unknown = await request(updater)
      .post('/v1/lender-cases/lc_ddp_unknown/dedupe-results')
      .set('Idempotency-Key', key('unknown'))
      .send({ outcome: 'CLEAR' });
    expect(unknown.status).toBe(404);
    const future = await request(updater)
      .post(`/v1/lender-cases/${CASE}/dedupe-results`)
      .set('Idempotency-Key', key('future'))
      .send({ outcome: 'CLEAR', checkedAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(future.status).toBe(422);
  });

  it("TEST-DDP-INT-05 the deal view lists the case's lender answers and the CRM's matches for its customer and lead, no others", async () => {
    await env.admin.query(
      `insert into app.dedupe_result (id, tenant_id, source, subject_type, subject_id, outcome, match_reasons, matched_ids, checked_at,
                                      recorded_by)
       values ('ddr_01JP403DEADMATCH0000000000', $1, 'INTERNAL', 'LEAD', $2, 'MATCH', '{MOBILE}', '{lead_other}', now(), 'iso'),
              ('ddr_01JP403C0STMATCH0000000000', $1, 'INTERNAL', 'CUSTOMER', $3, 'MATCH', '{PAN}', '{cust_other}', now(), 'iso'),
              ('ddr_01JP403NTHERDEAD0000000000', $1, 'INTERNAL', 'LEAD', 'lead_not_this_deal', 'MATCH', '{EMAIL}', '{lead_x}', now(), 'iso')`,
      [env.A.tenantId, LEAD_OF_CASE, CUST_1],
    );
    const res = await request(as(['lender_case.read'])).get(`/v1/lender-cases/${CASE}/dedupe-results`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const seen = res.body.data.map(
      (d: { source: string; subjectType: string; subjectId: string }) =>
        `${d.source}:${d.subjectType}:${d.subjectId}`,
    );
    expect(seen.sort()).toEqual(
      [`INTERNAL:CUSTOMER:${CUST_1}`, `INTERNAL:LEAD:${LEAD_OF_CASE}`, `LENDER:LENDER_CASE:${CASE}`].sort(),
    );
    // The PAN match recorded on the other customer of the pair (CUST_2) is that customer's, not this deal's.
    expect(seen).not.toContain(`INTERNAL:CUSTOMER:${CUST_2}`);
    expect(JSON.stringify(res.body)).not.toContain('lead_not_this_deal');
  });

  it('TEST-DDP-INT-06 a dedupe result is append-only, and a lender answer must name its case and lender', async () => {
    await expect(
      env.admin.query(`update app.dedupe_result set outcome = 'CLEAR' where lender_case_id = $1`, [CASE]),
    ).rejects.toThrow();
    await expect(
      env.admin.query(`delete from app.dedupe_result where lender_case_id = $1`, [CASE]),
    ).rejects.toThrow();
    await expect(
      env.admin.query(
        `insert into app.dedupe_result (id, tenant_id, source, subject_type, subject_id, outcome, checked_at, recorded_by)
         values ('ddr_01JP403NNCASE0000000000000', $1, 'LENDER', 'LENDER_CASE', $2, 'CLEAR', now(), 'iso')`,
        [env.A.tenantId, CASE],
      ),
    ).rejects.toThrow(/dedupe_result_subject_check/);
    await expect(
      env.admin.query(
        `insert into app.dedupe_result (id, tenant_id, source, subject_type, subject_id, lender_case_id, lender_id, outcome,
                                        reference_masked, checked_at, recorded_by)
         values ('ddr_01JP403RAWREF0000000000000', $1, 'LENDER', 'LENDER_CASE', $2, $2, 'lnd_ddp_a1', 'CLEAR', $3, now(), 'iso')`,
        [env.A.tenantId, CASE, RAW_REFERENCE],
      ),
    ).rejects.toThrow(/reference_masked/);
  });

  it('TEST-DDP-INT-07 10,000 leads: the capture-time match reads through its indexes and stays fast', async () => {
    await env.admin.query(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, email, email_hash, product_category,
                             source, owner_user_id, created_by, updated_by, pincode, birth_year)
       select 'lead_perf_' || g, $1, $2, 'Perf Person ' || chr(65 + g % 26) || chr(65 + (g / 26) % 26),
              '+91' || (8000000000 + g)::text, decode(md5('m' || g), 'hex'), 'perf' || g || '@example.test',
              decode(md5('e' || g), 'hex'), 'PL', 'PHONE', $3, 'perf', 'perf', (400000 + g % 900)::text, 1960 + g % 45
         from generate_series(1, 10000) g`,
      [env.A.tenantId, env.A.branchId, env.A.userIds[0]],
    );
    await env.admin.query('analyze app.lead');
    const plan = JSON.stringify(
      await rows(
        `explain select * from app.lead where tenant_id = $1 and pincode = '400123' and birth_year = 1983 and state <> 'MERGED'
          order by created_at desc limit 200`,
        [env.A.tenantId],
      ),
    );
    expect(plan).toContain('lead_dedupe_fuzzy_idx');

    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const started = performance.now();
      const res = await createLead({
        fullName: `Perf Person ${String.fromCharCode(65 + i)}Z`,
        mobile: `+91 97000 0000${i}`,
        email: `perf${i + 1}@example.test`,
        pincode: '400123',
        birthYear: 1983,
      });
      times.push(performance.now() - started);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    times.sort((x, y) => x - y);
    expect(times[2]!).toBeLessThan(1500);
  }, 120_000);
});
