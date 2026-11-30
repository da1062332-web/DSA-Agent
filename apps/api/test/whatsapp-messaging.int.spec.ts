// P3-03 WhatsApp provider and templates, against a real PostgreSQL (Testcontainers) with a FAKE Twilio. The whole API runs as in production
// (createProductionDeps), except that the WhatsApp port talks to a registry whose Twilio adapter answers from a scripted fetch. No network
// call is made. Synthetic data only: the numbers, names and ids below are invented.
import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { TwilioAdapter } from '../src/modules/integrations/providers/twilio-adapter';
import { twilioSignature, type TwilioFetch } from '../src/modules/integrations/providers/twilio-whatsapp';
import { DevelopmentVaultAdapter } from '../src/modules/integrations/vault-port';
import { createWhatsAppProviderPort } from '../src/modules/integrations/whatsapp-port';

const ACCOUNT_SID = 'AC00000000000000000000000000000001';
const AUTH_TOKEN = 'twilio-int-token-0001';
const FROM = '+14155238886';
const CALLBACK_URL = 'https://api.example.test/public/v1/webhooks/messaging/twilio/ignored-by-the-check';
const HX_APPROVED = 'HX00000000000000000000000000000001';
const MOBILE = '9876543210';
const MOBILE_E164 = '+919876543210';

let env: IsolationEnv;
let admin: IsolationEnv['admin'];
const vault = new DevelopmentVaultAdapter();

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}
let sent: Sent[] = [];
let queued: Array<(url: string, init: Sent) => { status: number; body?: string } | Error> = [];
let sidCounter = 0;
let approvalAnswer: { status: number; body: string } = {
  status: 200,
  body: JSON.stringify({ whatsapp: { status: 'approved' } }),
};

/** The fake Twilio. A queued reply is used once, in order; otherwise a send is accepted and an approval lookup answers `approvalAnswer`. */
const fakeFetch: TwilioFetch = async (url, init) => {
  const call: Sent = { url, method: init.method, headers: init.headers, body: init.body };
  sent.push(call);
  const next = queued.shift();
  if (next) {
    const reply = next(url, call);
    if (reply instanceof Error) throw reply;
    return { status: reply.status, text: async () => reply.body ?? '{}' };
  }
  if (init.method === 'GET') return { status: approvalAnswer.status, text: async () => approvalAnswer.body };
  sidCounter += 1;
  const sid = `SM${String(sidCounter).padStart(32, '0')}`;
  return { status: 201, text: async () => JSON.stringify({ sid, status: 'queued', error_code: null }) };
};

const timeout = () => Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });

/** A zone where it is now 12:00, so the send-guard's quiet hours (21:00 to 09:00 local) never block a test. */
function noonZone(): string {
  const utcHour = new Date().getUTCHours();
  const offset = ((((12 - utcHour + 12) % 24) + 24) % 24) - 12; // -12 .. +11
  if (offset === 0) return 'UTC';
  return `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}

let counter = 0;
const uid = (prefix: string) => `${prefix}_wa_${Date.now().toString(36)}${(counter += 1)}`;

async function seedCustomer(
  tenantId: string,
  branchId: string,
  userId: string,
  id = uid('cust'),
): Promise<string> {
  await admin.query(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic WhatsApp Customer', $3, $4, $4)`,
    [id, tenantId, branchId, userId],
  );
  return id;
}

async function seedConsent(
  tenantId: string,
  subjectId: string,
  userId: string,
  purpose: 'CONTACT' | 'MARKETING',
) {
  const id = uid('cnst');
  await admin.query(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
     values ($1, $2, 'CUSTOMER', $3, $4, 'V1', 'IN_PERSON', $5, now())`,
    [id, tenantId, subjectId, purpose, userId],
  );
  return id;
}

async function seedTemplate(
  tenantId: string,
  userId: string,
  over: { code?: string; channel?: string; providerTemplateId?: string | null; providerStatus?: string } = {},
): Promise<{ id: string; code: string }> {
  const id = uid('tmpl');
  const code = over.code ?? `wa-sanctioned-${counter}`;
  await admin.query(
    `insert into app.message_template (id, tenant_id, code, channel, language, category, body, variables, provider_template_id, version,
                                       status, provider_status, created_by, updated_by)
     values ($1, $2, $3, $4, 'en', 'TRANSACTIONAL', 'Hi {{name}}, your loan of {{amount}} is sanctioned.',
             '[{"name":"name","required":true},{"name":"amount","required":true}]'::jsonb, $5, 1, 'APPROVED', $6, $7, $7)`,
    [
      id,
      tenantId,
      code,
      over.channel ?? 'WHATSAPP',
      over.providerTemplateId === undefined ? HX_APPROVED : over.providerTemplateId,
      over.providerStatus ?? 'APPROVED',
      userId,
    ],
  );
  return { id, code };
}

const sendBody = (subjectId: string, templateCode: string, mobile = MOBILE) => ({
  subjectType: 'CUSTOMER',
  subjectId,
  channel: 'WHATSAPP',
  templateCode,
  recipient: { mobile },
  variables: { name: 'Asha', amount: '5,00,000' },
});

let webhookPath = '';

beforeAll(async () => {
  env = await startIsolationEnv();
  admin = env.admin;
  for (const t of [env.A, env.B]) {
    vault.setSecret(`vault://tenants/${t.tenantId}/sandbox/twilio/credentials`, {
      accountSid: ACCOUNT_SID,
      authToken: AUTH_TOKEN,
    });
  }
  const registry = new IntegrationRegistry(vault, { nodeEnv: () => 'test' });
  registry.registerAdapter(new TwilioAdapter({ nodeEnv: () => 'test', fetchImpl: fakeFetch }));
  env.deps.whatsappPort = createWhatsAppProviderPort({ registry });
  await admin.query(`update app.tenant set timezone = $1 where id in ($2, $3)`, [
    noonZone(),
    env.A.tenantId,
    env.B.tenantId,
  ]);
}, 300_000);

afterAll(async () => {
  await env?.stop();
});

beforeEach(() => {
  sent = [];
  queued = [];
  approvalAnswer = { status: 200, body: JSON.stringify({ whatsapp: { status: 'approved' } }) };
});

const configure = (tenant: typeof env.A, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE', etag?: string) => {
  const req = request(env.appAs(tenant, ['integration.manage', 'integration.read']))
    .put('/v1/integrations/TWILIO')
    .send({
      capability: 'MESSAGING.WHATSAPP',
      environment: 'SANDBOX',
      credentialRef: `vault://tenants/${tenant.tenantId}/sandbox/twilio/credentials`,
      config: { whatsappFrom: FROM, statusCallbackUrl: CALLBACK_URL },
      status,
    });
  return etag ? req.set('If-Match', etag) : req;
};

const postSend = (subjectId: string, templateCode: string, mobile = MOBILE, tenant = env.A) =>
  request(env.appAs(tenant, ['message.send']))
    .post('/v1/messages')
    .set('Idempotency-Key', `idem_${uid('k')}`)
    .send(sendBody(subjectId, templateCode, mobile));

const callback = (params: Record<string, string>, opts: { path?: string; signature?: string } = {}) => {
  const signature = opts.signature ?? twilioSignature(AUTH_TOKEN, CALLBACK_URL, params);
  return request(env.anonymousApp())
    .post(opts.path ?? webhookPath)
    .type('form')
    .set('X-Twilio-Signature', signature)
    .send(params);
};

const messageRow = async (id: string) =>
  (await admin.query(`select * from app.message where id = $1`, [id])).rows[0];

describe('P3-03 WhatsApp provider and templates (real database, fake Twilio)', () => {
  let customer: string;
  let template: { id: string; code: string };

  beforeAll(async () => {
    const a = env.A;
    customer = await seedCustomer(a.tenantId, a.branchId, a.userIds[0]);
    await seedConsent(a.tenantId, customer, a.userIds[0], 'CONTACT');
    template = await seedTemplate(a.tenantId, a.userIds[0], { code: 'wa-sanctioned' });
  });

  it('TEST-MSG-WA-001 configuring a WhatsApp connection creates its callback path, reports it, and keeps it on every later save', async () => {
    const created = await configure(env.A);
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body.webhookPath).toMatch(
      /^\/public\/v1\/webhooks\/messaging\/twilio\/wa_[A-Za-z0-9_-]{24}$/,
    );
    webhookPath = created.body.webhookPath;

    const rows = await admin.query(
      `select connection_path_id, status, kind, signing_secret from app.public_entry_index where tenant_id = $1 and connection_id = $2`,
      [env.A.tenantId, created.body.id],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ status: 'ACTIVE', kind: 'WEBHOOK', signing_secret: null });

    const read = await request(env.appAs(env.A, ['integration.read'])).get(
      '/v1/integrations/TWILIO?capability=MESSAGING.WHATSAPP',
    );
    expect(read.body.webhookPath).toBe(webhookPath);

    const again = await configure(env.A, 'ACTIVE', String(created.body.lockVersion));
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.webhookPath).toBe(webhookPath);
    expect(
      (
        await admin.query(
          `select count(*)::int as n from app.public_entry_index where tenant_id = $1 and kind = 'WEBHOOK'`,
          [env.A.tenantId],
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('TEST-MSG-WA-002 a provider-approved template is sent as a template to the E.164 number, with the variables in order and the callback URL', async () => {
    const res = await postSend(customer, template.code);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      status: 'QUEUED',
      provider: 'TWILIO',
      channel: 'WHATSAPP',
      direction: 'OUTBOUND',
    });
    expect(res.body.providerMessageId).toMatch(/^SM\d{32}$/);

    expect(sent).toHaveLength(1);
    const call = sent[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json`);
    expect(call.headers.authorization).toBe(
      `Basic ${Buffer.from(`${ACCOUNT_SID}:${AUTH_TOKEN}`).toString('base64')}`,
    );
    const form = new URLSearchParams(call.body);
    expect(form.get('To')).toBe(`whatsapp:${MOBILE_E164}`);
    expect(form.get('From')).toBe(`whatsapp:${FROM}`);
    expect(form.get('ContentSid')).toBe(HX_APPROVED);
    expect(JSON.parse(form.get('ContentVariables')!)).toEqual({ '1': 'Asha', '2': '5,00,000' });
    expect(form.get('StatusCallback')).toBe(CALLBACK_URL);
    expect(form.get('Body')).toBeNull();

    const row = await messageRow(res.body.id);
    expect(row.recipient_hash).toBe(crypto.createHash('sha256').update(MOBILE_E164).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(MOBILE);
    expect(row.status_history[0].status).toBe('QUEUED');
    const audit = await admin.query(`select action from app.audit_event where entity_id = $1`, [res.body.id]);
    expect(audit.rows.map((r) => r.action)).toContain('message.sent');
  });

  it('TEST-MSG-WA-003 a template the provider has not approved, or without a provider template id, is blocked and nothing is sent', async () => {
    const pending = await seedTemplate(env.A.tenantId, env.A.userIds[0], { providerStatus: 'PENDING' });
    const noId = await seedTemplate(env.A.tenantId, env.A.userIds[0], { providerTemplateId: null });
    for (const t of [pending, noId]) {
      const res = await postSend(customer, t.code);
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.error.code).toBe('SEND_BLOCKED');
      expect(res.body.error.details[0].issue).toBe('TEMPLATE_NOT_APPROVED');
    }
    expect(sent).toHaveLength(0);
  });

  it('TEST-MSG-WA-004 a tenant with no WhatsApp connection is blocked as PROVIDER_NOT_CONFIGURED', async () => {
    const b = env.B;
    const cust = await seedCustomer(b.tenantId, b.branchId, b.userIds[0]);
    await seedConsent(b.tenantId, cust, b.userIds[0], 'CONTACT');
    const t = await seedTemplate(b.tenantId, b.userIds[0]);
    const res = await postSend(cust, t.code, MOBILE, b);
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.details[0].issue).toBe('PROVIDER_NOT_CONFIGURED');
    expect(sent).toHaveLength(0);
  });

  it('TEST-MSG-WA-005 a refusal is a FAILED message with its reason, and a timeout is OUTCOME_UNKNOWN and is never sent twice', async () => {
    queued.push(() => ({ status: 400, body: JSON.stringify({ code: 21211, message: 'invalid number' }) }));
    const refused = await postSend(customer, template.code, '9876500005');
    expect(refused.status, JSON.stringify(refused.body)).toBe(201);
    expect(refused.body).toMatchObject({ status: 'FAILED', providerMessageId: null });
    expect(refused.body.statusHistory[0].reason).toBe('PROVIDER_REFUSED');

    queued.push(() => ({ status: 429, body: '{}' }));
    const limited = await postSend(customer, template.code, '9876500005');
    expect(limited.body.statusHistory[0].reason).toBe('RATE_LIMITED');

    sent = [];
    queued.push(() => timeout());
    const unknown = await postSend(customer, template.code, '9876500005');
    expect(unknown.status).toBe(201);
    expect(unknown.body).toMatchObject({ status: 'FAILED', providerMessageId: null });
    expect(unknown.body.statusHistory[0].reason).toBe('OUTCOME_UNKNOWN');
    expect(sent).toHaveLength(1); // one attempt: a repeat could message the customer twice

    const audit = await admin.query(`select action from app.audit_event where entity_id = $1`, [
      unknown.body.id,
    ]);
    expect(audit.rows.map((r) => r.action)).toContain('message.send_failed');
  });

  it('TEST-MSG-WA-006 receipts move a message forward only, once per event; a bad signature, path or tampered body changes nothing', async () => {
    const sentRes = await postSend(customer, template.code, '9876500006');
    const sid = sentRes.body.providerMessageId as string;
    const id = sentRes.body.id as string;

    const delivered = await callback({ MessageSid: sid, MessageStatus: 'delivered' });
    expect(delivered.status, JSON.stringify(delivered.body)).toBe(200);
    expect(delivered.body).toEqual({ received: true, processed: true, duplicate: false });
    expect((await messageRow(id)).status).toBe('DELIVERED');

    const read = await callback({ MessageSid: sid, MessageStatus: 'read' });
    expect(read.body.processed).toBe(true);
    expect((await messageRow(id)).status).toBe('READ');

    // A late "delivered" after "read" is a different event but never moves the status back.
    const late = await callback({ MessageSid: sid, MessageStatus: 'sent' });
    expect(late.body).toMatchObject({ processed: false, duplicate: false });
    expect((await messageRow(id)).status).toBe('READ');

    // The same event again is a duplicate.
    const repeat = await callback({ MessageSid: sid, MessageStatus: 'read' });
    expect(repeat.body).toEqual({ received: true, processed: false, duplicate: true });

    const history = (await messageRow(id)).status_history.map((h: { status: string }) => h.status);
    expect(history).toEqual(['QUEUED', 'DELIVERED', 'READ']);

    const before = (await messageRow(id)).lock_version;
    const params = { MessageSid: sid, MessageStatus: 'failed', ErrorCode: '30008' };
    const wrong = await callback(params, { signature: 'AAAA' });
    expect(wrong.status).toBe(401);
    const tampered = await callback(params, {
      signature: twilioSignature(AUTH_TOKEN, CALLBACK_URL, { ...params, ErrorCode: '30007' }),
    });
    expect(tampered.status).toBe(401);
    const noHeader = await request(env.anonymousApp()).post(webhookPath).type('form').send(params);
    expect(noHeader.status).toBe(401);
    const unknownPath = await callback(params, {
      path: '/public/v1/webhooks/messaging/twilio/wa_does_not_exist_00000',
    });
    expect(unknownPath.status).toBe(401);
    expect((await messageRow(id)).lock_version).toBe(before);
    expect(
      (
        await admin.query(`select count(*)::int as n from app.inbound_webhook where provider_event_id = $1`, [
          `${sid}:failed`,
        ])
      ).rows[0].n,
    ).toBe(0);
  });

  it('TEST-MSG-WA-007 one tenant callback never touches another tenant message that has the same provider message id', async () => {
    const sentRes = await postSend(customer, template.code, '9876500007');
    const sid = sentRes.body.providerMessageId as string;
    const b = env.B;
    const tb = await seedTemplate(b.tenantId, b.userIds[0]);
    const idB = uid('msg');
    await admin.query(
      `insert into app.message (id, tenant_id, direction, channel, subject_type, subject_id, template_version_id, recipient_hash, recipient_masked,
                                provider, provider_message_id, status, created_by, updated_by)
       values ($1, $2, 'OUTBOUND', 'WHATSAPP', 'CUSTOMER', 'cust_b_other', $3, $4, '+919****210', 'TWILIO', $5, 'SENT', 'iso', 'iso')`,
      [idB, b.tenantId, tb.id, 'b'.repeat(64), sid],
    );
    const res = await callback({ MessageSid: sid, MessageStatus: 'delivered' });
    expect(res.body.processed).toBe(true);
    expect((await messageRow(idB)).status).toBe('SENT');
    expect((await messageRow(sentRes.body.id)).status).toBe('DELIVERED');
  });

  it('TEST-MSG-WA-008 a reply is stored redacted and kept in the thread; no number and no raw text reach inbound_webhook', async () => {
    const cust = await seedCustomer(env.A.tenantId, env.A.branchId, env.A.userIds[0]);
    await seedConsent(env.A.tenantId, cust, env.A.userIds[0], 'CONTACT');
    const mobile = '9123456780';
    await postSend(cust, template.code, mobile).then((r) => expect(r.status).toBe(201));

    const sid = `SM${'r'.repeat(32)}`;
    const text = 'My PAN is ABCDE1234F and my account 123456789012 thanks';
    // Everything the server writes to the console while it reads the reply is collected, to prove none of it carries the number or the text.
    const logged: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      }),
    );
    let res: Awaited<ReturnType<typeof callback>>;
    try {
      res = await callback({
        MessageSid: sid,
        From: `whatsapp:+91${mobile}`,
        To: `whatsapp:${FROM}`,
        Body: text,
        ProfileName: 'Asha K',
      });
      // A refused callback is logged by the error handler too: its log line must carry no body either.
      await callback({ MessageSid: sid, From: `whatsapp:+91${mobile}`, Body: text }, { signature: 'wrong' });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.processed).toBe(true);
    const everything = logged.join('\n');
    for (const secret of [mobile, 'ABCDE1234F', '123456789012', 'Asha K', AUTH_TOKEN, 'My PAN']) {
      expect(everything, secret).not.toContain(secret);
    }

    const list = await request(env.appAs(env.A, ['message.send', 'customer.read'])).get(
      `/v1/messages?subjectType=CUSTOMER&subjectId=${cust}&channel=WHATSAPP`,
    );
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const inbound = list.body.data.find((m: { direction: string }) => m.direction === 'INBOUND');
    expect(inbound).toMatchObject({ channel: 'WHATSAPP', status: 'DELIVERED', templateVersionId: null });
    expect(inbound.bodyRedacted).toBe('My PAN is [REDACTED] and my account [REDACTED] thanks');

    const kept = await admin.query(
      `select payload::text as p from app.inbound_webhook where provider_event_id = $1`,
      [sid],
    );
    expect(kept.rows[0].p).not.toContain('ABCDE1234F');
    expect(kept.rows[0].p).not.toContain('123456789012');
    expect(kept.rows[0].p).not.toContain(mobile);
    expect(kept.rows[0].p).not.toContain('Asha K');
    const stored = await admin.query(`select * from app.message where provider_message_id = $1`, [sid]);
    expect(JSON.stringify(stored.rows[0])).not.toContain(mobile);
  });

  it('TEST-MSG-WA-009 every STOP word writes the opt-out, withdraws the consents, audits it, and blocks the next send', async () => {
    const words = ['STOP', 'stop', 'STOPALL', 'Unsubscribe', 'cancel', 'END', 'quit', 'S T O P', 'Stop.'];
    for (const [i, word] of words.entries()) {
      const a = env.A;
      const cust = await seedCustomer(a.tenantId, a.branchId, a.userIds[0]);
      const contact = await seedConsent(a.tenantId, cust, a.userIds[0], 'CONTACT');
      const marketing = await seedConsent(a.tenantId, cust, a.userIds[0], 'MARKETING');
      const mobile = `98000000${String(i).padStart(2, '0')}`;
      expect((await postSend(cust, template.code, mobile)).status).toBe(201);

      const sid = `SM${String(i).padStart(2, '0')}${'s'.repeat(30)}`;
      const res = await callback({
        MessageSid: sid,
        From: `whatsapp:+91${mobile}`,
        To: `whatsapp:${FROM}`,
        Body: word,
      });
      expect(res.body, word).toMatchObject({ received: true, processed: true });

      const hash = crypto.createHash('sha256').update(`+91${mobile}`).digest('hex');
      const optOut = await admin.query(
        `select * from app.message_opt_out where tenant_id = $1 and recipient_hash = $2`,
        [a.tenantId, hash],
      );
      expect(optOut.rows, word).toHaveLength(1);
      expect(optOut.rows[0]).toMatchObject({
        channel: 'WHATSAPP',
        source: 'REPLY_STOP',
        subject_type: 'CUSTOMER',
        subject_id: cust,
      });

      const consents = await admin.query(
        `select id, status, withdrawn_by, withdrawal_reason from app.consent_record where id = any($1)`,
        [[contact, marketing]],
      );
      expect(
        consents.rows.map((r) => r.status),
        word,
      ).toEqual(['WITHDRAWN', 'WITHDRAWN']);
      expect(consents.rows[0].withdrawal_reason).toBe('Customer replied STOP on WhatsApp');

      const audit = await admin.query(
        `select action from app.audit_event where tenant_id = $1 and entity_id = $2`,
        [a.tenantId, cust],
      );
      expect(
        audit.rows.map((r) => r.action),
        word,
      ).toContain('message.opt_out');
      const outbox = await admin.query(
        `select event_type from app.outbox_event where tenant_id = $1 and subject_id = $2`,
        [a.tenantId, cust],
      );
      expect(
        outbox.rows.map((r) => r.event_type),
        word,
      ).toEqual(expect.arrayContaining(['message.opted_out', 'consent.withdrawn']));

      const blocked = await postSend(cust, template.code, mobile);
      expect(blocked.status, word).toBe(422);
      expect(blocked.body.error.details[0].issue, word).toBe('OPT_OUT_CHANNEL');
    }
  });

  it('TEST-MSG-WA-010 a sentence that only contains the word stop, or a reply from an unknown number, is not an opt-out; a STOP from an unknown number still blocks that number', async () => {
    const cust = await seedCustomer(env.A.tenantId, env.A.branchId, env.A.userIds[0]);
    const contact = await seedConsent(env.A.tenantId, cust, env.A.userIds[0], 'CONTACT');
    const mobile = '9777000001';
    await postSend(cust, template.code, mobile);
    const chat = await callback({
      MessageSid: `SM${'c'.repeat(32)}`,
      From: `whatsapp:+91${mobile}`,
      Body: 'please stop calling at night',
    });
    expect(chat.body.processed).toBe(true);
    expect(
      (await admin.query(`select status from app.consent_record where id = $1`, [contact])).rows[0].status,
    ).toBe('ACTIVE');

    // A number nobody has messaged: kept as an inbound_webhook row only.
    const unknown = await callback({
      MessageSid: `SM${'u'.repeat(32)}`,
      From: 'whatsapp:+919000000099',
      Body: 'hello',
    });
    expect(unknown.body.processed).toBe(true);
    expect(
      (
        await admin.query(`select count(*)::int as n from app.message where provider_message_id = $1`, [
          `SM${'u'.repeat(32)}`,
        ])
      ).rows[0].n,
    ).toBe(0);

    // STOP from a number with no earlier message: no subject, but the number is blocked from now on.
    const stop = await callback({
      MessageSid: `SM${'v'.repeat(32)}`,
      From: 'whatsapp:+919000000099',
      Body: 'STOP',
    });
    expect(stop.body.processed).toBe(true);
    const later = await seedCustomer(env.A.tenantId, env.A.branchId, env.A.userIds[0]);
    await seedConsent(env.A.tenantId, later, env.A.userIds[0], 'CONTACT');
    const blocked = await postSend(later, template.code, '9000000099');
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.details[0].issue).toBe('OPT_OUT_CHANNEL');
  });

  it('TEST-MSG-WA-011 the template check records the provider answer, audits it, and a failed call changes nothing', async () => {
    const t = await seedTemplate(env.A.tenantId, env.A.userIds[0], { providerStatus: 'NOT_SUBMITTED' });
    const manage = () => request(env.appAs(env.A, ['message_template.manage']));

    const approved = await manage().post(`/v1/message-templates/${t.id}/provider-sync`);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ id: t.id, providerStatus: 'APPROVED', providerStatusReason: null });
    expect(approved.body.providerStatusAt).toEqual(expect.any(String));
    expect(sent[0]).toMatchObject({
      method: 'GET',
      url: `https://content.twilio.com/v1/Content/${HX_APPROVED}/ApprovalRequests`,
    });

    approvalAnswer = {
      status: 200,
      body: JSON.stringify({ whatsapp: { status: 'rejected', rejection_reason: 'INVALID_FORMAT' } }),
    };
    const rejected = await manage().post(`/v1/message-templates/${t.id}/provider-sync`);
    expect(rejected.body).toMatchObject({
      providerStatus: 'REJECTED',
      providerStatusReason: 'INVALID_FORMAT',
    });

    approvalAnswer = { status: 503, body: '{}' };
    const down = await manage().post(`/v1/message-templates/${t.id}/provider-sync`);
    expect(down.status).toBe(503);
    expect(
      (await admin.query(`select provider_status from app.message_template where id = $1`, [t.id])).rows[0]
        .provider_status,
    ).toBe('REJECTED');

    const audit = await admin.query(`select action from app.audit_event where entity_id = $1`, [t.id]);
    expect(audit.rows.filter((r) => r.action === 'message_template.provider_synced')).toHaveLength(2);

    // The immutable content is untouched, and the list shows the state.
    const list = await request(env.appAs(env.A, ['message.send'])).get(
      '/v1/message-templates?channel=WHATSAPP',
    );
    expect(list.body.data.find((x: { id: string }) => x.id === t.id)).toMatchObject({
      providerStatus: 'REJECTED',
      version: 1,
    });
  });

  it('TEST-MSG-WA-012 the template check refuses another tenant, a template without a provider id, an email template, and a caller without the permission', async () => {
    const mine = await seedTemplate(env.A.tenantId, env.A.userIds[0]);
    const noId = await seedTemplate(env.A.tenantId, env.A.userIds[0], { providerTemplateId: null });
    const email = await seedTemplate(env.A.tenantId, env.A.userIds[0], { channel: 'EMAIL' });
    const manageB = request(env.appAs(env.B, ['message_template.manage']));
    expect((await manageB.post(`/v1/message-templates/${mine.id}/provider-sync`)).status).toBe(404);

    const manageA = () => request(env.appAs(env.A, ['message_template.manage']));
    expect((await manageA().post(`/v1/message-templates/${noId.id}/provider-sync`)).status).toBe(422);
    expect((await manageA().post(`/v1/message-templates/${email.id}/provider-sync`)).status).toBe(422);
    expect((await manageA().post(`/v1/message-templates/tmpl_does_not_exist/provider-sync`)).status).toBe(
      404,
    );
    expect(
      (
        await request(env.appAs(env.A, ['message.send'])).post(
          `/v1/message-templates/${mine.id}/provider-sync`,
        )
      ).status,
    ).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it('TEST-MSG-WA-013 a deactivated connection stops its callback path and the send path', async () => {
    const read = await request(env.appAs(env.A, ['integration.read'])).get(
      '/v1/integrations/TWILIO?capability=MESSAGING.WHATSAPP',
    );
    const off = await configure(env.A, 'INACTIVE', String(read.body.lockVersion));
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.webhookPath).toBeNull();

    const res = await callback({ MessageSid: `SM${'z'.repeat(32)}`, MessageStatus: 'delivered' });
    expect(res.status).toBe(401);
    const blocked = await postSend(customer, template.code, '9876500013');
    expect(blocked.body.error.details[0].issue).toBe('PROVIDER_NOT_CONFIGURED');

    const on = await configure(env.A, 'ACTIVE', String(off.body.lockVersion));
    expect(on.body.webhookPath).toBe(webhookPath);
    expect((await callback({ MessageSid: `SM${'y'.repeat(32)}`, MessageStatus: 'delivered' })).status).toBe(
      200,
    );
  });

  it('TEST-MSG-WA-014 in a production runtime a development vault is refused: WhatsApp is not configured and nothing is sent', async () => {
    const prod = new IntegrationRegistry(vault, { nodeEnv: () => 'production' });
    prod.registerAdapter(new TwilioAdapter({ nodeEnv: () => 'production', fetchImpl: fakeFetch }));
    const port = createWhatsAppProviderPort({ registry: prod });
    const ctx = {
      principal: {
        kind: 'SERVICE' as const,
        id: 'SYSTEM:test',
        tenantId: env.A.tenantId,
        primaryBranchId: null,
        managedTeamMemberIds: [],
        queueIds: [],
        grants: [],
        authTime: null,
      },
      correlationId: 'corr_prod_guard',
      now: new Date(),
    };
    const configured = await env.deps.txRunner.withTenantTx(ctx, (tx) => port.isConfigured(tx, ctx));
    expect(configured).toBe(false); // only a PRODUCTION connection serves a production runtime, and there is none
    const outcome = await env.deps.txRunner.withTenantTx(ctx, (tx) =>
      port.sendTemplate(tx, ctx, {
        mobile: MOBILE,
        providerTemplateId: HX_APPROVED,
        language: 'en',
        variables: ['a', 'b'],
        correlationId: 'c1',
      }),
    );
    expect(outcome).toEqual({ kind: 'NOT_SENT', provider: null, reason: 'NO_ACTIVE_CONNECTION' });
    expect(sent).toHaveLength(0);
  });
});
