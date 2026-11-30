// TEST-MSG-M135: rehearsal for migration 0135 (DLT ids and email subject on templates, drip campaigns, the stage-message switch, task P4-08).
// The database is built from the migrations before 0135; then the verify script FAILs, 0135 is applied (a second run changes nothing), the verify
// script passes, the new rules are exercised (as the superuser and as dsa_api under row-level security), and the rollback script restores the
// earlier shape while no approved email template holds a subject and refuses once one does. Synthetic data only.
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IsolationEnv } from '../../../tests/isolation/harness';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const TOOLS = path.join(ROOT, 'tools/sql/0135');
const M135 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000135_'))!;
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

const template = (
  id: string,
  over: {
    status?: string;
    channel?: string;
    subject?: string | null;
    dltEntity?: string | null;
    dltTemplate?: string | null;
  } = {},
) => {
  const cols = [
    'id',
    'tenant_id',
    'code',
    'channel',
    'language',
    'category',
    'body',
    'variables',
    'version',
    'status',
    'created_by',
    'updated_by',
  ];
  const vals = [
    `'${id}'`,
    `'${tenant}'`,
    `'m135-${id}'`,
    `'${over.channel ?? 'SMS'}'`,
    `'en'`,
    `'TRANSACTIONAL'`,
    `'Hi {{name}}'`,
    `'[{"name":"name","required":true}]'::jsonb`,
    '1',
    `'${over.status ?? 'APPROVED'}'`,
    `'${user}'`,
    `'${user}'`,
  ];
  if (over.subject !== undefined) {
    cols.push('subject');
    vals.push(over.subject === null ? 'null' : `'${over.subject}'`);
  }
  if (over.dltEntity !== undefined) {
    cols.push('dlt_entity_id');
    vals.push(over.dltEntity === null ? 'null' : `'${over.dltEntity}'`);
  }
  if (over.dltTemplate !== undefined) {
    cols.push('dlt_template_id');
    vals.push(over.dltTemplate === null ? 'null' : `'${over.dltTemplate}'`);
  }
  return `insert into app.message_template (${cols.join(', ')}) values (${vals.join(', ')})`;
};

const campaign = (id: string, over: { code?: string; status?: string; entry?: string } = {}) =>
  `insert into app.drip_campaign (id, tenant_id, code, name, status, entry_event_type, created_by, updated_by)
   values ('${id}', '${tenant}', '${over.code ?? `camp-${id}`}', 'Synthetic', '${over.status ?? 'DRAFT'}', '${over.entry ?? 'lead.created'}', '${user}', '${user}')`;
const step = (
  id: string,
  campaignId: string,
  position: number,
  over: { delay?: number; channel?: string } = {},
) =>
  `insert into app.drip_step (id, tenant_id, campaign_id, position, delay_minutes, channel, template_code)
   values ('${id}', '${tenant}', '${campaignId}', ${position}, ${over.delay ?? 60}, '${over.channel ?? 'WHATSAPP'}', 'follow-up-one')`;
const enrolment = (
  id: string,
  campaignId: string,
  over: {
    subject?: string;
    event?: string;
    status?: string;
    reason?: string | null;
    next?: boolean;
    finished?: boolean;
  } = {},
) => {
  const status = over.status ?? 'ACTIVE';
  const reason = over.reason === undefined ? (status === 'STOPPED' ? 'REPLIED' : null) : over.reason;
  const next = over.next ?? status === 'ACTIVE';
  const finished = over.finished ?? status !== 'ACTIVE';
  return `insert into app.drip_enrolment (id, tenant_id, campaign_id, subject_type, subject_id, entry_event_id, status, stop_reason, next_step_position, next_run_at, enrolled_state, finished_at)
          values ('${id}', '${tenant}', '${campaignId}', 'LEAD', '${over.subject ?? 'lead_m135'}', '${over.event ?? `evt_${id}`}', '${status}', ${reason === null ? 'null' : `'${reason}'`},
                  ${next ? '1' : 'null'}, ${next ? 'now()' : 'null'}, 'NEW', ${finished ? 'now()' : 'null'})`;
};

const guardDef = async () =>
  (
    await exec(
      `select pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'message_template_guard'`,
    )
  ).rows[0]!.def as string;

beforeAll(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'dsa-pre0135-'));
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '20261001000135')) {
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

describe('TEST-MSG-M135 migration 0135 rehearsal', () => {
  it('TEST-MSG-M135-01 before the apply: the new columns and tables are absent, a subject is refused, and the verify script FAILs', async () => {
    expect(await attempt(template('tmpl_m135_pre', { subject: 'Hello' }))).toMatch(/column "subject"/);
    expect((await exec(`select to_regclass('app.drip_campaign') as t`)).rows[0]!.t).toBeNull();
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(10);
  });

  it('TEST-MSG-M135-02 applying 0135 leaves every verify row PASS, and a second run changes nothing', async () => {
    await exec(sql(path.join(MIGRATIONS, M135)));
    const rows = await verify();
    expect(failures(rows), JSON.stringify(failures(rows))).toEqual([]);

    const before = await guardDef();
    await exec(sql(path.join(MIGRATIONS, M135)));
    expect(await guardDef()).toBe(before);
    expect(failures(await verify())).toEqual([]);
    expect(
      (await exec(`select count(*)::int as n from app.feature_flag where key = 'messaging.stage_events'`))
        .rows[0]!.n,
    ).toBe(1);
  });

  it('TEST-MSG-M135-03 the DLT ids and the subject are checked: shape, length, one line', async () => {
    expect(
      await attempt(
        template('tmpl_m135_ok', {
          subject: 'Your loan update',
          dltEntity: '1101234567890123456',
          dltTemplate: '1107161234567890123',
        }),
      ),
    ).toBe('ok');
    expect(await attempt(template('tmpl_m135_e1', { dltEntity: 'short' }))).toMatch(
      /message_template_dlt_entity_id_check/,
    );
    expect(await attempt(template('tmpl_m135_t1', { dltTemplate: '11 07 16' }))).toMatch(
      /message_template_dlt_template_id_check/,
    );
    expect(await attempt(template('tmpl_m135_s1', { subject: 'two\nlines' }))).toMatch(
      /message_template_subject_check/,
    );
    expect(await attempt(template('tmpl_m135_s2', { subject: 'a'.repeat(201) }))).toMatch(
      /message_template_subject_check/,
    );
    expect(await attempt(template('tmpl_m135_s3', { subject: '' }))).toMatch(
      /message_template_subject_check/,
    );
    // Existing templates are untouched: all three are null.
    await exec(template('tmpl_m135_plain'));
    expect(
      (
        await exec(
          `select dlt_entity_id, dlt_template_id, subject from app.message_template where id = 'tmpl_m135_plain'`,
        )
      ).rows[0],
    ).toEqual({
      dlt_entity_id: null,
      dlt_template_id: null,
      subject: null,
    });
  });

  it('TEST-MSG-M135-04 an approved template keeps its text, code, variables and subject, but a DLT registration can still be entered', async () => {
    await exec(template('tmpl_m135_appr', { channel: 'EMAIL', subject: 'Your loan is sanctioned' }));
    expect(
      await attempt(`update app.message_template set subject = 'Changed' where id = 'tmpl_m135_appr'`),
    ).toMatch(/immutable/);
    expect(
      await attempt(`update app.message_template set subject = null where id = 'tmpl_m135_appr'`),
    ).toMatch(/immutable/);
    expect(
      await attempt(`update app.message_template set body = 'changed' where id = 'tmpl_m135_appr'`),
    ).toMatch(/immutable/);
    expect(
      await attempt(`update app.message_template set code = 'other-code' where id = 'tmpl_m135_appr'`),
    ).toMatch(/immutable/);
    expect(
      await attempt(
        `update app.message_template set dlt_template_id = '1107161234567890999', dlt_entity_id = '1101234567890123456' where id = 'tmpl_m135_appr'`,
      ),
    ).toBe('ok');
    // A draft may still be edited, subject included.
    await exec(template('tmpl_m135_draft', { status: 'DRAFT', channel: 'EMAIL', subject: 'Draft subject' }));
    expect(
      await attempt(`update app.message_template set subject = 'Edited draft' where id = 'tmpl_m135_draft'`),
    ).toBe('ok');
  });

  it('TEST-MSG-M135-05 a campaign and its steps: shapes, one position once, at most seven positions, and a step set can be replaced', async () => {
    await exec(campaign('drp_m135_1'));
    expect(await attempt(campaign('drp_m135_bad1', { code: 'ab' }))).toMatch(
      /drip_campaign_code_check|check constraint/,
    );
    expect(await attempt(campaign('drp_m135_bad2', { status: 'RUNNING' }))).toMatch(
      /drip_campaign_status_check/,
    );
    expect(await attempt(campaign('drp_m135_bad3', { entry: 'lead.updated' }))).toMatch(
      /drip_campaign_entry_event_type_check/,
    );
    expect(await attempt(campaign('bad_m135_4'))).toMatch(/drip_campaign_id_check/);
    expect(await attempt(`${campaign('drp_m135_dup', { code: 'camp-drp_m135_1' })}`)).toMatch(
      /drip_campaign_tenant_id_code_key|duplicate key/,
    );

    await exec(step('dst_m135_1', 'drp_m135_1', 1));
    expect(await attempt(step('dst_m135_dup', 'drp_m135_1', 1))).toMatch(/duplicate key/);
    expect(await attempt(step('dst_m135_p0', 'drp_m135_1', 0))).toMatch(/drip_step_position_check/);
    expect(await attempt(step('dst_m135_p8', 'drp_m135_1', 8))).toMatch(/drip_step_position_check/);
    expect(await attempt(step('dst_m135_d', 'drp_m135_1', 2, { delay: 10081 }))).toMatch(
      /drip_step_delay_minutes_check/,
    );
    expect(await attempt(step('dst_m135_c', 'drp_m135_1', 2, { channel: 'FAX' }))).toMatch(
      /drip_step_channel_check/,
    );
    expect(await attempt(step('dst_m135_orphan', 'drp_nope', 1))).toMatch(/foreign key/);
    // A draft's steps are replaced as a set: delete and insert again.
    expect(
      await attempt(
        `delete from app.drip_step where campaign_id = 'drp_m135_1'; ${step('dst_m135_new', 'drp_m135_1', 1, { delay: 5 })}`,
      ),
    ).toBe('ok');
  });

  it('TEST-MSG-M135-06 an enrolment says whether it is running; one per subject at a time and one per entry event; campaigns and enrolments are never deleted', async () => {
    await exec(campaign('drp_m135_2'));
    await exec(enrolment('dre_m135_1', 'drp_m135_2'));
    // Same subject while the first is running; and the same entry event again.
    expect(await attempt(enrolment('dre_m135_2', 'drp_m135_2', { event: 'evt_other' }))).toMatch(
      /drip_enrolment_one_active/,
    );
    expect(
      await attempt(
        enrolment('dre_m135_3', 'drp_m135_2', { subject: 'lead_other', event: 'evt_dre_m135_1' }),
      ),
    ).toMatch(/duplicate key/);
    // A different subject, and the same subject once the first has stopped, are fine.
    expect(await attempt(enrolment('dre_m135_4', 'drp_m135_2', { subject: 'lead_other' }))).toBe('ok');
    // STOPPED needs a reason; a reason needs STOPPED; ACTIVE needs the next step; ACTIVE has no finish time.
    expect(
      await attempt(
        enrolment('dre_m135_5', 'drp_m135_2', { subject: 'lead_x', status: 'STOPPED', reason: null }),
      ),
    ).toMatch(/drip_enrolment_stopped_has_reason/);
    expect(
      await attempt(
        enrolment('dre_m135_6', 'drp_m135_2', { subject: 'lead_x', status: 'COMPLETED', reason: 'REPLIED' }),
      ),
    ).toMatch(/drip_enrolment_stopped_has_reason/);
    expect(await attempt(enrolment('dre_m135_7', 'drp_m135_2', { subject: 'lead_x', next: false }))).toMatch(
      /drip_enrolment_active_has_next/,
    );
    expect(
      await attempt(enrolment('dre_m135_8', 'drp_m135_2', { subject: 'lead_x', finished: true })),
    ).toMatch(/drip_enrolment_active_not_finished/);
    expect(
      await attempt(
        enrolment('dre_m135_9', 'drp_m135_2', { subject: 'lead_x', status: 'STOPPED', reason: 'MADE_UP' }),
      ),
    ).toMatch(/drip_enrolment_stop_reason_check/);
    expect(
      await attempt(
        enrolment('dre_m135_10', 'drp_m135_2', { subject: 'lead_x', status: 'STOPPED', reason: 'REPLIED' }),
      ),
    ).toBe('ok');
    // Stopping the first lets the same subject be enrolled again.
    await exec(
      `update app.drip_enrolment set status = 'STOPPED', stop_reason = 'STAGE_CHANGED', finished_at = now(), next_run_at = null, next_step_position = null where id = 'dre_m135_1'`,
    );
    expect(await attempt(enrolment('dre_m135_11', 'drp_m135_2', { event: 'evt_again' }))).toBe('ok');
    await expect(exec(`delete from app.drip_campaign where id = 'drp_m135_2'`)).rejects.toThrow();
    await expect(exec(`delete from app.drip_enrolment where id = 'dre_m135_1'`)).rejects.toThrow();
  });

  it('TEST-MSG-M135-07 as dsa_api: each tenant sees only its own campaigns, steps and enrolments, and only steps can be deleted', async () => {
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
      expect(
        (await asTenant(tenant, `select id from app.drip_campaign order by id`)).rows.map((r) => r.id),
      ).toEqual(['drp_m135_1', 'drp_m135_2']);
      for (const table of ['drip_campaign', 'drip_step', 'drip_enrolment']) {
        expect((await asTenant(env.B.tenantId, `select id from app.${table}`)).rows, table).toEqual([]);
      }
      await expect(asTenant(tenant, `delete from app.drip_campaign`)).rejects.toThrow(/permission denied/);
      await expect(asTenant(tenant, `delete from app.drip_enrolment`)).rejects.toThrow(/permission denied/);
      expect(
        (await asTenant(tenant, `delete from app.drip_step where campaign_id = 'drp_m135_1'`)).rowCount,
      ).toBeGreaterThan(0);
      await expect(asTenant(env.B.tenantId, campaign('drp_m135_foreign'))).rejects.toThrow(
        /row-level security/,
      );
    } finally {
      await api.end();
    }
  });

  it('TEST-MSG-M135-08 the rollback is refused while an approved email template holds a subject, and then changes nothing', async () => {
    const before = await guardDef();
    await expect(exec(sql(path.join(TOOLS, 'rollback.sql')))).rejects.toThrow(/rollback refused/);
    await exec('rollback').catch(() => undefined);
    expect(await guardDef()).toBe(before);
    expect((await exec(`select to_regclass('app.drip_campaign') as t`)).rows[0]!.t).not.toBeNull();
    expect(failures(await verify())).toEqual([]);
  });

  it('TEST-MSG-M135-09 the rollback restores the earlier shape once no approved email subject exists, and 0135 applies again afterwards', async () => {
    // An approved template's subject cannot be changed, so the one row is removed the only way a test can: with the guard triggers off, as the superuser.
    await exec(`alter table app.message_template disable trigger user`);
    await exec(`update app.message_template set subject = null where id = 'tmpl_m135_appr'`);
    await exec(`alter table app.message_template enable trigger user`);

    await exec(sql(path.join(TOOLS, 'rollback.sql')));
    for (const t of ['drip_campaign', 'drip_step', 'drip_enrolment']) {
      expect((await exec(`select to_regclass('app.${t}') as t`)).rows[0]!.t, t).toBeNull();
    }
    expect(await attempt(template('tmpl_m135_after', { subject: 'x' }))).toMatch(/column "subject"/);
    expect((await guardDef()).includes('subject')).toBe(false);
    expect(
      (await exec(`select count(*)::int as n from app.feature_flag where key = 'messaging.stage_events'`))
        .rows[0]!.n,
    ).toBe(0);
    expect(failures(await verify()).length).toBeGreaterThanOrEqual(10);

    // A second rollback has nothing to do; applying 0135 again brings everything back.
    await exec(sql(path.join(TOOLS, 'rollback.sql')));
    await exec(sql(path.join(MIGRATIONS, M135)));
    expect(failures(await verify())).toEqual([]);
  });
});
