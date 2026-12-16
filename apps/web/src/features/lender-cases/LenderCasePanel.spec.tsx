// apps/web/src/features/lender-cases/LenderCasePanel.spec.tsx — owner: Dev 4 (UI-LCS-001 Automated Component Tests)
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCaseActionPlan, LenderCasePanel, lenderCasesLoadError } from './LenderCasePanel';
import type { LenderCaseResource } from './types';
import { ApiError } from './api';
import * as useMeModule from '../../api/useMe';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return {
    ...actual,
    useMe: vi.fn(),
  };
});

function renderPanel(applicationId = 'app_01JTESTAPP000000000000001', initialCases?: LenderCaseResource[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (initialCases !== undefined) {
    queryClient.setQueryData(['lender-cases', applicationId], initialCases);
  }

  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <LenderCasePanel applicationId={applicationId} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const sampleCase = (status: LenderCaseResource['status']): LenderCaseResource => ({
  id: `lcs_${status}`,
  tenantId: 'ten_test',
  applicationId: 'app_01JTESTAPP000000000000001',
  lenderId: 'lnd_hdfc',
  productVersionId: 'prv_1',
  empanelmentId: 'emp_1',
  attemptNo: 1,
  status,
  stalenessFlag: false,
  tags: [],
  lockVersion: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  createdBy: 'usr_test',
  updatedAt: '2026-12-01T00:00:00.000Z',
  updatedBy: 'usr_test',
});

describe('Module 18 — LenderCasePanel Frontend Component (UI-LCS-001)', () => {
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

  it('renders LenderCasePanel container with title and hides action button for view-only users', () => {
    mockGrants(['application.read']);
    const html = renderPanel();

    expect(html).toContain('Banking Partner Attempts');
    expect(html).not.toContain('+ New Banking Partner Attempt');
    expect(html).toContain('Send to one or several banking partners');
  });

  it('renders + New Banking Partner Attempt when user has lender_case.submit', () => {
    mockGrants(['application.read', 'lender_case.submit']);
    const html = renderPanel();

    expect(html).toContain('Banking Partner Attempts');
    expect(html).toContain('+ New Banking Partner Attempt');
  });

  it('TEST-LCS-UI-LOAD-01 a 403 on the list says the role cannot view banking partner attempts, as information, not a failure', () => {
    const msg = lenderCasesLoadError(
      new ApiError('FORBIDDEN', 'Permission denied: lender_case.read required.', 403),
    );
    expect(msg.severity).toBe('info');
    expect(msg.text).toContain('Your role cannot view banking partner attempts');
    expect(msg.text).not.toContain('lender_case.read');
  });

  it('TEST-LCS-UI-LOAD-02 any other load failure is an error that asks for a refresh', () => {
    expect(lenderCasesLoadError(new ApiError('INTERNAL_ERROR', 'boom', 500))).toEqual({
      severity: 'error',
      text: 'Banking partner attempts could not be loaded. Refresh the page to try again.',
    });
    expect(lenderCasesLoadError(new Error('network')).severity).toBe('error');
  });

  it('renders initial loading state when query is loading', () => {
    mockGrants(['application.read']);
    const html = renderPanel();

    expect(html).toContain('MuiCircularProgress-root');
  });

  it('shows only one primary action and overflow menu on PACKAGE_READY rows instead of all 8 buttons', () => {
    mockGrants(['application.read', 'lender_case.read', 'lender_case.submit', 'lender_case.update_status']);
    const html = renderPanel('app_01JTESTAPP000000000000001', [sampleCase('PACKAGE_READY')]);

    expect(html).toContain('>Submit<');
    expect(html).toContain('aria-label="More actions"');
    expect(html).not.toContain('>Build Package<');
    expect(html).not.toContain('>Update Status<');
    expect(html).not.toContain('>Respond to Query<');
    expect(html).not.toContain('>Loan payout<');
    expect(html).not.toContain('>Withdraw<');
    expect(html).not.toContain('>Approval<');
  });

  it('shows only Submit + More actions for DRAFT rows so users can lock & submit in one step', () => {
    mockGrants(['application.read', 'lender_case.read', 'lender_case.submit']);
    const html = renderPanel('app_01JTESTAPP000000000000001', [sampleCase('DRAFT')]);

    expect(html).toContain('>Submit<');
    expect(html).toContain('aria-label="More actions"');
    expect(html).not.toContain('>Build Package<');
  });

  it('shows Respond to Query as primary CTA when QUERY_RAISED', () => {
    mockGrants(['application.read', 'lender_case.read', 'lender_case.update_status']);
    const html = renderPanel('app_01JTESTAPP000000000000001', [sampleCase('QUERY_RAISED')]);

    expect(html).toContain('>Respond to Query<');
    expect(html).toContain('aria-label="More actions"');
  });

  it('shows View Details only without overflow menu on terminal REJECTED rows', () => {
    mockGrants(['application.read', 'lender_case.read', 'lender_case.submit', 'lender_case.update_status']);
    const html = renderPanel('app_01JTESTAPP000000000000001', [sampleCase('REJECTED')]);

    expect(html).toContain('>View Details<');
    expect(html).not.toContain('aria-label="More actions"');
  });

  it('buildCaseActionPlan keeps a single next-step primary action across every status', () => {
    const allPerms = {
      canSubmit: true,
      canUpdateStatus: true,
      canSanction: true,
      canDisburse: true,
    };

    expect(buildCaseActionPlan('DRAFT', allPerms).primary.id).toBe('submit');
    expect(buildCaseActionPlan('DRAFT', allPerms).secondary.map((s) => s.id)).toEqual([
      'build_package',
      'view_details',
      'withdraw',
    ]);

    expect(buildCaseActionPlan('PACKAGE_READY', allPerms).primary.id).toBe('submit');
    expect(buildCaseActionPlan('PACKAGE_READY', allPerms).secondary.map((s) => s.id)).toEqual([
      'download_package',
      'view_details',
      'withdraw',
    ]);

    expect(buildCaseActionPlan('SUBMITTED', allPerms).primary.id).toBe('update_status');
    expect(buildCaseActionPlan('SUBMITTED', allPerms).secondary.map((s) => s.id)).toEqual([
      'query',
      'approval',
      'download_package',
      'view_details',
      'withdraw',
    ]);

    expect(buildCaseActionPlan('QUERY_RAISED', allPerms).primary.id).toBe('respond_query');
    expect(buildCaseActionPlan('SANCTIONED', allPerms).primary.id).toBe('payout');
    expect(buildCaseActionPlan('DISBURSED', allPerms).primary.id).toBe('approval');
    expect(buildCaseActionPlan('WITHDRAWN', allPerms).primary.id).toBe('view_details');
    expect(buildCaseActionPlan('WITHDRAWN', allPerms).secondary).toEqual([]);
  });

  it('TEST-PKG-MENU-01 Download package is offered once the documents are locked, and only to a user who may submit', () => {
    const may = { canSubmit: true, canUpdateStatus: true, canSanction: false, canDisburse: false };
    const mayNot = { ...may, canSubmit: false };
    for (const status of [
      'PACKAGE_READY',
      'SUBMITTED',
      'UNDER_PROCESSING',
      'QUERY_RAISED',
      'QUERY_RESPONDED',
    ] as const) {
      const item = buildCaseActionPlan(status, may).secondary.find((i) => i.id === 'download_package');
      expect(item, status).toMatchObject({
        label: 'Download package',
        permission: 'lender_case.submit',
        testId: 'lender-case.download-package',
      });
      expect(
        buildCaseActionPlan(status, mayNot).secondary.some((i) => i.id === 'download_package'),
        status,
      ).toBe(false);
    }
    // A draft has no locked documents yet: Submit builds them. A closed file is not sent again.
    expect(buildCaseActionPlan('DRAFT', may).secondary.some((i) => i.id === 'download_package')).toBe(false);
    expect(buildCaseActionPlan('REJECTED', may).secondary.some((i) => i.id === 'download_package')).toBe(
      false,
    );
  });
});
