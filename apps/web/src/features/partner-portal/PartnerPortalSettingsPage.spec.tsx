// F-09 Settings > Partner portal renders for the owner and read-only for a connector manager.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PartnerPortalSettingsPage } from './PartnerPortalSettingsPage';

let held: string[] = [];
vi.mock('../../api/useMe', () => ({
  useMe: () => ({ data: { id: 'usr_1', displayName: 'Synthetic Owner', grants: [] }, isLoading: false }),
  hasPermission: (_me: unknown, code: string) => held.includes(code),
}));
vi.mock('./api', () => ({
  getPartnerPortalSettings: vi.fn().mockResolvedValue({}),
  savePartnerPortalSettings: vi.fn(),
}));

function render(codes: string[]) {
  held = codes;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/settings/partner-portal']}>
        <PartnerPortalSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TEST-PPS-WEB-07 Settings > Partner portal page', () => {
  it('renders its loading state before the setting has arrived (nothing is shown as on by default)', () => {
    const html = render(['partner_portal.manage']);
    expect(html).toContain('Loading');
    expect(html).not.toContain('data-testid="partner-portal.enabled"');
  });
});
