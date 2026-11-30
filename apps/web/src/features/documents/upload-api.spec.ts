// A checklist upload goes only to the backend API (TEST-SECRETS-08, P4-15 P0): the upload intent, the signed PUT and the completion.
// Nothing else is contacted, and supabase-js is never asked for Storage.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('../../api/client', async (orig) => ({ ...(await orig<Record<string, unknown>>()), apiFetch }));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));
const supabaseModule = vi.hoisted(() => ({ getSupabase: vi.fn() }));
vi.mock('../../auth/supabase', () => supabaseModule);

import { uploadChecklistDocument } from './api';

describe('TEST-SECRETS-08 checklist uploads use only the backend API', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    apiFetch.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    apiFetch
      .mockResolvedValueOnce({ uploadIntentId: 'uin_1', url: '/public/v1/document-uploads/tok' })
      .mockResolvedValueOnce({ versionId: 'dver_1', status: 'CLEAN' });
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('TEST-SECRETS-08 an upload calls the intent, the signed PUT on the API and the completion, and nothing else', async () => {
    const file = new File([new Uint8Array([37, 80, 68, 70])], 'statement.pdf', { type: 'application/pdf' });
    await uploadChecklistDocument('chk_bank_1', file);

    expect(apiFetch.mock.calls.map((c) => c[0])).toEqual([
      '/v1/documents/upload-intents',
      '/v1/upload-intents/uin_1/completion',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://api.test/public/v1/document-uploads/tok');
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'PUT' });
    expect(supabaseModule.getSupabase).not.toHaveBeenCalled();
  });
});
