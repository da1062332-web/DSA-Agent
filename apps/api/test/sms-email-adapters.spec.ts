// P4-08: the Twilio SMS request and the Resend email adapter, with a scripted fetch. No network call is made. The request formats are the ones
// written in the headers of providers/twilio-sms.ts and providers/resend-email.ts (read from the vendors' documentation, not run against an
// account). Synthetic numbers and addresses only.
import { describe, expect, it } from 'vitest';
import { ResendAdapter } from '../src/modules/integrations/providers/resend-adapter';
import { TwilioAdapter } from '../src/modules/integrations/providers/twilio-adapter';
import type { TwilioFetch, WhatsAppFailureData } from '../src/modules/integrations/providers/twilio-whatsapp';

type Reply = { status: number; body?: string } | Error;
interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}
function scripted(reply: Reply) {
  const calls: Call[] = [];
  // Typed as the wider Twilio fetch (GET or POST, optional body): it also serves where the email adapter wants a POST-only fetch.
  const fetchImpl: TwilioFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ?? '' });
    if (reply instanceof Error) throw reply;
    return { status: reply.status, text: async () => reply.body ?? '{}' };
  };
  return { fetchImpl, calls };
}
const timeout = () =>
  Object.assign(new Error('boom asha@example.test +919876543210'), { name: 'TimeoutError' });

const TWILIO_CREDENTIALS = {
  accountSid: 'AC00000000000000000000000000000001',
  authToken: 'secret-auth-token-0001',
};
const SMS_CONFIG = { senderId: 'DSACRM', dltEntityId: '1101234567890123456' };
const SMS = {
  kind: 'SEND_SMS',
  mobile: '9876543210',
  body: 'Dear Asha, your loan application is sanctioned.',
  dltTemplateId: '1107161234567890123',
  correlationId: 'corr-sms-0001',
} as const;
const context = { correlationId: 'corr-sms-0001', tenantId: 'ten_a', environment: 'SANDBOX' as const };
const smsAccepted = {
  status: 201,
  body: JSON.stringify({ sid: 'SM00000000000000000000000000000009', status: 'queued' }),
};

function smsAdapter(reply: Reply, nodeEnv = 'test') {
  const { fetchImpl, calls } = scripted(reply);
  return { adapter: new TwilioAdapter({ fetchImpl, nodeEnv: () => nodeEnv }), calls };
}
const runSms = (a: TwilioAdapter, input: unknown, config: Record<string, unknown> = SMS_CONFIG) =>
  a.execute('MESSAGING.SMS', input, config, TWILIO_CREDENTIALS, context);

describe('P4-08 Twilio SMS', () => {
  it('TEST-MSG-SE-020 an SMS is one POST with the number, the sender id, the text and the DLT ids, and the answer is the provider message id', async () => {
    const { adapter, calls } = smsAdapter(smsAccepted, 'production');
    const res = await runSms(adapter, SMS, SMS_CONFIG);
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ providerMessageId: 'SM00000000000000000000000000000009', status: 'QUEUED' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_CREDENTIALS.accountSid}/Messages.json`,
    );
    expect(calls[0]!.headers.authorization).toBe(
      `Basic ${Buffer.from(`${TWILIO_CREDENTIALS.accountSid}:${TWILIO_CREDENTIALS.authToken}`).toString('base64')}`,
    );
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      To: '+919876543210',
      From: 'DSACRM',
      Body: SMS.body,
      DltEntityId: SMS_CONFIG.dltEntityId,
      DltTemplateId: SMS.dltTemplateId,
    });
  });

  it('TEST-MSG-SE-021 in production an SMS without the DLT entity id or the DLT template id is refused before any call; outside production it may go without', async () => {
    for (const [name, input, config] of [
      ['no template id', { ...SMS, dltTemplateId: null }, SMS_CONFIG],
      ['no entity id', SMS, { senderId: 'DSACRM' }],
    ] as const) {
      const { adapter, calls } = smsAdapter(smsAccepted, 'production');
      const res = await runSms(adapter, input, config);
      expect(res.success, name).toBe(false);
      expect(calls, name).toHaveLength(0);
      expect(res.data as WhatsAppFailureData, name).toMatchObject({ delivery: 'NOT_SENT', called: false });
    }
    const dev = smsAdapter(smsAccepted, 'test');
    const ok = await runSms(dev.adapter, { ...SMS, dltTemplateId: null }, { senderId: 'DSACRM' });
    expect(ok.success).toBe(true);
    expect(Object.fromEntries(new URLSearchParams(dev.calls[0]!.body))).toEqual({
      To: '+919876543210',
      From: 'DSACRM',
      Body: SMS.body,
    });
  });

  it('TEST-MSG-SE-022 a request that is not usable is refused before any call: bad number, empty or over-long text, no sender id, a bad DLT id', async () => {
    const cases: Array<[string, unknown, Record<string, unknown>]> = [
      ['number', { ...SMS, mobile: '12345' }, SMS_CONFIG],
      ['empty text', { ...SMS, body: '   ' }, SMS_CONFIG],
      ['long text', { ...SMS, body: 'a'.repeat(1601) }, SMS_CONFIG],
      ['sender', SMS, { dltEntityId: SMS_CONFIG.dltEntityId }],
      ['bad sender', SMS, { ...SMS_CONFIG, senderId: 'no spaces allowed' }],
      ['dlt id', { ...SMS, dltTemplateId: '../etc' }, SMS_CONFIG],
      ['missing mobile', { kind: 'SEND_SMS', body: 'x' }, SMS_CONFIG],
    ];
    for (const [name, input, config] of cases) {
      const { adapter, calls } = smsAdapter(smsAccepted);
      const res = await runSms(adapter, input, config);
      expect(res.success, name).toBe(false);
      expect(calls, name).toHaveLength(0);
    }
  });

  it('TEST-MSG-SE-023 an SMS answer of 4xx or 429 is surely not sent; 5xx, a timeout and an unreadable answer are unknown; exactly one call; nothing sensitive is reported', async () => {
    const table: Array<[string, Reply, 'NOT_SENT' | 'UNKNOWN', string, boolean]> = [
      [
        '400',
        { status: 400, body: JSON.stringify({ code: 21211, message: 'bad number +919876543210' }) },
        'NOT_SENT',
        'VALIDATION_ERROR',
        false,
      ],
      ['429', { status: 429 }, 'NOT_SENT', 'RATE_LIMITED', true],
      ['503', { status: 503 }, 'UNKNOWN', 'DEPENDENCY_UNAVAILABLE', true],
      ['timeout', timeout(), 'UNKNOWN', 'DEPENDENCY_UNAVAILABLE', true],
      ['2xx garbage', { status: 201, body: 'not json' }, 'UNKNOWN', 'INTERNAL_ERROR', false],
    ];
    for (const [name, reply, delivery, code, retryable] of table) {
      const { adapter, calls } = smsAdapter(reply, 'production');
      const res = await runSms(adapter, SMS);
      expect(res.success, name).toBe(false);
      expect(res.data, name).toMatchObject({ delivery, called: true });
      expect(res.error?.code, name).toBe(code);
      expect(res.error?.retryable, name).toBe(retryable);
      expect(calls, name).toHaveLength(1);
      const text = JSON.stringify(res);
      for (const secret of [
        '9876543210',
        'Asha',
        TWILIO_CREDENTIALS.authToken,
        TWILIO_CREDENTIALS.accountSid,
        'asha@example.test',
      ]) {
        expect(text, `${name}: ${secret}`).not.toContain(secret);
      }
    }
  });

  it('TEST-MSG-SE-024 the SMS connection settings are checked: a sender id, a DLT entity id and an https endpoint', () => {
    const adapter = new TwilioAdapter();
    expect(adapter.validateConfig({ ...SMS_CONFIG, whatsappFrom: '+14155238886' }).valid).toBe(true);
    for (const bad of [
      { senderId: 'x' },
      { senderId: 'TOOLONGSENDERID1' },
      { dltEntityId: 'short' },
      { apiEndpoint: 'http://x.test' },
    ]) {
      const res = adapter.validateConfig({ ...SMS_CONFIG, ...bad });
      expect(res.valid, JSON.stringify(bad)).toBe(false);
    }
  });
});

const RESEND_CONFIG = { fromAddress: 'Loans <loans@mail.example.test>' };
const EMAIL = {
  kind: 'SEND_EMAIL',
  to: 'asha@example.test',
  subject: 'Your loan is sanctioned',
  body: 'Dear Asha, your loan application is sanctioned.',
  correlationId: 'corr-mail-0001',
} as const;
const mailContext = { correlationId: 'corr-mail-0001', tenantId: 'ten_a', environment: 'SANDBOX' as const };
const RESEND_KEY = 're_synthetic_key_0001';
const mailAccepted = { status: 200, body: JSON.stringify({ id: 'em_00000000000000000001' }) };

function mailAdapter(reply: Reply) {
  const { fetchImpl, calls } = scripted(reply);
  return { adapter: new ResendAdapter({ fetchImpl }), calls };
}
const runMail = (
  a: ResendAdapter,
  input: unknown,
  config: Record<string, unknown> = RESEND_CONFIG,
  apiKey: string | null = RESEND_KEY,
) => a.execute('MESSAGING.EMAIL', input, config, apiKey ? { apiKey } : {}, mailContext);

describe('P4-08 Resend email', () => {
  it('TEST-MSG-SE-025 an email is one JSON POST with the sender, the address, the subject and the plain text, a bearer key, a user agent and an idempotency key', async () => {
    const { adapter, calls } = mailAdapter(mailAccepted);
    const res = await runMail(adapter, EMAIL);
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ providerMessageId: 'em_00000000000000000001', status: 'SENT' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${RESEND_KEY}`);
    expect(calls[0]!.headers['user-agent']).toBeTruthy();
    expect(calls[0]!.headers['idempotency-key']).toBe('corr-mail-0001');
    expect(JSON.parse(calls[0]!.body)).toEqual({
      from: RESEND_CONFIG.fromAddress,
      to: ['asha@example.test'],
      subject: EMAIL.subject,
      text: EMAIL.body,
    });
  });

  it('TEST-MSG-SE-026 an email that is not usable is refused before any call: bad address, a subject with a line break, empty text, no sender address, no key', async () => {
    const cases: Array<[string, unknown, Record<string, unknown>, string | null]> = [
      ['address', { ...EMAIL, to: 'not-an-address' }, RESEND_CONFIG, RESEND_KEY],
      [
        'header injection',
        { ...EMAIL, subject: 'Hello\r\nBcc: someone@example.test' },
        RESEND_CONFIG,
        RESEND_KEY,
      ],
      ['long subject', { ...EMAIL, subject: 'a'.repeat(201) }, RESEND_CONFIG, RESEND_KEY],
      ['empty text', { ...EMAIL, body: '  ' }, RESEND_CONFIG, RESEND_KEY],
      ['from', EMAIL, {}, RESEND_KEY],
      ['key', EMAIL, RESEND_CONFIG, null],
      ['wrong shape', { kind: 'SEND_EMAIL', to: 7 }, RESEND_CONFIG, RESEND_KEY],
    ];
    for (const [name, input, config, key] of cases) {
      const { adapter, calls } = mailAdapter(mailAccepted);
      const res = await runMail(adapter, input, config, key);
      expect(res.success, name).toBe(false);
      expect(calls, name).toHaveLength(0);
    }
  });

  it('TEST-MSG-SE-027 an email answer of 4xx or 429 is surely not sent; 5xx, a timeout and an unreadable answer are unknown; exactly one call; no address, key or text is reported', async () => {
    const table: Array<[string, Reply, 'NOT_SENT' | 'UNKNOWN']> = [
      [
        '422',
        {
          status: 422,
          body: JSON.stringify({ name: 'validation_error', message: 'asha@example.test is bad' }),
        },
        'NOT_SENT',
      ],
      ['403 domain', { status: 403, body: JSON.stringify({ message: 'domain not verified' }) }, 'NOT_SENT'],
      ['429', { status: 429 }, 'NOT_SENT'],
      ['500', { status: 500 }, 'UNKNOWN'],
      ['timeout', timeout(), 'UNKNOWN'],
      ['2xx garbage', { status: 200, body: 'not json' }, 'UNKNOWN'],
      ['2xx no id', { status: 200, body: '{}' }, 'UNKNOWN'],
    ];
    for (const [name, reply, delivery] of table) {
      const { adapter, calls } = mailAdapter(reply);
      const res = await runMail(adapter, EMAIL);
      expect(res.success, name).toBe(false);
      expect(res.data, name).toMatchObject({ delivery, called: true });
      expect(calls, name).toHaveLength(1);
      const text = JSON.stringify(res);
      for (const secret of ['asha@example.test', RESEND_KEY, 'Dear Asha', '9876543210']) {
        expect(text, `${name}: ${secret}`).not.toContain(secret);
      }
    }
  });

  it('TEST-MSG-SE-028 the connection settings are checked, only the email capability is served, and the health check never calls the provider', async () => {
    const { adapter, calls } = mailAdapter(mailAccepted);
    expect(adapter.validateConfig(RESEND_CONFIG).valid).toBe(true);
    expect(adapter.validateConfig({ fromAddress: 'no spaces <x>' }).valid).toBe(false);
    expect(adapter.validateConfig({ ...RESEND_CONFIG, apiEndpoint: 'http://x.test' }).valid).toBe(false);
    expect(adapter.validateConfig({ ...RESEND_CONFIG, timeoutMs: 5 }).valid).toBe(false);
    expect(
      (await adapter.execute('MESSAGING.SMS', EMAIL, RESEND_CONFIG, { apiKey: RESEND_KEY }, mailContext))
        .success,
    ).toBe(false);
    expect((await adapter.checkHealth(RESEND_CONFIG, { apiKey: RESEND_KEY })).healthy).toBe(true);
    expect((await adapter.checkHealth(RESEND_CONFIG, {})).healthy).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
