// P4-06 TEST-MST-INT: business masters (checklist 8.2.3 and 8.3) against a real database with the production wiring. Owner: Vaibhav.
// Rehearses migration 0108 (verify, a second apply, rollback refusal and rollback), then the API: prefix search on 20,000 pincodes
// under 100 ms, IFSC lookup, tenant overrides that never leak across tenants, retired values that still resolve, and the seed builder's
// SQL run twice changing nothing. Synthetic data only: the pincode and IFSC rows are generated, not real.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toSql } from '../../../tools/build-master-seed';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const BATCH = path.join(ROOT, 'tools/sql/batch');
const M108 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000108_'))!;
const read = (p: string) => readFileSync(p, 'utf8');
const MANAGE: PermissionCode[] = ['config.manage'];

let env: IsolationEnv;
const exec = async (text: string) => {
  const result = await env.admin.query(text);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const failures = async () =>
  ((await exec(read(path.join(BATCH, '108.verify.sql')))).rows as { check: string; result: string }[])
    .filter((r) => r.result === 'FAIL')
    .map((r) => r.check);
const version = async (ds: string) =>
  Number(
    (await exec(`select version from app.master_dataset_version where dataset = '${ds}'`)).rows[0]?.version ??
      0,
  );

beforeAll(async () => {
  env = await startIsolationEnv();
  // 20,000 synthetic pincodes (codes 700000 to 719999, outside the four 0061 samples) and two synthetic IFSC codes.
  await exec(`insert into app.master_data_item (dataset, code, label, metadata, created_by)
              select 'pincodes', (700000 + g)::text, 'Synthetic District ' || (g % 500), '{"state":"Synthetic"}'::jsonb, 'test'
                from generate_series(0, 19999) g`);
  await exec(`insert into app.master_data_item (dataset, code, label, metadata, created_by) values
              ('pincodes', '411905', 'Pune, Maharashtra', '{"district":"Pune","state":"Maharashtra"}', 'test'),
              ('ifsc', 'TEST0000454', 'Test Bank Ltd, Alpha Nagar', '{"bank":"Test Bank Ltd","branch":"Alpha Nagar"}', 'test'),
              ('industries', 'RETIRED_IND', 'Retired synthetic industry', '{}', 'test')`);
  await exec(
    `update app.master_data_item set is_active = false where dataset = 'industries' and code = 'RETIRED_IND'`,
  );
  await exec('analyze app.master_data_item');
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('P4-06 TEST-MST migration 0108', () => {
  it('TEST-MST-M01 every verify row passes; a second apply changes nothing', async () => {
    expect(await failures()).toEqual([]);
    const before = (await exec(`select count(*)::int n from app.master_data_item`)).rows[0]!.n;
    const v = await version('industries');
    await exec(read(path.join(MIGRATIONS, M108)));
    expect((await exec(`select count(*)::int n from app.master_data_item`)).rows[0]!.n).toBe(before);
    expect(await version('industries')).toBe(v);
    expect(await failures()).toEqual([]);
  });

  it('TEST-MST-M02 changing a platform list raises its version; the seed SQL run twice changes nothing the second time', async () => {
    const seed = toSql([
      { dataset: 'pincodes', code: '411906', label: 'Pune, Maharashtra', metadata: { district: 'Pune' } },
    ]);
    const v0 = await version('pincodes');
    await exec(seed);
    const v1 = await version('pincodes');
    expect(v1).toBeGreaterThan(v0);
    const rows = (
      await exec(
        `select label, lock_version from app.master_data_item where dataset = 'pincodes' and code = '411906'`,
      )
    ).rows;
    await exec(seed);
    expect(
      (
        await exec(
          `select label, lock_version from app.master_data_item where dataset = 'pincodes' and code = '411906'`,
        )
      ).rows,
    ).toEqual(rows);
    // A statement that updates nothing still fires the statement trigger with an empty set: the version must not move.
    expect(await version('pincodes')).toBe(v1);
  });
});

describe('P4-06 TEST-MST API', () => {
  it('TEST-MST-A01 prefix search: "411" returns the Pune pincodes, active only, with the list version', async () => {
    const res = await request(env.appAs(env.A)).get('/v1/masters/pincodes?q=411&limit=10');
    expect(res.status).toBe(200);
    expect(res.body.data.map((v: { code: string }) => v.code)).toEqual(
      expect.arrayContaining(['411905', '411906']),
    );
    expect(
      res.body.data.every((v: { code: string; active: boolean }) => v.code.startsWith('411') && v.active),
    ).toBe(true);
    expect(res.body.meta).toMatchObject({ dataset: 'pincodes', limit: 10 });
    expect(res.body.meta.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('TEST-MST-A02 a search on 20,000 pincodes answers under 100 ms', async () => {
    const app = env.appAs(env.A);
    await request(app).get('/v1/masters/pincodes?q=71&limit=20'); // warm up
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      const res = await request(app).get(`/v1/masters/pincodes?q=71${i}&limit=20`);
      times.push(performance.now() - t);
      expect(res.body.data).toHaveLength(20);
    }
    expect(Math.min(...times)).toBeLessThan(100);
  });

  it('TEST-MST-A03 an IFSC lookup returns the bank and branch; a malformed IFSC is 422 and an unknown one 404', async () => {
    const app = env.appAs(env.A);
    const res = await request(app).get('/v1/masters/ifsc/TEST0000454');
    expect(res.status).toBe(200);
    expect(res.body.attributes).toMatchObject({ bank: 'Test Bank Ltd', branch: 'Alpha Nagar' });
    expect((await request(app).get('/v1/masters/ifsc/BAD')).status).toBe(422);
    expect((await request(app).get('/v1/masters/ifsc/ZZZZ0999999')).status).toBe(404);
    expect((await request(app).get('/v1/masters/no_such_list?q=a')).status).toBe(404);
  });

  it('TEST-MST-A04 a tenant hides an industry and adds its own; the other tenant sees the platform list unchanged', async () => {
    const admin = env.appAs(env.A, MANAGE);
    const hide = await request(admin)
      .put('/v1/masters/industries/overrides/TEXTILES')
      .set('If-Match', '0')
      .send({ label: null, active: false });
    expect(hide.status).toBe(201);
    expect(hide.headers.etag).toBe('"1"');
    const add = await request(admin)
      .put('/v1/masters/industries/overrides/SOLAR_EPC')
      .set('If-Match', '0')
      .send({ label: 'Solar EPC contractors', active: true });
    expect(add.status).toBe(201);

    const a = await request(env.appAs(env.A)).get('/v1/masters/industries?limit=200');
    const aCodes = a.body.data.map((v: { code: string }) => v.code);
    expect(aCodes).not.toContain('TEXTILES');
    expect(a.body.data.find((v: { code: string }) => v.code === 'SOLAR_EPC')).toMatchObject({
      source: 'TENANT',
    });

    const b = await request(env.appAs(env.B)).get('/v1/masters/industries?limit=200');
    const bCodes = b.body.data.map((v: { code: string }) => v.code);
    expect(bCodes).toContain('TEXTILES');
    expect(bCodes).not.toContain('SOLAR_EPC');
    expect((await request(env.appAs(env.B)).get('/v1/masters/industries/SOLAR_EPC')).status).toBe(404);
    expect((await request(env.appAs(env.B)).get('/v1/masters/industries/overrides')).body.data).toEqual([]);
    expect(a.body.meta.version).not.toBe(b.body.meta.version);

    const audit = await exec(
      `select count(*)::int n from app.audit_event where action = 'master.override_changed' and tenant_id = '${env.A.tenantId}'`,
    );
    expect(audit.rows[0]!.n).toBe(2);
  });

  it('TEST-MST-A05 a hidden or retired value is left out of search but still resolves for an old record', async () => {
    const app = env.appAs(env.A);
    const hidden = await request(app).get('/v1/masters/industries/TEXTILES');
    expect(hidden.status).toBe(200);
    expect(hidden.body).toMatchObject({
      label: 'Textiles and garments',
      active: false,
      source: 'OVERRIDDEN',
    });
    const retired = await request(app).get('/v1/masters/industries/RETIRED_IND');
    expect(retired.body).toMatchObject({
      label: 'Retired synthetic industry',
      active: false,
      source: 'PLATFORM',
    });
    const search = await request(app).get('/v1/masters/industries?q=Retired');
    expect(search.body.data).toEqual([]);
    // the Configuration screen asks for everything, hidden and retired included
    const all = await request(app).get('/v1/masters/industries?limit=200&includeInactive=true');
    const codes = all.body.data.map((x: { code: string }) => x.code);
    expect(codes).toEqual(expect.arrayContaining(['TEXTILES', 'RETIRED_IND', 'SOLAR_EPC']));
  });

  it('TEST-MST-A06 overrides need config.manage and the current If-Match; official lists and bad input are refused', async () => {
    expect(
      (
        await request(env.appAs(env.A))
          .put('/v1/masters/industries/overrides/MANUFACTURING')
          .set('If-Match', '0')
          .send({ label: null, active: false })
      ).status,
    ).toBe(403);
    const admin = env.appAs(env.A, MANAGE);
    const stale = await request(admin)
      .put('/v1/masters/industries/overrides/TEXTILES')
      .set('If-Match', '0')
      .send({ label: null, active: true });
    expect(stale.status).toBe(409);
    const back = await request(admin)
      .put('/v1/masters/industries/overrides/TEXTILES')
      .set('If-Match', '1')
      .send({ label: null, active: true });
    expect(back.status).toBe(200);
    expect(back.body.version).toBe(2);
    expect(
      (
        await request(admin)
          .put('/v1/masters/pincodes/overrides/411905')
          .set('If-Match', '0')
          .send({ label: 'X', active: true })
      ).status,
    ).toBe(422);
    expect(
      (
        await request(admin)
          .put('/v1/masters/industries/overrides/NEW_ONE')
          .set('If-Match', '0')
          .send({ label: null, active: true })
      ).status,
    ).toBe(422);
    expect(
      (
        await request(admin)
          .put('/v1/masters/industries/overrides/TEXTILES')
          .send({ label: null, active: true })
      ).status,
    ).toBe(400);
  });

  it("TEST-MST-A07 the document master is the tenant's own document types", async () => {
    const a = await request(env.appAs(env.A)).get('/v1/masters/document_types?limit=200');
    expect(a.status).toBe(200);
    const own = (
      await exec(
        `select count(*)::int n from app.document_type where tenant_id = '${env.A.tenantId}' and active`,
      )
    ).rows[0]!.n;
    expect(a.body.data).toHaveLength(Math.min(Number(own), 200));
  });
});

describe('P4-06 TEST-MST migration 0160 (master codes follow the API)', () => {
  const f160 = () =>
    exec(read(path.join(BATCH, '160.verify.sql'))).then((r) =>
      (r.rows as { check: string; result: string }[]).filter((x) => x.result === 'FAIL').map((x) => x.check),
    );

  it('TEST-MST-M04 after every migration the active constitution and property-type codes are the API codes; a re-apply changes nothing', async () => {
    expect(await f160()).toEqual([]);
    const before = (
      await exec(`select dataset, code, label, is_active from app.master_data_item
                                 where dataset in ('constitutions', 'property_types') order by 1, 2`)
    ).rows;
    await exec(
      read(
        path.join(
          MIGRATIONS,
          readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000160_'))!,
        ),
      ),
    );
    expect(
      (
        await exec(`select dataset, code, label, is_active from app.master_data_item
                          where dataset in ('constitutions', 'property_types') order by 1, 2`)
      ).rows,
    ).toEqual(before);
    const res = await request(env.appAs(env.A)).get('/v1/masters/constitutions?limit=50');
    expect(res.body.data.map((v: { code: string }) => v.code).sort()).toEqual([
      'HUF',
      'INDIVIDUAL',
      'LLP',
      'PARTNERSHIP',
      'PRIVATE_LIMITED',
      'PROPRIETORSHIP',
      'PUBLIC_LIMITED',
      'TRUST',
    ]);
    // a retired 0108 code still resolves for an old reference
    expect((await request(env.appAs(env.A)).get('/v1/masters/constitutions/PRIVATE_LTD')).body).toMatchObject(
      { active: false },
    );
  });

  it('TEST-MST-M05 a tenant may hide a constitution but not add one the API would refuse', async () => {
    const admin = env.appAs(env.A, MANAGE);
    const add = await request(admin)
      .put('/v1/masters/constitutions/overrides/SOCIETY_NEW')
      .set('If-Match', '0')
      .send({ label: 'Cooperative society', active: true });
    expect(add.status).toBe(422);
    const hide = await request(admin)
      .put('/v1/masters/property_types/overrides/INDUSTRIAL')
      .set('If-Match', '0')
      .send({ label: null, active: false });
    expect(hide.status).toBe(201);
  });

  it('TEST-MST-M06 the 0160 rollback restores the 0108 lists, and a re-apply passes again', async () => {
    await exec(read(path.join(BATCH, '160.rollback.sql')));
    expect(await f160()).toContain(
      'no active constitution or property-type master value is outside the API codes',
    );
    await exec(
      read(
        path.join(
          MIGRATIONS,
          readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000160_'))!,
        ),
      ),
    );
    expect(await f160()).toEqual([]);
  });
});

describe('P4-06 TEST-MST rollback', () => {
  it('TEST-MST-M03 the rollback refuses while overrides exist, then removes 0108; a fresh apply passes again', async () => {
    await expect(exec(read(path.join(BATCH, '108.rollback.sql')))).rejects.toThrow(/Rollback 0108 refused/);
    await exec('ROLLBACK').catch(() => undefined);
    await exec(`delete from app.tenant_master_override`);
    await exec(read(path.join(BATCH, '108.rollback.sql')));
    expect(await failures()).toContain(
      'tenant_master_override exists with RLS forced and a tenant_isolation policy',
    );
    expect(
      (await exec(`select count(*)::int n from app.master_data_item where code = '411905'`)).rows[0]!.n,
    ).toBe(1);
    await exec(read(path.join(MIGRATIONS, M108)));
    expect(await failures()).toEqual([]);
  });
});
