// P4-08 drip campaigns against a real PostgreSQL (Testcontainers) with FAKE SMS and email providers: the API (create, change, activate, pause,
// list) and the engine (enrol on a new lead, send each step through the real send-guard, and every way an enrolment stops). No network call is
// made. Synthetic data only.
import request from 'supertest';
import type { DomainEventEnvelope, PermissionCode } from '@dsa/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendEligibilityGuard } from '../src/modules/crm/messaging/send-guard';
import {
  DRIP_STEP_JOB,
  createDripStepJobHandler,
  createDripSubscriber,
} from '../src/modules/crm/messaging/drip-engine';
import { globalJobQueue } from '../src/modules/platform/job-queue';
import { startMessagingLiveEnv, zoneAt, type MessagingLiveEnv } from './support/messaging-live-env';

let live: MessagingLiveEnv;
let n = 0;
const MANAGE: PermissionCode[] = ['message_template.manage', 'message.send'];
const SEND_ONLY: PermissionCode[] = ['message.send'];

const logSpies: Array<ReturnType<typeof vi.spyOn>> = [];
let logged: string[] = [];

beforeAll(async () => {
  live = await startMessagingLiveEnv();
  globalJobQueue.registerHandler(DRIP_STEP_JOB, createDripStepJobHandler(live.env.deps));
  const a = live.env.A;
  await live.seedTemplate(
    a,
    'follow-up-one',
    'SMS',
    'Dear {{customerName}}, thank you for your enquiry. Shall we continue?',
    ['customerName'],
  );
  await live.seedTemplate(
    a,
    'follow-up-two',
    'EMAIL',
    'Dear {{customerName}}, a gentle reminder about your loan enquiry.',
    ['customerName'],
  );
  await live.seedTemplate(a, 'follow-up-three', 'SMS', 'Dear {{customerName}}, this is our last reminder.', [
    'customerName',
  ]);
  // A draft template: it exists, but it is not approved.
  await live.admin.query(
    `insert into app.message_template (id, tenant_id, code, channel, language, category, body, variables, version, status, created_by, updated_by)
     values ($1, $2, 'draft-only', 'SMS', 'en', 'TRANSACTIONAL', 'Hello {{customerName}}', '[{"name":"customerName","required":true}]'::jsonb, 1, 'DRAFT', $3, $3)`,
    [live.uid('tmpl'), a.tenantId, a.userIds[0]],
  );
}, 300_000);

afterAll(async () => {
  await live?.stop();
});

beforeEach(async () => {
  live.reset();
  logged = [];
  await live.setZone(zoneAt(12));
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    logSpies.push(
      vi
        .spyOn(console, method)
        .mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' '))),
    );
  }
});
afterEach(() => {
  for (const spy of logSpies.splice(0)) spy.mockRestore();
});

const step = (over: Record<string, unknown> = {}) => ({
  delayMinutes: 0,
  channel: 'SMS',
  templateCode: 'follow-up-one',
  ...over,
});
const body = (over: Record<string, unknown> = {}) => ({
  code: `nudge-${Date.now().toString(36)}-${(n += 1)}`,
  name: 'New lead nudge',
  steps: [step()],
  ...over,
});
const api = (perms: PermissionCode[] = MANAGE, tenant = live.env.A) => request(live.env.appAs(tenant, perms));
const keyOf = () => `idem_drip_${Date.now().toString(36)}_${(n += 1)}`;

async function create(over: Record<string, unknown> = {}, perms: PermissionCode[] = MANAGE) {
  const res = await api(perms).post('/v1/drip-campaigns').set('Idempotency-Key', keyOf()).send(body(over));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; lockVersion: number; steps: unknown[]; status: string; code: string };
}
async function activate(id: string) {
  const current = await api().get(`/v1/drip-campaigns/${id}`);
  const res = await api()
    .post(`/v1/drip-campaigns/${id}/activation`)
    .set('If-Match', current.headers.etag as string);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { id: string; lockVersion: number; status: string };
}
async function pause(id: string) {
  const current = await api().get(`/v1/drip-campaigns/${id}`);
  const res = await api()
    .post(`/v1/drip-campaigns/${id}/pause`)
    .set('If-Match', current.headers.etag as string);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { id: string; status: string };
}
/** Pauses and forgets every active campaign, so a test's lead is enrolled only in the campaigns that test made. */
async function quiesce() {
  await live.admin.query(
    `update app.drip_campaign set status = 'PAUSED' where tenant_id = $1 and status = 'ACTIVE'`,
    [live.env.A.tenantId],
  );
}

let eventSeq = 0;
const eventOf = (
  type: string,
  subject: { type: string; id: string },
  data: Record<string, unknown>,
): DomainEventEnvelope =>
  ({
    id: `evt_01DRP${String((eventSeq += 1)).padStart(21, '0')}`,
    type,
    data,
    subject,
  }) as unknown as DomainEventEnvelope;
const leadCreated = (leadId: string) =>
  eventOf('lead.created', { type: 'lead', id: leadId }, { leadId, branchId: 'x', productCategory: 'PL' });
const deliver = (event: DomainEventEnvelope) =>
  createDripSubscriber(live.env.deps)(live.ctxOf(live.env.A), event);

interface EnrolmentRow {
  id: string;
  campaign_id: string;
  subject_id: string;
  status: string;
  stop_reason: string | null;
  next_step_position: number | null;
  next_run_at: Date | null;
  reschedules: number;
  enrolled_state: string;
  finished_at: Date | null;
}
const enrolmentsOf = async (leadId: string) =>
  (
    await live.admin.query(`select * from app.drip_enrolment where subject_id = $1 order by created_at, id`, [
      leadId,
    ])
  ).rows as EnrolmentRow[];
const jobsOf = async (enrolmentId: string) =>
  (
    await live.admin.query(
      `select id, status, run_at, payload from job_queue where job_type = $1 and payload->>'enrolmentId' = $2 order by run_at, id`,
      [DRIP_STEP_JOB, enrolmentId],
    )
  ).rows as Array<{ id: string; status: string; run_at: Date; payload: Record<string, unknown> }>;

/** Runs the one waiting job of an enrolment as if it had fallen due. Throws if the job itself failed (a business no is not a failure). */
async function runNext(enrolmentId: string): Promise<boolean> {
  const waiting = (await jobsOf(enrolmentId)).filter((j) => j.status === 'PENDING');
  if (waiting.length === 0) return false;
  const job = waiting[0]!;
  await live.admin.query(`update job_queue set run_at = now() - interval '1 second' where id = $1`, [job.id]);
  await live.inTenant(live.env.A, (tx) => globalJobQueue.processJob(tx, job.id));
  const row = (await live.admin.query(`select status, last_error from job_queue where id = $1`, [job.id]))
    .rows[0];
  if (row?.status === 'FAILED') throw new Error(`job ${job.id} failed: ${row.last_error}`);
  return true;
}
const state = async (leadId: string) => (await enrolmentsOf(leadId))[0]!;
const skipsOf = async (leadId: string) =>
  (
    await live.admin.query(
      `select after from app.audit_event where action = 'message.stage_skipped' and after->>'subjectId' = $1 order by occurred_at, id`,
      [leadId],
    )
  ).rows.map((r: { after: Record<string, string> }) => r.after);
const auditActions = async (enrolmentId: string) =>
  (
    await live.admin.query(
      `select action, after from app.audit_event where entity_id = $1 order by occurred_at, id`,
      [enrolmentId],
    )
  ).rows as Array<{ action: string; after: Record<string, unknown> }>;

/** A started campaign with steps SMS now, email after an hour, SMS after another two. */
async function threeStepCampaign(over: Record<string, unknown> = {}) {
  await quiesce();
  const c = await create({
    steps: [
      step(),
      step({ delayMinutes: 60, channel: 'EMAIL', templateCode: 'follow-up-two' }),
      step({ delayMinutes: 120, templateCode: 'follow-up-three' }),
    ],
    ...over,
  });
  await activate(c.id);
  return c;
}

describe('P4-08 drip campaigns: the API (real database)', () => {
  it('TEST-MSG-DRP-001 a campaign is created as a draft with its steps numbered, an ETag, one audit event and one outbox event', async () => {
    const res = await api()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', keyOf())
      .send(
        body({
          steps: [step(), step({ delayMinutes: 90, channel: 'EMAIL', templateCode: 'follow-up-two' })],
        }),
      );
    expect(res.status).toBe(201);
    expect(res.headers.etag).toBe('"0"');
    expect(res.body).toMatchObject({
      status: 'DRAFT',
      entryEventType: 'lead.created',
      stopOnReply: true,
      stopOnStageChange: true,
      activeEnrolments: 0,
      lockVersion: 0,
      steps: [
        { position: 1, delayMinutes: 0, channel: 'SMS', templateCode: 'follow-up-one' },
        { position: 2, delayMinutes: 90, channel: 'EMAIL', templateCode: 'follow-up-two' },
      ],
    });
    expect(res.body.id).toMatch(/^drp_[A-Za-z0-9_-]+$/);
    const audit = await live.admin.query(`select action, after from app.audit_event where entity_id = $1`, [
      res.body.id,
    ]);
    expect(audit.rows).toEqual([
      { action: 'drip_campaign.created', after: { code: res.body.code, status: 'DRAFT', steps: 2 } },
    ]);
    const outbox = await live.admin.query(
      `select event_type, payload from outbox_event where subject_id = $1`,
      [res.body.id],
    );
    expect(outbox.rows).toEqual([
      { event_type: 'drip_campaign.created', payload: { campaignId: res.body.id, status: 'DRAFT' } },
    ]);
  });

  it('TEST-MSG-DRP-002 a create is idempotent: the same key and request returns the same campaign; the same key with another request is refused; no key is a 400', async () => {
    const key = keyOf();
    const request1 = body();
    const first = await api().post('/v1/drip-campaigns').set('Idempotency-Key', key).send(request1);
    const again = await api().post('/v1/drip-campaigns').set('Idempotency-Key', key).send(request1);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
    const other = await api()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', key)
      .send(body({ name: 'Another' }));
    expect(other.status).toBe(422);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const none = await api().post('/v1/drip-campaigns').send(body());
    expect(none.status).toBe(400);
    const rows = await live.admin.query(`select count(*)::int as n from app.drip_campaign where code = $1`, [
      request1.code,
    ]);
    expect(rows.rows[0].n).toBe(1);
  });

  it('TEST-MSG-DRP-003 a step with no approved template on its channel is a 422 naming the step; so are a used code, 8 steps and more than 7 days', async () => {
    const badBody = body({
      steps: [
        step(),
        step({ templateCode: 'draft-only' }),
        step({ templateCode: 'no-such-template' }),
        step({ channel: 'EMAIL' }),
      ],
    });
    const bad = await api().post('/v1/drip-campaigns').set('Idempotency-Key', keyOf()).send(badBody);
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    expect(bad.body.error.details.map((d: { field: string }) => d.field)).toEqual([
      'steps[1].templateCode',
      'steps[2].templateCode',
      'steps[3].templateCode',
    ]);

    const c = await create();
    const used = await api()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', keyOf())
      .send(body({ code: c.code }));
    expect(used.status).toBe(422);
    expect(used.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'code', issue: 'CODE_ALREADY_USED' })]),
    );

    const eight = await api()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', keyOf())
      .send(body({ steps: Array.from({ length: 8 }, () => step()) }));
    expect(eight.status).toBe(422);
    const tooLong = await api()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', keyOf())
      .send(body({ steps: [step({ delayMinutes: 6000 }), step({ delayMinutes: 6000 })] }));
    expect(tooLong.status).toBe(422);
    // A refused request leaves nothing behind.
    const count = await live.admin.query(
      `select count(*)::int as n from app.drip_campaign where tenant_id = $1 and code = $2`,
      [live.env.A.tenantId, badBody.code],
    );
    expect(count.rows[0].n).toBe(0);
  });

  it('TEST-MSG-DRP-004 only message_template.manage changes a campaign; message.send may read it; with neither it is a 403; no token is a 401', async () => {
    const c = await create();
    expect(
      (await api(SEND_ONLY).post('/v1/drip-campaigns').set('Idempotency-Key', keyOf()).send(body())).status,
    ).toBe(403);
    expect((await api(SEND_ONLY).get(`/v1/drip-campaigns/${c.id}`)).status).toBe(200);
    expect((await api(SEND_ONLY).get('/v1/drip-campaigns')).status).toBe(200);
    expect(
      (await api(SEND_ONLY).patch(`/v1/drip-campaigns/${c.id}`).set('If-Match', '"0"').send({ name: 'x' }))
        .status,
    ).toBe(403);
    expect(
      (await api(SEND_ONLY).post(`/v1/drip-campaigns/${c.id}/activation`).set('If-Match', '"0"')).status,
    ).toBe(403);
    expect(
      (await api(SEND_ONLY).post(`/v1/drip-campaigns/${c.id}/pause`).set('If-Match', '"0"')).status,
    ).toBe(403);
    expect((await api([]).get('/v1/drip-campaigns')).status).toBe(403);
    expect((await api([]).get(`/v1/drip-campaigns/${c.id}/enrolments`)).status).toBe(403);
    expect((await request(live.env.anonymousApp()).get('/v1/drip-campaigns')).status).toBe(401);
    // Nothing changed.
    expect((await api().get(`/v1/drip-campaigns/${c.id}`)).body.lockVersion).toBe(0);
  });

  it('TEST-MSG-DRP-005 a change needs the current ETag; the steps change only while a draft; the name and stop switches while a draft or paused, never while active', async () => {
    const c = await create({ steps: [step(), step({ delayMinutes: 10 })] });
    const noTag = await api().patch(`/v1/drip-campaigns/${c.id}`).send({ name: 'Renamed' });
    expect(noTag.status).toBe(400);
    const stale = await api()
      .patch(`/v1/drip-campaigns/${c.id}`)
      .set('If-Match', '"9"')
      .send({ name: 'Renamed' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const empty = await api().patch(`/v1/drip-campaigns/${c.id}`).set('If-Match', '"0"').send({});
    expect(empty.status).toBe(422);
    const badStep = await api()
      .patch(`/v1/drip-campaigns/${c.id}`)
      .set('If-Match', '"0"')
      .send({ steps: [step({ templateCode: 'draft-only' })] });
    expect(badStep.status).toBe(422);

    const replaced = await api()
      .patch(`/v1/drip-campaigns/${c.id}`)
      .set('If-Match', '"0"')
      .send({
        name: 'Renamed',
        steps: [step({ channel: 'EMAIL', templateCode: 'follow-up-two', delayMinutes: 30 })],
      });
    expect(replaced.status).toBe(200);
    expect(replaced.headers.etag).toBe('"1"');
    expect(replaced.body.name).toBe('Renamed');
    expect(replaced.body.steps).toEqual([
      { position: 1, delayMinutes: 30, channel: 'EMAIL', templateCode: 'follow-up-two' },
    ]);

    await activate(c.id);
    const active = await api().get(`/v1/drip-campaigns/${c.id}`);
    for (const change of [{ name: 'While active' }, { stopOnReply: false }, { steps: [step()] }]) {
      const res = await api()
        .patch(`/v1/drip-campaigns/${c.id}`)
        .set('If-Match', active.headers.etag as string)
        .send(change);
      expect(res.status, JSON.stringify(change)).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATE');
    }
    await pause(c.id);
    const paused = await api().get(`/v1/drip-campaigns/${c.id}`);
    const rename = await api()
      .patch(`/v1/drip-campaigns/${c.id}`)
      .set('If-Match', paused.headers.etag as string)
      .send({ name: 'While paused', stopOnReply: false });
    expect(rename.status).toBe(200);
    expect(rename.body).toMatchObject({ name: 'While paused', stopOnReply: false, status: 'PAUSED' });
    const steps = await api()
      .patch(`/v1/drip-campaigns/${c.id}`)
      .set('If-Match', rename.headers.etag as string)
      .send({ steps: [step()] });
    expect(steps.status).toBe(409);
    expect(steps.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'steps', issue: 'ONLY_WHILE_DRAFT' })]),
    );
  });

  it('TEST-MSG-DRP-006 activation and pause move the status with the ETag, need the current version, and each leaves an audit and an outbox event', async () => {
    const c = await create();
    const stale = await api().post(`/v1/drip-campaigns/${c.id}/activation`).set('If-Match', '"7"');
    expect(stale.status).toBe(409);
    expect((await api().post(`/v1/drip-campaigns/${c.id}/pause`).set('If-Match', '"0"')).status).toBe(409); // a draft cannot be paused
    expect((await api().post(`/v1/drip-campaigns/${c.id}/activation`)).status).toBe(400); // no If-Match
    const on = await activate(c.id);
    expect(on.status).toBe('ACTIVE');
    expect(on.lockVersion).toBe(1);
    expect((await api().post(`/v1/drip-campaigns/${c.id}/activation`).set('If-Match', '"1"')).status).toBe(
      409,
    ); // already active
    await pause(c.id);
    await activate(c.id); // a paused campaign may start again
    const audit = await live.admin.query(
      `select action from app.audit_event where entity_id = $1 order by occurred_at, id`,
      [c.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'drip_campaign.created',
      'drip_campaign.activated',
      'drip_campaign.paused',
      'drip_campaign.activated',
    ]);
    const outbox = await live.admin.query(
      `select event_type from outbox_event where subject_id = $1 order by created_at, id`,
      [c.id],
    );
    expect(outbox.rows.map((r) => r.event_type)).toEqual([
      'drip_campaign.created',
      'drip_campaign.activated',
      'drip_campaign.paused',
      'drip_campaign.activated',
    ]);
    await pause(c.id);
  });

  it('TEST-MSG-DRP-007 the list is paged by cursor without overlap, newest first, can be filtered by status, and carries steps and the running count', async () => {
    const made = [await create(), await create(), await create()];
    const first = await api().get('/v1/drip-campaigns?limit=2');
    expect(first.status).toBe(200);
    expect(first.body.data).toHaveLength(2);
    expect(first.body.meta.limit).toBe(2);
    expect(first.body.meta.nextCursor).toBeTruthy();
    const second = await api().get(
      `/v1/drip-campaigns?limit=2&cursor=${encodeURIComponent(first.body.meta.nextCursor)}`,
    );
    const ids = [...first.body.data, ...second.body.data].map((c: { id: string }) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const all = await api().get('/v1/drip-campaigns?limit=200');
    const order = all.body.data.map((c: { id: string }) => c.id);
    expect(order.indexOf(made[2]!.id)).toBeLessThan(order.indexOf(made[0]!.id)); // newest first
    expect(all.body.data[0].steps.length).toBeGreaterThan(0);
    const drafts = await api().get('/v1/drip-campaigns?status=DRAFT&limit=200');
    expect(drafts.body.data.every((c: { status: string }) => c.status === 'DRAFT')).toBe(true);
    expect((await api().get('/v1/drip-campaigns?limit=500')).status).toBe(422);
    expect((await api().get('/v1/drip-campaigns?cursor=not-a-cursor')).status).toBe(422);
    expect((await api().get('/v1/drip-campaigns/drp_does_not_exist')).status).toBe(404);
  });
});

describe('P4-08 drip campaigns: the engine (real database, fake providers)', () => {
  it('TEST-MSG-DRP-010 a new lead is enrolled in every active campaign, once per event; a draft or paused campaign enrols nobody', async () => {
    await quiesce();
    const one = await create();
    const two = await create();
    const draft = await create();
    const paused = await create();
    await activate(one.id);
    await activate(two.id);
    await activate(paused.id);
    await pause(paused.id);
    const person = await live.seedLead(live.env.A);
    const event = leadCreated(person.leadId);
    await deliver(event);
    await deliver(event); // the outbox is at-least-once
    const rows = await enrolmentsOf(person.leadId);
    expect(rows.map((r) => r.campaign_id).sort()).toEqual([one.id, two.id].sort());
    expect(
      rows.every((r) => r.status === 'ACTIVE' && r.next_step_position === 1 && r.enrolled_state === 'NEW'),
    ).toBe(true);
    expect(rows.map((r) => r.campaign_id)).not.toContain(draft.id);
    for (const row of rows) expect(await jobsOf(row.id)).toHaveLength(1);
    // A second lead.created for the same lead (a different event) does not start a second run in the same campaign.
    await deliver(leadCreated(person.leadId));
    expect(await enrolmentsOf(person.leadId)).toHaveLength(2);
    expect((await api().get(`/v1/drip-campaigns/${one.id}`)).body.activeEnrolments).toBe(1);
    await quiesce();
  });

  it('TEST-MSG-DRP-011 every step is sent in order on its channel, each after its delay, and the last one completes the enrolment', async () => {
    const c = await threeStepCampaign();
    const person = await live.seedLead(live.env.A);
    await deliver(leadCreated(person.leadId));
    const id = (await state(person.leadId)).id as string;

    expect(await runNext(id)).toBe(true); // step 1, SMS, no delay
    expect(live.smsCalls()).toHaveLength(1);
    expect(new URLSearchParams(live.smsCalls()[0]!.body).get('Body')).toBe(
      `Dear ${person.name}, thank you for your enquiry. Shall we continue?`,
    );
    let row = await state(person.leadId);
    expect(row).toMatchObject({ status: 'ACTIVE', next_step_position: 2, reschedules: 0 });
    const wait = new Date(row.next_run_at as Date).getTime() - Date.now();
    expect(wait).toBeGreaterThan(55 * 60_000);
    expect(wait).toBeLessThan(65 * 60_000);

    expect(await runNext(id)).toBe(true); // step 2, email
    expect(live.emailCalls()).toHaveLength(1);
    expect(JSON.parse(live.emailCalls()[0]!.body).to).toEqual([person.email]);
    row = await state(person.leadId);
    expect(row).toMatchObject({ status: 'ACTIVE', next_step_position: 3 });

    expect(await runNext(id)).toBe(true); // step 3, SMS, last
    expect(live.smsCalls()).toHaveLength(2);
    row = await state(person.leadId);
    expect(row).toMatchObject({
      status: 'COMPLETED',
      next_step_position: null,
      next_run_at: null,
      stop_reason: null,
    });
    expect(row.finished_at).not.toBeNull();
    expect(await runNext(id)).toBe(false); // nothing more is waiting

    const messages = (
      await live.admin.query(
        `select channel, status from app.message where subject_id = $1 order by created_at, id`,
        [person.leadId],
      )
    ).rows;
    expect(messages).toEqual([
      { channel: 'SMS', status: 'SENT' },
      { channel: 'EMAIL', status: 'SENT' },
      { channel: 'SMS', status: 'SENT' },
    ]);
    expect((await auditActions(id)).map((a) => a.action)).toEqual([
      'drip_enrolment.started',
      'drip_enrolment.completed',
    ]);
    expect((await api().get(`/v1/drip-campaigns/${c.id}`)).body.activeEnrolments).toBe(0);
    await quiesce();
  });

  it('TEST-MSG-DRP-012 a WhatsApp reply stops the run at once when the campaign stops on a reply, and the step that falls due later sends nothing; a campaign that does not stop on a reply carries on', async () => {
    const c = await threeStepCampaign();
    const keeps = await create({ stopOnReply: false, steps: [step()] });
    await activate(keeps.id);
    const person = await live.seedLead(live.env.A);
    await deliver(leadCreated(person.leadId));
    const [stopping, carrying] = await Promise.all(
      [c.id, keeps.id].map(
        async (campaignId) =>
          (
            await live.admin.query(
              `select id from app.drip_enrolment where subject_id = $1 and campaign_id = $2`,
              [person.leadId, campaignId],
            )
          ).rows[0].id as string,
      ),
    );
    await runNext(stopping!);
    live.reset();
    await deliver(
      eventOf(
        'message.reply_received',
        { type: 'message', id: 'msg_x' },
        { messageId: 'msg_x', subjectType: 'LEAD', subjectId: person.leadId },
      ),
    );
    const rows = await enrolmentsOf(person.leadId);
    expect(rows.find((r) => r.id === stopping)).toMatchObject({
      status: 'STOPPED',
      stop_reason: 'REPLIED',
      next_step_position: null,
      next_run_at: null,
    });
    expect(rows.find((r) => r.id === carrying)).toMatchObject({ status: 'ACTIVE' });
    await runNext(stopping!); // its waiting job was for step 2, but the enrolment is finished: the job does nothing
    expect(live.sent).toHaveLength(0);
    expect(await enrolmentsOf(person.leadId).then((r) => r.find((e) => e.id === stopping))).toMatchObject({
      status: 'STOPPED',
      stop_reason: 'REPLIED',
    });
    const auditRow = (await auditActions(stopping!)).find((a) => a.action === 'drip_enrolment.stopped');
    expect(auditRow?.after).toEqual({ reason: 'REPLIED' });
    await quiesce();
  });

  it('TEST-MSG-DRP-013 a reply that arrived before the event was handled still stops the step when it falls due; so does a lead that moved to another state', async () => {
    await quiesce();
    const c = await create({ steps: [step(), step({ delayMinutes: 5 })] });
    await activate(c.id);
    const replied = await live.seedLead(live.env.A);
    const moved = await live.seedLead(live.env.A);
    await deliver(leadCreated(replied.leadId));
    await deliver(leadCreated(moved.leadId));
    // An inbound WhatsApp message is stored for the lead after the enrolment.
    await live.admin.query(
      `insert into app.message (id, tenant_id, direction, channel, subject_type, subject_id, template_version_id, recipient_hash, recipient_masked,
                                variables_redacted, provider, provider_message_id, status, status_history, body_redacted, lock_version, created_by, updated_by)
       values ($1, $2, 'INBOUND', 'WHATSAPP', 'LEAD', $3, NULL, $4, '+91XXXXXX0000', '{}'::jsonb, 'TWILIO', $5, 'DELIVERED', '[]'::jsonb, 'Yes please', 0, 'SYSTEM', 'SYSTEM')`,
      [live.uid('msg'), live.env.A.tenantId, replied.leadId, 'a'.repeat(64), live.uid('SM')],
    );
    await live.admin.query(`update app.lead set state = 'IN_PROGRESS' where id = $1`, [moved.leadId]);
    for (const [person, reason] of [
      [replied, 'REPLIED'],
      [moved, 'STAGE_CHANGED'],
    ] as const) {
      const id = (await state(person.leadId)).id as string;
      await runNext(id);
      expect(await state(person.leadId), reason).toMatchObject({ status: 'STOPPED', stop_reason: reason });
    }
    expect(live.sent).toHaveLength(0);
    await quiesce();
  });

  it('TEST-MSG-DRP-014 a campaign that does not stop on a stage change sends even after the lead moved on', async () => {
    await quiesce();
    const c = await create({ stopOnStageChange: false, steps: [step()] });
    await activate(c.id);
    const person = await live.seedLead(live.env.A);
    await deliver(leadCreated(person.leadId));
    await live.admin.query(`update app.lead set state = 'CONTACT_ATTEMPTED' where id = $1`, [person.leadId]);
    await runNext((await state(person.leadId)).id);
    expect(live.smsCalls()).toHaveLength(1);
    expect(await state(person.leadId)).toMatchObject({ status: 'COMPLETED' });
    await quiesce();
  });

  it('TEST-MSG-DRP-015 without live consent nothing is sent, the run stops, and the reason is recorded; an opt-out or a withdrawal event stops a waiting run at once', async () => {
    const c = await threeStepCampaign();
    // No consent was captured.
    const none = await live.seedLead(live.env.A, { consent: false });
    await deliver(leadCreated(none.leadId));
    await runNext((await state(none.leadId)).id);
    expect(live.sent).toHaveLength(0);
    expect(await state(none.leadId)).toMatchObject({ status: 'STOPPED', stop_reason: 'CONSENT_WITHDRAWN' });
    expect(await skipsOf(none.leadId)).toEqual([
      expect.objectContaining({
        reason: 'CONSENT_REQUIRED',
        source: 'DRIP',
        channel: 'SMS',
        templateCode: 'follow-up-one',
      }),
    ]);

    // The customer opted out of SMS before the step was due.
    const optedOut = await live.seedLead(live.env.A);
    await deliver(leadCreated(optedOut.leadId));
    await live.admin.query(
      `insert into app.message_opt_out (id, tenant_id, channel, recipient_hash, source) values ($1, $2, 'SMS', $3, 'REPLY_STOP')`,
      [
        live.uid('opt'),
        live.env.A.tenantId,
        SendEligibilityGuard.hashRecipient({ mobile: optedOut.mobile }, 'SMS'),
      ],
    );
    await runNext((await state(optedOut.leadId)).id);
    expect(await state(optedOut.leadId)).toMatchObject({ status: 'STOPPED', stop_reason: 'OPTED_OUT' });

    // Events that arrive while a step is waiting stop the run immediately.
    const withdrawn = await live.seedLead(live.env.A);
    await deliver(leadCreated(withdrawn.leadId));
    await deliver(
      eventOf(
        'consent.withdrawn',
        { type: 'lead', id: withdrawn.leadId },
        { consentId: 'cns_x', subjectId: withdrawn.leadId },
      ),
    );
    expect(await state(withdrawn.leadId)).toMatchObject({
      status: 'STOPPED',
      stop_reason: 'CONSENT_WITHDRAWN',
    });
    const stopped = await live.seedLead(live.env.A);
    await deliver(leadCreated(stopped.leadId));
    await deliver(
      eventOf(
        'message.opted_out',
        { type: 'lead', id: stopped.leadId },
        { channel: 'WHATSAPP', subjectType: 'LEAD', subjectId: stopped.leadId },
      ),
    );
    expect(await state(stopped.leadId)).toMatchObject({ status: 'STOPPED', stop_reason: 'OPTED_OUT' });
    expect(live.sent).toHaveLength(0);
    // Another subject's events touch nothing.
    const other = await live.seedLead(live.env.A);
    await deliver(leadCreated(other.leadId));
    await deliver(
      eventOf(
        'consent.withdrawn',
        { type: 'lead', id: 'lead_somebody_else' },
        { consentId: 'cns_y', subjectId: 'lead_somebody_else' },
      ),
    );
    expect(await state(other.leadId)).toMatchObject({ status: 'ACTIVE' });
    void c;
    await quiesce();
  });

  it('TEST-MSG-DRP-016 pausing stops every waiting run at once with its reason, a job that falls due later sends nothing, and starting again enrols only new leads', async () => {
    const c = await threeStepCampaign();
    const a = await live.seedLead(live.env.A);
    const b = await live.seedLead(live.env.A);
    await deliver(leadCreated(a.leadId));
    await deliver(leadCreated(b.leadId));
    await runNext((await state(a.leadId)).id);
    live.reset();
    const paused = await pause(c.id);
    expect(paused.status).toBe('PAUSED');
    for (const person of [a, b]) {
      expect(await state(person.leadId)).toMatchObject({
        status: 'STOPPED',
        stop_reason: 'CAMPAIGN_PAUSED',
        next_step_position: null,
        next_run_at: null,
      });
    }
    await runNext((await state(a.leadId)).id); // the step-2 job falls due after the pause: it does nothing
    expect(live.sent).toHaveLength(0);
    expect(await state(a.leadId)).toMatchObject({ status: 'STOPPED', stop_reason: 'CAMPAIGN_PAUSED' });
    const audit = await live.admin.query(
      `select after from app.audit_event where entity_id = $1 and action = 'drip_campaign.paused'`,
      [c.id],
    );
    expect(audit.rows[0].after).toMatchObject({ enrolmentsStopped: 2 });
    await activate(c.id);
    expect(await enrolmentsOf(a.leadId)).toHaveLength(1); // the stopped run is not revived
    const later = await live.seedLead(live.env.A);
    await deliver(leadCreated(later.leadId));
    expect(await enrolmentsOf(later.leadId)).toHaveLength(1);
    await quiesce();
  });

  it('TEST-MSG-DRP-017 a step due in the quiet hours is moved to the morning, and a message blocked by them is booked again three times and then skipped while the run goes on', async () => {
    await quiesce();
    await live.setZone(zoneAt(23));
    const c = await create({
      steps: [step(), step({ delayMinutes: 5, channel: 'EMAIL', templateCode: 'follow-up-two' })],
    });
    await activate(c.id);
    const person = await live.seedLead(live.env.A);
    await deliver(leadCreated(person.leadId));
    const id = (await state(person.leadId)).id as string;
    const first = await state(person.leadId);
    expect(new Date(first.next_run_at as Date).getTime()).toBeGreaterThan(Date.now() + 5 * 3600_000); // the first moment after 09:00
    for (let round = 1; round <= 3; round += 1) {
      await runNext(id);
      expect(await state(person.leadId), `round ${round}`).toMatchObject({
        status: 'ACTIVE',
        next_step_position: 1,
        reschedules: round,
      });
    }
    expect(live.sent).toHaveLength(0);
    await runNext(id); // the fourth time: skipped, and the run goes on to step 2
    expect(await state(person.leadId)).toMatchObject({
      status: 'ACTIVE',
      next_step_position: 2,
      reschedules: 0,
    });
    expect(await skipsOf(person.leadId)).toEqual([
      expect.objectContaining({ reason: 'QUIET_HOURS', source: 'DRIP' }),
    ]);
    expect(live.sent).toHaveLength(0);
    await live.setZone(zoneAt(12));
    await quiesce();
  });

  it('TEST-MSG-DRP-018 a step is sent once however it is run: the same job again, or two workers at once', async () => {
    await quiesce();
    const c = await create({ steps: [step()] });
    await activate(c.id);
    const person = await live.seedLead(live.env.A);
    await deliver(leadCreated(person.leadId));
    const id = (await state(person.leadId)).id as string;
    const [job] = await jobsOf(id);
    const handler = createDripStepJobHandler(live.env.deps);
    const runs = await Promise.allSettled([
      live.inTenant<void>(live.env.A, (tx) => handler(tx, live.env.A.tenantId, job!.payload)),
      live.inTenant<void>(live.env.A, (tx) => handler(tx, live.env.A.tenantId, job!.payload)),
    ]);
    expect(runs.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    expect(live.smsCalls()).toHaveLength(1);
    // Put back and run again, as if the worker died after the send but before the run was marked done.
    await live.admin.query(
      `update app.drip_enrolment set status = 'ACTIVE', next_step_position = 1, next_run_at = now(), stop_reason = NULL, finished_at = NULL, updated_at = now() where id = $1`,
      [id],
    );
    await live.admin.query(
      `update job_queue set status = 'PENDING', attempts = 0, completed_at = null where id = $1`,
      [job!.id],
    );
    expect(await runNext(id)).toBe(true);
    expect(live.smsCalls()).toHaveLength(1); // the same message came back; no second call
    expect(await state(person.leadId)).toMatchObject({ status: 'COMPLETED' });
    const count = await live.admin.query(`select count(*)::int as n from app.message where subject_id = $1`, [
      person.leadId,
    ]);
    expect(count.rows[0].n).toBe(1);
    await quiesce();
  });

  it('TEST-MSG-DRP-019 a provider that refuses or times out leaves a FAILED message and one call, never a repeat, and the run still goes on to its next step', async () => {
    const c = await threeStepCampaign();
    const person = await live.seedLead(live.env.A);
    await deliver(leadCreated(person.leadId));
    const id = (await state(person.leadId)).id as string;
    live.queued.push(() => Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }));
    await runNext(id);
    expect(live.smsCalls()).toHaveLength(1);
    const failed = (
      await live.admin.query(`select status, status_history from app.message where subject_id = $1`, [
        person.leadId,
      ])
    ).rows[0];
    expect(failed.status).toBe('FAILED');
    expect(JSON.stringify(failed.status_history)).toContain('OUTCOME_UNKNOWN');
    expect(await state(person.leadId)).toMatchObject({ status: 'ACTIVE', next_step_position: 2 });
    live.queued.push(() => ({
      status: 422,
      body: JSON.stringify({ name: 'validation_error', message: 'bad' }),
    }));
    await runNext(id);
    expect(live.emailCalls()).toHaveLength(1);
    expect(await state(person.leadId)).toMatchObject({ status: 'ACTIVE', next_step_position: 3 });
    void c;
    await quiesce();
  });

  it('TEST-MSG-DRP-020 the enrolments of a campaign are listed with the reason each finished run stopped, can be filtered, and are paged; nothing shows a number, an address or a name', async () => {
    const c = await threeStepCampaign();
    const people = [
      await live.seedLead(live.env.A),
      await live.seedLead(live.env.A),
      await live.seedLead(live.env.A),
    ];
    for (const p of people) await deliver(leadCreated(p.leadId));
    await deliver(
      eventOf(
        'message.reply_received',
        { type: 'message', id: 'msg_y' },
        { messageId: 'msg_y', subjectType: 'LEAD', subjectId: people[0]!.leadId },
      ),
    );
    await runNext((await state(people[1]!.leadId)).id);

    const all = await api().get(`/v1/drip-campaigns/${c.id}/enrolments?limit=200`);
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(3);
    const byLead = Object.fromEntries(all.body.data.map((e: { subjectId: string }) => [e.subjectId, e]));
    expect(byLead[people[0]!.leadId]).toMatchObject({
      status: 'STOPPED',
      stopReason: 'REPLIED',
      nextStepPosition: null,
      nextRunAt: null,
      subjectType: 'LEAD',
    });
    expect(byLead[people[1]!.leadId]).toMatchObject({
      status: 'ACTIVE',
      stopReason: null,
      nextStepPosition: 2,
    });
    expect(byLead[people[1]!.leadId].nextRunAt).toMatch(/Z$/);
    expect(JSON.stringify(all.body)).not.toContain(people[0]!.mobile);
    expect(JSON.stringify(all.body)).not.toContain(people[0]!.email);
    expect(JSON.stringify(all.body)).not.toContain(people[0]!.name);
    const stopped = await api().get(`/v1/drip-campaigns/${c.id}/enrolments?status=STOPPED`);
    expect(stopped.body.data.map((e: { subjectId: string }) => e.subjectId)).toEqual([people[0]!.leadId]);
    const page1 = await api().get(`/v1/drip-campaigns/${c.id}/enrolments?limit=2`);
    const page2 = await api().get(
      `/v1/drip-campaigns/${c.id}/enrolments?limit=2&cursor=${encodeURIComponent(page1.body.meta.nextCursor)}`,
    );
    expect([...page1.body.data, ...page2.body.data].map((e: { id: string }) => e.id).sort()).toEqual(
      all.body.data.map((e: { id: string }) => e.id).sort(),
    );
    expect(page2.body.meta.nextCursor).toBeNull();
    expect((await api().get('/v1/drip-campaigns/drp_does_not_exist/enrolments')).status).toBe(404);
    expect((await api().get(`/v1/drip-campaigns/${c.id}/enrolments?status=BOGUS`)).status).toBe(422);
    await quiesce();
  });

  it('TEST-MSG-DRP-021 no log line, job, audit event or message row holds a number, an address or the text; and a campaign never reaches another tenant', async () => {
    const c = await threeStepCampaign();
    const person = await live.seedLead(live.env.A);
    await deliver(leadCreated(person.leadId));
    const id = (await state(person.leadId)).id as string;
    await runNext(id);
    await runNext(id);
    const noConsent = await live.seedLead(live.env.A, { consent: false });
    await deliver(leadCreated(noConsent.leadId));
    await runNext((await state(noConsent.leadId)).id);

    const jobs = (
      await live.admin.query(`select payload from job_queue where job_type = $1`, [DRIP_STEP_JOB])
    ).rows.map((r) => r.payload);
    const audit = (
      await live.admin.query(
        `select action, entity_id, after from app.audit_event where entity_type in ('drip_enrolment', 'message_stage', 'drip_campaign')`,
      )
    ).rows;
    const messages = (
      await live.admin.query(`select * from app.message where subject_id = $1`, [person.leadId])
    ).rows;
    const stored = JSON.stringify({ jobs, audit, messages });
    for (const text of [
      person.mobile,
      person.mobile.slice(3),
      person.email,
      noConsent.mobile,
      noConsent.email,
      'Dear ',
      'gentle reminder',
      'thank you for your enquiry',
    ]) {
      expect(stored, `stored: ${text}`).not.toContain(text);
      for (const line of logged) expect(line, `logged: ${text}`).not.toContain(text);
    }
    for (const text of [person.name, noConsent.name]) {
      expect(JSON.stringify({ jobs, audit }), `job or audit: ${text}`).not.toContain(text);
      for (const line of logged) expect(line, `logged: ${text}`).not.toContain(text);
    }

    // Tenant B sees none of it, and its leads are not enrolled in tenant A's campaign.
    expect((await api(MANAGE, live.env.B).get(`/v1/drip-campaigns/${c.id}`)).status).toBe(404);
    expect((await api(MANAGE, live.env.B).get(`/v1/drip-campaigns/${c.id}/enrolments`)).status).toBe(404);
    const theirs = await live.seedLead(live.env.B);
    await createDripSubscriber(live.env.deps)(live.ctxOf(live.env.B), leadCreated(theirs.leadId));
    expect(await enrolmentsOf(theirs.leadId)).toHaveLength(0);
    await quiesce();
  });
});
