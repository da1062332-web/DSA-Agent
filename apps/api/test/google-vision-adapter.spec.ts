// P4-07: the Google Cloud Vision adapter (STORAGE.DOC_OCR), with a scripted fetch. No network call is made. The request format is the one written in
// the header of providers/google-vision-ocr.ts (read from the vendor's documentation, not run against an account). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { GoogleVisionAdapter } from '../src/modules/integrations/providers/google-vision-adapter';
import type { FetchLike } from '../src/modules/integrations/providers/vendor-http';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}
type Reply = { status: number; body?: string } | Error;

function scripted(replies: Reply[]) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!;
    if (reply instanceof Error) throw reply;
    return { status: reply.status, text: async () => reply.body ?? '{}' };
  };
  return { adapter: new GoogleVisionAdapter({ fetchImpl }), calls };
}

const KEY = 'vision-key-synthetic-0001';
const FILE = Buffer.from('synthetic file bytes: not a real document');
const B64 = FILE.toString('base64');
const context = { correlationId: 'corr-ocr-0001', tenantId: 'ten_a', environment: 'SANDBOX' as const };
const read = (
  adapter: GoogleVisionAdapter,
  over: Record<string, unknown> = {},
  config: Record<string, unknown> = {},
  apiKey: string | null = KEY,
) =>
  adapter.execute(
    'STORAGE.DOC_OCR',
    { kind: 'READ_TEXT', mimeType: 'image/png', contentBase64: B64, correlationId: 'corr-ocr-0001', ...over },
    config,
    apiKey ? { apiKey } : {},
    context,
  );
const ok = (text: string) => ({
  status: 200,
  body: JSON.stringify({ responses: [{ fullTextAnnotation: { text } }] }),
});
const timeout = () =>
  Object.assign(new Error('The operation timed out for synthetic-file'), { name: 'TimeoutError' });

describe('P4-07 Google Vision text reading', () => {
  it('TEST-DOC-050 an image is one JSON POST with the key in a header (never in the URL), and the answer is the text', async () => {
    const { adapter, calls } = scripted([ok('line one\nline two')]);
    const res = await read(adapter);
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ text: 'line one\nline two' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('https://vision.googleapis.com/v1/images:annotate');
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.headers['x-goog-api-key']).toBe(KEY);
    expect(JSON.parse(calls[0]!.body)).toEqual({
      requests: [{ image: { content: B64 }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] }],
    });
  });

  it('TEST-DOC-051 a PDF goes to the file endpoint for its first five pages, and the page texts are joined', async () => {
    const pages = JSON.stringify({
      responses: [
        {
          responses: [
            { fullTextAnnotation: { text: 'page one' } },
            { fullTextAnnotation: { text: 'page two' } },
          ],
        },
      ],
    });
    const { adapter, calls } = scripted([{ status: 200, body: pages }]);
    const res = await read(adapter, { mimeType: 'application/pdf' });
    expect((res.data as { text: string }).text).toContain('page one');
    expect((res.data as { text: string }).text).toContain('page two');
    expect(calls[0]!.url).toBe('https://vision.googleapis.com/v1/files:annotate');
    expect(JSON.parse(calls[0]!.body).requests[0]).toEqual({
      inputConfig: { mimeType: 'application/pdf', content: B64 },
      features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
      pages: [1, 2, 3, 4, 5],
    });
  });

  it('TEST-DOC-052 a file with no text is an empty text (read, nothing found), and a per-file error inside a 200 answer is "not read"', async () => {
    const empty = scripted([{ status: 200, body: JSON.stringify({ responses: [{}] }) }]);
    expect((await read(empty.adapter)).data).toEqual({ text: '' });
    const refused = scripted([
      {
        status: 200,
        body: JSON.stringify({ responses: [{ error: { code: 3, message: 'Bad image data' } }] }),
      },
    ]);
    const res = await read(refused.adapter);
    expect(res.success).toBe(false);
    expect(res.data).toEqual({ outcome: 'NOT_READ', called: true });
    expect(res.error?.code).toBe('VALIDATION_ERROR');
    expect(refused.calls).toHaveLength(1);
  });

  it('TEST-DOC-053 a 4xx is surely not read and is not repeated; a 429 is a rate limit; a bad key is a credentials problem', async () => {
    for (const [status, code, retryable] of [
      [400, 'VALIDATION_ERROR', false],
      [403, 'INTERNAL_ERROR', false],
      [429, 'RATE_LIMITED', true],
    ] as const) {
      const { adapter, calls } = scripted([
        { status, body: JSON.stringify({ error: { message: 'detail with synthetic-file' } }) },
      ]);
      const res = await read(adapter);
      expect(res.success, String(status)).toBe(false);
      expect(res.data, String(status)).toEqual({ outcome: 'NOT_READ', called: true });
      expect(res.error?.code, String(status)).toBe(code);
      expect(res.error?.retryable, String(status)).toBe(retryable);
      expect(calls, String(status)).toHaveLength(1);
    }
  });

  it('TEST-DOC-054 a gateway error, a timeout and an unreadable answer are unknown (a read may be tried again); a gateway error is retried once here', async () => {
    const gateway = scripted([{ status: 503 }]);
    const res = await read(gateway.adapter);
    expect(res.data).toEqual({ outcome: 'UNKNOWN', called: true });
    expect(res.error?.retryable).toBe(true);
    expect(gateway.calls).toHaveLength(2);
    const slow = scripted([timeout()]);
    expect((await read(slow.adapter)).data).toEqual({ outcome: 'UNKNOWN', called: true });
    expect(slow.calls).toHaveLength(2);
    for (const body of [
      'not json',
      '{}',
      JSON.stringify({ responses: [] }),
      JSON.stringify({ responses: [7] }),
    ]) {
      const garbage = scripted([{ status: 200, body }]);
      const r = await read(garbage.adapter);
      expect(r.success, body).toBe(false);
      expect((r.data as { outcome: string }).outcome, body).toBe('UNKNOWN');
    }
  });

  it('TEST-DOC-055 a request that cannot be sent is refused before any call: no key, a wrong type, no file, an http endpoint, a file over 12 MB', async () => {
    const { adapter, calls } = scripted([ok('x')]);
    const cases: Array<[string, Awaited<ReturnType<typeof read>>]> = [
      ['no key', await read(adapter, {}, {}, null)],
      ['type', await read(adapter, { mimeType: 'image/gif' })],
      ['no file', await read(adapter, { contentBase64: '' })],
      ['http', await read(adapter, {}, { apiEndpoint: 'http://vision.example.test' })],
      ['too large', await read(adapter, { contentBase64: 'A'.repeat(17 * 1024 * 1024) })],
      ['kind', await adapter.execute('STORAGE.DOC_OCR', { kind: 'SOMETHING' }, {}, { apiKey: KEY }, context)],
      [
        'capability',
        await adapter.execute('STORAGE.DOC_SCAN', { kind: 'READ_TEXT' }, {}, { apiKey: KEY }, context),
      ],
    ];
    for (const [name, res] of cases) {
      expect(res.success, name).toBe(false);
      expect(res.data, name).toMatchObject({ outcome: 'NOT_READ', called: false });
    }
    expect(calls).toHaveLength(0);
  });

  it('TEST-DOC-056 nothing a failure reports carries the key, the file or the vendor text', async () => {
    for (const reply of [
      { status: 400, body: '{"error":{"message":"synthetic-file leaked"}}' },
      { status: 503 },
      timeout(),
    ] as Reply[]) {
      const { adapter } = scripted([reply]);
      const text = JSON.stringify(await read(adapter));
      for (const secret of [KEY, B64, 'synthetic-file', 'leaked']) expect(text, secret).not.toContain(secret);
    }
  });

  it('TEST-DOC-057 the connection settings are checked and the health check never calls the provider', async () => {
    const { adapter, calls } = scripted([ok('x')]);
    expect(adapter.validateConfig({}).valid).toBe(true);
    expect(
      adapter.validateConfig({ apiEndpoint: 'https://vision.example.test', timeoutMs: 5000 }).valid,
    ).toBe(true);
    expect(adapter.validateConfig({ apiEndpoint: 'http://vision.example.test' }).valid).toBe(false);
    expect(adapter.validateConfig({ timeoutMs: 5 }).valid).toBe(false);
    expect(adapter.validateConfig('nope').valid).toBe(false);
    expect((await adapter.checkHealth({}, { apiKey: KEY })).healthy).toBe(true);
    expect((await adapter.checkHealth({}, {})).healthy).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
