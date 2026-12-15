import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { connectorNames, ConnectorPage, withCountryCode } from './ConnectorPage';
import { PortalPasswordDialog } from './ConnectorPortalUsers';
import * as useMeModule from '../../api/useMe';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return {
    ...actual,
    useMe: vi.fn(),
  };
});

function renderConnectorPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ConnectorPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Module 27 — ConnectorPage Component Rendering & Action Guarding', () => {
  const mockUseMe = vi.mocked(useMeModule.useMe);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mockGrants(grants: string[]) {
    mockUseMe.mockReturnValue({
      data: {
        id: 'usr_test',
        tenantId: 'ten_test',
        email: 'test@example.com',
        displayName: 'Test User',
        primaryBranchId: null,
        queueIds: [],
        grants: grants.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
        mfaVerifiedAt: null,
      },
      isLoading: false,
      isError: false,
    } as any);
  }

  it('renders ConnectorPage header and hides + Add Connector for view-only users', () => {
    mockGrants(['connector.read']);
    const html = renderConnectorPage();

    expect(html).toContain('Connectors');
    expect(html).not.toContain('+ Add Connector');
  });

  it('renders + Add Connector when user has connector.manage', () => {
    mockGrants(['connector.read', 'connector.manage']);
    const html = renderConnectorPage();

    expect(html).toContain('Connectors');
    expect(html).toContain('+ Add Connector');
  });

  it('renders clean top-level directory tabs without leaking connector-specific tabs onto main screen', () => {
    mockGrants([
      'connector.read',
      'connector.manage',
      'connector.attribution_change',
      'connector.dispute_resolve',
    ]);
    const html = renderConnectorPage();

    expect(html).toContain('>Directory<');
    expect(html).toContain('Referral requests');
    expect(html).toContain('Disputes &amp; Duplicate Referrals');
    // Connector-specific tabs are NOT rendered on the top-level main screen
    expect(html).not.toContain('Bank Accounts &amp; SOD (');
    expect(html).not.toContain('Agreements &amp; Rate Cards (');
  });

  it('TEST-CRG-UI-01 a relationship manager, finance or compliance login sees the Directory tab only: the API refuses the other two lists', () => {
    mockGrants(['connector.read']);
    const html = renderConnectorPage();

    expect(html).toContain('>Directory<');
    expect(html).not.toContain('Referral requests');
    expect(html).not.toContain('Disputes &amp; Duplicate Referrals');
  });
});

describe('TEST-CON-WEB-NAME connector name fields', () => {
  it('TEST-CON-WEB-NAME-01 an individual agent’s one name is saved as legal name and contact person; a firm keeps both', () => {
    expect(
      connectorNames({ connectorType: 'INDIVIDUAL', legalName: 'Synthetic Agent', contactPerson: '' }),
    ).toEqual({
      legalName: 'Synthetic Agent',
      contactPerson: 'Synthetic Agent',
    });
    expect(
      connectorNames({
        connectorType: 'PVT_LTD',
        legalName: 'Synthetic Loans',
        contactPerson: 'Synthetic Person',
      }),
    ).toEqual({ legalName: 'Synthetic Loans', contactPerson: 'Synthetic Person' });
  });
});

describe('TEST-CON-WEB-MOBILE connector mobile number', () => {
  it('TEST-CON-WEB-MOBILE-01 a 10-digit mobile gets +91; other input is left as typed', () => {
    expect(withCountryCode('9876500000')).toBe('+919876500000');
    expect(withCountryCode('98765 00000')).toBe('+919876500000');
    expect(withCountryCode('+919876500000')).toBe('+919876500000');
    expect(withCountryCode('12345')).toBe('12345');
  });
});

describe('TEST-CTPW-WEB portal login password dialog', () => {
  it('TEST-CTPW-WEB-01 the dialog is closed until a password was issued, and never carries one on its own', () => {
    const html = renderToString(<PortalPasswordDialog issued={null} onClose={() => undefined} />);
    expect(html).not.toContain('auth.tempPassword');
  });
});
