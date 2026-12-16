import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACCESS_DENIED_TEXT,
  ApiError,
  apiFetch,
  apiFetchFile,
  apiStream,
  errorText,
  MODULE_NOT_ENABLED_TEXT,
  registerStepUpHandler,
  registerStepUpRefusedHandler,
} from './client';

vi.mock('../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));
vi.mock('../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'a.b.c' } } }) },
  }),
}));

describe('apiStream', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('TEST-WEB-STREAM-001 keeps the API code and status of a refused stream, so a refusal is not retried like an outage', async () => {
    const envelope = {
      error: {
        code: 'STEP_UP_REQUIRED',
        message: 'Two-step verification is required for your role.',
        httpStatus: 401,
        correlationId: 'corr-1',
        details: [],
        retryable: false,
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(envelope), { status: 401 })),
    );
    const err = await apiStream('/v1/notifications/stream', new AbortController().signal).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'STEP_UP_REQUIRED', httpStatus: 401, correlationId: 'corr-1' });
  });

  it('TEST-WEB-STREAM-002 still reports the HTTP status when the error body is not the API envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad gateway', { status: 502 })),
    );
    const err = await apiStream('/v1/notifications/stream', new AbortController().signal).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'INTERNAL_ERROR', httpStatus: 502 });
  });
});

describe('apiFetchFile', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('TEST-WEB-FILE-001 gives the file with the name and type the API sent, and sends the token', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('PK-bytes', {
          status: 200,
          headers: {
            'content-type': 'application/zip',
            'content-disposition': 'attachment; filename="lender-pack-lcs_1.zip"',
          },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const file = await apiFetchFile('/v1/lender-cases/lcs_1/pack');
    expect(file.filename).toBe('lender-pack-lcs_1.zip');
    expect(file.contentType).toBe('application/zip');
    expect(await file.blob.text()).toBe('PK-bytes');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, { headers: Headers }];
    expect(String(url)).toBe('http://api.test/v1/lender-cases/lcs_1/pack');
    expect(init.headers.get('Authorization')).toBe('Bearer a.b.c');
  });

  it('TEST-WEB-FILE-002 a refusal keeps the API code and message, and no file is returned', async () => {
    const envelope = {
      error: {
        code: 'INVALID_STATE',
        message: 'The submission package is not locked yet.',
        httpStatus: 409,
        correlationId: 'corr-2',
        details: [],
        retryable: false,
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(envelope), { status: 409 })),
    );
    const err = await apiFetchFile('/v1/lender-cases/lcs_1/pack').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'INVALID_STATE', httpStatus: 409 });
  });

  it('TEST-WEB-FILE-003 without a name from the API the name is left for the caller', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('x', { status: 200 })),
    );
    expect((await apiFetchFile('/v1/x')).filename).toBeNull();
  });
});

describe('errorText', () => {
  it('gives one clear message for any refused permission, whatever the API said', () => {
    expect(errorText(new ApiError('FORBIDDEN', 403, 'Principal requires message.send'))).toBe(
      ACCESS_DENIED_TEXT,
    );
  });
  it('TEST-MODULE-01 a module the tenant has switched off reads as a plan matter, not a permission, and hides the internal module code', () => {
    const err = new ApiError('MODULE_NOT_ENABLED', 403, 'MOD-VER is not enabled for this tenant.');
    const text = errorText(err);
    expect(text).toBe(MODULE_NOT_ENABLED_TEXT);
    expect(text).not.toContain('MOD-VER');
    expect(text).not.toBe(ACCESS_DENIED_TEXT);
  });
  it('keeps field details and the reference for other errors', () => {
    const err = new ApiError('VALIDATION_ERROR', 422, 'Invalid.', 'ref1', [
      { field: 'name', issue: 'REQUIRED' },
    ]);
    expect(errorText(err)).toBe('Invalid. — name: required (ref ref1)');
  });
  it('TEST-ORG-UI-01 an issue code reads as words, while a message keeps its case (a branch code pattern stays upper case)', () => {
    const err = new ApiError('VALIDATION_ERROR', 422, 'Invalid.', undefined, [
      { field: 'pincodePrefixes', issue: 'NEEDS_LANGUAGE' },
      { field: 'code', issue: 'Invalid string: must match pattern /^[A-Z0-9_-]{2,20}$/' },
    ]);
    expect(errorText(err)).toBe(
      'Invalid. — pincodePrefixes: needs language, code: Invalid string: must match pattern /^[A-Z0-9_-]{2,20}$/',
    );
  });
  it('handles plain errors and unknown values', () => {
    expect(errorText(new Error('boom'))).toBe('boom');
    expect(errorText('x')).toBe('Something went wrong.');
  });
  it('maps internal error class names (e.g. System.Xml.XmlElement) to plain user messages', () => {
    const errWithXml = new ApiError('INTERNAL_ERROR', 500, 'System.Xml.XmlElement');
    expect(errorText(errWithXml)).not.toContain('System.Xml');
    expect(errorText(errWithXml)).toBe('An unexpected error occurred.');

    const plainErrorWithXml = new Error('Unhandled exception: System.Xml.XmlElement');
    expect(errorText(plainErrorWithXml)).not.toContain('System.Xml');
    expect(errorText(plainErrorWithXml)).toBe('An unexpected error occurred.');
  });
});

describe('step-up', () => {
  const stepUpRefusal = () =>
    new Response(
      JSON.stringify({
        error: {
          code: 'STEP_UP_REQUIRED',
          message: 'Two-step verification is required for your role.',
          httpStatus: 401,
          correlationId: 'corr-2',
          details: [],
          retryable: false,
        },
      }),
      { status: 401 },
    );

  afterEach(() => {
    registerStepUpHandler(null);
    registerStepUpRefusedHandler(null);
    vi.unstubAllGlobals();
  });

  it('TEST-WEB-STEPUP-001 tells the shell when a step-up cannot be given, and still fails the request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => stepUpRefusal()),
    );
    registerStepUpHandler(async () => false);
    const refused = vi.fn();
    registerStepUpRefusedHandler(refused);
    await expect(apiFetch('/v1/leads')).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED', httpStatus: 401 });
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('TEST-WEB-STEPUP-002 retries the request once after a successful step-up and does not notify the shell', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(stepUpRefusal())
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    registerStepUpHandler(async () => true);
    const refused = vi.fn();
    registerStepUpRefusedHandler(refused);
    await expect(apiFetch('/v1/leads')).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refused).not.toHaveBeenCalled();
  });
});
