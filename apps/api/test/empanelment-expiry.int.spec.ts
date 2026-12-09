// F-03 lender agreement expiry against a real database (migration 0126; TEST-EMPEXP). The nightly job marks an agreement past its end date
// EXPIRED once (audited, outbox event), raises exactly one owner task per threshold (60, 30 and 7 days before), raises new ones after a renewal,
// and never touches another tenant. Lender-case creation refuses an ended agreement while its status still says ACTIVE. Synthetic data only.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  EMPANELMENT_EXPIRY_JOB,
  createEmpanelmentExpiryJobHandler,
  ensureEmpanelmentExpiryScheduled,
  expiryContext,
  indiaDate,
  nextNightlyRun,
  nightlyJobId,
  sweepEmpanelmentExpiry,
} from '../src/modules/origination/catalogue/empanelment-expiry';
import { JobQueue } from '../src/modules/platform/job-queue';
import type { ApiDeps } from '../src/modules/types';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

let env: IsolationEnv;
const DAY_MS = 24 * 60 * 60 * 1000;
const OWNER_A = 'usr_empexp_owner_a';
const LENDER_A = 'lnd_empexp_a1';
const LENDER_B = 'lnd_empexp_b1';
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
const dateIn = (base: Date, days: number) => indiaDate(new Date(base.getTime() + days * DAY_MS));
const NOW = new Date();

async function sweep(tenantId: string, at: Date) {
  const ctx = expiryContext(tenantId, at);
  return env.deps.txRunner.withTenantTx(ctx, (tx) => sweepEmpanelmentExpiry(tx, ctx, env.deps));
}

async function addAgreement(
  tenant: { tenantId: string; orgId: string },
  lenderId: string,
  id: string,
  validTo: string | null,
) {
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status, created_by, updated_by)
     values ($1, $2, $3, $4, $5, daterange('2025-01-01'::date, $6::date, '[]'), '{PL}', 'ACTIVE', 'iso', 'iso')`,
    [id, tenant.tenantId, tenant.orgId, lenderId, id.toUpperCase().replace(/_/g, '-'), validTo],
  );
}

const reminderKeys = async (tenantId: string) =>
  (
    await q(
      `select idempotency_key, linked_type, linked_id, owner_user_id from app.task
        where tenant_id = $1 and idempotency_key like 'emp-expiry:%' order by idempotency_key`,
      [tenantId],
    )
  ).rows as { idempotency_key: string; linked_type: string; linked_id: string; owner_user_id: string }[];

beforeAll(async () => {
  env = await startIsolationEnv();
  const { A, B } = env;
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $2, 'sub-empexp-owner', 'owner-empexp@example.com', 'Synthetic Owner', $3, 'iso', 'iso')`,
    [OWNER_A, A.tenantId, A.branchId],
  );
  await q(
    `insert into app.role (id, tenant_id, code, name, created_by) values ('rol_empexp_owner', $1, 'ROLE-ORG-OWNER', 'Organisation owner', 'iso')
     on conflict do nothing`,
    [A.tenantId],
  );
  const role = (
    await q(`select id from app.role where tenant_id = $1 and code = 'ROLE-ORG-OWNER' limit 1`, [A.tenantId])
  ).rows[0].id as string;
  await q(
    `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, scope_branch_ids, created_by)
     values ('ura_empexp_owner', $1, $2, $3, 'TENANT', '{}', 'iso')`,
    [A.tenantId, OWNER_A, role],
  );
  for (const [tenant, id] of [
    [A, LENDER_A],
    [B, LENDER_B],
  ] as const) {
    await q(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Synthetic Bank', 'BANK', 'iso', 'iso')`,
      [id, tenant.tenantId],
    );
  }
  await addAgreement(A, LENDER_A, 'emp_empexp_past', dateIn(NOW, -1)); // ended yesterday, still ACTIVE
  await addAgreement(A, LENDER_A, 'emp_empexp_d45', dateIn(NOW, 45)); // the 60-day reminder
  await addAgreement(A, LENDER_A, 'emp_empexp_d20', dateIn(NOW, 20)); // the 30-day reminder
  await addAgreement(A, LENDER_A, 'emp_empexp_d5', dateIn(NOW, 5)); // the 7-day reminder only
  await addAgreement(A, LENDER_A, 'emp_empexp_open', null); // never ends
  await addAgreement(B, LENDER_B, 'emp_empexp_b_past', dateIn(NOW, -1));
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('TEST-EMPEXP nightly job', () => {
  it('TEST-EMPEXP-020 marks the ended agreement EXPIRED once, with one audit and one outbox event, and raises one reminder per threshold', async () => {
    const first = await sweep(env.A.tenantId, NOW);
    expect(first).toEqual({ expired: 1, reminders: 3, undelivered: 0 });

    const past = (
      await q(`select status, lock_version, updated_by from app.empanelment where id = 'emp_empexp_past'`)
    ).rows[0];
    expect(past.status).toBe('EXPIRED');
    expect(past.updated_by).toBe('SYSTEM:empanelment-expiry');

    const keys = await reminderKeys(env.A.tenantId);
    expect(keys.map((k) => k.idempotency_key)).toEqual(
      [
        `emp-expiry:emp_empexp_d20:${dateIn(NOW, 20)}:30`,
        `emp-expiry:emp_empexp_d45:${dateIn(NOW, 45)}:60`,
        `emp-expiry:emp_empexp_d5:${dateIn(NOW, 5)}:7`,
      ].sort(),
    );
    for (const k of keys) {
      expect(k).toMatchObject({ linked_type: 'LENDER', linked_id: LENDER_A, owner_user_id: OWNER_A });
    }

    // The same night again (a retry, a second worker): nothing more.
    const again = await sweep(env.A.tenantId, NOW);
    expect(again).toEqual({ expired: 0, reminders: 0, undelivered: 0 });
    expect(await reminderKeys(env.A.tenantId)).toHaveLength(3);
    const after = (await q(`select lock_version from app.empanelment where id = 'emp_empexp_past'`)).rows[0];
    expect(after.lock_version).toBe(past.lock_version);

    const audits = await q(
      `select count(*)::int as n from app.audit_event where action = 'empanelment.expired' and entity_id = 'emp_empexp_past'`,
    );
    expect(audits.rows[0].n).toBe(1);
    const events = await q(
      `select count(*)::int as n, min(payload->>'validTo') as valid_to from app.outbox_event
        where event_type = 'empanelment.expired' and subject_id = 'emp_empexp_past'`,
    );
    expect(events.rows[0]).toEqual({ n: 1, valid_to: dateIn(NOW, -1) });
  });

  it('TEST-EMPEXP-021 later nights raise the next threshold once each, and the end date passing expires the agreement', async () => {
    const in25 = new Date(NOW.getTime() + 25 * DAY_MS);
    const later = await sweep(env.A.tenantId, in25);
    // d45 is now 20 days out (30-day reminder); d20 has ended; d5 has ended.
    expect(later).toEqual({ expired: 2, reminders: 1, undelivered: 0 });
    const keys = (await reminderKeys(env.A.tenantId)).map((k) => k.idempotency_key);
    expect(keys).toContain(`emp-expiry:emp_empexp_d45:${dateIn(NOW, 45)}:30`);
    expect(keys).toHaveLength(4);
    expect(await sweep(env.A.tenantId, in25)).toEqual({ expired: 0, reminders: 0, undelivered: 0 });
  });

  it('TEST-EMPEXP-022 a renewal (a new end date) makes new reminders possible', async () => {
    await q(
      `update app.empanelment set valid_range = daterange(lower(valid_range), $1::date, '[]') where id = 'emp_empexp_d45'`,
      [dateIn(NOW, 50)],
    );
    const in25 = new Date(NOW.getTime() + 25 * DAY_MS);
    expect(await sweep(env.A.tenantId, in25)).toEqual({ expired: 0, reminders: 1, undelivered: 0 });
    const keys = (await reminderKeys(env.A.tenantId)).map((k) => k.idempotency_key);
    expect(keys).toContain(`emp-expiry:emp_empexp_d45:${dateIn(NOW, 50)}:30`);
  });

  it("TEST-EMPEXP-023 tenant isolation: tenant A's run never touches tenant B, and B's own run expires only B's agreement", async () => {
    const b = (await q(`select status from app.empanelment where id = 'emp_empexp_b_past'`)).rows[0];
    expect(b.status).toBe('ACTIVE');
    expect(await reminderKeys(env.B.tenantId)).toHaveLength(0);

    // B has no owner to remind: the agreement still expires, and no task is made.
    expect(await sweep(env.B.tenantId, NOW)).toEqual({ expired: 1, reminders: 0, undelivered: 0 });
    const statuses = (
      await q(`select id, status from app.empanelment where id like 'emp_empexp_%' order by id`)
    ).rows.map((r) => `${r.id}:${r.status}`);
    expect(statuses).toContain('emp_empexp_b_past:EXPIRED');
    expect(statuses).toContain('emp_empexp_open:ACTIVE');
  });

  it("TEST-EMPEXP-024 GET /v1/empanelments/expiring lists the caller's own agreements ending soon, soonest first, and nothing of another tenant", async () => {
    const asA = await request(env.appAs(env.A, [])).get('/v1/empanelments/expiring?withinDays=60');
    expect(asA.status, JSON.stringify(asA.body)).toBe(200);
    // d5 and d20 were expired by the +25-day run above; d45 was renewed to +50 days and is the only ACTIVE one ending within 60 days.
    expect(asA.body.data).toEqual([
      {
        id: 'emp_empexp_d45',
        lenderId: LENDER_A,
        lenderName: 'Synthetic Bank',
        dsaCode: 'EMP-EMPEXP-D45',
        validTo: dateIn(NOW, 50),
        daysLeft: 50,
      },
    ]);
    const narrow = await request(env.appAs(env.A, [])).get('/v1/empanelments/expiring?withinDays=30');
    expect(narrow.body.data).toEqual([]);
    const asB = await request(env.appAs(env.B, [])).get('/v1/empanelments/expiring');
    expect(asB.status).toBe(200);
    expect(JSON.stringify(asB.body)).not.toContain('emp_empexp_d');
  });

  it('TEST-EMPEXP-025 adding an agreement with an end date books the nightly run once for the tenant', async () => {
    await q(`delete from app.job_queue where job_type = $1`, [EMPANELMENT_EXPIRY_JOB]);
    const app = env.appAs(env.A, ['lender.manage']);
    for (const code of ['DSA-EMPEXP-N1', 'DSA-EMPEXP-N2']) {
      const res = await request(app)
        .post(`/v1/lenders/${LENDER_A}/empanelments`)
        .set('Idempotency-Key', `empexp-${code}`)
        .send({
          dsaCode: code,
          validFrom: dateIn(NOW, 0),
          validTo: dateIn(NOW, 300),
          permittedCategories: ['PL'],
        });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const jobs = await q(`select tenant_id, status, run_at from app.job_queue where job_type = $1`, [
      EMPANELMENT_EXPIRY_JOB,
    ]);
    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0]).toMatchObject({ tenant_id: env.A.tenantId, status: 'PENDING' });
  });

  it('TEST-EMPEXP-026 an agreement that lapsed is renewed on the same row and DSA code by a new end date after today; nothing else changes it', async () => {
    await addAgreement(env.A, LENDER_A, 'emp_empexp_lapse', dateIn(NOW, -3));
    await sweep(env.A.tenantId, NOW);
    const app = env.appAs(env.A, ['lender.manage']);
    const list = async () =>
      (await request(app).get(`/v1/lenders/${LENDER_A}/empanelments`)).body.data.find(
        (e: { id: string }) => e.id === 'emp_empexp_lapse',
      );
    const lapsed = await list();
    expect(lapsed).toMatchObject({ status: 'EXPIRED', lapsed: true });

    // Anything but a renewal is refused, so the job stays the row's last writer.
    const edit = await request(app)
      .patch('/v1/empanelments/emp_empexp_lapse')
      .set('If-Match', `"${lapsed.version}"`)
      .send({ permittedCategories: ['PL', 'BL'] });
    expect(edit.status).toBe(409);
    expect(edit.body.error.details).toEqual([{ field: 'validTo', issue: 'LAPSED_NEEDS_NEW_END_DATE' }]);
    const today = await request(app)
      .patch('/v1/empanelments/emp_empexp_lapse')
      .set('If-Match', `"${lapsed.version}"`)
      .send({ validTo: dateIn(NOW, 0) });
    expect(today.status).toBe(409);

    const renewed = await request(app)
      .patch('/v1/empanelments/emp_empexp_lapse')
      .set('If-Match', `"${lapsed.version}"`)
      .send({ validTo: dateIn(NOW, 365) });
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(200);
    expect(renewed.body).toMatchObject({
      id: 'emp_empexp_lapse',
      dsaCode: 'EMP-EMPEXP-LAPSE',
      status: 'ACTIVE',
      lapsed: false,
      validTo: dateIn(NOW, 365),
    });
    const audit = await q(
      `select count(*)::int as n from app.audit_event where action = 'empanelment.renewed' and entity_id = 'emp_empexp_lapse'`,
    );
    expect(audit.rows[0].n).toBe(1);
    // The nightly run does not expire it again.
    expect((await sweep(env.A.tenantId, NOW)).expired).toBe(0);
  });

  it("TEST-EMPEXP-027 a person's termination stays final: neither a new end date nor ACTIVE brings it back", async () => {
    await addAgreement(env.A, LENDER_A, 'emp_empexp_term', dateIn(NOW, 100));
    const app = env.appAs(env.A, ['lender.manage']);
    const terminated = await request(app)
      .patch('/v1/empanelments/emp_empexp_term')
      .set('If-Match', '"0"')
      .send({ status: 'EXPIRED', reason: 'Synthetic termination' });
    expect(terminated.status, JSON.stringify(terminated.body)).toBe(200);
    expect(terminated.body).toMatchObject({ status: 'EXPIRED', lapsed: false });
    const back = await request(app)
      .patch('/v1/empanelments/emp_empexp_term')
      .set('If-Match', `"${terminated.body.version}"`)
      .send({ validTo: dateIn(NOW, 365), status: 'ACTIVE' });
    expect(back.status).toBe(409);
    expect(back.body.error.details).toEqual([{ field: 'status', issue: 'TERMINATED_IS_FINAL' }]);
    const dateOnly = await request(app)
      .patch('/v1/empanelments/emp_empexp_term')
      .set('If-Match', `"${terminated.body.version}"`)
      .send({ validTo: dateIn(NOW, 365) });
    expect(dateOnly.status, JSON.stringify(dateOnly.body)).toBe(200);
    expect(dateOnly.body).toMatchObject({ status: 'EXPIRED', lapsed: false });
  });

  it('TEST-EMPEXP-028 a failing run still books the next night, once, so the chain never stops', async () => {
    await q(`delete from app.job_queue where job_type = $1`, [EMPANELMENT_EXPIRY_JOB]);
    await addAgreement(env.A, LENDER_A, 'emp_empexp_fail', dateIn(NOW, -2));
    const failing = {
      ...env.deps,
      audit: {
        ...env.deps.audit,
        record: async () => {
          throw new Error('synthetic audit outage');
        },
      },
    } as ApiDeps;
    const queue = new JobQueue();
    queue.registerHandler(EMPANELMENT_EXPIRY_JOB, createEmpanelmentExpiryJobHandler(failing));
    await q(
      `insert into app.job_queue (id, tenant_id, job_type, payload, status, attempts, max_attempts, run_at)
       values ('job_empexp_failing', $1, $2, '{}'::jsonb, 'PENDING', 0, 3, now() - interval '1 minute')`,
      [env.A.tenantId, EMPANELMENT_EXPIRY_JOB],
    );
    const ctx = expiryContext(env.A.tenantId, new Date());
    for (let attempt = 0; attempt < 3; attempt++) {
      await q(
        `update app.job_queue set run_at = now() - interval '1 minute' where id = 'job_empexp_failing'`,
      );
      await env.deps.txRunner.withTenantTx(ctx, (tx) => queue.processJob(tx, 'job_empexp_failing'));
    }
    const jobs = (
      await q(`select id, status, attempts from app.job_queue where job_type = $1 order by id`, [
        EMPANELMENT_EXPIRY_JOB,
      ])
    ).rows;
    expect(jobs).toHaveLength(2);
    expect(jobs).toEqual(
      expect.arrayContaining([
        { id: nightlyJobId(env.A.tenantId, nextNightlyRun(new Date())), status: 'PENDING', attempts: 0 },
        { id: 'job_empexp_failing', status: 'FAILED', attempts: 3 },
      ]),
    );
    // The failed run changed nothing else: the agreement is still ACTIVE for the next night to expire.
    expect((await q(`select status from app.empanelment where id = 'emp_empexp_fail'`)).rows[0].status).toBe(
      'ACTIVE',
    );
    await q(`update app.empanelment set status = 'EXPIRED' where id = 'emp_empexp_fail'`);
  });

  it('TEST-EMPEXP-029 saving an agreement counts a run that is retrying as booked, and restarts a chain whose run used up its attempts', async () => {
    await q(`delete from app.job_queue where job_type = $1`, [EMPANELMENT_EXPIRY_JOB]);
    const ctx = expiryContext(env.A.tenantId, NOW);
    const ensure = () =>
      env.deps.txRunner.withTenantTx(ctx, (tx) => ensureEmpanelmentExpiryScheduled(tx, env.A.tenantId, NOW));
    await q(
      `insert into app.job_queue (id, tenant_id, job_type, payload, status, attempts, max_attempts, run_at)
       values ('job_empexp_retrying', $1, $2, '{}'::jsonb, 'FAILED', 1, 3, now() + interval '1 minute')`,
      [env.A.tenantId, EMPANELMENT_EXPIRY_JOB],
    );
    expect(await ensure()).toBe(false);
    await q(`update app.job_queue set attempts = 3 where id = 'job_empexp_retrying'`);
    expect(await ensure()).toBe(true);
    expect(await ensure()).toBe(false);
    const live = await q(`select id from app.job_queue where job_type = $1 and status = 'PENDING'`, [
      EMPANELMENT_EXPIRY_JOB,
    ]);
    expect(live.rows).toEqual([{ id: nightlyJobId(env.A.tenantId, nextNightlyRun(NOW)) }]);
  });

  it('TEST-EMPEXP-030 with nobody to remind, the run says so in the log (tenant and count only) instead of dropping the reminders quietly', async () => {
    await addAgreement(env.B, LENDER_B, 'emp_empexp_b_soon', dateIn(NOW, 10));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await sweep(env.B.tenantId, NOW)).toEqual({ expired: 0, reminders: 0, undelivered: 1 });
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]?.[0]);
      expect(line).toContain(env.B.tenantId);
      expect(line).toContain('1 agreement(s)');
      expect(line).not.toContain('Synthetic Bank');
    } finally {
      warn.mockRestore();
    }
  });
});
