// TEST-DOC-M134: rehearsal for migration 0134 (extracted fields, the INFECTED scan status and the version content guard, task P4-07).
// The database is built from the migrations before 0134; then the verify script FAILs, 0134 is applied (a second run changes nothing), the
// verify script passes, the new rules are exercised, and the rollback script restores the earlier shape while no version is INFECTED and
// refuses once one is. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const TOOLS = path.join(ROOT, 'tools/sql/0134');
const M134 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000134_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

type Row = { check_name: string; result: string };
let env: IsolationEnv;
let tmp = '';
let tenant = '';
let user = '';

const exec = async (text: string, params?: unknown[]) => {
  const result = await env.admin.query(text, params);
  return (Array.isArray(result) ? result[result.length - 1] : result) as { rows: Record<string, unknown>[] };
};
const verify = async () => (await exec(sql(path.join(TOOLS, 'verify.sql')))).rows as unknown as Row[];
const failures = (rows: Row[]) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check_name);

/** Runs a statement inside a transaction that is always rolled back: proves a row is accepted or refused and leaves nothing. */
async function attempt(statement: string): Promise<'ok' | string> {
  try {
    await exec(`begin; ${statement}; rollback;`);
    return 'ok';
  } catch (err) {
    await exec('rollback').catch(() => undefined);
    return (err as Error).message;
  }
}

const SHA = 'a'.repeat(64);
/** A document with one version, created without the application and checklist rows it would normally point at (those are not under test). */
async function seedVersion(id: string, status = 'CLEAN', objectKey = `${tenant}/${id}`): Promise<void> {
  await exec(`set session_replication_role = replica`);
  try {
    await exec(
      `insert into app.document (id, tenant_id, owner_type, owner_id, document_type_code, created_by, updated_by)
       values ('doc_${id}', '${tenant}', 'PARTY', 'party_m134', 'PAN_CARD', '${user}', '${user}')
       on conflict do nothing`,
    );
    await exec(
      `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes, detected_mime, scan_status, uploaded_by, uploaded_via)
       values ('${id}', '${tenant}', 'doc_${id}', 1, '${objectKey}', 'pan.png', '${SHA}', 100, 'image/png', '${status}', '${user}', 'STAFF')`,
    );
  } finally {
    await exec(`set session_replication_role = origin`);
  }
}
const guardDef = async () =>
  (
    await exec(
      `select pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'document_version_content_guard'`,
    )
  ).rows[0]!.def as string;
const setExtracted = (id: string, json: string) =>
  `update app.document_version set extracted = '${json}'::jsonb, extracted_at = now() where id = '${id}'`;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0134-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000134')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  tenant = env.A.tenantId;
  user = env.A.userIds[0];
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-DOC-M134 migration 0134 rehearsal', () => {
  it('TEST-DOC-M134-01 before the apply: there is no extracted column, INFECTED is refused, an object key cannot move, and the verify script FAILs', async () => {
    await seedVersion('dvr_m134_pre', 'QUARANTINED');
    expect(
      await attempt(`update app.document_version set extracted = '{}'::jsonb where id = 'dvr_m134_pre'`),
    ).toMatch(/extracted/);
    expect(
      await attempt(`update app.document_version set scan_status = 'INFECTED' where id = 'dvr_m134_pre'`),
    ).toMatch(/scan_status_check/);
    // Held to clean with a new key: the old guard refuses (the key is content).
    expect(
      await attempt(
        `update app.document_version set scan_status = 'CLEAN', object_key = '${tenant}/moved' where id = 'dvr_m134_pre'`,
      ),
    ).toMatch(/immutable/);
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(5);
  });

  it('TEST-DOC-M134-02 applying 0134 leaves every verify row PASS, and a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M134)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);
    const before = await guardDef();
    const constraintsBefore = (
      await exec(
        `select string_agg(conname || pg_get_constraintdef(oid), '|' order by conname) as c from pg_constraint where conrelid = 'app.document_version'::regclass`,
      )
    ).rows[0]!.c;
    await exec(sql(path.join(MIGRATIONS, M134)));
    expect(await guardDef()).toBe(before);
    expect(
      (
        await exec(
          `select string_agg(conname || pg_get_constraintdef(oid), '|' order by conname) as c from pg_constraint where conrelid = 'app.document_version'::regclass`,
        )
      ).rows[0]!.c,
    ).toBe(constraintsBefore);
    expect(failures(await verify())).toEqual([]);
    // The status list kept its three old values and gained one; the constraint kept its name.
    expect(String(constraintsBefore)).toMatch(/document_version_scan_status_check/);
    for (const value of ['PENDING', 'CLEAN', 'QUARANTINED', 'INFECTED'])
      expect(String(constraintsBefore)).toContain(`'${value}'`);
  });

  it('TEST-DOC-M134-03 an extraction is accepted only as masked fields on a CLEAN version, set with its time', async () => {
    await seedVersion('dvr_m134_ok');
    expect(
      await attempt(
        setExtracted(
          'dvr_m134_ok',
          '{"panMasked":"ABCDE****F","holderName":"Asha Rao","periodFrom":"2026-04-01","periodTo":"2026-09-30"}',
        ),
      ),
    ).toBe('ok');
    for (const [name, json] of [
      ['an array', '[1]'],
      ['a full PAN', '{"pan":"ABCDE1234F"}'],
      ['a 12-digit number', '{"n":"123456789012"}'],
      ['an Aadhaar-shaped number', '{"n":"1234 5678 9012"}'],
      ['an account-like number', '{"n":"123456789"}'],
    ] as const) {
      expect(await attempt(setExtracted('dvr_m134_ok', json)), name).toMatch(
        /document_version_extracted_check/,
      );
    }
    // The fields and their time go together.
    expect(
      await attempt(`update app.document_version set extracted = '{}'::jsonb where id = 'dvr_m134_ok'`),
    ).toMatch(/extracted_pair_check/);
    expect(
      await attempt(`update app.document_version set extracted_at = now() where id = 'dvr_m134_ok'`),
    ).toMatch(/extracted_pair_check/);
    // And only a clean file is read.
    await seedVersion('dvr_m134_held', 'QUARANTINED');
    expect(await attempt(setExtracted('dvr_m134_held', '{"holderName":"Asha Rao"}'))).toMatch(
      /extracted_clean_check/,
    );
    // A masked PAN and a dd-mm-yyyy date are not mistaken for identifiers.
    expect(
      await attempt(setExtracted('dvr_m134_ok', '{"panMasked":"ABCDE****F","periodTo":"30-09-2026"}')),
    ).toBe('ok');
  });

  it('TEST-DOC-M134-04 INFECTED is a status; a held file may move its object key only by becoming CLEAN; nothing else about a version can change', async () => {
    await seedVersion('dvr_m134_inf', 'INFECTED');
    await seedVersion('dvr_m134_q', 'QUARANTINED');
    await seedVersion('dvr_m134_c', 'CLEAN');
    // A held file that passes a re-scan moves to the store that serves files.
    expect(
      await attempt(
        `update app.document_version set scan_status = 'CLEAN', object_key = '${tenant}/promoted' where id = 'dvr_m134_q'`,
      ),
    ).toBe('ok');
    expect(
      await attempt(
        `update app.document_version set scan_status = 'CLEAN', object_key = '${tenant}/promoted2' where id = 'dvr_m134_inf'`,
      ),
    ).toBe('ok');
    // The key does not move in any other update.
    expect(
      await attempt(`update app.document_version set object_key = '${tenant}/other' where id = 'dvr_m134_c'`),
    ).toMatch(/immutable/);
    expect(
      await attempt(`update app.document_version set object_key = '${tenant}/other' where id = 'dvr_m134_q'`),
    ).toMatch(/immutable/);
    expect(
      await attempt(
        `update app.document_version set scan_status = 'INFECTED', object_key = '${tenant}/other' where id = 'dvr_m134_c'`,
      ),
    ).toMatch(/immutable/);
    expect(
      await attempt(
        `update app.document_version set scan_status = 'QUARANTINED', object_key = '${tenant}/other' where id = 'dvr_m134_q'`,
      ),
    ).toMatch(/immutable/);
    // Even in the promotion, the hash, the size and the name stay.
    for (const column of [
      "sha256 = '" + 'b'.repeat(64) + "'",
      'size_bytes = 5',
      "file_name = 'x.png'",
      "detected_mime = 'application/pdf'",
    ]) {
      expect(
        await attempt(
          `update app.document_version set scan_status = 'CLEAN', object_key = '${tenant}/p3', ${column} where id = 'dvr_m134_q'`,
        ),
        column,
      ).toMatch(/immutable/);
    }
    // A clean file found infected later keeps its key and loses its extraction in the same statement.
    await exec(setExtracted('dvr_m134_c', '{"holderName":"Asha Rao"}'));
    expect(
      await attempt(
        `update app.document_version set scan_status = 'INFECTED', extracted = null, extracted_at = null where id = 'dvr_m134_c'`,
      ),
    ).toBe('ok');
    expect(
      await attempt(`update app.document_version set scan_status = 'INFECTED' where id = 'dvr_m134_c'`),
    ).toMatch(/extracted_clean_check/);
    // The review state and the purge marker still move, as before.
    expect(
      await attempt(
        `update app.document_version set review_status = 'ACCEPTED', purged_at = now() where id = 'dvr_m134_c'`,
      ),
    ).toBe('ok');
  });

  it('TEST-DOC-M134-05 the rollback is refused while a version is INFECTED, and restores the earlier shape once none is', async () => {
    expect(
      await attempt(`update app.document_version set scan_status = 'INFECTED' where id = 'dvr_m134_inf'`),
    ).toBe('ok');
    await exec(`update app.document_version set scan_status = 'INFECTED' where id = 'dvr_m134_inf'`);
    await expect(exec(sql(path.join(TOOLS, 'rollback.sql')))).rejects.toThrow(
      /rollback refused: a document version is INFECTED/,
    );
    await exec('rollback').catch(() => undefined);
    // Still applied: the refusal changed nothing.
    expect(failures(await verify())).toEqual([]);

    // The infected file is resolved (a purged copy is not removed, so it is moved to the held state), and the rollback runs.
    await exec(`update app.document_version set scan_status = 'QUARANTINED' where id = 'dvr_m134_inf'`);
    await exec(sql(path.join(TOOLS, 'rollback.sql')));
    expect(
      (
        await exec(
          `select count(*)::int as n from information_schema.columns where table_schema = 'app' and table_name = 'document_version' and column_name in ('extracted', 'extracted_at')`,
        )
      ).rows[0]!.n,
    ).toBe(0);
    expect(
      await attempt(`update app.document_version set scan_status = 'INFECTED' where id = 'dvr_m134_q'`),
    ).toMatch(/scan_status_check/);
    // The old guard is back: the key of a held file cannot move.
    await exec(`update app.document_version set scan_status = 'QUARANTINED' where id = 'dvr_m134_inf'`).catch(
      () => undefined,
    );
    expect(
      await attempt(
        `update app.document_version set scan_status = 'CLEAN', object_key = '${tenant}/after-rollback' where id = 'dvr_m134_inf'`,
      ),
    ).toMatch(/immutable/);
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(5);
  });
});
