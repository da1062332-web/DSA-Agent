// TEST-SEC-001 cases for the fraud and risk check (owner: Prathamesh, MOD-INT, task P4-16): API-FRD-001 GET /v1/applications/{id}/fraud-check, API-FRD-002 GET
// .../fraud-checks, API-FRD-003 POST the same, API-FRD-004 POST .../fraud-checks/{checkId}/override, API-FRD-005 GET /v1/fraud/negative-list, API-FRD-006 POST the
// same and API-FRD-007 POST /v1/fraud/negative-list/{id}/deactivate. Tenant B holds every permission and still must not read, run or override a check of tenant A's
// application, nor read, change or match against tenant A's negative list, and nothing about A may change. Tenant A reaches its own rows as a control, so a 404
// for B cannot be a route that is simply broken. No vendor is configured, so nobody is called.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeMobileHash } from '../../../apps/api/src/modules/crm/customers/normalizer';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

const PERMS: PermissionCode[] = [...ALL_ADMIN, 'fraud.read', 'fraud.override', 'application.read'];
const MOBILE = '+919000011111';

let env: IsolationEnv;
beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by) values ('cust_isofrd_a1', $1, 'INDIVIDUAL', 'Isolation Applicant', $2, $3, $3)`,
    [a.tenantId, a.branchId, u],
  );
  await q(
    `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by) values ('ccp_isofrd_a1', $1, 'cust_isofrd_a1', 'MOBILE', $2, $3, true, $4)`,
    [a.tenantId, MOBILE, computeMobileHash(a.tenantId, MOBILE), u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ('app_isofrd_a1', $1, $2, 'cust_isofrd_a1', 'PL', 300000.00, 36, 'SALARIED', 'DRAFT', $3, $3, $3)`,
    [a.tenantId, a.branchId, u],
  );
  await q(
    `insert into app.fraud_check (id, tenant_id, application_id, customer_id, trigger, status, band, internal_band, vendor_status, hits, signature, checked_at, created_by, updated_by)
     values ('frc_isofrd_a1', $1, 'app_isofrd_a1', 'cust_isofrd_a1', 'MANUAL', 'COMPLETE', 'HIGH', 'HIGH', 'NOT_CONFIGURED',
             '[{"code":"NEGATIVE_MOBILE","severity":"HIGH","reason":"The applicant''s mobile number is on the negative list."}]'::jsonb, $2, now(), $3, $3)`,
    [a.tenantId, 'a'.repeat(64), u],
  );
  await q(
    `insert into app.negative_list (id, tenant_id, kind, match_key, display_hint, reason, created_by, updated_by) values ('nlt_isofrd_a1', $1, 'MOBILE', $2, '+91 ****** 1111', 'Isolation entry', $3, $3)`,
    [a.tenantId, computeMobileHash(a.tenantId, MOBILE), u],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const asA = () => request(env.appAs(env.A, PERMS));
const asB = () => request(env.appAs(env.B, PERMS));
const key = () => `isofrd_${Math.random().toString(36).slice(2, 12)}`;
const checks = async (tenantId: string) =>
  (
    await env.admin.query(
      `select id, override_reason, overridden_by from app.fraud_check where tenant_id = $1 order by id`,
      [tenantId],
    )
  ).rows;
const entries = async (tenantId: string) =>
  (
    await env.admin.query(`select id, active, kind from app.negative_list where tenant_id = $1 order by id`, [
      tenantId,
    ])
  ).rows;
const applicationHold = async () =>
  (await env.admin.query(`select on_hold, lock_version from app.loan_application where id = 'app_isofrd_a1'`))
    .rows[0];

describe('TEST-SEC-001 fraud and risk check: tenants never cross', () => {
  it("API-FRD-001: tenant B cannot read the check of tenant A's application (404, not 403), and the answer names nothing of A", async () => {
    const res = await asB().get('/v1/applications/app_isofrd_a1/fraud-check');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.text).not.toContain(env.A.tenantId);
    expect(res.text).not.toContain('frc_isofrd_a1');
  });

  it('API-FRD-001: control: tenant A reads its own check, which holds the band and a fixed sentence and no identifier of the applicant', async () => {
    const res = await asA().get('/v1/applications/app_isofrd_a1/fraud-check');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      id: 'frc_isofrd_a1',
      band: 'HIGH',
      cleared: false,
      applicationId: 'app_isofrd_a1',
    });
    expect(res.headers.etag).toBe('"0"');
    expect(res.text).not.toContain(MOBILE);
    expect(res.text).not.toContain('Isolation Applicant');
  });

  it("API-FRD-002: tenant B cannot list the checks of tenant A's application (404); tenant A lists its own", async () => {
    const res = await asB().get('/v1/applications/app_isofrd_a1/fraud-checks');
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('frc_isofrd_a1');
    const own = await asA().get('/v1/applications/app_isofrd_a1/fraud-checks');
    expect(own.status).toBe(200);
    expect(own.body.data.map((c: { id: string }) => c.id)).toEqual(['frc_isofrd_a1']);
  });

  it("API-FRD-003: tenant B cannot run a check of tenant A's application (404): nothing is written for A, nothing is held, nothing is booked", async () => {
    const before = await checks(env.A.tenantId);
    const hold = await applicationHold();
    const res = await asB()
      .post('/v1/applications/app_isofrd_a1/fraud-checks')
      .set('Idempotency-Key', key())
      .send({});
    expect(res.status).toBe(404);
    expect(await checks(env.A.tenantId)).toEqual(before);
    expect(await applicationHold()).toEqual(hold);
    expect(await checks(env.B.tenantId)).toEqual([]);
    expect(
      (
        await env.admin.query(
          `select count(*)::int as n from app.audit_event where action = 'fraud_check.completed'`,
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it("API-FRD-004: tenant B cannot override tenant A's check (404): the check is unchanged and its application is not touched", async () => {
    const before = await checks(env.A.tenantId);
    const hold = await applicationHold();
    const res = await asB()
      .post('/v1/applications/app_isofrd_a1/fraud-checks/frc_isofrd_a1/override')
      .set('Idempotency-Key', key())
      .set('If-Match', '"0"')
      .send({ reason: 'relative, verified' });
    expect(res.status).toBe(404);
    expect(await checks(env.A.tenantId)).toEqual(before);
    expect((await checks(env.A.tenantId))[0]!.override_reason).toBeNull();
    expect(await applicationHold()).toEqual(hold);
    // The check is also not reachable through tenant B's own application path.
    const other = await asB()
      .post('/v1/applications/app_nope/fraud-checks/frc_isofrd_a1/override')
      .set('Idempotency-Key', key())
      .set('If-Match', '"0"')
      .send({ reason: 'relative, verified' });
    expect(other.status).toBe(404);
  });

  it("API-FRD-005: tenant B sees none of tenant A's negative list; tenant A sees its own, as a masked hint and a reason, never the value or the key", async () => {
    const res = await asB().get('/v1/fraud/negative-list');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.text).not.toContain('nlt_isofrd_a1');
    const own = await asA().get('/v1/fraud/negative-list?active=true&kind=MOBILE');
    expect(own.status).toBe(200);
    expect(own.body.data).toMatchObject([
      { id: 'nlt_isofrd_a1', kind: 'MOBILE', displayHint: '+91 ****** 1111', active: true },
    ]);
    expect(own.text).not.toContain(MOBILE);
    expect(own.text).not.toMatch(/match_?key|matchKey/);
  });

  it("API-FRD-006: tenant B adding the very same mobile number lands on tenant B's list under tenant B's key; tenant A's list and A's applications are unaffected", async () => {
    const before = await entries(env.A.tenantId);
    const res = await asB()
      .post('/v1/fraud/negative-list')
      .set('Idempotency-Key', key())
      .send({ kind: 'MOBILE', value: MOBILE, reason: 'Isolation: tenant B own entry' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.text).not.toContain(MOBILE);
    expect(await entries(env.A.tenantId)).toEqual(before);
    const rows = (
      await env.admin.query(
        `select tenant_id, match_key from app.negative_list where kind = 'MOBILE' order by tenant_id`,
      )
    ).rows;
    expect(rows).toHaveLength(2);
    expect(Buffer.from(rows[0]!.match_key).equals(Buffer.from(rows[1]!.match_key))).toBe(false);
    // B's entry does not match A's application: A's check on its own mobile still finds A's entry only (HIGH from A's own list).
    const rerun = await asA()
      .post('/v1/applications/app_isofrd_a1/fraud-checks')
      .set('Idempotency-Key', key())
      .send({});
    expect(rerun.status, JSON.stringify(rerun.body)).toBe(201);
    expect(rerun.body.hits.map((h: { code: string }) => h.code)).toEqual(['NEGATIVE_MOBILE']);
  });

  it("API-FRD-007: tenant B cannot switch off tenant A's negative-list entry (404): it stays active", async () => {
    const res = await asB()
      .post('/v1/fraud/negative-list/nlt_isofrd_a1/deactivate')
      .set('Idempotency-Key', key())
      .set('If-Match', '"0"')
      .send({ reason: 'cleared by someone else' });
    expect(res.status).toBe(404);
    expect(res.text).not.toContain(env.A.tenantId);
    expect((await entries(env.A.tenantId)).find((e) => e.id === 'nlt_isofrd_a1')).toMatchObject({
      active: true,
    });
  });

  it('API-FRD-004: control: tenant A overrides its own HIGH check with a reason, and the override is recorded once', async () => {
    const latest = await asA().get('/v1/applications/app_isofrd_a1/fraud-check');
    const res = await asA()
      .post(`/v1/applications/app_isofrd_a1/fraud-checks/${latest.body.id}/override`)
      .set('Idempotency-Key', key())
      .set('If-Match', latest.headers.etag)
      .send({ reason: 'relative, verified' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      cleared: true,
      override: { reason: 'relative, verified' },
      holdReleased: true,
    });
  });

  it('API-FRD-007: control: tenant A switches off its own entry with a reason', async () => {
    const res = await asA()
      .post('/v1/fraud/negative-list/nlt_isofrd_a1/deactivate')
      .set('Idempotency-Key', key())
      .set('If-Match', '"0"')
      .send({ reason: 'cleared by compliance' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ active: false, deactivatedReason: 'cleared by compliance' });
  });
});
