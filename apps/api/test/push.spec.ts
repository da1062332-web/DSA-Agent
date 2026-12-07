// P3-02 web push, unit level (owner: Dipanshu). The request checks that run before any database call, the push config, who is told
// about which event and what the payload says, and the web-push outcome mapping. Storage, limits and exactly-once sending against a
// real database are in push.int.spec.ts.
import {
  ErrorEnvelope,
  PushPayloadSchema,
  type DomainEventEnvelope,
  type RequestContext,
} from '@dsa/contracts';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPushSubscriber, pushNoticesFor } from '../src/modules/crm/notifications/push/push-subscriber';
import { readVapidConfig, webPushTransport } from '../src/modules/crm/notifications/push/push-transport';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const webpushSend = vi.hoisted(() => vi.fn());
vi.mock('web-push', () => ({ default: { sendNotification: webpushSend } }));

const app = () => createTestApp({ auth: fakeAuth(testPrincipal()) });
const code = (res: request.Response) => ErrorEnvelope.parse(res.body).error.code;
const KEYS = {
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
};
const VAPID_ENV = {
  VAPID_PUBLIC_KEY: 'BPublicKeyForTestsOnly_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  VAPID_PRIVATE_KEY: 'private-key-for-tests-only',
  VAPID_SUBJECT: 'mailto:push@example.com',
};
const event = (type: string, data: Record<string, unknown>, subjectId = 'lead_1'): DomainEventEnvelope =>
  ({
    id: 'evt_1',
    type,
    version: 1,
    tenantId: 'ten_a',
    occurredAt: '2026-11-30T05:00:00.000Z',
    correlationId: 'cor_1',
    causationId: null,
    chainDepth: 0,
    subject: { type: 'X', id: subjectId },
    data,
  }) as DomainEventEnvelope;

afterEach(() => {
  for (const k of Object.keys(VAPID_ENV)) delete process.env[k];
  webpushSend.mockReset();
});

describe('P3-02 push: routes before the database', () => {
  it('TEST-PUSH-API-001 every push route needs a signed-in user', async () => {
    const anon = createTestApp({});
    expect((await request(anon).get('/v1/me/push-config')).status).toBe(401);
    expect((await request(anon).get('/v1/me/push-subscriptions')).status).toBe(401);
    expect((await request(anon).post('/v1/me/push-subscriptions').send({})).status).toBe(401);
    expect((await request(anon).delete('/v1/me/push-subscriptions/psb_1')).status).toBe(401);
  });

  it('TEST-PUSH-API-002 subscribing needs an Idempotency-Key', async () => {
    const res = await request(app())
      .post('/v1/me/push-subscriptions')
      .send({ endpoint: 'https://push.example.test/1', keys: KEYS });
    expect(res.status).toBe(400);
    expect(code(res)).toBe('MALFORMED_REQUEST');
  });

  it('TEST-PUSH-API-003 an http endpoint, bad keys, an unknown field or a tenant id is 422', async () => {
    const bodies = [
      { endpoint: 'http://push.example.test/1', keys: KEYS },
      { endpoint: 'https://push.example.test/1', keys: { p256dh: 'short', auth: KEYS.auth } },
      { endpoint: 'https://push.example.test/1', keys: { ...KEYS, auth: 'has spaces in it' } },
      { endpoint: 'https://push.example.test/1', keys: KEYS, tenantId: 'ten_other' },
      { endpoint: 'not a url', keys: KEYS },
    ];
    for (const body of bodies) {
      const res = await request(app())
        .post('/v1/me/push-subscriptions')
        .set('Idempotency-Key', 'idem-push-0001')
        .send(body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(code(res)).toBe('VALIDATION_ERROR');
    }
  });

  it('TEST-PUSH-API-004 push-config is off without VAPID keys, and gives only the public key when on', async () => {
    const off = await request(app()).get('/v1/me/push-config');
    expect(off.body).toEqual({ enabled: false, vapidPublicKey: null });
    Object.assign(process.env, VAPID_ENV);
    const on = await request(app()).get('/v1/me/push-config');
    expect(on.body).toEqual({ enabled: true, vapidPublicKey: VAPID_ENV.VAPID_PUBLIC_KEY });
    expect(JSON.stringify(on.body)).not.toContain(VAPID_ENV.VAPID_PRIVATE_KEY);
  });

  it('TEST-PUSH-005 VAPID needs all three variables and a mailto: or https: subject', () => {
    expect(readVapidConfig(VAPID_ENV)).not.toBeNull();
    expect(readVapidConfig({ ...VAPID_ENV, VAPID_PRIVATE_KEY: '' })).toBeNull();
    expect(readVapidConfig({ ...VAPID_ENV, VAPID_SUBJECT: 'push@example.com' })).toBeNull();
    expect(readVapidConfig({ ...VAPID_ENV, VAPID_SUBJECT: 'https://crm.example.com' })).not.toBeNull();
  });
});

describe('P3-02 push: who is told and what it says', () => {
  const noLookup = async () => {
    throw new Error('should not look up');
  };

  it('TEST-PUSH-006 a lead assigned to a person pushes to them; a lead routed to a queue pushes to nobody', async () => {
    const [n] = await pushNoticesFor(
      event('lead.assigned', { ownerUserId: 'usr_rm', fullName: 'Sunita Synthetic' }),
      noLookup,
    );
    expect(n!.userId).toBe('usr_rm');
    expect(n!.payload.deepLink).toBe('/leads/lead_1');
    expect(PushPayloadSchema.parse(n!.payload)).toBeTruthy();
    expect(JSON.stringify(n!.payload)).not.toContain('Sunita'); // the lock screen never shows the name
    expect(await pushNoticesFor(event('lead.assigned', { ownerQueueId: 'que_1' }), noLookup)).toEqual([]);
  });

  it('TEST-PUSH-007 a lender case status change pushes to the application RM; a new DRAFT or an unchanged status does not', async () => {
    const lookup = vi.fn(async () => 'usr_rm');
    const data = {
      lenderCaseId: 'lcs_1',
      applicationId: 'app_1',
      fromStatus: 'SUBMITTED',
      toStatus: 'SANCTIONED',
    };
    const [n] = await pushNoticesFor(event('lender_case.state_changed', data, 'lcs_1'), lookup);
    expect(lookup).toHaveBeenCalledWith('app_1');
    expect(n).toMatchObject({
      userId: 'usr_rm',
      payload: {
        title: 'Lender case update',
        body: 'A lender case moved to sanctioned.',
        deepLink: '/applications/app_1',
      },
    });
    for (const d of [
      { ...data, fromStatus: null, toStatus: 'DRAFT' },
      { ...data, fromStatus: 'SANCTIONED' },
    ]) {
      expect(await pushNoticesFor(event('lender_case.state_changed', d, 'lcs_1'), noLookup)).toEqual([]);
    }
    expect(await pushNoticesFor(event('lender_case.state_changed', data), async () => null)).toEqual([]);
  });

  it('TEST-PUSH-010 the Assign action (toUserId) and a new lead routed to a person push to the owner; a queue pushes to nobody', async () => {
    // The payloads exactly as lead-service writes them.
    for (const [type, data] of [
      ['lead.assigned', { leadId: 'lead_1', toUserId: 'usr_rm' }],
      ['lead.reassigned', { leadId: 'lead_1', toUserId: 'usr_rm' }],
      ['lead.created', { leadId: 'lead_1', branchId: 'br_1', ownerUserId: 'usr_rm', ownerQueueId: null }],
    ] as const) {
      const notices = await pushNoticesFor(event(type, data), noLookup);
      expect(
        notices.map((n) => n.userId),
        type,
      ).toEqual(['usr_rm']);
      expect(notices[0]!.payload.deepLink).toBe('/leads/lead_1');
    }
    for (const [type, data] of [
      ['lead.reassigned', { leadId: 'lead_1', toQueueId: 'que_1' }],
      ['lead.created', { leadId: 'lead_1', ownerUserId: null, ownerQueueId: 'que_1' }],
    ] as const) {
      expect(await pushNoticesFor(event(type, data), noLookup), type).toEqual([]);
    }
  });

  it('TEST-PUSH-011 a lender case event that names no application finds it from the case', async () => {
    const caseApp = vi.fn(async () => 'app_1');
    const data = { lenderCaseId: 'lcs_1', fromStatus: 'PACKAGE_READY', toStatus: 'SUBMITTED' };
    const [n] = await pushNoticesFor(
      event('lender_case.state_changed', data, 'lcs_1'),
      async () => 'usr_rm',
      caseApp,
    );
    expect(caseApp).toHaveBeenCalledWith('lcs_1');
    expect(n).toMatchObject({
      userId: 'usr_rm',
      payload: { deepLink: '/applications/app_1', tag: 'lender-case-lcs_1' },
    });
    expect(
      await pushNoticesFor(event('lender_case.state_changed', data, 'lcs_1'), noLookup, async () => null),
    ).toEqual([]);
  });

  it('TEST-PUSH-008 other events push nothing, and with push off the subscriber touches nothing', async () => {
    expect(await pushNoticesFor(event('task.created', { ownerUserId: 'usr_rm' }), noLookup)).toEqual([]);
    const withTenantTx = vi.fn();
    const sub = createPushSubscriber(
      { txRunner: { withTenantTx } as never, ids: { next: () => 'pdl_1' } },
      null,
    );
    await sub({} as RequestContext, event('lead.assigned', { ownerUserId: 'usr_rm' }));
    expect(withTenantTx).not.toHaveBeenCalled();
  });

  it('TEST-PUSH-009 web-push outcomes: accepted is SENT, 404 and 410 are GONE, anything else FAILED', async () => {
    const t = webPushTransport({ publicKey: 'p', privateKey: 'k', subject: 'mailto:push@example.com' });
    const target = { endpoint: 'https://push.example.test/1', ...KEYS };
    const payload = { title: 'T', deepLink: '/leads/x', tag: 'lead-x' };
    webpushSend.mockResolvedValueOnce({ statusCode: 201 });
    expect(await t.send(target, payload)).toBe('SENT');
    expect(webpushSend.mock.calls[0]![1]).toBe(JSON.stringify(payload));
    for (const [statusCode, outcome] of [
      [410, 'GONE'],
      [404, 'GONE'],
      [500, 'FAILED'],
      [undefined, 'FAILED'],
    ] as const) {
      webpushSend.mockRejectedValueOnce(Object.assign(new Error('push refused'), { statusCode }));
      expect(await t.send(target, payload)).toBe(outcome);
    }
  });
});
