// P3-02 web push against a real database (owner: Dipanshu). A throwaway PostgreSQL 16 container with every migration applied,
// connected as dsa_api with the production dependencies. Subscribing, replacing, the per-user limit, unsubscribing, and the outbox
// subscriber: exactly one push per (event, subscription) however often the event is delivered, GONE endpoints deleted, the hourly
// limit, and a lender case change reaching the application's RM. Push services are a recording fake. Synthetic data only.
import type { DomainEventEnvelope, PushPayload, RequestContext } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createPushSubscriber } from '../src/modules/crm/notifications/push/push-subscriber';
import { OutboxRelay } from '../src/modules/platform/outbox-relay';
import type {
  PushOutcome,
  PushTarget,
  PushTransport,
} from '../src/modules/crm/notifications/push/push-transport';
import { testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};
let n = 0;
const subscribe = (app: ReturnType<IsolationEnv['appAs']>, endpoint: string, keys = KEYS) =>
  request(app)
    .post('/v1/me/push-subscriptions')
    .set('Idempotency-Key', `idem-push-${++n}`)
    .send({ endpoint, keys, userAgent: 'Synthetic Phone' });
const rows = async (text: string, values: unknown[] = []) => (await env.admin.query(text, values)).rows;

class FakePush implements PushTransport {
  sent: { endpoint: string; payload: PushPayload }[] = [];
  next: PushOutcome = 'SENT';
  async send(target: PushTarget, payload: PushPayload): Promise<PushOutcome> {
    this.sent.push({ endpoint: target.endpoint, payload });
    return this.next;
  }
}
const relayCtx = (): RequestContext =>
  ({
    principal: testPrincipal({ kind: 'SYSTEM' as never, id: 'system', tenantId: env.A.tenantId }),
    correlationId: 'cor_push_int',
    now: new Date(),
  }) as unknown as RequestContext;
const event = (
  id: string,
  type: string,
  data: Record<string, unknown>,
  subjectId: string,
): DomainEventEnvelope =>
  ({
    id,
    type,
    version: 1,
    tenantId: env.A.tenantId,
    occurredAt: new Date().toISOString(),
    correlationId: 'cor_push_int',
    causationId: null,
    chainDepth: 0,
    subject: { type: 'X', id: subjectId },
    data,
  }) as DomainEventEnvelope;

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('P3-02 push subscriptions against a real database', () => {
  it('TEST-PUSH-INT-001 subscribe is 201, the same endpoint again is 200 with the same id, and the list never shows keys', async () => {
    const a1 = env.appAs(env.A);
    const first = await subscribe(a1, 'https://push.example.test/int-1');
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ endpointHost: 'push.example.test', userAgent: 'Synthetic Phone' });
    const again = await subscribe(a1, 'https://push.example.test/int-1', {
      ...KEYS,
      auth: 'newAuthKey12345',
    });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    const list = await request(a1).get('/v1/me/push-subscriptions');
    expect(list.body.data.map((s: { id: string }) => s.id)).toEqual([first.body.id]);
    const text = JSON.stringify(list.body);
    expect(text).not.toContain(KEYS.p256dh);
    expect(text).not.toContain('int-1'); // the endpoint path is a capability: only its host is shown
    const [stored] = await rows(`select auth from app.push_subscription where id = $1`, [first.body.id]);
    expect(stored!.auth).toBe('newAuthKey12345');
    const audit = await rows(`select after from app.audit_event where entity_id = $1`, [first.body.id]);
    expect(audit.length).toBe(2);
    expect(JSON.stringify(audit)).not.toContain('int-1');
  });

  it('TEST-PUSH-INT-002 another user signing in on the same browser takes the subscription over', async () => {
    const a2 = env.appAs(env.A, [], 1);
    const res = await subscribe(a2, 'https://push.example.test/int-1');
    expect(res.status).toBe(200);
    const [row] = await rows(`select user_id from app.push_subscription where id = $1`, [res.body.id]);
    expect(row!.user_id).toBe(env.A.userIds[1]);
    expect((await request(env.appAs(env.A)).get('/v1/me/push-subscriptions')).body.data).toEqual([]);
  });

  it('TEST-PUSH-INT-003 a user keeps their newest 10 browsers', async () => {
    const a1 = env.appAs(env.A);
    for (let i = 0; i < 12; i++)
      expect((await subscribe(a1, `https://push.example.test/many-${i}`)).status).toBe(201);
    const [count] = await rows(`select count(*)::int as n from app.push_subscription where user_id = $1`, [
      env.A.userIds[0],
    ]);
    expect(count!.n).toBe(10);
    const kept = await rows(`select endpoint from app.push_subscription where user_id = $1`, [
      env.A.userIds[0],
    ]);
    expect(kept.map((r) => r.endpoint)).not.toContain('https://push.example.test/many-0');
    expect(kept.map((r) => r.endpoint)).toContain('https://push.example.test/many-11');
  });

  it("TEST-PUSH-INT-004 deleting another user's or tenant's subscription is 404; deleting your own is 204", async () => {
    const [mine] = await rows(`select id from app.push_subscription where user_id = $1 limit 1`, [
      env.A.userIds[0],
    ]);
    expect(
      (await request(env.appAs(env.A, [], 1)).delete(`/v1/me/push-subscriptions/${mine!.id}`)).status,
    ).toBe(404);
    expect((await request(env.appAs(env.B)).delete(`/v1/me/push-subscriptions/${mine!.id}`)).status).toBe(
      404,
    );
    expect((await request(env.appAs(env.A)).delete(`/v1/me/push-subscriptions/${mine!.id}`)).status).toBe(
      204,
    );
    expect(await rows(`select id from app.push_subscription where id = $1`, [mine!.id])).toEqual([]);
  });
});

describe('P3-02 push sending from domain events', () => {
  it('TEST-PUSH-INT-005 a lead assignment pushes once to each of the owner browsers, however often the event is delivered', async () => {
    const fake = new FakePush();
    const subscriber = createPushSubscriber(env.deps, fake);
    const owner = env.A.userIds[1]; // holds the int-1 browser from TEST-PUSH-INT-002
    const e = event('evt_push_int_lead', 'lead.assigned', { ownerUserId: owner }, 'lead_push_int');
    await subscriber(relayCtx(), e);
    await subscriber(relayCtx(), e);
    expect(fake.sent.map((s) => s.endpoint)).toEqual(['https://push.example.test/int-1']);
    expect(fake.sent[0]!.payload.deepLink).toBe('/leads/lead_push_int');
    const log = await rows(`select status from app.push_delivery where event_id = 'evt_push_int_lead'`);
    expect(log.map((r) => r.status)).toEqual(['SENT']);
  });

  it('TEST-PUSH-INT-006 a push service answering 410 deletes the subscription', async () => {
    const fake = new FakePush();
    fake.next = 'GONE';
    await createPushSubscriber(env.deps, fake)(
      relayCtx(),
      event('evt_push_int_gone', 'lead.assigned', { ownerUserId: env.A.userIds[1] }, 'lead_push_int2'),
    );
    expect(fake.sent.length).toBe(1);
    expect(
      await rows(`select id from app.push_subscription where endpoint = 'https://push.example.test/int-1'`),
    ).toEqual([]);
    const log = await rows(`select status from app.push_delivery where event_id = 'evt_push_int_gone'`);
    expect(log.map((r) => r.status)).toEqual(['GONE']);
  });

  it('TEST-PUSH-INT-007 past 30 pushes in an hour a user gets no more; the delivery is logged THROTTLED', async () => {
    const user = env.A.userIds[0];
    const [sub] = await rows(`select id from app.push_subscription where user_id = $1 limit 1`, [user]);
    for (let i = 0; i < 30; i++) {
      await env.admin.query(
        `insert into app.push_delivery (id, tenant_id, event_id, subscription_id, user_id, status) values ($1, $2, $3, $4, $5, 'SENT')`,
        [`pdl_seed_${i}`, env.A.tenantId, `evt_seed_${i}`, sub!.id, user],
      );
    }
    const fake = new FakePush();
    await createPushSubscriber(env.deps, fake)(
      relayCtx(),
      event('evt_push_int_busy', 'lead.assigned', { ownerUserId: user }, 'lead_push_int3'),
    );
    expect(fake.sent).toEqual([]);
    const log = await rows(
      `select distinct status from app.push_delivery where event_id = 'evt_push_int_busy'`,
    );
    expect(log.map((r) => r.status)).toEqual(['THROTTLED']);
  });

  it("TEST-PUSH-INT-008 a lender case moving to SANCTIONED pushes to the application's sales owner", async () => {
    const rm = env.A.userIds[1];
    await subscribe(env.appAs(env.A, [], 1), 'https://push.example.test/rm-phone');
    const fake = new FakePush();
    const deps = {
      ...env.deps,
      applicationPort: {
        ...env.deps.applicationPort!,
        getApplicationSummary: async () => ({ salesOwnerId: rm }) as never,
      },
    };
    await createPushSubscriber(deps, fake)(
      relayCtx(),
      event(
        'evt_push_int_lc',
        'lender_case.state_changed',
        { lenderCaseId: 'lcs_x', applicationId: 'app_x', fromStatus: 'SUBMITTED', toStatus: 'SANCTIONED' },
        'lcs_x',
      ),
    );
    expect(fake.sent.map((s) => s.endpoint)).toEqual(['https://push.example.test/rm-phone']);
    expect(fake.sent[0]!.payload).toMatchObject({
      deepLink: '/applications/app_x',
      tag: 'lender-case-lcs_x',
    });
  });
});

describe('P3-02 push from the real lead API', () => {
  it('TEST-PUSH-INT-009 a lead assigned with the Assign action pushes to the new owner', async () => {
    const rm = env.A.userIds[1];
    expect(
      (await subscribe(env.appAs(env.A, [], 1), 'https://push.example.test/assign-phone')).status,
    ).toBeLessThan(300);
    const app = env.appAs(env.A, ['lead.create', 'lead.read', 'lead.assign', 'lead.update']);
    const lead = await request(app)
      .post('/v1/leads')
      .set('Idempotency-Key', 'idem-push-lead-1')
      .send({
        fullName: 'Synthetic Push Lead',
        mobile: '+919876500931',
        productCategory: 'PL',
        branchId: env.A.branchId,
        source: 'WEBSITE',
        consent: { purpose: 'CONTACT', noticeVersion: 'v1', channel: 'PHONE' },
      });
    expect(lead.status, JSON.stringify(lead.body)).toBe(201);
    const assigned = await request(app)
      .post(`/v1/leads/${lead.body.id}/assignments`)
      .set('Idempotency-Key', 'idem-push-assign-1')
      .set('If-Match', `"${lead.body.lockVersion}"`)
      .send({ toUserId: rm, reasonCode: 'MANUAL' });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);

    const fake = new FakePush();
    await new OutboxRelay({
      txRunner: env.deps.txRunner,
      subscribers: [createPushSubscriber(env.deps, fake)],
    }).drain(200);
    const mine = fake.sent.filter((s) => s.payload.deepLink === `/leads/${lead.body.id}`);
    expect(mine.map((s) => s.endpoint)).toContain('https://push.example.test/assign-phone');
  });
});
