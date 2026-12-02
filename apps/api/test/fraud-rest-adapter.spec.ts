// P4-16: the fraud REST adapter against a scripted vendor (no network). Synthetic values only.
import { describe, expect, it } from 'vitest';
import {
  FraudRestAdapter,
  readFraudAnswer,
  type FraudCheckData,
  type FraudFailureData,
  type FraudFetch,
} from '../src/modules/integrations/providers/fraud-rest-adapter';

const KEY = 'fraud-api-key-synthetic-0001';
const config = { apiEndpoint: 'https://api.fraud-vendor.example.test/' };
const input = {
  applicationRef: 'app_01JSYNTHETIC0000000001',
  customerName: 'Synthetic Person',
  mobile: '+919999900001',
  email: 'synthetic.person@example.test',
  pincode: '411001',
  productCategory: 'PL',
  requestedAmount: '300000.00',
  correlationId: 'corr_fraud_1',
};
const context = { correlationId: 'corr_fraud_1', tenantId: 'ten_demo_01', environment: 'SANDBOX' as const };

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}
function vendor(...answers: Array<{ status: number; body?: unknown } | Error>) {
  const calls: Call[] = [];
  const fetchImpl: FraudFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const next = answers.shift() ?? { status: 200, body: { riskBand: 'LOW' } };
    if (next instanceof Error) throw next;
    return {
      status: next.status,
      text: async () => (next.body === undefined ? '' : JSON.stringify(next.body)),
    };
  };
  return { calls, adapter: new FraudRestAdapter({ fetchImpl }) };
}
const run = (
  adapter: FraudRestAdapter,
  over: Partial<typeof input> = {},
  cfg = config,
  creds: { apiKey?: string } = { apiKey: KEY },
) =>
  adapter.execute<unknown, FraudCheckData | FraudFailureData>(
    'FRAUD.CHECK',
    { ...input, ...over },
    cfg,
    creds,
    context,
  );

describe('P4-16 fraud REST adapter', () => {
  it('TEST-FRD-040 a check is one POST to /v1/risk-checks with the key in a header only, an idempotency key, and the applicant and the loan: no PAN, no date of birth, no Aadhaar', async () => {
    const { calls, adapter } = vendor({
      status: 200,
      body: { riskBand: 'MEDIUM', signals: ['A', 'B'], checkId: 'RC-100' },
    });
    const result = await run(adapter);
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ band: 'MEDIUM', signalCount: 2, reference: 'RC-100' });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe('https://api.fraud-vendor.example.test/v1/risk-checks');
    expect(call.method).toBe('POST');
    expect(call.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(call.headers['idempotency-key']).toBe('risk-app_01JSYNTHETIC0000000001-corr_fraud_1');
    expect(call.url).not.toContain(KEY);
    expect(JSON.parse(call.body!)).toEqual({
      reference: 'app_01JSYNTHETIC0000000001',
      applicant: {
        name: 'Synthetic Person',
        mobile: '+919999900001',
        email: 'synthetic.person@example.test',
        pincode: '411001',
      },
      loan: { productCategory: 'PL', requestedAmount: '300000.00' },
    });
    expect(call.body).not.toMatch(/pan|aadhaar|dob|birth/i);
    expect(call.body).not.toContain(KEY);
  });

  it('TEST-FRD-041 the band is read in any letter case, and an answer that names no known band is not a pass and not a refusal: it is retryable', async () => {
    const { adapter } = vendor({ status: 200, body: { riskBand: 'high' } });
    expect((await run(adapter)).data).toMatchObject({ band: 'HIGH', signalCount: 0, reference: null });
    for (const body of [{}, { riskBand: 'GREEN' }, { riskBand: 7 }, 'nonsense']) {
      const { adapter: a } = vendor({ status: 200, body });
      const r = await run(a);
      expect(r.success, JSON.stringify(body)).toBe(false);
      expect(r.data).toEqual({ outcome: 'ERROR', reason: 'UNAVAILABLE', retryable: true });
      expect(r.error?.retryable).toBe(true);
    }
    expect(readFraudAnswer({ riskBand: 'LOW', signals: new Array(500).fill('x') })!.signalCount).toBe(99);
    expect(readFraudAnswer({ riskBand: 'LOW', checkId: 'has spaces and <tags>' })!.reference).toBeNull();
  });

  it('TEST-FRD-042 each failure is one fixed outcome: a refused credential and a refused request are not retryable, a busy vendor and an unavailable one are', async () => {
    const cases: Array<[number, FraudFailureData['reason'], boolean]> = [
      [401, 'AUTHORISATION_REJECTED', false],
      [403, 'AUTHORISATION_REJECTED', false],
      [429, 'RATE_LIMITED', true],
      [500, 'UNAVAILABLE', true],
      [503, 'UNAVAILABLE', true],
      [408, 'UNAVAILABLE', true],
      [400, 'REJECTED_BY_VENDOR', false],
      [422, 'REJECTED_BY_VENDOR', false],
      [404, 'REJECTED_BY_VENDOR', false],
    ];
    for (const [status, reason, retryable] of cases) {
      const { adapter } = vendor({
        status,
        body: { message: 'vendor text that must never be repeated, mobile +919999900001' },
      });
      const r = await run(adapter);
      expect(r.success, String(status)).toBe(false);
      expect(r.data, String(status)).toEqual({ outcome: 'ERROR', reason, retryable });
      expect(JSON.stringify(r), String(status)).not.toContain('vendor text');
      expect(JSON.stringify(r), String(status)).not.toContain('+919999900001');
    }
  });

  it('TEST-FRD-043 a timeout or a dropped connection is retryable, the call is never repeated by the adapter, and the error holds nothing that was sent', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), {
      name: 'TimeoutError',
    });
    const { calls, adapter } = vendor(timeout);
    const r = await run(adapter);
    expect(r.success).toBe(false);
    expect(r.data).toEqual({ outcome: 'ERROR', reason: 'UNAVAILABLE', retryable: true });
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('Synthetic Person');
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it('TEST-FRD-044 an unusable connection is refused before any call: no endpoint, an http endpoint, no key, an unknown capability, a request that is not well formed', async () => {
    for (const [cfg, creds, over] of [
      [{}, { apiKey: KEY }, {}],
      [{ apiEndpoint: 'http://api.fraud-vendor.example.test' }, { apiKey: KEY }, {}],
      [{ apiEndpoint: 'https://user:pw@api.fraud-vendor.example.test' }, { apiKey: KEY }, {}],
      [config, {}, {}],
      [config, { apiKey: KEY }, { applicationRef: '../etc' }],
      [config, { apiKey: KEY }, { customerName: '  ' }],
    ] as const) {
      const { calls, adapter } = vendor();
      const r = await run(adapter, over, cfg as never, creds);
      expect(r.success).toBe(false);
      expect(r.data).toMatchObject({ outcome: 'ERROR', retryable: false });
      expect(calls).toHaveLength(0);
    }
    const { adapter } = vendor();
    const other = await adapter.execute('BUREAU.SOFT_PULL', input, config, { apiKey: KEY }, context);
    expect(other.success).toBe(false);
    expect(other.data).toMatchObject({ reason: 'CONNECTION_UNUSABLE' });
  });

  it('TEST-FRD-045 the health check is one GET of /v1/health with the key in a header, and says why when it cannot be done', async () => {
    const { calls, adapter } = vendor({ status: 200 });
    const ok = await adapter.checkHealth(config, { apiKey: KEY });
    expect(ok).toMatchObject({ healthy: true, statusCode: 200 });
    expect(calls[0]).toMatchObject({ url: 'https://api.fraud-vendor.example.test/v1/health', method: 'GET' });
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(await vendor({ status: 503 }).adapter.checkHealth(config, { apiKey: KEY })).toMatchObject({
      healthy: false,
      statusCode: 503,
    });
    expect(await vendor().adapter.checkHealth({}, { apiKey: KEY })).toMatchObject({
      healthy: false,
      statusCode: 422,
    });
    expect(await vendor().adapter.checkHealth(config, {})).toMatchObject({ healthy: false, statusCode: 401 });
    expect(await vendor(new Error('boom')).adapter.checkHealth(config, { apiKey: KEY })).toMatchObject({
      healthy: false,
      statusCode: 504,
    });
  });

  it('TEST-FRD-046 the configuration is checked: an https endpoint without credentials, and a timeout between 100 ms and a minute', () => {
    const adapter = new FraudRestAdapter();
    expect(adapter.validateConfig({ apiEndpoint: 'https://api.fraud-vendor.example.test' })).toEqual({
      valid: true,
      errors: undefined,
    });
    expect(adapter.validateConfig({ apiEndpoint: 'http://x.test' }).valid).toBe(false);
    expect(adapter.validateConfig({ apiEndpoint: 'https://x.test', timeoutMs: 5 }).valid).toBe(false);
    expect(adapter.validateConfig({ apiEndpoint: 'https://x.test', timeoutMs: 5000 }).valid).toBe(true);
    expect(adapter.validateConfig(null).valid).toBe(false);
    expect(adapter.providerId).toBe('FRAUD_REST');
    expect(adapter.supportedCapabilities).toEqual(['FRAUD.CHECK']);
  });
});
