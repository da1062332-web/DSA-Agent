// TEST-MSG-M132: rehearsal for migration 0132 (WhatsApp provider approval, read receipts, replies and opt-outs, task P3-03). The database is built
// from the migrations before 0132; then the verify script FAILs, 0132 is applied (a second run changes nothing), the verify script passes, the
// new rules are exercised, and the rollback script restores the earlier shape while no READ or inbound message exists and refuses once one does.
// Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const TOOLS = path.join(ROOT, 'tools/sql/0132');
const M132 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000132_'))!;
const sql = (name: string) => readFileSync(name, 'utf8');

const EARLIER_STATUSES = ['BLOCKED', 'QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'UNDELIVERED'];

type Row = { check_name: string; result: string };
let env: IsolationEnv;
let tmp = '';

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

const HASH = 'a'.repeat(64);
let tenant = '';
let user = '';
let template = '';
const message = (
  id: string,
  over: { direction?: string; status?: string; template?: string | null; body?: string | null } = {},
) => {
  const direction = over.direction ?? 'OUTBOUND';
  const tpl = over.template === undefined ? template : over.template;
  const body = over.body === undefined ? null : over.body;
  return `insert into app.message (id, tenant_id, direction, channel, subject_type, subject_id, template_version_id, recipient_hash, recipient_masked,
                                   provider, status, created_by, updated_by${body === null ? '' : ', body_redacted'})
          values ('${id}', '${tenant}', '${direction}', 'WHATSAPP', 'CUSTOMER', 'cust_m132', ${tpl === null ? 'null' : `'${tpl}'`}, '${HASH}', '+919****210',
                  'TWILIO', '${over.status ?? 'QUEUED'}', '${user}', '${user}'${body === null ? '' : `, '${body.replace(/'/g, "''")}'`})`;
};
const optOut = (id: string, hash = HASH) =>
  `insert into app.message_opt_out (id, tenant_id, channel, recipient_hash, source) values ('${id}', '${tenant}', 'WHATSAPP', '${hash}', 'REPLY_STOP')`;

const statusRule = async () =>
  (
    await exec(
      `select k.oid::text as oid, k.conname, pg_get_constraintdef(k.oid) as def from pg_constraint k
        where k.conrelid = 'app.message'::regclass and k.contype = 'c'
          and pg_get_constraintdef(k.oid) like '%status%' and pg_get_constraintdef(k.oid) like '%BLOCKED%'`,
    )
  ).rows as { oid: string; conname: string; def: string }[];

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0132-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000132')) {
    copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  }
  process.env.DSA_MIGRATIONS_DIR = tmp;
  const { startIsolationEnv } = await import('../../../tests/isolation/harness');
  env = await startIsolationEnv();
  tenant = env.A.tenantId;
  user = env.A.userIds[0];
  template = 'tmpl_m132_a';
  await exec(
    `insert into app.message_template (id, tenant_id, code, channel, language, category, body, variables, version, status, created_by, updated_by)
     values ('${template}', '${tenant}', 'm132-sanctioned', 'WHATSAPP', 'en', 'TRANSACTIONAL', 'Hi {{name}}', '[{"name":"name","required":true}]'::jsonb,
             1, 'APPROVED', '${user}', '${user}')`,
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
  delete process.env.DSA_MIGRATIONS_DIR;
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe('TEST-MSG-M132 migration 0132 rehearsal', () => {
  it('TEST-MSG-M132-01 before the apply: one status CHECK lists the six statuses, READ is refused, an inbound message without a template is refused, and the verify script FAILs', async () => {
    const rule = await statusRule();
    expect(rule).toHaveLength(1);
    expect(rule[0]?.conname).toBe('message_status_check');
    for (const status of EARLIER_STATUSES) expect(rule[0]?.def, status).toContain(`'${status}'`);
    expect(rule[0]?.def).not.toContain("'READ'");

    expect(await attempt(message('msg_m132_pre_read', { status: 'READ' }))).toMatch(/message_status_check/);
    expect(
      await attempt(
        message('msg_m132_pre_in', { direction: 'INBOUND', template: null, status: 'DELIVERED' }),
      ),
    ).toMatch(/null value|not-null/);
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(10);
  });

  it('TEST-MSG-M132-02 applying 0132 leaves every verify row PASS, keeps the status constraint name and its order with READ last, and a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M132)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);

    const first = await statusRule();
    expect(first).toHaveLength(1);
    expect(first[0]?.conname).toBe('message_status_check');
    expect([...(first[0]?.def ?? '').matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])).toEqual([
      ...EARLIER_STATUSES,
      'READ',
    ]);

    await exec(sql(path.join(MIGRATIONS, M132)));
    expect(await statusRule()).toEqual(first); // the same oid and definition: nothing was rebuilt
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-MSG-M132-03 after the apply: READ and every earlier status are accepted, anything else is refused, and existing templates are NOT_SUBMITTED', async () => {
    for (const status of [...EARLIER_STATUSES, 'READ']) {
      expect(await attempt(message(`msg_m132_${status}`, { status })), status).toBe('ok');
    }
    expect(await attempt(message('msg_m132_bad', { status: 'SEEN' }))).toMatch(/message_status_check/);
    expect(
      (
        await exec(
          `select provider_status, provider_status_reason, provider_status_at from app.message_template where id = '${template}'`,
        )
      ).rows[0],
    ).toEqual({
      provider_status: 'NOT_SUBMITTED',
      provider_status_reason: null,
      provider_status_at: null,
    });
  });

  it('TEST-MSG-M132-04 a reply has no template and holds its redacted text; an outbound message still needs a template and holds no reply text; the text is capped', async () => {
    expect(
      await attempt(
        message('msg_m132_in', { direction: 'INBOUND', template: null, status: 'DELIVERED', body: 'Thanks' }),
      ),
    ).toBe('ok');
    expect(await attempt(message('msg_m132_out_no_tpl', { template: null }))).toMatch(
      /message_outbound_has_template_check/,
    );
    expect(await attempt(message('msg_m132_out_body', { body: 'text on an outbound message' }))).toMatch(
      /message_body_redacted_check/,
    );
    expect(
      await attempt(
        message('msg_m132_long', {
          direction: 'INBOUND',
          template: null,
          status: 'DELIVERED',
          body: 'x'.repeat(1001),
        }),
      ),
    ).toMatch(/message_body_redacted_check/);
    expect(
      await attempt(
        message('msg_m132_max', {
          direction: 'INBOUND',
          template: null,
          status: 'DELIVERED',
          body: 'x'.repeat(1000),
        }),
      ),
    ).toBe('ok');
  });

  it('TEST-MSG-M132-05 the provider approval of an APPROVED template can change, its content cannot, and the state is checked', async () => {
    expect(
      await attempt(
        `update app.message_template set provider_status = 'APPROVED', provider_status_at = now() where id = '${template}'`,
      ),
    ).toBe('ok');
    expect(
      await attempt(`update app.message_template set provider_status = 'MAYBE' where id = '${template}'`),
    ).toMatch(/message_template_provider_status_check/);
    expect(
      await attempt(`update app.message_template set provider_status_reason = '' where id = '${template}'`),
    ).toMatch(/provider_status_reason_check/);
    expect(
      await attempt(`update app.message_template set body = 'changed' where id = '${template}'`),
    ).toMatch(/immutable/);
  });

  it('TEST-MSG-M132-06 an opt-out is one row per tenant, channel and recipient, append-only, isolated by tenant, and dsa_api can only read and add', async () => {
    expect(await attempt(`${optOut('mop_m132_1')}; ${optOut('mop_m132_2')}`)).toMatch(
      /message_opt_out_tenant_id_channel_recipient_hash_key|duplicate key/,
    );
    expect(await attempt(optOut('mop_m132_bad', 'short'))).toMatch(
      /message_opt_out_recipient_hash_check|check constraint/,
    );
    await exec(optOut('mop_m132_kept'));
    await expect(
      exec(`update app.message_opt_out set source = 'REPLY_STOP' where id = 'mop_m132_kept'`),
    ).rejects.toThrow();
    await expect(exec(`delete from app.message_opt_out where id = 'mop_m132_kept'`)).rejects.toThrow();

    // The API's own role, under row-level security: it sees its tenant's opt-out, not another's, and cannot rewrite or remove one.
    const api = new pg.Client({ connectionString: env.apiDatabaseUrl });
    await api.connect();
    try {
      const asTenant = async (t: string, text: string) => {
        await api.query('begin');
        try {
          await api.query(`select set_config('app.tenant_id', $1, true)`, [t]);
          return await api.query(text);
        } finally {
          await api.query('rollback');
        }
      };
      expect((await asTenant(tenant, `select id from app.message_opt_out`)).rows.map((r) => r.id)).toEqual([
        'mop_m132_kept',
      ]);
      expect((await asTenant(env.B.tenantId, `select id from app.message_opt_out`)).rows).toEqual([]);
      await expect(asTenant(tenant, `update app.message_opt_out set source = 'REPLY_STOP'`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(asTenant(tenant, `delete from app.message_opt_out`)).rejects.toThrow(/permission denied/);
      await expect(asTenant(env.B.tenantId, optOut('mop_m132_foreign'))).rejects.toThrow(
        /row-level security/,
      );
    } finally {
      await api.end();
    }
  });

  it('TEST-MSG-M132-07 the rollback restores the six-status list and the earlier shape while no READ or inbound message exists, and 0132 applies again afterwards', async () => {
    await exec(sql(path.join(TOOLS, 'rollback.sql')));
    const rule = await statusRule();
    expect(rule).toHaveLength(1);
    expect(rule[0]?.conname).toBe('message_status_check');
    expect([...rule[0]!.def.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])).toEqual(EARLIER_STATUSES);
    expect(await attempt(message('msg_m132_after_rb', { status: 'READ' }))).toMatch(/message_status_check/);
    expect((await exec(`select to_regclass('app.message_opt_out') as t`)).rows[0]!.t).toBeNull();
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(10);

    // A second rollback has nothing to do; applying 0132 again brings everything back.
    await exec(sql(path.join(TOOLS, 'rollback.sql')));
    await exec(sql(path.join(MIGRATIONS, M132)));
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-MSG-M132-08 the rollback is refused while a READ message or a reply exists, and then changes nothing', async () => {
    await exec(
      message('msg_m132_kept_in', {
        direction: 'INBOUND',
        template: null,
        status: 'DELIVERED',
        body: 'kept',
      }),
    );
    const before = await statusRule();
    await expect(exec(sql(path.join(TOOLS, 'rollback.sql')))).rejects.toThrow(/rollback refused/);
    await exec('rollback').catch(() => undefined);
    expect(await statusRule()).toEqual(before);
    expect(failures(await verify())).toEqual([]);
    // The record cannot be removed to get around the refusal: the table is append-only.
    await expect(exec(`delete from app.message where id = 'msg_m132_kept_in'`)).rejects.toThrow();

    await exec(message('msg_m132_kept_read', { status: 'READ' }));
    await expect(exec(sql(path.join(TOOLS, 'rollback.sql')))).rejects.toThrow(/rollback refused/);
    await exec('rollback').catch(() => undefined);
    expect(failures(await verify())).toEqual([]);
  });
});
