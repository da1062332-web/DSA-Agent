// TEST-CALL: calling lists (migration 0195) against a real database with the production wiring. The Owner uploads a CSV and shares it
// out; a telecaller sees only their own numbers, reveals one (audited) and records outcomes; only "interested" creates a lead, through
// the lead service, and "do not call" numbers are left out of later uploads. Synthetic data only.
import type { PermissionCode, PermissionGrant } from '@dsa/contracts';
import { istLocalToIso } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createApp } from '../src/app';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const SNEHA = 'usr_cl_sneha';
const AMIT = 'usr_cl_amit';
/** 12:00 in India on a Monday, inside calling hours. */
const NOON_IST = new Date('2026-12-07T06:30:00.000Z');

const key = (l: string) => `cl_${l}_${Math.random().toString(36).slice(2, 10)}`;
const csv = (rows: string[]) => Buffer.from(['Name,Mobile Number', ...rows].join('\r\n')).toString('base64');

const owner = () => request(env.appAs(env.A, ['calling_list.manage', 'lead.read'] as PermissionCode[]));

/** A telecaller as the seeded Telecaller role: own entries and own leads only. */
function telecaller(userId: string, codes: PermissionCode[] = TELECALLER_CODES) {
  const own = (code: PermissionCode): PermissionGrant => ({ code, scope: 'OWN', branchIds: [] });
  return request(
    createApp({
      deps: env.deps,
      corsAllowedOrigins: [],
      auth: fakeAuth(
        testPrincipal({
          id: userId,
          tenantId: env.A.tenantId,
          primaryBranchId: env.A.branchId,
          grants: codes.map(own),
        }),
      ),
    }),
  );
}
const TELECALLER_CODES: PermissionCode[] = [
  'calling_list.work',
  'lead.read',
  'lead.create',
  'lead.update',
  'activity.create',
  'consent.record',
  'task.read',
];

async function upload(name: string, rows: string[]) {
  const res = await owner()
    .post('/v1/calling-lists')
    .set('Idempotency-Key', key('up'))
    .send({ name, fileName: 'numbers.csv', contentBase64: csv(rows) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

const myEntries = async (userId: string, view = 'OPEN') => {
  const res = await telecaller(userId).get(`/v1/calling-list-entries?view=${view}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data as { id: string; fullName: string; lockVersion: number; status: string }[];
};
const entryNamed = async (userId: string, fullName: string) => {
  const entry = (await myEntries(userId)).find((e) => e.fullName === fullName);
  expect(entry, `${fullName} for ${userId}`).toBeDefined();
  return entry!;
};
const outcome = (userId: string, entry: { id: string; lockVersion: number }, body: object, k = key('out')) =>
  telecaller(userId)
    .post(`/v1/calling-list-entries/${entry.id}/outcomes`)
    .set('If-Match', `"${entry.lockVersion}"`)
    .set('Idempotency-Key', k)
    .send(body);
const leadDetails = (fullName: string) => ({
  fullName,
  branchId: env.A.branchId,
  productCategory: 'PL',
  consentGiven: true,
});
const count = async (sqlText: string, values: unknown[] = []) =>
  Number((await env.admin.query(sqlText, values)).rows[0].n);
const leads = () => count(`select count(*)::int as n from app.lead where tenant_id = $1`, [env.A.tenantId]);

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
  await q(
    `insert into app.role (id, tenant_id, code, name, created_by) values ('role_cl_tc', $1, 'ROLE-SALES-EXEC', 'Telecaller', 'iso')
     on conflict (tenant_id, code) do nothing`,
    [a.tenantId],
  );
  const role = await q(`select id from app.role where tenant_id = $1 and code = 'ROLE-SALES-EXEC'`, [
    a.tenantId,
  ]);
  await q(
    `insert into app.role_permission (tenant_id, role_id, permission_code) values ($1, $2, 'calling_list.work')
     on conflict do nothing`,
    [a.tenantId, role.rows[0].id],
  );
  for (const [id, name] of [
    [SNEHA, 'Sneha Telecaller'],
    [AMIT, 'Amit Telecaller'],
  ]) {
    await q(
      `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, status, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, 'ACTIVE', 'iso', 'iso')`,
      [id, a.tenantId, `sub-${id}`, `${id}@iso-a.example.com`, name, a.branchId],
    );
    await q(
      `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, created_by)
       values ($1, $2, $3, $4, 'OWN', 'iso')`,
      [`ura_cl_${id}`, a.tenantId, id, role.rows[0].id],
    );
  }
}, 240_000);
afterAll(async () => {
  await env?.stop();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(NOON_IST);
  return () => vi.useRealTimers();
});

describe('TEST-CALL calling lists', () => {
  let listId: string;

  it('TEST-CALL-001 an upload adds the good rows, says why others were left out, and makes no lead', async () => {
    const before = await leads();
    const list = await upload('December walk-ins', [
      'Asha Synthetic,9876500001',
      'Bharat Synthetic,+919876500002',
      'Chitra Synthetic,09876500003',
      'Deepak Synthetic,919876500004',
      'Asha Again,98765 00001',
      'No Number,12345',
      ',9876500005',
    ]);
    listId = list.id;
    expect(list).toMatchObject({
      totalRows: 7,
      addedCount: 4,
      skipped: { invalid: 2, duplicateInFile: 1, alreadyListed: 0, doNotCall: 0 },
      progress: { unassigned: 4, pending: 4 },
    });
    expect(list.skippedRows).toEqual([
      { rowNumber: 5, reason: 'DUPLICATE_IN_FILE' },
      { rowNumber: 6, reason: 'INVALID_MOBILE' },
      { rowNumber: 7, reason: 'INVALID_NAME' },
    ]);
    expect(await leads()).toBe(before);
    expect(
      await count(`select count(*)::int as n from app.outbox_event where subject_id = $1`, [listId]),
    ).toBe(1);
  });

  it('TEST-CALL-002 the entries are shared out equally and every list shows numbers masked', async () => {
    const people = await owner().get('/v1/calling-list-assignees');
    expect(people.body.data.map((p: { userId: string }) => p.userId)).toEqual([AMIT, SNEHA]);

    const res = await owner()
      .post(`/v1/calling-lists/${listId}/assignments`)
      .set('Idempotency-Key', key('asg'))
      .send({ userIds: [SNEHA, AMIT] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({
      assigned: 4,
      perUser: [
        { userId: SNEHA, count: 2 },
        { userId: AMIT, count: 2 },
      ],
    });
    expect((await myEntries(SNEHA)).map((e) => e.fullName)).toEqual(['Asha Synthetic', 'Chitra Synthetic']);
    expect((await myEntries(AMIT)).map((e) => e.fullName)).toEqual(['Bharat Synthetic', 'Deepak Synthetic']);

    const entries = await owner().get(`/v1/calling-lists/${listId}/entries`);
    expect(entries.body.data[0]).toMatchObject({ assignedUserName: 'Sneha Telecaller' });
    expect(JSON.stringify([entries.body, await myEntries(SNEHA)])).not.toContain('9876500001');
  });

  it('TEST-CALL-003 a person can be given chosen entries, and only someone who works calling lists can be chosen', async () => {
    const chitra = await entryNamed(SNEHA, 'Chitra Synthetic');
    const stranger = await owner()
      .post(`/v1/calling-lists/${listId}/assignments`)
      .set('Idempotency-Key', key('asg'))
      .send({ userIds: [env.A.userIds[0]], entryIds: [chitra.id] });
    expect(stranger.body.error.code).toBe('INVALID_ASSIGNEE');

    const moved = await owner()
      .post(`/v1/calling-lists/${listId}/assignments`)
      .set('Idempotency-Key', key('asg'))
      .send({ userIds: [AMIT], entryIds: [chitra.id] });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await myEntries(SNEHA)).map((e) => e.fullName)).toEqual(['Asha Synthetic']);
    expect((await myEntries(AMIT)).map((e) => e.fullName)).toContain('Chitra Synthetic');
  });

  it('TEST-CALL-004 only the holder sees the number, it is audited, and not outside calling hours', async () => {
    const asha = await entryNamed(SNEHA, 'Asha Synthetic');
    const res = await telecaller(SNEHA).post(`/v1/calling-list-entries/${asha.id}/phone-reveal`).send({});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.mobile).toBe('+919876500001');
    expect(res.headers['cache-control']).toBe('no-store');
    const audit = await env.admin.query(
      `select actor_id, after from app.audit_event where entity_id = $1 and action = 'calling_list.number_revealed'`,
      [asha.id],
    );
    expect(audit.rows).toEqual([{ actor_id: SNEHA, after: { purpose: 'CALL' } }]);

    const other = await telecaller(AMIT).post(`/v1/calling-list-entries/${asha.id}/phone-reveal`).send({});
    expect(other.status).toBe(404);

    vi.setSystemTime(new Date('2026-12-07T14:30:00.000Z')); // 20:00 in India
    const late = await telecaller(SNEHA).post(`/v1/calling-list-entries/${asha.id}/phone-reveal`).send({});
    expect(late.body.error.details[0].issue).toBe('OUTSIDE_CONTACT_HOURS');
  });

  it('TEST-CALL-005 interested creates one lead, already called and owned by the telecaller, however often it is sent', async () => {
    const asha = await entryNamed(SNEHA, 'Asha Synthetic');
    const before = await leads();
    const k = key('int');
    const body = {
      outcome: 'INTERESTED',
      note: 'Wants a personal loan',
      lead: leadDetails('Asha Synthetic'),
    };
    const res = await outcome(SNEHA, asha, body, k);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: 'INTERESTED', leadDuplicateFlag: 'NONE', attempts: 1 });
    const again = await outcome(SNEHA, asha, body, k);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.leadId).toBe(res.body.leadId);
    expect(await leads()).toBe(before + 1);

    const lead = await env.admin.query(
      `select owner_user_id, state, source, sub_source, contact_attempts, enquiry_outcome, mobile_e164
         from app.lead where id = $1`,
      [res.body.leadId],
    );
    expect(lead.rows[0]).toEqual({
      owner_user_id: SNEHA,
      state: 'IN_PROGRESS',
      source: 'PHONE',
      sub_source: 'CALLING_LIST',
      contact_attempts: 1,
      enquiry_outcome: 'INTERESTED',
      mobile_e164: '+919876500001',
    });
    expect(
      await count(
        `select count(*)::int as n from app.consent_record where subject_id = $1 and purpose = 'CONTACT'`,
        [res.body.leadId],
      ),
    ).toBe(1);

    const closed = await outcome(
      SNEHA,
      { id: asha.id, lockVersion: res.body.lockVersion },
      {
        outcome: 'NOT_INTERESTED',
      },
    );
    expect(closed.body.error.code).toBe('INVALID_STATE');
    expect((await myEntries(SNEHA, 'DONE')).map((e) => e.fullName)).toEqual(['Asha Synthetic']);
  });

  it('TEST-CALL-006 the other outcomes never create a lead, and a call back keeps the entry open', async () => {
    const before = await leads();
    const bharat = await entryNamed(AMIT, 'Bharat Synthetic');
    const chitra = await entryNamed(AMIT, 'Chitra Synthetic');
    const deepak = await entryNamed(AMIT, 'Deepak Synthetic');

    const past = await outcome(AMIT, bharat, {
      outcome: 'CALLBACK',
      callbackAt: istLocalToIso('2026-12-07', '10:00'),
    });
    expect(past.body.error.details[0]).toMatchObject({ field: 'callbackAt', issue: 'IN_PAST' });

    const later = await outcome(AMIT, bharat, {
      outcome: 'CALLBACK',
      callbackAt: istLocalToIso('2026-12-08', '11:00'),
    });
    expect(later.body).toMatchObject({ status: 'CALLBACK', callbackAt: '2026-12-08T05:30:00.000Z' });
    expect((await outcome(AMIT, chitra, { outcome: 'WRONG_NUMBER' })).status).toBe(200);
    expect((await outcome(AMIT, deepak, { outcome: 'DO_NOT_CALL', note: 'Asked not to call' })).status).toBe(
      200,
    );

    // A stale version is refused.
    const stale = await outcome(AMIT, bharat, { outcome: 'NOT_INTERESTED' });
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    expect(await leads()).toBe(before);
    expect((await myEntries(AMIT)).map((e) => e.status)).toEqual(['CALLBACK']);
  });

  it('TEST-CALL-007 a later upload leaves out do-not-call numbers and numbers still on a list', async () => {
    const list = await upload('Second file', [
      'Deepak Once More,9876500004', // do not call
      'Bharat Once More,9876500002', // still open (call back)
      'Chitra Once More,9876500003', // closed as wrong number: may be listed again
      'Esha Synthetic,9876500006',
    ]);
    expect(list).toMatchObject({
      addedCount: 2,
      skipped: { alreadyListed: 1, doNotCall: 1, invalid: 0, duplicateInFile: 0 },
    });
  });

  it('TEST-CALL-008 the permissions are needed, and a lead needs lead.create as well', async () => {
    const noManage = await telecaller(SNEHA).get('/v1/calling-lists');
    expect(noManage.status).toBe(403);
    const noWork = await owner().get('/v1/calling-list-entries');
    expect(noWork.status).toBe(403);

    const list = await upload('Third file', ['Farid Synthetic,9876500007']);
    await owner()
      .post(`/v1/calling-lists/${list.id}/assignments`)
      .set('Idempotency-Key', key('asg'))
      .send({ userIds: [SNEHA] });
    const farid = await entryNamed(SNEHA, 'Farid Synthetic');
    const before = await leads();
    const res = await telecaller(SNEHA, ['calling_list.work'])
      .post(`/v1/calling-list-entries/${farid.id}/outcomes`)
      .set('If-Match', `"${farid.lockVersion}"`)
      .set('Idempotency-Key', key('out'))
      .send({ outcome: 'INTERESTED', lead: leadDetails('Farid Synthetic') });
    expect(res.status).toBe(403);
    expect(await leads()).toBe(before);
    expect((await entryNamed(SNEHA, 'Farid Synthetic')).status).toBe('PENDING');
  });
});
