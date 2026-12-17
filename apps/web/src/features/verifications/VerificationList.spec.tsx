// apps/web/src/features/verification/VerificationList.spec.tsx — owner: Developer 2
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VerificationListPage } from './VerificationListPage';
import * as useMeModule from '../../api/useMe';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return {
    ...actual,
    useMe: vi.fn(),
  };
});

function renderVerificationList(initialPath = '/verifications') {
  return renderToString(
    <MemoryRouter initialEntries={[initialPath]}>
      <VerificationListPage />
    </MemoryRouter>,
  );
}

describe('Module 19 — VerificationListPage Component Rendering', () => {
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

  it('renders page header and hides + New Verification for view-only users', () => {
    mockGrants(['verification.read']);
    const html = renderVerificationList();

    expect(html).toContain('Verification Cases');
    expect(html).not.toContain('+ New Verification');
    expect(html).toContain('Workbench View');
    expect(html).toContain(
      'Check documents, identity (KYC) and bank statements',
    );
    expect(html).not.toContain('field investigation');
  });

  it('renders + New Verification when user possesses verification.perform', () => {
    mockGrants(['verification.read', 'verification.perform']);
    const html = renderVerificationList();

    expect(html).toContain('Verification Cases');
    expect(html).toContain('+ New Verification');
  });

  it('renders KPI summary cards', () => {
    const html = renderVerificationList();

    expect(html).toContain('Total Verifications');
    expect(html).toContain('Pending Initiation');
    expect(html).toContain('Under Review / Assigned');
    expect(html).toContain('Verified / Complete');
  });

  it('renders filter controls for status, type, and priority', () => {
    const html = renderVerificationList();

    expect(html).toContain('Status');
    expect(html).toContain('Verification Type');
    expect(html).toContain('Priority');
    expect(html).toContain('Refresh');
  });

  it('renders table columns correctly', () => {
    const html = renderVerificationList();

    expect(html).not.toContain('Verification ID');
    expect(html).toContain('Application');
    expect(html).toContain('Type');
    expect(html).toContain('Priority');
    // The outcome shows under the status of a row that has one, not as its own column (table fits without a sideways scroll).
    expect(html).toContain('Status');
    expect(html).toContain('Assigned to');
    expect(html).toContain('Actions');
  });
});
