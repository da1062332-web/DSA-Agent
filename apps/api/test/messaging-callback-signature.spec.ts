// P3-03: the generic provider callback (API-MSG-005, POST /public/v1/webhooks/messaging/:provider/:connectionPathId) used to require that a
// signature header was PRESENT when its connection had a signing secret, and never checked what it said. It now checks it: the hex HMAC-SHA256
// of the exact bytes received, keyed with the connection's secret. Synthetic secrets and ids only.
import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TxRunner } from '@dsa/contracts';
import { errorHandler } from '../src/http/error-handler';
import { MessagingService } from '../src/modules/crm/messaging/messaging-service';
import { createPublicMessagingRouter } from '../src/modules/crm/messaging/router';
import { createTestDeps } from './support/fake-auth';

const TENANT = 'ten_01JTESTTENANT00000000000000';
const SECRET = 'whsec_synthetic_secret_for_tests_only';
const PAYLOAD = {
  eventId: 'wh_evt_sig_001',
  providerMessageId: 'pmsg_sig_001',
  status: 'DELIVERED',
  timestamp: '2026-11-30T10:00:00.000Z',
};
const hmac = (secret: string, body: string) => crypto.createHmac('sha256', secret).update(body).digest('hex');

const dummyTxRunner: TxRunner = {
  async withTenantTx() {
    throw new Error('No TxRunner in unit tests');
  },
};

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(
    '/public/v1',
    createPublicMessagingRouter(createTestDeps({ txRunner: dummyTxRunner }), new MessagingService()),
  );
  app.use(errorHandler());
  return app;
}

const post = (app: express.Express, path: string, body: unknown, signature?: string) => {
  const req = request(app).post(path).type('json');
  if (signature !== undefined) req.set('x-provider-signature', signature);
  return req.send(JSON.stringify(body));
};

describe('P3-03 the signature of a generic provider callback is checked, not only required', () => {
  beforeEach(() => {
    MessagingService.resetMemoryStore();
    MessagingService.registerPublicEntry({
      connectionPathId: 'conn_signed',
      tenantId: TENANT,
      provider: 'TEST_SES',
      connectionId: 'conn_signed',
      signingSecret: SECRET,
      status: 'ACTIVE',
    });
  });

  it('TEST-MSG-WA-100 a callback signed with the connection secret is accepted, with or without the sha256= prefix, in any letter case', async () => {
    const app = makeApp();
    const signature = hmac(SECRET, JSON.stringify(PAYLOAD));
    for (const header of [signature, `sha256=${signature}`, signature.toUpperCase()]) {
      const res = await post(app, '/public/v1/webhooks/messaging/TEST_SES/conn_signed', PAYLOAD, header);
      expect(res.status, header).toBe(200);
      expect(res.body).toMatchObject({ received: true, processed: true });
    }
  });

  it('TEST-MSG-WA-101 a missing signature, a wrong one, one made with another secret, and a body changed after signing are all refused with 403', async () => {
    const app = makeApp();
    const path = '/public/v1/webhooks/messaging/TEST_SES/conn_signed';
    const good = hmac(SECRET, JSON.stringify(PAYLOAD));
    const cases: Array<[string, string | undefined, unknown]> = [
      ['missing', undefined, PAYLOAD],
      ['empty', '', PAYLOAD],
      ['garbage', 'not-a-signature', PAYLOAD],
      ['wrong length', good.slice(0, 20), PAYLOAD],
      ['another secret', hmac('another-secret', JSON.stringify(PAYLOAD)), PAYLOAD],
      ['tampered body', good, { ...PAYLOAD, status: 'FAILED' }],
    ];
    for (const [name, signature, body] of cases) {
      const res = await post(app, path, body, signature);
      expect(res.status, name).toBe(403);
      expect(res.body.error.code, name).toBe('FORBIDDEN');
      expect(JSON.stringify(res.body), name).not.toContain(SECRET);
    }
  });

  it('TEST-MSG-WA-102 (9.1.2 AUD-007) a connection with no signing secret takes no callback at all, unsigned or with any signature: 403', async () => {
    MessagingService.registerPublicEntry({
      connectionPathId: 'conn_nosecret',
      tenantId: TENANT,
      provider: 'TEST_SES',
      connectionId: 'conn_nosecret',
      status: 'ACTIVE',
    });
    const app = makeApp();
    const path = '/public/v1/webhooks/messaging/TEST_SES/conn_nosecret';
    for (const signature of [
      undefined,
      '',
      'anything',
      hmac('', JSON.stringify(PAYLOAD)),
      hmac(SECRET, JSON.stringify(PAYLOAD)),
    ]) {
      const res = await post(app, path, PAYLOAD, signature);
      expect(res.status, String(signature)).toBe(403);
      expect(res.body.error.code, String(signature)).toBe('FORBIDDEN');
    }
  });

  it('TEST-MSG-WA-105 (9.1.2 AUD-007) a refused callback changes nothing: the same event, correctly signed afterwards, is processed fresh', async () => {
    const app = makeApp();
    const path = '/public/v1/webhooks/messaging/TEST_SES/conn_signed';
    const forged = { ...PAYLOAD, eventId: 'wh_evt_forged_001' };
    expect((await post(app, path, forged, 'forged')).status).toBe(403);
    const res = await post(app, path, forged, hmac(SECRET, JSON.stringify(forged)));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ received: true, processed: true, deduplicated: false });
  });

  it('TEST-MSG-WA-106 (9.1.2 AUD-007) every refusal reads the same, so a caller cannot tell a missing secret from a wrong signature', async () => {
    MessagingService.registerPublicEntry({
      connectionPathId: 'conn_nosecret',
      tenantId: TENANT,
      provider: 'TEST_SES',
      connectionId: 'conn_nosecret',
      status: 'ACTIVE',
    });
    const app = makeApp();
    const messages = new Set<string>();
    for (const [path, signature] of [
      ['/public/v1/webhooks/messaging/TEST_SES/conn_nosecret', undefined],
      ['/public/v1/webhooks/messaging/TEST_SES/conn_signed', undefined],
      ['/public/v1/webhooks/messaging/TEST_SES/conn_signed', 'wrong'],
    ] as const) {
      const res = await post(app, path, PAYLOAD, signature);
      expect(res.status).toBe(403);
      messages.add(res.body.error.message);
    }
    expect(messages.size).toBe(1);
  });

  it('TEST-MSG-WA-103 an unknown path or the wrong provider for a path is still 404, signed or not', async () => {
    const app = makeApp();
    const signature = hmac(SECRET, JSON.stringify(PAYLOAD));
    expect(
      (await post(app, '/public/v1/webhooks/messaging/TEST_SES/conn_unknown', PAYLOAD, signature)).status,
    ).toBe(404);
    expect(
      (await post(app, '/public/v1/webhooks/messaging/OTHER_PROVIDER/conn_signed', PAYLOAD, signature))
        .status,
    ).toBe(404);
  });

  it('TEST-MSG-WA-104 a Twilio callback with no WhatsApp provider configured is a 401 and nothing else, whatever it carries', async () => {
    const res = await request(makeApp())
      .post('/public/v1/webhooks/messaging/twilio/conn_signed')
      .type('form')
      .set('X-Twilio-Signature', 'anything')
      .send({ MessageSid: 'SM00000000000000000000000000000001', MessageStatus: 'delivered' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});
