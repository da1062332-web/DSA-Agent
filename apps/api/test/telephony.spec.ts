// TEST-TEL: P4-14 telephony dialler, without a database (owner: Bhushan). Callback signatures, the production refusal of the simulated
// provider, the outcome mapping, recording-link tokens and the Exotel request. Synthetic numbers only.
import crypto from 'node:crypto';
import type { IntegrationConnection, TelephonyCallbackInput } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import {
  buildMockTelephonyCallback,
  ExotelTelephonyAdapter,
  inboundCallbackQuery,
  MockTelephonyAdapter,
  toE164India,
  urlSignature,
  type TelephonyFetch,
} from '../src/modules/integrations/providers/telephony-adapters';
import {
  outcomeFor,
  readRecordingToken,
  signRecordingToken,
} from '../src/modules/crm/activities/telephony/service';

const SECRET = 'synthetic-callback-secret';
const CONN = 'int_tel_conn_1';
const CALL = 'tcl_01JTESTCA00000000000000001';
const input = (over: Partial<TelephonyCallbackInput>): TelephonyCallbackInput => ({
  connectionId: CONN,
  query: {},
  headers: {},
  rawBody: Buffer.from('{}'),
  body: {},
  nowSeconds: Math.floor(Date.now() / 1000),
  ...over,
});

describe('P4-14 callback signatures', () => {
  const exotel = new ExotelTelephonyAdapter();

  it('TEST-TEL-001 an Exotel status callback is read only when the URL signature matches the call and the connection', () => {
    const body = {
      CallSid: 'exo_sid_1',
      Status: 'completed',
      ConversationDuration: '42',
      StartTime: '2026-12-04 10:00:00',
    };
    const good = exotel.parseCallback(
      SECRET,
      CONN,
      input({ query: { callId: CALL, sig: urlSignature(SECRET, CONN, CALL) }, body }),
    );
    expect(good).toMatchObject({
      kind: 'CALL_STATUS',
      callId: CALL,
      status: 'COMPLETED',
      durationSeconds: 42,
      providerCallId: 'exo_sid_1',
    });
    expect(good?.startedAt?.toISOString()).toBe('2026-12-04T04:30:00.000Z');
    // Wrong secret, another call's signature, another connection, or no signature: never read.
    expect(
      exotel.parseCallback(
        'other',
        CONN,
        input({ query: { callId: CALL, sig: urlSignature(SECRET, CONN, CALL) }, body }),
      ),
    ).toBeNull();
    const other = 'tcl_01JTESTCA00000000000000002';
    expect(
      exotel.parseCallback(
        SECRET,
        CONN,
        input({ query: { callId: other, sig: urlSignature(SECRET, CONN, CALL) }, body }),
      ),
    ).toBeNull();
    expect(
      exotel.parseCallback(
        SECRET,
        'int_other',
        input({ query: { callId: CALL, sig: urlSignature(SECRET, CONN, CALL) }, body }),
      ),
    ).toBeNull();
    expect(exotel.parseCallback(SECRET, CONN, input({ query: { callId: CALL }, body }))).toBeNull();
  });

  it('TEST-TEL-002 a missed call or an IVR choice needs the inbound signature, and carries the caller only in E.164', () => {
    const q = inboundCallbackQuery(SECRET, CONN);
    const missed = exotel.parseCallback(
      SECRET,
      CONN,
      input({ query: { ...q, CallSid: 'exo_m1', CallFrom: '09800000001' } }),
    );
    expect(missed).toMatchObject({
      kind: 'MISSED_CALL',
      fromNumber: '+919800000001',
      eventId: 'exo_m1:MISSED',
    });
    const ivr = exotel.parseCallback(
      SECRET,
      CONN,
      input({ query: { ...q, CallSid: 'exo_m2', CallFrom: '9800000002', digits: '"2"' } }),
    );
    expect(ivr).toMatchObject({ kind: 'IVR', ivrChoice: '2' });
    // A call's signature does not open the inbound URL.
    expect(
      exotel.parseCallback(
        SECRET,
        CONN,
        input({
          query: {
            kind: 'INBOUND',
            sig: urlSignature(SECRET, CONN, CALL),
            CallSid: 'x',
            CallFrom: '9800000001',
          },
        }),
      ),
    ).toBeNull();
  });

  it('TEST-TEL-003 the simulated provider signs the body with a timestamp; a changed body or an old timestamp is refused', () => {
    const mock = new MockTelephonyAdapter(() => 'test');
    const event = {
      eventId: 'e1',
      providerCallId: `mock_${CALL}`,
      callId: CALL,
      status: 'COMPLETED',
      durationSeconds: 30,
    };
    const signed = buildMockTelephonyCallback(SECRET, event);
    const ok = mock.parseCallback(
      SECRET,
      CONN,
      input({ headers: signed.headers, rawBody: signed.rawBody, body: event }),
    );
    expect(ok).toMatchObject({ status: 'COMPLETED', durationSeconds: 30 });
    const tampered = Buffer.from(JSON.stringify({ ...event, durationSeconds: 999 }));
    expect(
      mock.parseCallback(SECRET, CONN, input({ headers: signed.headers, rawBody: tampered, body: event })),
    ).toBeNull();
    const old = buildMockTelephonyCallback(SECRET, event, Math.floor(Date.now() / 1000) - 3600);
    expect(
      mock.parseCallback(SECRET, CONN, input({ headers: old.headers, rawBody: old.rawBody, body: event })),
    ).toBeNull();
  });
});

describe('P4-14 the simulated provider is refused in production', () => {
  const connection = (environment: 'SANDBOX' | 'PRODUCTION'): IntegrationConnection => ({
    id: CONN,
    tenantId: 'ten_a',
    provider: 'MOCK_TELEPHONY',
    capability: 'TELEPHONY.CALL',
    environment,
    credentialRef: 'vault://tenants/ten_a/sandbox/mock_telephony/credentials',
    config: {},
    status: 'ACTIVE',
    health: null,
    lockVersion: 0,
    createdAt: new Date().toISOString(),
    createdBy: 'usr_x',
    updatedAt: new Date().toISOString(),
    updatedBy: 'usr_x',
  });
  const bridge = {
    action: 'BRIDGE',
    callId: CALL,
    agentNumber: '+919800000001',
    customerNumber: '+919800000002',
    record: false,
    statusCallbackUrl: '',
  };

  it('TEST-TEL-004 under NODE_ENV=production the registry refuses the call and the callback secret, and the adapter refuses on its own', async () => {
    const prod = new IntegrationRegistry(undefined, { nodeEnv: () => 'production' });
    await expect(
      prod.executeOperation(connection('SANDBOX'), 'TELEPHONY.CALL', bridge, { correlationId: 'c1' }),
    ).rejects.toThrow(/simulated/);
    await expect(prod.resolveCredentialsFor(connection('SANDBOX'))).rejects.toThrow(/simulated/);
    const adapter = new MockTelephonyAdapter(() => 'production');
    const r = await adapter.execute(
      'TELEPHONY.CALL',
      bridge,
      {},
      {},
      { correlationId: 'c1', tenantId: 'ten_a' },
    );
    expect(r.success).toBe(false);
    const signed = buildMockTelephonyCallback(SECRET, {
      eventId: 'e',
      providerCallId: 'p',
      callId: CALL,
      status: 'COMPLETED',
    });
    expect(
      adapter.parseCallback(SECRET, CONN, input({ headers: signed.headers, rawBody: signed.rawBody })),
    ).toBeNull();
  });

  it('TEST-TEL-005 a PRODUCTION connection is refused even outside production; a sandbox one in development places the call', async () => {
    const dev = new IntegrationRegistry(undefined, { nodeEnv: () => 'development' });
    await expect(
      dev.executeOperation(connection('PRODUCTION'), 'TELEPHONY.CALL', bridge, { correlationId: 'c1' }),
    ).rejects.toThrow(/simulated/);
    const ok = await dev.executeOperation(connection('SANDBOX'), 'TELEPHONY.CALL', bridge, {
      correlationId: 'c1',
    });
    expect(ok).toMatchObject({ success: true, data: { providerCallId: `mock_${CALL}` } });
  });
});

describe('P4-14 Exotel requests', () => {
  it('TEST-TEL-006 the bridge posts agent, customer, caller id and a signed status callback, and keeps only the call id from the answer', async () => {
    const seen: Array<{ url: string; body?: string; headers: Record<string, string> }> = [];
    const fetchImpl: TelephonyFetch = async (url, init) => {
      seen.push({ url, body: init.body, headers: init.headers });
      return {
        status: 200,
        text: async () => JSON.stringify({ Call: { Sid: 'exo_sid_9', From: '+919800000001' } }),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    };
    const exotel = new ExotelTelephonyAdapter({ fetchImpl });
    const callback = `https://api.example.test/public/v1/telephony/callbacks/${CONN}?callId=${CALL}&sig=${urlSignature(SECRET, CONN, CALL)}`;
    const r = await exotel.execute(
      'TELEPHONY.CALL',
      {
        action: 'BRIDGE',
        callId: CALL,
        agentNumber: '+919800000001',
        customerNumber: '+919800000002',
        record: true,
        statusCallbackUrl: callback,
      },
      { callerId: '+918000000000', callbackBaseUrl: 'https://api.example.test' },
      { accountSid: 'synthetic_sid', apiKey: 'k', authToken: 't' },
      { correlationId: 'c1', tenantId: 'ten_a', environment: 'SANDBOX' },
    );
    expect(r).toMatchObject({ success: true, data: { providerCallId: 'exo_sid_9' } });
    const form = new URLSearchParams(seen[0]!.body);
    expect(seen[0]!.url).toBe('https://api.exotel.com/v1/Accounts/synthetic_sid/Calls/connect.json');
    expect(form.get('From')).toBe('+919800000001');
    expect(form.get('To')).toBe('+919800000002');
    expect(form.get('Record')).toBe('true');
    expect(form.get('StatusCallback')).toBe(callback);
    expect(JSON.stringify(r)).not.toContain('919800000001');
  });

  it('TEST-TEL-007 a refused call names no number, and a recording is fetched only from an Exotel host over https', async () => {
    const fetchImpl: TelephonyFetch = async () => ({
      status: 400,
      text: async () => 'bad To +919800000002',
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    const exotel = new ExotelTelephonyAdapter({ fetchImpl });
    const creds = { accountSid: 's', apiKey: 'k', authToken: 't' };
    const meta = { correlationId: 'c', tenantId: 't' };
    const refused = await exotel.execute(
      'TELEPHONY.CALL',
      {
        action: 'BRIDGE',
        callId: CALL,
        agentNumber: '+919800000001',
        customerNumber: '+919800000002',
        record: false,
        statusCallbackUrl: 'https://x.test/cb',
      },
      { callerId: '+918000000000' },
      creds,
      meta,
    );
    expect(refused.success).toBe(false);
    expect(JSON.stringify(refused)).not.toMatch(/98000000/);
    for (const ref of [
      'http://recordings.exotel.com/a.mp3',
      'https://evil.example/a.mp3',
      'https://169.254.169.254/latest',
      'not a url',
    ]) {
      const r = await exotel.execute(
        'TELEPHONY.CALL',
        { action: 'RECORDING', recordingRef: ref },
        {},
        creds,
        meta,
      );
      expect(r.success, ref).toBe(false);
    }
  });

  it("TEST-TEL-008 Indian numbers in any of Exotel's spellings become E.164; anything else is refused", () => {
    expect(toE164India('09800000001')).toBe('+919800000001');
    expect(toE164India('9800000001')).toBe('+919800000001');
    expect(toE164India('919800000001')).toBe('+919800000001');
    expect(toE164India('+919800000001')).toBe('+919800000001');
    expect(toE164India('12345')).toBeNull();
    expect(toE164India('')).toBeNull();
  });
});

describe('P4-14 outcomes and recording links', () => {
  it('TEST-TEL-009 the provider status maps to the existing activity outcome codes', () => {
    expect(outcomeFor('COMPLETED', 40)).toBe('CONNECTED');
    expect(outcomeFor('COMPLETED', 0)).toBe('NO_ANSWER');
    expect(outcomeFor('NO_ANSWER', null)).toBe('NO_ANSWER');
    expect(outcomeFor('BUSY', null)).toBe('BUSY');
    expect(outcomeFor('FAILED', null)).toBe('OTHER');
    expect(outcomeFor('CANCELLED', null)).toBe('OTHER');
  });

  it('TEST-TEL-010 a recording link opens only unchanged, with the secret it was signed with, before it expires', () => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { t: 'ten_a', c: CALL, u: 'usr_1', e: now + 300 };
    const token = signRecordingToken(SECRET, claims);
    expect(readRecordingToken(SECRET, token, now)).toEqual(claims);
    expect(readRecordingToken('other', token, now)).toBeNull();
    expect(readRecordingToken(SECRET, token, now + 301)).toBeNull();
    const [body, mac] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims, c: 'tcl_01JTESTCA00000000000000002' })).toString(
      'base64url',
    );
    expect(readRecordingToken(SECRET, `${forged}.${mac}`, now)).toBeNull();
    expect(
      readRecordingToken(SECRET, `${body}.${crypto.randomBytes(32).toString('base64url')}`, now),
    ).toBeNull();
  });
});
