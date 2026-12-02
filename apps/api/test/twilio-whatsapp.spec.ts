// P3-03: the Twilio WhatsApp adapter, with a scripted fetch. No network call is made. The request format is the one written in the header of
// providers/twilio-whatsapp.ts; the signature vector is the example in Twilio's own documentation. Synthetic numbers only.
import { describe, expect, it } from 'vitest';
import { TwilioAdapter } from '../src/modules/integrations/providers/twilio-adapter';
import {
  mapTwilioMessageStatus,
  parseTwilioCallback,
  twilioSignature,
  validateWhatsAppConfig,
  verifyTwilioSignature,
  type TwilioFetch,
  type WhatsAppFailureData,
} from '../src/modules/integrations/providers/twilio-whatsapp';

const CREDENTIALS = { accountSid: 'AC00000000000000000000000000000001', authToken: 'secret-auth-token-0001' };
const CONFIG = {
  whatsappFrom: '+14155238886',
  statusCallbackUrl: 'https://api.example.test/public/v1/webhooks/messaging/twilio/wa_x',
};
const SEND = {
  kind: 'SEND_TEMPLATE',
  mobile: '9876543210',
  providerTemplateId: 'HX00000000000000000000000000000001',
  language: 'en',
  variables: ['Asha', '5,00,000'],
  correlationId: 'corr-wa-0001',
} as const;
const context = { correlationId: 'corr-wa-0001', tenantId: 'ten_a', environment: 'SANDBOX' as const };

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}
function adapterWith(reply: { status: number; body?: string } | Error, nodeEnv = 'test') {
  const calls: Call[] = [];
  const fetchImpl: TwilioFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (reply instanceof Error) throw reply;
    return { status: reply.status, text: async () => reply.body ?? '{}' };
  };
  return { adapter: new TwilioAdapter({ fetchImpl, nodeEnv: () => nodeEnv }), calls };
}
const accepted = (status = 'queued') => ({
  status: 201,
  body: JSON.stringify({ sid: 'SM00000000000000000000000000000001', status }),
});
const run = (
  a: TwilioAdapter,
  input: unknown,
  config: Record<string, unknown> = CONFIG,
  creds = CREDENTIALS,
) => a.execute('MESSAGING.WHATSAPP', input, config, creds, context);

describe('P3-03 Twilio WhatsApp adapter', () => {
  it('TEST-MSG-WA-020 a template send is one POST with the template, the variables in order, the callback URL and basic auth', async () => {
    const { adapter, calls } = adapterWith(accepted());
    const res = await run(adapter, SEND);
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ providerMessageId: 'SM00000000000000000000000000000001', status: 'QUEUED' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${CREDENTIALS.accountSid}/Messages.json`,
    );
    expect(calls[0]!.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(calls[0]!.headers.authorization).toBe(
      `Basic ${Buffer.from(`${CREDENTIALS.accountSid}:${CREDENTIALS.authToken}`).toString('base64')}`,
    );
    const form = new URLSearchParams(calls[0]!.body);
    expect(Object.fromEntries(form)).toEqual({
      To: 'whatsapp:+919876543210',
      From: 'whatsapp:+14155238886',
      ContentSid: SEND.providerTemplateId,
      ContentVariables: '{"1":"Asha","2":"5,00,000"}',
      StatusCallback: CONFIG.statusCallbackUrl,
    });
  });

  it('TEST-MSG-WA-021 a messaging service replaces the sender number, and a sent status is SENT', async () => {
    const { adapter, calls } = adapterWith(accepted('sent'));
    const config = { ...CONFIG, whatsappFrom: undefined, messagingServiceSid: `MG${'a'.repeat(32)}` };
    const res = await run(adapter, SEND, config);
    expect(res.data).toMatchObject({ status: 'SENT' });
    const form = new URLSearchParams(calls[0]!.body);
    expect(form.get('MessagingServiceSid')).toBe(`MG${'a'.repeat(32)}`);
    expect(form.get('From')).toBeNull();
  });

  it('TEST-MSG-WA-022 a request that is not usable is refused before any call: bad number, bad template id, no sender, no callback URL, no credentials', async () => {
    const cases: Array<[string, unknown, Record<string, unknown>, typeof CREDENTIALS]> = [
      ['number', { ...SEND, mobile: '12345' }, CONFIG, CREDENTIALS],
      ['template id', { ...SEND, providerTemplateId: '../../etc/passwd' }, CONFIG, CREDENTIALS],
      ['sender', SEND, { statusCallbackUrl: CONFIG.statusCallbackUrl }, CREDENTIALS],
      ['callback', SEND, { whatsappFrom: CONFIG.whatsappFrom }, CREDENTIALS],
      ['http callback', SEND, { ...CONFIG, statusCallbackUrl: 'http://api.example.test/x' }, CREDENTIALS],
      ['credentials', SEND, CONFIG, { accountSid: CREDENTIALS.accountSid } as typeof CREDENTIALS],
    ];
    for (const [name, input, config, creds] of cases) {
      const { adapter, calls } = adapterWith(accepted());
      const res = await run(adapter, input, config, creds);
      expect(res.success, name).toBe(false);
      expect(calls, name).toHaveLength(0);
      const data = res.data as WhatsAppFailureData;
      expect(data, name).toMatchObject({ delivery: 'NOT_SENT', called: false });
    }
  });

  it('TEST-MSG-WA-023 an answer of 4xx or 429 is surely not sent; 5xx, a timeout and an unreadable answer are unknown; nothing is repeated', async () => {
    const table: Array<
      [string, { status: number; body?: string } | Error, 'NOT_SENT' | 'UNKNOWN', string, boolean]
    > = [
      [
        '400',
        { status: 400, body: JSON.stringify({ code: 21211, message: 'bad number +919876543210' }) },
        'NOT_SENT',
        'VALIDATION_ERROR',
        false,
      ],
      ['401', { status: 401 }, 'NOT_SENT', 'INTERNAL_ERROR', false],
      ['429', { status: 429 }, 'NOT_SENT', 'RATE_LIMITED', true],
      ['503', { status: 503 }, 'UNKNOWN', 'DEPENDENCY_UNAVAILABLE', true],
      [
        'timeout',
        Object.assign(new Error('boom +919876543210'), { name: 'TimeoutError' }),
        'UNKNOWN',
        'DEPENDENCY_UNAVAILABLE',
        true,
      ],
      ['2xx garbage', { status: 201, body: 'not json' }, 'UNKNOWN', 'INTERNAL_ERROR', false],
      [
        '2xx failed',
        {
          status: 201,
          body: JSON.stringify({
            sid: 'SM00000000000000000000000000000002',
            status: 'failed',
            error_code: 63016,
          }),
        },
        'NOT_SENT',
        'VALIDATION_ERROR',
        false,
      ],
    ];
    for (const [name, reply, delivery, code, retryable] of table) {
      const { adapter, calls } = adapterWith(reply);
      const res = await run(adapter, SEND);
      expect(res.success, name).toBe(false);
      expect(res.data, name).toMatchObject({ delivery, called: true });
      expect(res.error?.code, name).toBe(code);
      expect(res.error?.retryable, name).toBe(retryable);
      expect(calls, name).toHaveLength(1); // one attempt, never repeated
      // What is reported never carries the number, the token or the account.
      const text = JSON.stringify(res);
      expect(text, name).not.toContain('9876543210');
      expect(text, name).not.toContain(CREDENTIALS.authToken);
      expect(text, name).not.toContain(CREDENTIALS.accountSid);
    }
  });

  it('TEST-MSG-WA-024 the vendor error code is kept (digits only) and nothing else of the answer', async () => {
    const { adapter } = adapterWith({
      status: 400,
      body: JSON.stringify({ code: 63016, message: 'Failed to send freeform message +919876543210' }),
    });
    const res = await run(adapter, SEND);
    expect(res.data).toMatchObject({ vendorErrorCode: '63016' });
    expect(JSON.stringify(res)).not.toContain('freeform');
  });

  it('TEST-MSG-WA-025 the approval lookup maps every Twilio state, reports a rejection reason, and treats an unknown word or a missing template as a failure', async () => {
    const states: Array<[string, string]> = [
      ['unsubmitted', 'NOT_SUBMITTED'],
      ['received', 'PENDING'],
      ['pending', 'PENDING'],
      ['approved', 'APPROVED'],
      ['rejected', 'REJECTED'],
      ['paused', 'REJECTED'],
      ['disabled', 'REJECTED'],
    ];
    for (const [word, expected] of states) {
      const { adapter, calls } = adapterWith({
        status: 200,
        body: JSON.stringify({
          whatsapp: { status: word, rejection_reason: word === 'rejected' ? 'INVALID_FORMAT' : '' },
        }),
      });
      const res = await run(adapter, {
        kind: 'TEMPLATE_STATUS',
        providerTemplateId: SEND.providerTemplateId,
      });
      expect(res.success, word).toBe(true);
      expect(res.data, word).toEqual({
        status: expected,
        reason: word === 'rejected' ? 'INVALID_FORMAT' : expected === 'REJECTED' ? word : null,
      });
      expect(calls[0]).toMatchObject({
        method: 'GET',
        url: `https://content.twilio.com/v1/Content/${SEND.providerTemplateId}/ApprovalRequests`,
      });
    }
    const odd = adapterWith({ status: 200, body: JSON.stringify({ whatsapp: { status: 'mystery' } }) });
    expect(
      (await run(odd.adapter, { kind: 'TEMPLATE_STATUS', providerTemplateId: SEND.providerTemplateId }))
        .success,
    ).toBe(false);
    const missing = adapterWith({ status: 404 });
    const notFound = await run(missing.adapter, {
      kind: 'TEMPLATE_STATUS',
      providerTemplateId: SEND.providerTemplateId,
    });
    expect(notFound.error?.code).toBe('NOT_FOUND');
  });

  it('TEST-MSG-WA-026 the old simulated SMS answer is gone: a request that is not a SEND_SMS is refused everywhere, by runtime or by connection, and nothing is called', async () => {
    const sms = { to: '+919876543210', message: 'hello' };
    // Integrations lane close-out: a real provider never invents a success. It used to answer "queued" outside production; a simulated SMS is the MOCK provider's.
    const dev = adapterWith(accepted(), 'test');
    const notSent = await dev.adapter.execute('MESSAGING.SMS', sms, {}, CREDENTIALS, context);
    expect(notSent.success).toBe(false);
    expect(notSent.error?.message).toBe('An SMS must be sent as a SEND_SMS request.');
    expect(dev.calls).toHaveLength(0);

    const prod = adapterWith(accepted(), 'production');
    const refused = await prod.adapter.execute('MESSAGING.SMS', sms, {}, CREDENTIALS, context);
    expect(refused.success).toBe(false);
    // P4-08: a real SMS is a SEND_SMS request (twilio-sms.spec.ts).
    expect(refused.error?.message).toBe('An SMS must be sent as a SEND_SMS request.');

    const byConnection = await dev.adapter.execute('MESSAGING.SMS', sms, {}, CREDENTIALS, {
      ...context,
      environment: 'PRODUCTION',
    });
    expect(byConnection.success).toBe(false);
  });

  it('TEST-MSG-WA-027 the request must name its kind; an unknown capability is refused', async () => {
    const { adapter, calls } = adapterWith(accepted());
    expect((await run(adapter, { kind: 'SOMETHING_ELSE' })).success).toBe(false);
    expect((await run(adapter, null)).success).toBe(false);
    expect((await adapter.execute('MESSAGING.EMAIL', SEND, CONFIG, CREDENTIALS, context)).success).toBe(
      false,
    );
    expect(calls).toHaveLength(0);
  });

  it('TEST-MSG-WA-028 the config check names what is wrong and accepts a good one', () => {
    const adapter = new TwilioAdapter();
    expect(adapter.validateConfig(CONFIG)).toEqual({ valid: true });
    expect(validateWhatsAppConfig({ whatsappFrom: '9876543210' })).toHaveLength(1);
    expect(validateWhatsAppConfig({ messagingServiceSid: 'MGshort' })).toHaveLength(1);
    expect(
      validateWhatsAppConfig({ statusCallbackUrl: 'http://x.test/y', apiEndpoint: 'not a url' }),
    ).toHaveLength(2);
    expect(adapter.validateConfig({ timeoutMs: 5 }).valid).toBe(false);
    expect(adapter.validateConfig(null).valid).toBe(false);
  });
});

describe('P3-03 Twilio callbacks', () => {
  const URL = 'https://mycompany.com/myapp.php?foo=1&bar=2';
  const PARAMS = {
    CallSid: 'CA1234567890ABCDE',
    Caller: '+14158675310',
    Digits: '1234',
    From: '+14158675310',
    To: '+18005551212',
  };

  it("TEST-MSG-WA-029 the signature is the one in Twilio's documentation, and is checked in constant time", () => {
    // The example from Twilio's "validate requests" documentation: auth token 12345.
    expect(twilioSignature('12345', URL, PARAMS)).toBe('GvWf1cFY/Q7PnoempGyD5oXAezc=');
    expect(verifyTwilioSignature('12345', URL, PARAMS, 'GvWf1cFY/Q7PnoempGyD5oXAezc=')).toBe(true);
    expect(
      verifyTwilioSignature('12345', URL, { ...PARAMS, Digits: '1235' }, 'GvWf1cFY/Q7PnoempGyD5oXAezc='),
    ).toBe(false);
    expect(verifyTwilioSignature('12346', URL, PARAMS, 'GvWf1cFY/Q7PnoempGyD5oXAezc=')).toBe(false);
    expect(verifyTwilioSignature('12345', `${URL}&x=1`, PARAMS, 'GvWf1cFY/Q7PnoempGyD5oXAezc=')).toBe(false);
    expect(verifyTwilioSignature('12345', URL, PARAMS, undefined)).toBe(false);
    expect(verifyTwilioSignature('12345', URL, PARAMS, '')).toBe(false);
    expect(verifyTwilioSignature('', URL, PARAMS, 'GvWf1cFY/Q7PnoempGyD5oXAezc=')).toBe(false);
    expect(verifyTwilioSignature('12345', URL, PARAMS, 'short')).toBe(false);
  });

  it('TEST-MSG-WA-030 a receipt, a reply and anything else are told apart, and a bad field makes it ignored', () => {
    expect(
      parseTwilioCallback({
        MessageSid: 'SM00000000000000000000000000000001',
        MessageStatus: 'read',
        ErrorCode: '',
      }),
    ).toEqual({
      kind: 'RECEIPT',
      providerMessageId: 'SM00000000000000000000000000000001',
      status: 'READ',
      errorCode: null,
    });
    expect(
      parseTwilioCallback({
        MessageSid: 'SM00000000000000000000000000000001',
        MessageStatus: 'failed',
        ErrorCode: '63016',
      }),
    ).toMatchObject({
      status: 'FAILED',
      errorCode: '63016',
    });
    expect(
      parseTwilioCallback({
        MessageSid: 'SM00000000000000000000000000000002',
        From: 'whatsapp:+919876543210',
        Body: 'Hello',
        SmsStatus: 'received',
      }),
    ).toEqual({
      kind: 'REPLY',
      providerMessageId: 'SM00000000000000000000000000000002',
      from: '+919876543210',
      body: 'Hello',
    });
    expect(parseTwilioCallback({ MessageSid: 'x', MessageStatus: 'read' })).toEqual({ kind: 'IGNORED' });
    expect(
      parseTwilioCallback({ MessageSid: 'SM00000000000000000000000000000001', MessageStatus: 'mystery' }),
    ).toEqual({ kind: 'IGNORED' });
    expect(
      parseTwilioCallback({ MessageSid: 'SM00000000000000000000000000000001', From: 'whatsapp:+91' }),
    ).toEqual({ kind: 'IGNORED' });
    expect(parseTwilioCallback({})).toEqual({ kind: 'IGNORED' });
  });

  it('TEST-MSG-WA-031 Twilio status words map to ours', () => {
    expect(
      [
        'queued',
        'accepted',
        'sending',
        'scheduled',
        'sent',
        'delivered',
        'read',
        'failed',
        'undelivered',
        'READ',
        'weird',
      ].map(mapTwilioMessageStatus),
    ).toEqual([
      'QUEUED',
      'QUEUED',
      'QUEUED',
      'QUEUED',
      'SENT',
      'DELIVERED',
      'READ',
      'FAILED',
      'UNDELIVERED',
      'READ',
      null,
    ]);
  });
});
