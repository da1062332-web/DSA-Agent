// P4-11: the lender REST adapter (LENDER.CASE_STATUS), with a scripted fetch. No network call is made. The request format is the one written in the header
// of providers/lender-rest-adapter.ts (assumed, not read from a lender's API document). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  LenderRestAdapter,
  MAX_PACKAGE_BASE64_CHARS,
  readLenderStatus,
  type LenderFetch,
} from '../src/modules/integrations/providers/lender-rest-adapter';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  redirect: string;
}
type Reply = { status: number; body?: unknown } | Error;

function scripted(reply: Reply) {
  const calls: Call[] = [];
  const fetchImpl: LenderFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body, redirect: init.redirect });
    if (reply instanceof Error) throw reply;
    const body = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {});
    return { status: reply.status, text: async () => body };
  };
  return { adapter: new LenderRestAdapter({ fetchImpl }), calls };
}

const KEY = 'lender-api-key-synthetic-0001';
const CONFIG = { apiEndpoint: 'https://api.lender-x.example.test/' };
const context = { correlationId: 'corr-lender-0001', tenantId: 'ten_a', environment: 'SANDBOX' as const };
const PACKAGE = Buffer.from('synthetic zip bytes: not a real package').toString('base64');
const pushInput = (over: Record<string, unknown> = {}) => ({
  kind: 'PUSH_CASE',
  caseReference: 'lcs_01JSYNTHETIC0000000001',
  attemptNo: 1,
  productCategory: 'PL',
  packageSha256: 'a'.repeat(64),
  packageFileName: 'lcs_01JSYNTHETIC0000000001.zip',
  packageBase64: PACKAGE,
  correlationId: 'corr-lender-0001',
  ...over,
});
const statusInput = (over: Record<string, unknown> = {}) => ({
  kind: 'FETCH_STATUS',
  lenderReference: 'LX-991',
  correlationId: 'corr-lender-0001',
  ...over,
});
const run = (
  adapter: LenderRestAdapter,
  input: Record<string, unknown>,
  config: Record<string, unknown> = CONFIG,
  apiKey: string | null = KEY,
) => adapter.execute('LENDER.CASE_STATUS', input, config, apiKey ? { apiKey } : {}, context);
const timeout = () => Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });

describe('P4-11 lender REST adapter: push', () => {
  it('TEST-LAC-020 a push is one POST with the key in a header (never in the URL), an idempotency key from the case, no redirect followed, and the lender reference comes back', async () => {
    const { adapter, calls } = scripted({ status: 201, body: { reference: 'LX-991', status: 'Received' } });
    const res = await run(adapter, pushInput());
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ reference: 'LX-991', lenderStatus: 'Received' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('https://api.lender-x.example.test/v1/cases');
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]!.headers['idempotency-key']).toBe('push-lcs_01JSYNTHETIC0000000001-1');
    expect(calls[0]!.redirect).toBe('error');
    expect(JSON.parse(calls[0]!.body!)).toEqual({
      caseReference: 'lcs_01JSYNTHETIC0000000001',
      attemptNo: 1,
      productCategory: 'PL',
      package: { fileName: 'lcs_01JSYNTHETIC0000000001.zip', sha256: 'a'.repeat(64), contentBase64: PACKAGE },
    });
  });

  it('TEST-LAC-021 a lender that already has the case (409 with its reference) counts as accepted; one that says so without a reference is a refusal', async () => {
    const dup = await run(scripted({ status: 409, body: { reference: 'LX-991' } }).adapter, pushInput());
    expect(dup.success).toBe(true);
    expect(dup.data).toMatchObject({ reference: 'LX-991' });
    const bare = await run(scripted({ status: 409, body: {} }).adapter, pushInput());
    expect(bare.success).toBe(false);
    expect(bare.data).toEqual({ outcome: 'REFUSED', reason: 'REJECTED_BY_LENDER' });
  });

  it('TEST-LAC-022 each refusal of the lender is one fixed outcome: invalid case, credential refused, too large, busy, down, and a timeout', async () => {
    const outcome = async (reply: Reply) => (await run(scripted(reply).adapter, pushInput())).data;
    expect(await outcome({ status: 422 })).toEqual({ outcome: 'REFUSED', reason: 'REJECTED_BY_LENDER' });
    expect(await outcome({ status: 400 })).toEqual({ outcome: 'REFUSED', reason: 'REJECTED_BY_LENDER' });
    expect(await outcome({ status: 401 })).toEqual({ outcome: 'REFUSED', reason: 'AUTHORISATION_REJECTED' });
    expect(await outcome({ status: 403 })).toEqual({ outcome: 'REFUSED', reason: 'AUTHORISATION_REJECTED' });
    expect(await outcome({ status: 413 })).toEqual({ outcome: 'REFUSED', reason: 'TOO_LARGE' });
    expect(await outcome({ status: 429 })).toEqual({ outcome: 'REFUSED', reason: 'RATE_LIMITED' });
    expect(await outcome({ status: 404 })).toEqual({ outcome: 'REFUSED', reason: 'CONNECTION_UNUSABLE' });
    expect(await outcome({ status: 500 })).toEqual({ outcome: 'UNKNOWN', reason: null });
    expect(await outcome({ status: 503 })).toEqual({ outcome: 'UNKNOWN', reason: null });
    expect(await outcome(timeout())).toEqual({ outcome: 'UNKNOWN', reason: null });
  });

  it('TEST-LAC-023 an answer of 200 without a usable reference is not an acceptance: it is unknown, so the push is tried again', async () => {
    for (const body of [{}, { reference: '' }, { reference: 'has space' }, { reference: 5 }, 'not json']) {
      const res = await run(scripted({ status: 200, body }).adapter, pushInput());
      expect(res.success, JSON.stringify(body)).toBe(false);
      expect(res.data).toEqual({ outcome: 'UNKNOWN', reason: null });
      expect(res.error?.retryable).toBe(true);
    }
  });

  it('TEST-LAC-024 a package that is too large, a case that is not well formed, a missing key or endpoint make no call at all', async () => {
    for (const [input, config, key] of [
      [pushInput({ packageBase64: 'A'.repeat(MAX_PACKAGE_BASE64_CHARS + 1) }), CONFIG, KEY],
      [pushInput({ caseReference: 'has space' }), CONFIG, KEY],
      [pushInput({ packageSha256: 'short' }), CONFIG, KEY],
      [pushInput({ packageBase64: '' }), CONFIG, KEY],
      [pushInput({ packageFileName: '../x.zip' }), CONFIG, KEY],
      [pushInput(), {}, KEY],
      [pushInput(), { apiEndpoint: 'http://api.lender-x.example.test' }, KEY],
      [pushInput(), { apiEndpoint: 'https://user:pass@api.lender-x.example.test' }, KEY],
      [pushInput(), CONFIG, null],
      [{ kind: 'SOMETHING_ELSE' }, CONFIG, KEY],
    ] as Array<[Record<string, unknown>, Record<string, unknown>, string | null]>) {
      const { adapter, calls } = scripted({ status: 201, body: { reference: 'LX-1' } });
      const res = await run(adapter, input, config, key);
      expect(res.success, JSON.stringify([config, key])).toBe(false);
      expect(calls, JSON.stringify([config, key])).toHaveLength(0);
    }
    const tooBig = await run(
      scripted({ status: 201 }).adapter,
      pushInput({ packageBase64: 'A'.repeat(MAX_PACKAGE_BASE64_CHARS + 1) }),
    );
    expect(tooBig.data).toEqual({ outcome: 'REFUSED', reason: 'TOO_LARGE' });
  });
});

describe('P4-11 lender REST adapter: status', () => {
  it("TEST-LAC-025 a status read is one GET of the lender reference (encoded), and the answer is the lender's word, its reason and its question", async () => {
    const { adapter, calls } = scripted({
      status: 200,
      body: {
        reference: 'LX-991',
        status: 'Query Raised',
        reason: 'Needs a document',
        query: { text: 'Send the latest utility bill', dueDate: '2026-12-10' },
      },
    });
    const res = await run(adapter, statusInput({ lenderReference: 'LX/991' }));
    expect(res.success).toBe(true);
    expect(res.data).toEqual({
      lenderStatus: 'Query Raised',
      reasonText: 'Needs a document',
      query: { text: 'Send the latest utility bill', dueDate: '2026-12-10' },
    });
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.url).toBe('https://api.lender-x.example.test/v1/cases/LX%2F991');
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]!.body).toBeUndefined();
  });

  it('TEST-LAC-026 a lender that has no such case is NOT_FOUND; the other answers are the same fixed outcomes as for a push', async () => {
    const outcome = async (reply: Reply) => (await run(scripted(reply).adapter, statusInput())).data;
    expect(await outcome({ status: 404 })).toEqual({ outcome: 'NOT_FOUND', reason: null });
    expect(await outcome({ status: 401 })).toEqual({ outcome: 'REFUSED', reason: 'AUTHORISATION_REJECTED' });
    expect(await outcome({ status: 429 })).toEqual({ outcome: 'REFUSED', reason: 'RATE_LIMITED' });
    expect(await outcome({ status: 502 })).toEqual({ outcome: 'UNKNOWN', reason: null });
    expect(await outcome(timeout())).toEqual({ outcome: 'UNKNOWN', reason: null });
    // 200 without a readable status word is unknown, never a status.
    for (const body of [{}, { status: '' }, { status: 'x'.repeat(61) }, { status: 'bad;word' }, 'not json']) {
      expect(await outcome({ status: 200, body }), JSON.stringify(body)).toEqual({
        outcome: 'UNKNOWN',
        reason: null,
      });
    }
  });

  it('TEST-LAC-027 a lender reference that climbs a path or is not well formed makes no call', async () => {
    for (const lenderReference of ['../x', 'LX/../991', 'has space', '', 'x'.repeat(101)]) {
      const { adapter, calls } = scripted({ status: 200, body: { status: 'Approved' } });
      const res = await run(adapter, statusInput({ lenderReference }));
      expect(res.success, lenderReference).toBe(false);
      expect(calls, lenderReference).toHaveLength(0);
    }
  });

  it('TEST-LAC-028 the body of a status is read only as far as it can be trusted: a bounded reason, a question with a real due date, and nothing else', () => {
    expect(readLenderStatus({ status: 'Approved' })).toEqual({
      lenderStatus: 'Approved',
      reasonText: null,
      query: null,
    });
    expect(readLenderStatus({ status: 'Declined', reason: 'r'.repeat(2000) })!.reasonText).toHaveLength(1000);
    expect(
      readLenderStatus({ status: 'Q', query: { text: 'Send it', dueDate: '10/12/2026' } })!.query,
    ).toEqual({ text: 'Send it', dueDate: null });
    expect(readLenderStatus({ status: 'Q', query: { text: '' } })!.query).toBeNull();
    expect(readLenderStatus({ status: 'Q', query: 'a question' })!.query).toBeNull();
    expect(readLenderStatus({})).toBeNull();
  });
});

describe('P4-11 lender REST adapter: what is never said', () => {
  it('TEST-LAC-029 the credential and the package are in no result: not in an error, not in data, not in metadata, for every kind of answer', async () => {
    const replies: Reply[] = [
      { status: 201, body: { reference: 'LX-1' } },
      { status: 401 },
      { status: 404 },
      { status: 422 },
      { status: 429 },
      { status: 500 },
      timeout(),
      Object.assign(new Error(`connect failed for ${KEY} ${PACKAGE}`), { name: 'Error' }),
    ];
    for (const reply of replies) {
      for (const input of [pushInput(), statusInput()]) {
        const res = await run(scripted(reply).adapter, input);
        const seen = JSON.stringify({ error: res.error, data: res.data, metadata: res.metadata });
        expect(seen).not.toContain(KEY);
        expect(seen).not.toContain(PACKAGE);
      }
    }
  });

  it('TEST-LAC-030 the connection settings: an https endpoint without credentials is valid, anything else says what is wrong; and the health check reads /v1/health', async () => {
    const adapter = new LenderRestAdapter();
    expect(adapter.validateConfig({ apiEndpoint: 'https://api.lender-x.example.test' }).valid).toBe(true);
    expect(
      adapter.validateConfig({ apiEndpoint: 'https://api.lender-x.example.test', timeoutMs: 5000 }).valid,
    ).toBe(true);
    for (const bad of [
      {},
      { apiEndpoint: 'http://x.example.test' },
      { apiEndpoint: 'https://api.lender-x.example.test', timeoutMs: 5 },
      null,
      'x',
    ]) {
      const verdict = adapter.validateConfig(bad);
      expect(verdict.valid, JSON.stringify(bad)).toBe(false);
      expect(verdict.errors?.length ?? 0).toBeGreaterThan(0);
    }
    const up = scripted({ status: 200 });
    expect((await up.adapter.checkHealth(CONFIG, { apiKey: KEY })).healthy).toBe(true);
    expect(up.calls[0]!.url).toBe('https://api.lender-x.example.test/v1/health');
    const down = await scripted({ status: 503 }).adapter.checkHealth(CONFIG, { apiKey: KEY });
    expect(down).toMatchObject({ healthy: false, statusCode: 503 });
    const timedOut = await scripted(timeout()).adapter.checkHealth(CONFIG, { apiKey: KEY });
    expect(timedOut.healthy).toBe(false);
    expect(JSON.stringify(timedOut)).not.toContain(KEY);
    const noKey = scripted({ status: 200 });
    expect((await noKey.adapter.checkHealth(CONFIG, {})).healthy).toBe(false);
    expect(noKey.calls).toHaveLength(0);
  });
});
