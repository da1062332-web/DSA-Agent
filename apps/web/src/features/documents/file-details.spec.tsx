// P4-07: the checklist row offers the file details, and the re-scan call is what the API expects. No network: fetch is stubbed.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../api/useMe';

const me = vi.hoisted(() => ({ grants: [] as { code: string; scope: string; branchIds: string[] }[] }));
vi.mock('../../api/useMe', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useMe: () => ({ data: { id: 'usr_me', grants: me.grants } as Me }),
}));
vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
  }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));

import { rescanDocumentVersion } from './api';
import { ChecklistItemActions } from './ChecklistItemActions';
import type { ChecklistItem } from './model';

const item = (over: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id: 'chk_1',
  applicationId: 'app_1',
  partyId: 'pty_1',
  documentTypeCode: 'PAN_CARD',
  ordinal: 1,
  mandatory: true,
  requiredCount: 1,
  periodMonths: null,
  status: 'SUBMITTED',
  rejectReason: null,
  attestationNote: null,
  reviewedBy: null,
  reviewedAt: null,
  documentId: 'doc_1',
  sourceDecisionId: 'dec_1',
  version: 0,
  ...over,
});
const row = (itemOver: Partial<ChecklistItem>, ...codes: string[]) => {
  me.grants = codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] }));
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <ChecklistItemActions item={item(itemOver)} />
    </QueryClientProvider>,
  );
};

describe('P4-07 file details on a checklist row', () => {
  it('TEST-DOC-170 a row with a file offers Details to anyone who may view it, and a row without a file does not', () => {
    expect(row({}, 'document.view')).toContain('data-testid="documents.details.chk_1"');
    expect(row({ documentId: null }, 'document.view')).not.toContain('documents.details.chk_1');
    // Without the permission the row offers nothing about the file.
    expect(row({}, 'lead.read')).not.toContain('documents.details.chk_1');
  });
});

describe('P4-07 the re-scan call', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('TEST-DOC-171 posts to /v1/document-versions/{id}/rescan with the bearer token and the Idempotency-Key it was given, and encodes the id', async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ id: 'dvr_1', scanStatus: 'CLEAN' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const result = await rescanDocumentVersion('dvr 1/x', 'idem_rescan_0001');
    expect(result.scanStatus).toBe('CLEAN');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://api.test/v1/document-versions/dvr%201%2Fx/rescan');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer test-token');
    expect(headers.get('Idempotency-Key')).toBe('idem_rescan_0001');
  });

  it('TEST-DOC-172 a refusal from the API (the scanner does not answer) is an error the panel can show, not a result', async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'DEPENDENCY_UNAVAILABLE',
              message: 'Document uploads are unavailable.',
              httpStatus: 503,
              correlationId: 'corr_1',
              details: [],
              retryable: true,
            },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    await expect(rescanDocumentVersion('dvr_1', 'idem_rescan_0002')).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });
});
