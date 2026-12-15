// TEST-DOC-AUTO-UI: the switch for automatic acceptance of staff uploads on Document types. Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/supabase', () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
  }),
}));
vi.mock('../../config', () => ({
  readConfig: () => ({ success: true, data: { VITE_API_BASE_URL: 'http://api.test' } }),
}));
vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

import * as useMeModule from '../../api/useMe';
import { AutoAcceptCard } from './AutoAcceptCard';
import { AUTO_ACCEPT_SETTING, autoAcceptState } from './model';

function render(codes: string[], settings?: { key: string; value: unknown; tenantVersion?: number }[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: {
      id: 'usr_test',
      tenantId: 'ten_test',
      email: 'user@example.com',
      displayName: 'Test User',
      primaryBranchId: 'br_pune',
      queueIds: [],
      grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
      mfaVerifiedAt: null,
    },
    isLoading: false,
    isError: false,
  } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (settings) qc.setQueryData(['settings', 'effective'], settings);
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AutoAcceptCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-DOC-AUTO-UI auto-accept setting', () => {
  it('TEST-DOC-AUTO-UI-01 it is on unless the tenant switched it off, and the version to save against is the tenant row’s', () => {
    expect(autoAcceptState(undefined)).toEqual({ on: true, version: 0 });
    expect(autoAcceptState([{ key: 'other.key', value: false }])).toEqual({ on: true, version: 0 });
    expect(autoAcceptState([{ key: AUTO_ACCEPT_SETTING, value: true, tenantVersion: 2 }])).toEqual({
      on: true,
      version: 2,
    });
    expect(autoAcceptState([{ key: AUTO_ACCEPT_SETTING, value: false, tenantVersion: 3 }])).toEqual({
      on: false,
      version: 3,
    });
  });

  it('TEST-DOC-AUTO-UI-02 an administrator sees the switch on and can use it', () => {
    const html = render(['config.manage'], [{ key: AUTO_ACCEPT_SETTING, value: true, tenantVersion: 0 }]);
    expect(html).toContain('data-testid="documents.auto-accept.switch"');
    expect(html).toContain('accepted as soon as it scans clean');
    expect(html).not.toContain('Only an administrator can change this.');
    expect(html).toMatch(
      /data-testid="documents.auto-accept.switch"[^>]*checked|checked=""[^>]*data-testid="documents.auto-accept.switch"/,
    );
    expect(html).not.toMatch(
      /disabled=""[^>]*data-testid="documents.auto-accept.switch"|data-testid="documents.auto-accept.switch"[^>]*disabled=""/,
    );
  });

  it('TEST-DOC-AUTO-UI-03 switched off, the card says every upload waits for a second person', () => {
    const html = render(['config.manage'], [{ key: AUTO_ACCEPT_SETTING, value: false, tenantVersion: 1 }]);
    expect(html).toContain('waits for a second person');
    expect(html).not.toContain('accepted as soon as it scans clean');
  });

  it('TEST-DOC-AUTO-UI-04 without config.manage the setting is shown but the switch is disabled', () => {
    const html = render(['document.upload'], [{ key: AUTO_ACCEPT_SETTING, value: true, tenantVersion: 0 }]);
    expect(html).toContain('Only an administrator can change this.');
    expect(html).toMatch(
      /disabled=""[^>]*data-testid="documents.auto-accept.switch"|data-testid="documents.auto-accept.switch"[^>]*disabled=""/,
    );
  });
});
