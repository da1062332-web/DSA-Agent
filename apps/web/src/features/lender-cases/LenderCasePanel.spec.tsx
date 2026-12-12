// apps/web/src/features/lender-cases/LenderCasePanel.spec.tsx — owner: Dev 4 (UI-LCS-001 Automated Component Tests)
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LenderCasePanel, lenderCasesLoadError } from './LenderCasePanel';
import { ApiError } from './api';
import * as useMeModule from '../../api/useMe';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return {
    ...actual,
    useMe: vi.fn(),
  };
});

function renderPanel(applicationId = 'app_01JTESTAPP000000000000001') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <LenderCasePanel applicationId={applicationId} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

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
    expect(html).toContain('Sequential and parallel banking partner submissions');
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
});
