// P4-07: the DigiLocker adapter (VERIFICATION.DIGILOCKER), with a scripted fetch. No network call is made. The request format is the one written in the
// header of providers/digilocker-adapter.ts (read from the vendor's description, not run against a partner account). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  DigiLockerAdapter,
  MAX_DIGILOCKER_FILE_BYTES,
  type GetFetch,
} from '../src/modules/integrations/providers/digilocker-adapter';

interface Call {
  url: string;
  headers: Record<string, string>;
  redirect: string;
}
type Reply = { status: number; type?: string; bytes?: Buffer } | Error;

function scripted(reply: Reply) {
  const calls: Call[] = [];
  const fetchImpl: GetFetch = async (url, init) => {
    calls.push({ url, headers: init.headers, redirect: init.redirect });
    if (reply instanceof Error) throw reply;
    const bytes = reply.bytes ?? Buffer.from('%PDF-1.4 synthetic');
    return {
      status: reply.status,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === 'content-type' ? (reply.type ?? 'application/pdf') : null,
      },
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
  };
  return { adapter: new DigiLockerAdapter({ fetchImpl }), calls };
}

const TOKEN = 'dl-access-token-synthetic-0001';
const URI = 'in.gov.pan-PANCR-synthetic0001';
const CONFIG = { apiEndpoint: 'https://digilocker.example.test/' };
const context = { correlationId: 'corr-dl-0001', tenantId: 'ten_a', environment: 'SANDBOX' as const };
const fetchDoc = (
  adapter: DigiLockerAdapter,
  over: Record<string, unknown> = {},
  config: Record<string, unknown> = CONFIG,
) =>
  adapter.execute(
    'VERIFICATION.DIGILOCKER',
    { kind: 'FETCH_DOCUMENT', documentUri: URI, accessToken: TOKEN, correlationId: 'corr-dl-0001', ...over },
    config,
    {},
    context,
  );
const timeout = () => Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });

describe('P4-07 DigiLocker document fetch', () => {
  it('TEST-DOC-110 one GET with the customer token in a header (never in the URL), no redirect followed, and the file comes back as base64 with its type', async () => {
    const bytes = Buffer.from('%PDF-1.4 synthetic pan card');
    const { adapter, calls } = scripted({ status: 200, bytes });
    const res = await fetchDoc(adapter);
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ contentBase64: bytes.toString('base64'), mimeType: 'application/pdf' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`https://digilocker.example.test/public/oauth2/1/file/${URI}`);
    expect(calls[0]!.url).not.toContain(TOKEN);
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    // A redirect would send the customer's token to another host.
    expect(calls[0]!.redirect).toBe('error');
  });

  it('TEST-DOC-111 each answer of the vendor maps to one outcome: refused token, no such document, busy, down, and anything else', async () => {
    const outcome = async (reply: Reply) => {
      const res = await fetchDoc(scripted(reply).adapter);
      return { success: res.success, data: res.data };
    };
    expect(await outcome({ status: 401 })).toEqual({
      success: false,
      data: { outcome: 'NOT_FETCHED', reason: 'AUTHORISATION_REJECTED' },
    });
    expect((await outcome({ status: 403 })).data).toEqual({
      outcome: 'NOT_FETCHED',
      reason: 'AUTHORISATION_REJECTED',
    });
    expect((await outcome({ status: 404 })).data).toEqual({
      outcome: 'NOT_FETCHED',
      reason: 'DOCUMENT_NOT_FOUND',
    });
    expect((await outcome({ status: 429 })).data).toEqual({ outcome: 'NOT_FETCHED', reason: 'RATE_LIMITED' });
    expect((await outcome({ status: 500 })).data).toEqual({ outcome: 'UNKNOWN', reason: null });
    expect((await outcome({ status: 503 })).data).toEqual({ outcome: 'UNKNOWN', reason: null });
    expect((await outcome({ status: 302 })).data).toEqual({
      outcome: 'NOT_FETCHED',
      reason: 'PROVIDER_REFUSED',
    });
    expect((await outcome(timeout())).data).toEqual({ outcome: 'UNKNOWN', reason: null });
  });

  it('TEST-DOC-112 only a PDF, JPEG or PNG is taken (a content type may carry parameters), and an empty or oversized file is refused', async () => {
    for (const type of [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'application/pdf; charset=binary',
      'IMAGE/PNG',
    ]) {
      const res = await fetchDoc(scripted({ status: 200, type }).adapter);
      expect(res.success, type).toBe(true);
    }
    for (const type of ['application/xml', 'text/html', 'application/octet-stream']) {
      const res = await fetchDoc(scripted({ status: 200, type }).adapter);
      expect(res.success, type).toBe(false);
      expect(res.data).toEqual({ outcome: 'NOT_FETCHED', reason: 'PROVIDER_REFUSED' });
    }
    expect((await fetchDoc(scripted({ status: 200, bytes: Buffer.alloc(0) }).adapter)).success).toBe(false);
    expect(
      (await fetchDoc(scripted({ status: 200, bytes: Buffer.alloc(MAX_DIGILOCKER_FILE_BYTES + 1) }).adapter))
        .success,
    ).toBe(false);
    expect(
      (await fetchDoc(scripted({ status: 200, bytes: Buffer.alloc(MAX_DIGILOCKER_FILE_BYTES) }).adapter))
        .success,
    ).toBe(true);
  });

  it('TEST-DOC-113 a request that is not well formed, or a connection that is not usable, makes no call at all', async () => {
    for (const [over, config] of [
      [{ documentUri: '../../etc/passwd' }, CONFIG],
      [{ documentUri: 'in.gov.pan/../x' }, CONFIG],
      [{ documentUri: 'has space' }, CONFIG],
      [{ documentUri: '' }, CONFIG],
      [{ documentUri: 5 }, CONFIG],
      [{ kind: 'LIST_DOCUMENTS' }, CONFIG],
      [{ accessToken: 'short' }, CONFIG],
      [{ accessToken: undefined }, CONFIG],
      [{}, {}],
      [{}, { apiEndpoint: 'http://digilocker.example.test' }],
      [{}, { apiEndpoint: 'https://user:pass@digilocker.example.test' }],
    ] as Array<[Record<string, unknown>, Record<string, unknown>]>) {
      const { adapter, calls } = scripted({ status: 200 });
      const res = await fetchDoc(adapter, over, config);
      expect(res.success, JSON.stringify([over, config])).toBe(false);
      expect(calls, JSON.stringify([over, config])).toHaveLength(0);
    }
    const wrongCapability = scripted({ status: 200 });
    const res = await wrongCapability.adapter.execute(
      'KYC.PAN',
      { kind: 'FETCH_DOCUMENT' },
      CONFIG,
      {},
      context,
    );
    expect(res.success).toBe(false);
    expect(wrongCapability.calls).toHaveLength(0);
  });

  it('TEST-DOC-114 the customer token is in no result: not in an error, not in data, not in metadata, for every kind of answer', async () => {
    const replies: Reply[] = [
      { status: 200 },
      { status: 401 },
      { status: 404 },
      { status: 429 },
      { status: 500 },
      { status: 302 },
      { status: 200, type: 'application/xml' },
      timeout(),
      Object.assign(new Error(`connect failed for ${TOKEN}`), { name: 'Error' }),
    ];
    for (const reply of replies) {
      const res = await fetchDoc(scripted(reply).adapter);
      const seen = JSON.stringify({ error: res.error, metadata: res.metadata });
      expect(seen).not.toContain(TOKEN);
      if (!res.success) expect(JSON.stringify(res.data)).not.toContain(TOKEN);
    }
  });

  it('TEST-DOC-115 the connection settings: an https endpoint without credentials is valid, anything else says what is wrong', () => {
    const adapter = new DigiLockerAdapter();
    expect(adapter.validateConfig({ apiEndpoint: 'https://digilocker.example.test' }).valid).toBe(true);
    expect(
      adapter.validateConfig({ apiEndpoint: 'https://digilocker.example.test', timeoutMs: 5000 }).valid,
    ).toBe(true);
    for (const bad of [
      {},
      { apiEndpoint: 'http://x.example.test' },
      { apiEndpoint: 'not a url' },
      { apiEndpoint: 'https://digilocker.example.test', timeoutMs: 5 },
      null,
      'x',
    ]) {
      const verdict = adapter.validateConfig(bad);
      expect(verdict.valid, JSON.stringify(bad)).toBe(false);
      expect(verdict.errors?.length ?? 0).toBeGreaterThan(0);
    }
  });
});
