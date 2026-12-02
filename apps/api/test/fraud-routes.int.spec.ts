// P4-16 the HTTP surface of the fraud and risk check against a real database: status codes, headers (ETag, Idempotency-Key, If-Match), validation,
// permissions and record scope, replays, paging, the override and the negative list. Synthetic data only.
import { createIdGenerator } from '@dsa/kernel';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { computeMobileHash } from '../src/modules/crm/customers/normalizer';

const ids = createIdGenerator();
let env: IsolationEnv;
let T = '';
let U = '';
let BRANCH = '';
let seq = 0;

const READ: PermissionCode[] = ['fraud.read'];
const MANAGE: PermissionCode[] = ['fraud.read', 'fraud.override'];
const as = (codes: PermissionCode[], userIndex: 0 | 1 = 0) => request(env.appAs(env.A, codes, userIndex));
const key = () => `frd_${Math.random().toString(36).slice(2, 14)}${(seq += 1)}`;
const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);

async function customer(name: string, mobile?: string): Promise<string> {
  const id = ids.next('cust');
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by) values ($1, $2, 'INDIVIDUAL', $3, $4, $5, $5)`,
    [id, T, name, BRANCH, U],
  );
  if (mobile) {
    await q(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by) values ($1, $2, $3, 'MOBILE', $4, $5, true, $6)`,
      [ids.next('ccp'), T, id, mobile, computeMobileHash(T, mobile), U],
    );
  }
  return id;
}
async function application(customerId: string, branchId = BRANCH): Promise<string> {
  const id = ids.next('app');
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', 300000.00, 36, 'SALARIED', 'DRAFT', $5, $5, $5)`,
    [id, T, branchId, customerId, U],
  );
  return id;
}
let phone = 5000;
const freshPhone = () => `+9190001${String((phone += 1)).padStart(5, '0')}`;
/** An application whose mobile number is on two other applications: HIGH when checked. */
async function highApplication(): Promise<string> {
  const mobile = freshPhone();
  await application(await customer('Route A', mobile));
  await application(await customer('Route B', mobile));
  return application(await customer('Route C', mobile));
}
const run = (applicationId: string, codes = MANAGE, k = key()) =>
  as(codes).post(`/v1/applications/${applicationId}/fraud-checks`).set('Idempotency-Key', k).send({});

beforeAll(async () => {
  env = await startIsolationEnv();
  T = env.A.tenantId;
  U = env.A.userIds[0];
  BRANCH = env.A.branchId;
}, 300_000);
afterAll(async () => {
  await env?.stop();
});

describe('P4-16 fraud routes: running and reading a check', () => {
  it('TEST-FRD-110 before any check the latest is 404; a check needs an Idempotency-Key and no body, is created (201, with its ETag), and a replay of the same key returns the same check without a second one', async () => {
    const app = await application(await customer('Route Clean', freshPhone()));
    const none = await as(READ).get(`/v1/applications/${app}/fraud-check`);
    expect(none.status).toBe(404);
    expect(none.body.error.message).toMatch(/No fraud check/);
    const noKey = await as(READ).post(`/v1/applications/${app}/fraud-checks`).send({});
    expect(noKey.status).toBe(400);
    const extra = await as(READ)
      .post(`/v1/applications/${app}/fraud-checks`)
      .set('Idempotency-Key', key())
      .send({ band: 'LOW' });
    expect(extra.status).toBe(422);
    const k = key();
    const first = await run(app, READ, k);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.headers.etag).toBe('"0"');
    expect(first.body).toMatchObject({
      applicationId: app,
      band: 'LOW',
      status: 'COMPLETE',
      cleared: true,
      holdApplied: false,
      override: null,
      hits: [],
      version: 0,
    });
    expect(first.body.vendor).toEqual({
      status: 'NOT_CONFIGURED',
      provider: null,
      band: null,
      reference: null,
    });
    const replay = await run(app, READ, k);
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(first.body.id);
    expect(
      (await q(`select count(*)::int as n from app.fraud_check where application_id = $1`, [app])).rows[0]!.n,
    ).toBe(1);
    const latest = await as(READ).get(`/v1/applications/${app}/fraud-check`);
    expect(latest.status).toBe(200);
    expect(latest.body.id).toBe(first.body.id);
    expect(latest.headers.etag).toBe('"0"');
    // The same key for another application is not a replay: it is a key reused for a different request.
    const other = await application(await customer('Route Other', freshPhone()));
    expect((await run(other, READ, k)).status).toBe(422);
  });

  it('TEST-FRD-111 the history is newest first, paged by a cursor, and holds nothing but the check fields', async () => {
    const app = await application(await customer('Route History', freshPhone()));
    const made: string[] = [];
    for (let i = 0; i < 3; i += 1) made.push((await run(app, READ)).body.id);
    const page1 = await as(READ).get(`/v1/applications/${app}/fraud-checks?limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.body.data.map((c: { id: string }) => c.id)).toEqual([made[2], made[1]]);
    expect(page1.body.meta.limit).toBe(2);
    expect(page1.body.meta.nextCursor).toEqual(expect.any(String));
    const page2 = await as(READ).get(
      `/v1/applications/${app}/fraud-checks?limit=2&cursor=${encodeURIComponent(page1.body.meta.nextCursor)}`,
    );
    expect(page2.body.data.map((c: { id: string }) => c.id)).toEqual([made[0]]);
    expect(page2.body.meta.nextCursor).toBeNull();
    expect((await as(READ).get(`/v1/applications/${app}/fraud-checks?limit=500`)).status).toBe(422);
    expect((await as(READ).get(`/v1/applications/${app}/fraud-checks?cursor=not-a-cursor`)).status).toBe(422);
  });

  it('TEST-FRD-112 a HIGH check is returned with its hits, its hold and not cleared, and the application is on hold with the reason', async () => {
    const app = await highApplication();
    const res = await run(app, READ);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      band: 'HIGH',
      holdApplied: true,
      cleared: false,
      internalBand: 'HIGH',
      trigger: 'MANUAL',
    });
    expect(res.body.hits).toEqual([
      {
        code: 'SAME_MOBILE',
        severity: 'HIGH',
        count: 2,
        reason: 'The same mobile number is on 2 other applications in the last 30 days.',
      },
    ]);
    const held = (await q(`select on_hold, hold_reason from app.loan_application where id = $1`, [app]))
      .rows[0]!;
    expect(held).toMatchObject({
      on_hold: true,
      hold_reason: 'Fraud check HIGH: same mobile number on other applications',
    });
    expect(res.text).not.toMatch(/\+91900/);
  });
});

describe('P4-16 fraud routes: permissions and scope', () => {
  it('TEST-FRD-113 without a token every route is 401; without fraud.read the reads and the run are 403; with fraud.read only the override and the list changes are 403', async () => {
    const app = await application(await customer('Route Perm', freshPhone()));
    const checkRow = (await run(app, READ)).body;
    const anon = request(env.anonymousApp());
    for (const [method, path] of [
      ['get', `/v1/applications/${app}/fraud-check`],
      ['get', `/v1/applications/${app}/fraud-checks`],
      ['post', `/v1/applications/${app}/fraud-checks`],
      ['post', `/v1/applications/${app}/fraud-checks/${checkRow.id}/override`],
      ['get', '/v1/fraud/negative-list'],
      ['post', '/v1/fraud/negative-list'],
      ['post', '/v1/fraud/negative-list/nlt_x/deactivate'],
    ] as const) {
      expect((await anon[method](path).send({})).status, `${method} ${path}`).toBe(401);
    }
    const none: PermissionCode[] = ['application.read'];
    expect((await as(none).get(`/v1/applications/${app}/fraud-check`)).status).toBe(403);
    expect((await as(none).get(`/v1/applications/${app}/fraud-checks`)).status).toBe(403);
    expect((await run(app, none)).status).toBe(403);
    expect((await as(none).get('/v1/fraud/negative-list')).status).toBe(403);
    // fraud.read does not override or keep the list.
    expect(
      (
        await as(READ)
          .post(`/v1/applications/${app}/fraud-checks/${checkRow.id}/override`)
          .set('Idempotency-Key', key())
          .set('If-Match', '"0"')
          .send({ reason: 'relative, verified' })
      ).status,
    ).toBe(403);
    expect(
      (
        await as(READ)
          .post('/v1/fraud/negative-list')
          .set('Idempotency-Key', key())
          .send({ kind: 'MOBILE', value: freshPhone(), reason: 'Known defaulter' })
      ).status,
    ).toBe(403);
    expect(
      (
        await as(READ)
          .post('/v1/fraud/negative-list/nlt_x/deactivate')
          .set('Idempotency-Key', key())
          .set('If-Match', '"0"')
          .send({ reason: 'cleared' })
      ).status,
    ).toBe(403);
    expect((await as(['fraud.override']).get('/v1/fraud/negative-list')).status).toBe(403);
  });

  it("TEST-FRD-114 an unknown application and another tenant's application are 404 on every application route (the branch scope of a user is tried against the port in fraud-check.int.spec.ts, TEST-FRD-086)", async () => {
    const app = await application(await customer('Route Scope', freshPhone()));
    const checkRow = (await run(app, READ)).body;
    expect((await as(MANAGE).get('/v1/applications/app_unknown/fraud-check')).status).toBe(404);
    expect((await as(MANAGE).get('/v1/applications/app_unknown/fraud-checks')).status).toBe(404);
    expect((await run('app_unknown', MANAGE)).status).toBe(404);
    expect(
      (
        await as(MANAGE)
          .post('/v1/applications/app_unknown/fraud-checks/frc_x/override')
          .set('Idempotency-Key', key())
          .set('If-Match', '"0"')
          .send({ reason: 'relative, verified' })
      ).status,
    ).toBe(404);
    const stranger = request(env.appAs(env.B, MANAGE));
    expect((await stranger.get(`/v1/applications/${app}/fraud-check`)).status).toBe(404);
    expect((await stranger.get(`/v1/applications/${app}/fraud-checks`)).status).toBe(404);
    expect(checkRow.id).toBeTruthy();
  });
});

describe('P4-16 fraud routes: the override', () => {
  const override = (
    app: string,
    checkId: string,
    over: { version?: string | null; key?: string | null; reason?: unknown; codes?: PermissionCode[] } = {},
  ) => {
    let r = as(over.codes ?? MANAGE).post(`/v1/applications/${app}/fraud-checks/${checkId}/override`);
    if (over.key !== null) r = r.set('Idempotency-Key', over.key ?? key());
    if (over.version !== null) r = r.set('If-Match', over.version ?? '"0"');
    return r.send({ reason: over.reason === undefined ? 'relative, verified' : over.reason });
  };

  it('TEST-FRD-120 an override needs an Idempotency-Key, an If-Match and a reason of plain words; a stale version is 409; a missing check is 404', async () => {
    const app = await highApplication();
    const { body } = await run(app);
    expect((await override(app, body.id, { key: null })).status).toBe(400);
    expect((await override(app, body.id, { version: null })).status).toBe(400);
    expect((await override(app, body.id, { reason: 'ok' })).status).toBe(422);
    expect((await override(app, body.id, { reason: 'PAN ABCDE1234F is theirs' })).status).toBe(422);
    expect((await override(app, body.id)).status).toBe(200);
    // That last call overrode it (the default reason is a valid one): start again for the stale version.
    const again = await highApplication();
    const second = (await run(again)).body;
    const stale = await override(again, second.id, { version: '"9"' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    expect((await override(again, 'frc_nope')).status).toBe(404);
    expect(
      (await q(`select override_reason from app.fraud_check where id = $1`, [second.id])).rows[0]!
        .override_reason,
    ).toBeNull();
  });

  it('TEST-FRD-121 an override is 200 with the check (overridden, cleared), says the hold was lifted, lifts it, and a replay returns the same answer; a second override with another key is 409', async () => {
    const app = await highApplication();
    const { body, headers } = await run(app);
    expect(headers.etag).toBe('"0"');
    const k = key();
    const res = await override(app, body.id, { key: k, reason: 'relative, verified in person' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      cleared: true,
      holdReleased: true,
      override: { reason: 'relative, verified in person' },
    });
    expect(res.headers.etag).toBe('"1"');
    expect((await q(`select on_hold from app.loan_application where id = $1`, [app])).rows[0]!.on_hold).toBe(
      false,
    );
    const replay = await override(app, body.id, { key: k, reason: 'relative, verified in person' });
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.override.overriddenAt).toBe(res.body.override.overriddenAt);
    const second = await override(app, body.id, { version: '"1"', reason: 'second thoughts' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('INVALID_STATE');
    const latest = await as(READ).get(`/v1/applications/${app}/fraud-check`);
    expect(latest.body).toMatchObject({
      cleared: true,
      override: { reason: 'relative, verified in person' },
    });
    // Checking again with the same hits is HIGH, not held, and says which override it respects.
    const rerun = await run(app);
    expect(rerun.body).toMatchObject({
      band: 'HIGH',
      holdApplied: false,
      suppressedByCheckId: body.id,
      cleared: false,
    });
  });

  it('TEST-FRD-122 only the latest check is overridden: after a newer check the older one is 409', async () => {
    const app = await highApplication();
    const older = (await run(app)).body;
    const newer = (await run(app)).body;
    const res = await override(app, older.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    expect((await override(app, newer.id)).status).toBe(200);
  });
});

describe('P4-16 fraud routes: the negative list', () => {
  const add = (body: Record<string, unknown>, k: string | null = key(), codes = MANAGE) => {
    let r = as(codes).post('/v1/fraud/negative-list');
    if (k !== null) r = r.set('Idempotency-Key', k);
    return r.send(body);
  };
  const deactivate = (
    id: string,
    version: string | null,
    reason: unknown = 'cleared by compliance',
    k: string | null = key(),
  ) => {
    let r = as(MANAGE).post(`/v1/fraud/negative-list/${id}/deactivate`);
    if (k !== null) r = r.set('Idempotency-Key', k);
    if (version !== null) r = r.set('If-Match', version);
    return r.send({ reason });
  };

  it('TEST-FRD-130 an entry is added (201) as a masked hint and a reason, the value is never echoed or stored, and a replay of the same key adds nothing', async () => {
    const mobile = freshPhone();
    const k = key();
    const res = await add({ kind: 'MOBILE', value: mobile, reason: 'Chargeback fraud' }, k);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers.etag).toBe('"0"');
    expect(res.body).toMatchObject({
      kind: 'MOBILE',
      reason: 'Chargeback fraud',
      source: 'MANUAL',
      active: true,
      deactivatedAt: null,
      version: 0,
    });
    expect(res.body.displayHint).toMatch(/^\+91 \*{6} \d{4}$/);
    expect(res.text).not.toContain(mobile);
    expect(Object.keys(res.body).sort()).toEqual([
      'active',
      'createdAt',
      'deactivatedAt',
      'deactivatedReason',
      'displayHint',
      'id',
      'kind',
      'reason',
      'source',
      'version',
    ]);
    const replay = await add({ kind: 'MOBILE', value: mobile, reason: 'Chargeback fraud' }, k);
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(res.body.id);
    const hash = (
      await q(`select encode(match_key, 'hex') as h from app.negative_list where id = $1`, [res.body.id])
    ).rows[0]!.h as string;
    const stored = JSON.stringify(
      (
        await q(
          `select response_body, path, request_hash from app.idempotency_key where tenant_id = $1 and path = '/v1/fraud/negative-list'`,
          [T],
        )
      ).rows,
    );
    expect(stored).not.toContain(mobile);
    expect(stored).not.toContain(hash);
    expect(
      (await q(`select count(*)::int as n from app.negative_list where id = $1`, [res.body.id])).rows[0]!.n,
    ).toBe(1);
  });

  it('TEST-FRD-131 an entry for each kind is accepted; a value that does not fit its kind, an unknown kind, a short reason and extra fields are 422; a second add of an active value is 409; without a key it is 400', async () => {
    expect(
      (await add({ kind: 'EMAIL', value: `listed${seq}@example.test`, reason: 'Known defaulter' })).status,
    ).toBe(201);
    expect((await add({ kind: 'PAN', value: 'ABCDE1234F', reason: 'Known defaulter' })).status).toBe(201);
    const pan = await add({ kind: 'PAN', value: 'abcde1234f', reason: 'Again' });
    expect(pan.status).toBe(409);
    expect(pan.body.error.code).toBe('INVALID_STATE');
    expect(pan.text).not.toMatch(/ABCDE1234F/i);
    const employer = await add({
      kind: 'EMPLOYER',
      value: 'Shady Traders Private Limited',
      reason: 'Industry list',
    });
    expect(employer.status).toBe(201);
    expect(employer.body.displayHint).toBe('Shady Traders Private Limited');
    for (const body of [
      { kind: 'MOBILE', value: 'abc', reason: 'Known defaulter' },
      { kind: 'PAN', value: 'ABCDE12345', reason: 'Known defaulter' },
      { kind: 'EMAIL', value: 'nope', reason: 'Known defaulter' },
      { kind: 'AADHAAR', value: '123412341234', reason: 'Known defaulter' },
      { kind: 'MOBILE', value: freshPhone(), reason: 'no' },
      { kind: 'MOBILE', value: freshPhone(), reason: 'PAN ABCDE1234F misused' },
      { kind: 'MOBILE', value: freshPhone(), reason: 'Known defaulter', active: false },
      { kind: 'EMPLOYER', value: 'Acme 123456789012 Traders', reason: 'Known defaulter' },
    ]) {
      expect((await add(body)).status, JSON.stringify(body)).toBe(422);
    }
    expect((await add({ kind: 'MOBILE', value: freshPhone(), reason: 'Known defaulter' }, null)).status).toBe(
      400,
    );
  });

  it('TEST-FRD-132 the list filters by active and kind, is paged by a cursor, newest first, and never shows a value or a key', async () => {
    const made: string[] = [];
    for (let i = 0; i < 3; i += 1)
      made.push((await add({ kind: 'MOBILE', value: freshPhone(), reason: `Paged ${i}` })).body.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/v1/fraud/negative-list?kind=MOBILE&active=true&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page = await as(READ).get(url);
      expect(page.status).toBe(200);
      expect(page.body.data.length).toBeLessThanOrEqual(2);
      expect(
        page.body.data.every((e: { kind: string; active: boolean }) => e.kind === 'MOBILE' && e.active),
      ).toBe(true);
      expect(JSON.stringify(page.body)).not.toMatch(/match_?key|\+9190001/);
      seen.push(...page.body.data.map((e: { id: string }) => e.id));
      cursor = page.body.meta.nextCursor;
      pages += 1;
    } while (cursor && pages < 50);
    expect(pages).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of made) expect(seen).toContain(id);
    // Newest first: the ids come back in descending order.
    expect([...seen].sort().reverse()).toEqual(seen);
    const off = await deactivate(made[0]!, '"0"');
    expect(off.status).toBe(200);
    const inactive = await as(READ).get('/v1/fraud/negative-list?active=false');
    expect(inactive.body.data.map((e: { id: string }) => e.id)).toContain(made[0]);
    expect(inactive.body.data.every((e: { active: boolean }) => !e.active)).toBe(true);
    expect((await as(READ).get('/v1/fraud/negative-list?kind=AADHAAR')).status).toBe(422);
    expect((await as(READ).get('/v1/fraud/negative-list?active=maybe')).status).toBe(422);
    expect((await as(READ).get('/v1/fraud/negative-list?limit=999')).status).toBe(422);
  });

  it('TEST-FRD-133 switching off needs an If-Match, a key and a reason; a stale version is 409; it records who, when and why; a second switch-off is 409; adding the value again switches it on (200)', async () => {
    const mobile = freshPhone();
    const created = await add({ kind: 'MOBILE', value: mobile, reason: 'Chargeback fraud' });
    const id = created.body.id as string;
    expect((await deactivate(id, null)).status).toBe(400);
    expect((await deactivate(id, '"0"', 'cleared', null)).status).toBe(400);
    expect((await deactivate(id, '"0"', 'x')).status).toBe(422);
    expect((await deactivate(id, '"0"', '')).status).toBe(422);
    const stale = await deactivate(id, '"7"');
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    expect((await deactivate('nlt_nope', '"0"')).status).toBe(404);
    const off = await deactivate(id, '"0"');
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body).toMatchObject({ active: false, deactivatedReason: 'cleared by compliance' });
    expect(off.body.deactivatedAt).toEqual(expect.any(String));
    expect(off.headers.etag).toBe('"1"');
    const again = await deactivate(id, '"1"');
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
    const on = await add({ kind: 'MOBILE', value: mobile, reason: 'Fraud again' });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({
      id,
      active: true,
      reason: 'Fraud again',
      deactivatedAt: null,
      deactivatedReason: null,
    });
    expect(on.body.version).toBeGreaterThan(1);
  });

  it('TEST-FRD-134 an entry added over HTTP is what the next check finds, and switching it off clears the finding', async () => {
    const mobile = freshPhone();
    const app = await application(await customer('Listed Over Http', mobile));
    expect((await run(app)).body.band).toBe('LOW');
    const entry = await add({ kind: 'MOBILE', value: mobile, reason: 'Known defaulter' });
    const hit = await run(app);
    expect(hit.body).toMatchObject({ band: 'HIGH', holdApplied: true });
    expect(hit.body.hits.map((h: { code: string }) => h.code)).toEqual(['NEGATIVE_MOBILE']);
    expect((await deactivate(entry.body.id, '"0"')).status).toBe(200);
    const after = await run(app);
    expect(after.body.hits).toEqual([]);
    expect(after.body.band).toBe('LOW');
  });
});
