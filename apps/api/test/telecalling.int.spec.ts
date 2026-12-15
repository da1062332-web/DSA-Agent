// TEST-LEAD-P301: the telecaller flow (task P3-01, migration 0116) against a real database with the production wiring. A Pune lead in
// Marathi reaches the Marathi telecaller queue's member; a lead in a language no queue serves falls back to the branch routing; a
// telecaller with OWN scope cannot read another telecaller's lead; a callback is due at the chosen India time; an INTERESTED lead is
// handed to the branch RM with exactly one follow-up task, however often Handover is pressed. Synthetic data only.
import type { PermissionCode, PermissionGrant } from '@dsa/contracts';
import { handoverFollowUpDueAt, istLocalToIso } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createApp } from '../src/app';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const SNEHA = 'usr_tc_sneha';
const AMIT = 'usr_tc_amit';
const RIYA = 'usr_rm_riya';
const RAJ = 'usr_rm_raj';
const MARATHI_QUEUE = 'wq_tc_mr_pune';

const MANAGER: PermissionCode[] = ['lead.create', 'lead.read', 'lead.update', 'lead.assign', 'task.read'];
const key = (l: string) => `p301_${l}_${Math.random().toString(36).slice(2, 10)}`;
const consent = { purpose: 'CONTACT', noticeVersion: 'v1', channel: 'PHONE' };
let mobileSeq = 0;
const newLead = (extra: Record<string, unknown>) => ({
  fullName: 'Synthetic Caller Lead',
  mobile: `+9198765004${String(++mobileSeq).padStart(2, '0')}`,
  productCategory: 'PL',
  branchId: env.A.branchId,
  source: 'WEBSITE',
  consent,
  ...extra,
});

/** A telecaller as the Notion role page describes them: lead read and update on their OWN leads, plus their queues. */
function telecallerApp(userId: string, queueIds: string[] = []) {
  const own = (code: PermissionCode): PermissionGrant => ({ code, scope: 'OWN', branchIds: [] });
  return createApp({
    deps: env.deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: userId,
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        queueIds,
        grants: [own('lead.read'), own('lead.update'), own('activity.create'), own('task.read')],
      }),
    ),
  });
}

async function createLead(extra: Record<string, unknown>) {
  const res = await request(env.appAs(env.A, MANAGER))
    .post('/v1/leads')
    .set('Idempotency-Key', key('lead'))
    .send(newLead(extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as {
    id: string;
    ownerUserId: string | null;
    ownerQueueId: string | null;
    lockVersion: number;
  };
}

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[] = []) => env.admin.query(text, values);
  for (const [id, name] of [
    [SNEHA, 'Sneha Telecaller'],
    [AMIT, 'Amit Telecaller'],
    [RIYA, 'Riya Manager'],
    [RAJ, 'Raj Manager'],
  ]) {
    await q(
      `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, 'iso', 'iso')`,
      [id, a.tenantId, `sub-${id}`, `${id}@iso-a.example.com`, name, a.branchId],
    );
  }
  await q(
    `insert into app.role (id, tenant_id, code, name, created_by) values ('role_p301_rm', $1, 'ROLE-RM', 'Relationship manager', 'iso')
     on conflict (tenant_id, code) do nothing`,
    [a.tenantId],
  );
  const role = await q(`select id from app.role where tenant_id = $1 and code = 'ROLE-RM'`, [a.tenantId]);
  for (const rm of [RIYA, RAJ]) {
    await q(
      `insert into app.user_role_assignment (id, tenant_id, user_id, role_id, scope_type, created_by)
       values ($1, $2, $3, $4, 'OWN', 'iso')`,
      [`ura_p301_${rm}`, a.tenantId, rm, role.rows[0].id],
    );
  }
  await q(
    `insert into app.work_queue (id, tenant_id, code, name, kind, branch_id, record_types, languages, pincode_prefixes,
                                 created_by, updated_by)
     values ($1, $2, 'TC-MR-PUNE', 'Marathi telecallers, Pune', 'FUNCTIONAL', null, '{LEAD,TASK}', '{MR}', '{411}', 'iso', 'iso')`,
    [MARATHI_QUEUE, a.tenantId],
  );
  await q(
    `insert into app.work_queue_member (id, tenant_id, queue_id, user_id, created_by) values ('wqm_p301_sneha', $1, $2, $3, 'iso')`,
    [a.tenantId, MARATHI_QUEUE, SNEHA],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-LEAD-P301 telecaller flow', () => {
  it('TEST-LEAD-P301-01 a Pune lead in Marathi is routed to the Marathi telecaller queue and its member', async () => {
    const lead = await createLead({ preferredLanguage: 'MR', pincode: '411045' });
    expect(lead).toMatchObject({ ownerUserId: SNEHA, ownerQueueId: null, preferredLanguage: 'MR' });
    const row = await env.admin.query(`select preferred_language from app.lead where id = $1`, [lead.id]);
    expect(row.rows[0].preferred_language).toBe('MR');
  });

  it('TEST-LEAD-P301-02 routing falls back to the default queue when no telecaller queue serves the language or the pincode', async () => {
    const tamil = await createLead({ preferredLanguage: 'TA', pincode: '411045' });
    const bangalore = await createLead({ preferredLanguage: 'MR', pincode: '560001' });
    const none = await createLead({ pincode: '411045' });
    for (const lead of [tamil, bangalore, none]) {
      expect(lead.ownerUserId).not.toBe(SNEHA);
      expect(lead.ownerQueueId).not.toBe(MARATHI_QUEUE);
    }
    // The branch's default (intake) queue holds them, as before P3-01.
    expect(tamil.ownerQueueId).toBe(env.A.queueId);
  });

  it('TEST-LEAD-P301-03 a telecaller cannot read another telecaller’s lead (404), only their own', async () => {
    const mine = await createLead({ preferredLanguage: 'MR', pincode: '411001' });
    const other = await createLead({ preferredLanguage: 'HI' });
    const assigned = await request(env.appAs(env.A, MANAGER))
      .post(`/v1/leads/${other.id}/assignments`)
      .set('If-Match', `"${other.lockVersion}"`)
      .set('Idempotency-Key', key('asg'))
      .send({ toUserId: AMIT, reasonCode: 'MANUAL' });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);

    const sneha = telecallerApp(SNEHA, [MARATHI_QUEUE]);
    expect((await request(sneha).get(`/v1/leads/${mine.id}`)).status).toBe(200);
    const blocked = await request(sneha).get(`/v1/leads/${other.id}`);
    expect(blocked.status).toBe(404);
    const list = await request(sneha).get('/v1/leads?limit=200');
    expect(list.status).toBe(200);
    const ids = (list.body.data as { id: string }[]).map((l) => l.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(other.id);
    const log = await request(sneha)
      .post(`/v1/leads/${other.id}/call-outcomes`)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', key('call'))
      .send({ outcomeCode: 'CONNECTED' });
    expect(log.status).toBe(404);
  });

  it('TEST-LEAD-P301-04 CALLBACK_REQUESTED creates one reminder task due at the chosen India time', async () => {
    const lead = await createLead({ preferredLanguage: 'MR', pincode: '411045' });
    const sneha = telecallerApp(SNEHA, [MARATHI_QUEUE]);
    const tomorrowIst = new Date(Date.now() + 330 * 60_000 + 86_400_000).toISOString().slice(0, 10);
    const callbackAt = istLocalToIso(tomorrowIst, '10:30');
    const body = { outcomeCode: 'CALLBACK_REQUESTED', callbackAt, note: 'Asked to call after office hours' };
    const k = key('cb');
    const res = await request(sneha)
      .post(`/v1/leads/${lead.id}/call-outcomes`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .set('Idempotency-Key', k)
      .send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ state: 'IN_PROGRESS', contactAttempts: 1 });
    expect(res.body.callOutcome.callbackDueAt).toBe(new Date(callbackAt).toISOString());
    expect(res.headers.etag).toBe(`"${res.body.lockVersion}"`);

    const replay = await request(sneha)
      .post(`/v1/leads/${lead.id}/call-outcomes`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .set('Idempotency-Key', k)
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');

    const tasks = await env.admin.query(
      `select owner_user_id, type, to_char(due_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') as ist
         from app.task where linked_id = $1 and type = 'CALL' and title like 'Callback:%'`,
      [lead.id],
    );
    expect(tasks.rows).toEqual([{ owner_user_id: SNEHA, type: 'CALL', ist: `${tomorrowIst} 10:30` }]);
    const act = await env.admin.query(
      `select kind, outcome_code, actor_id from app.activity where subject_id = $1`,
      [lead.id],
    );
    expect(act.rows).toEqual([{ kind: 'CALL', outcome_code: 'CALLBACK_REQUESTED', actor_id: SNEHA }]);
    const hist = await env.admin.query(
      `select transition_code, to_state from app.lead_status_history where lead_id = $1 and transition_code <> 'CREATE'`,
      [lead.id],
    );
    expect(hist.rows).toEqual([{ transition_code: 'T-LEAD-02', to_state: 'IN_PROGRESS' }]);

    const past = await request(sneha)
      .post(`/v1/leads/${lead.id}/call-outcomes`)
      .set('If-Match', `"${res.body.lockVersion}"`)
      .set('Idempotency-Key', key('cb-past'))
      .send({ outcomeCode: 'CALLBACK_REQUESTED', callbackAt: '2020-01-01T10:00:00+05:30' });
    expect(past.status).toBe(422);
    expect(past.body.error.details[0]).toMatchObject({ field: 'callbackAt', issue: 'IN_PAST' });
    expect(past.body.error.message).toMatch(/already passed/);
  });

  it('TEST-LEAD-P301-04b a callback that had come due is cleared by the next call, a later one is kept', async () => {
    const lead = await createLead({ preferredLanguage: 'MR', pincode: '411045' });
    const sneha = telecallerApp(SNEHA, [MARATHI_QUEUE]);
    const log = (version: number, body: Record<string, unknown>) =>
      request(sneha)
        .post(`/v1/leads/${lead.id}/call-outcomes`)
        .set('If-Match', `"${version}"`)
        .set('Idempotency-Key', key('due'))
        .send(body);
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const asked = await log(lead.lockVersion, { outcomeCode: 'CALLBACK_REQUESTED', callbackAt: later });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const early = await log(asked.body.lockVersion, { outcomeCode: 'NO_ANSWER' });
    expect(early.body.nextFollowUpAt).toBe(later);

    await env.admin.query(`update app.lead set next_follow_up_at = now() - interval '1 hour' where id = $1`, [
      lead.id,
    ]);
    const reread = await request(sneha).get(`/v1/leads/${lead.id}`);
    const due = await log(reread.body.lockVersion, { outcomeCode: 'NO_ANSWER' });
    expect(due.status, JSON.stringify(due.body)).toBe(200);
    expect(due.body.nextFollowUpAt).toBeNull();
  });

  it('TEST-LEAD-P301-05 INTERESTED, then Handover: the branch RM whose turn it is gets the lead and exactly one task due tomorrow', async () => {
    // Raj has just been given a lead and Riya never has, so it is Riya's turn.
    const rajs = await createLead({ preferredLanguage: 'HI' });
    await request(env.appAs(env.A, MANAGER))
      .post(`/v1/leads/${rajs.id}/assignments`)
      .set('If-Match', `"${rajs.lockVersion}"`)
      .set('Idempotency-Key', key('asg-raj'))
      .send({ toUserId: RAJ, reasonCode: 'MANUAL' });

    const lead = await createLead({ preferredLanguage: 'MR', pincode: '411045' });
    const sneha = telecallerApp(SNEHA, [MARATHI_QUEUE]);
    const called = await request(sneha)
      .post(`/v1/leads/${lead.id}/call-outcomes`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .set('Idempotency-Key', key('int'))
      .send({ outcomeCode: 'INTERESTED' });
    expect(called.status, JSON.stringify(called.body)).toBe(200);

    const k = key('ho');
    const press = () =>
      request(sneha)
        .post(`/v1/leads/${lead.id}/handover`)
        .set('If-Match', `"${called.body.lockVersion}"`)
        .set('Idempotency-Key', k)
        .send({});
    const first = await press();
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ ownerUserId: RIYA, ownerQueueId: null, handover: { toUserId: RIYA } });
    expect(first.body.handover.taskDueAt).toBe(handoverFollowUpDueAt(new Date()).toISOString());
    const second = await press();
    expect(second.status).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    // A fresh key with the old version is a stale press: 404, since the lead is no longer Sneha's to see.
    const stale = await request(sneha)
      .post(`/v1/leads/${lead.id}/handover`)
      .set('If-Match', `"${called.body.lockVersion}"`)
      .set('Idempotency-Key', key('ho2'))
      .send({});
    expect(stale.status).toBe(404);
    // A manager pressing it again finds the lead already with an RM.
    const again = await request(env.appAs(env.A, MANAGER))
      .post(`/v1/leads/${lead.id}/handover`)
      .set('If-Match', `"${first.body.lockVersion}"`)
      .set('Idempotency-Key', key('ho3'))
      .send({});
    expect(again.status).toBe(409);

    const tasks = await env.admin.query(
      `select owner_user_id, to_char(due_at at time zone 'Asia/Kolkata', 'HH24:MI') as ist
         from app.task where linked_id = $1 and type = 'FOLLOW_UP'`,
      [lead.id],
    );
    expect(tasks.rows).toEqual([{ owner_user_id: RIYA, ist: '10:00' }]);
    // Sneha can no longer open the lead, so her open tasks on it (the first-contact task from routing) were cancelled, not left behind.
    const left = await env.admin.query(
      `select owner_user_id, status, completion_note from app.task where linked_id = $1 and type = 'CALL'`,
      [lead.id],
    );
    expect(left.rows.length).toBeGreaterThan(0);
    for (const row of left.rows) {
      expect(row).toMatchObject({ owner_user_id: SNEHA, status: 'CANCELLED' });
      expect(row.completion_note).toMatch(/handed over/);
    }
    expect(first.body.handover.cancelledTaskIds).toHaveLength(left.rows.length);
    const asg = await env.admin.query(
      `select from_user_id, to_user_id, reason_code from app.lead_assignment where lead_id = $1`,
      [lead.id],
    );
    // TC-LEAD-WF2-028: creation records the first owner too, so the routing row comes first and the handover after it.
    expect(asg.rows).toHaveLength(2);
    expect(asg.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from_user_id: null, to_user_id: SNEHA }),
        { from_user_id: SNEHA, to_user_id: RIYA, reason_code: 'MANUAL' },
      ]),
    );
    const events = await env.admin.query(
      `select event_type from app.outbox_event where subject_id = $1 and event_type like 'lead.%' order by created_at, event_type`,
      [lead.id],
    );
    expect(events.rows.map((r) => r.event_type)).toEqual(
      expect.arrayContaining(['lead.call_logged', 'lead.handed_over', 'lead.assigned']),
    );
    expect((await request(sneha).get(`/v1/leads/${lead.id}`)).status).toBe(404);
  });

  it('TEST-LEAD-P301-05b handovers go to the RMs in turn, also when their earlier leads are closed and both stand at zero', async () => {
    const sneha = telecallerApp(SNEHA, [MARATHI_QUEUE]);
    const got: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      // Everything handed over earlier is finished, so open-lead counts cannot tell the RMs apart.
      await env.admin.query(
        `update app.lead set state = 'DISQUALIFIED', disqualification_reason = 'DUPLICATE'
          where tenant_id = $1 and owner_user_id = any($2::text[]) and state <> 'DISQUALIFIED'`,
        [env.A.tenantId, [RIYA, RAJ]],
      );
      const lead = await createLead({ preferredLanguage: 'MR', pincode: '411045' });
      const res = await request(sneha)
        .post(`/v1/leads/${lead.id}/handover`)
        .set('If-Match', `"${lead.lockVersion}"`)
        .set('Idempotency-Key', key(`turn${i}`))
        .send({});
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      got.push(res.body.handover.toUserId);
    }
    // Riya had the last handover (P301-05), so Raj is first; then they alternate.
    expect(got).toEqual([RAJ, RIYA, RAJ, RIYA]);
  });

  it('TEST-LEAD-P301-06 handover to someone who is not a branch RM is refused (422)', async () => {
    const lead = await createLead({ preferredLanguage: 'MR', pincode: '411045' });
    const res = await request(env.appAs(env.A, MANAGER))
      .post(`/v1/leads/${lead.id}/handover`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .set('Idempotency-Key', key('ho-bad'))
      .send({ toUserId: AMIT });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_ASSIGNEE');
  });

  it('TEST-LEAD-P301-06b a lead nobody holds (in the default queue) cannot be handed over; it must be assigned first', async () => {
    // Fallback routing leaves the lead in the branch queue with no person (see TEST-LEAD-P301-02).
    const lead = await createLead({ preferredLanguage: 'TA', pincode: '411045' });
    expect(lead.ownerUserId).toBeNull();
    const res = await request(env.appAs(env.A, MANAGER))
      .post(`/v1/leads/${lead.id}/handover`)
      .set('If-Match', `"${lead.lockVersion}"`)
      .set('Idempotency-Key', key('ho-unowned'))
      .send({});
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ field: 'ownerUserId', issue: 'NOT_ASSIGNED' }),
    ]);
  });

  it('TEST-LEAD-P301-07 an admin sets up a telecaller queue through the work-queue API, and new leads route to its member', async () => {
    const admin = env.appAs(env.A, ['config.manage', 'user.manage']);
    const created = await request(admin)
      .post('/v1/work-queues')
      .set('Idempotency-Key', key('wq'))
      .send({
        code: 'TC-KN-BLR',
        name: 'Kannada telecallers, Bengaluru',
        kind: 'FUNCTIONAL',
        recordTypes: ['LEAD', 'TASK'],
        languages: ['KN', 'KN'],
        pincodePrefixes: ['560'],
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ languages: ['KN'], pincodePrefixes: ['560'] });

    const members = await request(admin)
      .put(`/v1/work-queues/${created.body.id}/members`)
      .set('If-Match', `"${created.body.version}"`)
      .send({ members: [{ userId: AMIT, canPick: true, canAssign: false }] });
    expect(members.status, JSON.stringify(members.body)).toBe(200);

    const lead = await createLead({ preferredLanguage: 'KN', pincode: '560034' });
    expect(lead.ownerUserId).toBe(AMIT);

    // Routing a lead advances the queue's round-robin cursor, which moves its version: read the current one.
    const current = await request(admin).get(`/v1/work-queues/${created.body.id}`);
    const v = `"${current.body.version}"`;
    // Prefixes without a language, a bad prefix and an unknown language are refused; the queue keeps its set-up.
    const noLang = await request(admin)
      .patch(`/v1/work-queues/${created.body.id}`)
      .set('If-Match', v)
      .send({ languages: [] });
    expect(noLang.status).toBe(422);
    const badPrefix = await request(admin)
      .patch(`/v1/work-queues/${created.body.id}`)
      .set('If-Match', v)
      .send({ pincodePrefixes: ['0560'] });
    expect(badPrefix.status).toBe(422);
    const badLang = await request(admin)
      .patch(`/v1/work-queues/${created.body.id}`)
      .set('If-Match', v)
      .send({ languages: ['XX'] });
    expect(badLang.status).toBe(422);

    // Clearing both turns it back into an ordinary queue, and the next Kannada lead falls back to the branch routing.
    const cleared = await request(admin)
      .patch(`/v1/work-queues/${created.body.id}`)
      .set('If-Match', v)
      .send({ languages: [], pincodePrefixes: [] });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body).toMatchObject({ languages: [], pincodePrefixes: [] });
    const after = await createLead({ preferredLanguage: 'KN', pincode: '560034' });
    expect(after.ownerUserId).not.toBe(AMIT);
    const audit = await env.admin.query(
      `select after->'languages' as langs from app.audit_event where entity_id = $1 and action = 'work_queue.created'`,
      [created.body.id],
    );
    expect(audit.rows[0].langs).toEqual(['KN']);
  });

  it('TEST-LEAD-P301-08 API-LEAD-017 the caller sees the full number to dial; others, closed leads and withdrawn consent do not', async () => {
    // RBI 101N: the number is shown only between 09:00 and 19:00 in the tenant's time zone, so this runs at noon IST whatever the time of the
    // run. Only Date is faked, and it keeps moving.
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-07T06:30:00.000Z'));
    try {
      const lead = await createLead({ preferredLanguage: 'MR', pincode: '411045' });
      expect(lead.ownerUserId).toBe(SNEHA);
      const sneha = telecallerApp(SNEHA, [MARATHI_QUEUE]);

      const shown = await request(sneha).post(`/v1/leads/${lead.id}/phone-reveal`).send({});
      expect(shown.status, JSON.stringify(shown.body)).toBe(200);
      expect(shown.headers['cache-control']).toBe('no-store');
      expect(shown.body.mobile).toMatch(/^\+91\d{10}$/);
      expect(shown.body.telUri).toBe(`tel:${shown.body.mobile}`);
      // The lead resource and lists stay masked.
      const detail = await request(sneha).get(`/v1/leads/${lead.id}`);
      expect(JSON.stringify(detail.body)).not.toContain(shown.body.mobile.slice(3));

      // Audited, and the audit never holds the number.
      const audit = await env.admin.query(
        `select actor_id, after::text as after from app.audit_event where entity_id = $1 and action = 'lead.phone_revealed'`,
        [lead.id],
      );
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0].actor_id).toBe(SNEHA);
      expect(audit.rows[0].after).not.toContain(shown.body.mobile.slice(3));

      // Another telecaller does not learn the lead exists.
      expect(
        (await request(telecallerApp(AMIT)).post(`/v1/leads/${lead.id}/phone-reveal`).send({})).status,
      ).toBe(404);

      // No active contact consent: refused.
      await env.admin.query(
        `update app.consent_record set status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by = 'iso', withdrawal_reason = 'Test'
        where subject_type = 'LEAD' and subject_id = $1 and status = 'ACTIVE'`,
        [lead.id],
      );
      const noConsent = await request(sneha).post(`/v1/leads/${lead.id}/phone-reveal`).send({});
      expect(noConsent.status).toBe(422);
      expect(noConsent.body.error.code).toBe('CONSENT_REQUIRED');
    } finally {
      vi.useRealTimers();
    }
  });

  it('TEST-LEAD-RBI-001 RBI 101N: at 20:00 IST the number is not shown (409 OUTSIDE_CONTACT_HOURS) and nothing is audited', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-07T06:30:00.000Z'));
    try {
      const lead = await createLead({ preferredLanguage: 'MR', pincode: '411046' });
      const sneha = telecallerApp(SNEHA, [MARATHI_QUEUE]);
      vi.setSystemTime(new Date('2026-12-07T14:30:00.000Z')); // 20:00 in Asia/Kolkata
      const late = await request(sneha).post(`/v1/leads/${lead.id}/phone-reveal`).send({});
      expect(late.status, JSON.stringify(late.body)).toBe(409);
      expect(late.body.error.details[0].issue).toBe('OUTSIDE_CONTACT_HOURS');
      expect(JSON.stringify(late.body)).not.toMatch(/\+91\d{10}/);
      const audit = await env.admin.query(
        `select count(*)::int as n from app.audit_event where entity_id = $1 and action = 'lead.phone_revealed'`,
        [lead.id],
      );
      expect(audit.rows[0].n).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
