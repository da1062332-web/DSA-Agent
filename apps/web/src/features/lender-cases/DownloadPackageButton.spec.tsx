// apps/web/src/features/lender-cases/DownloadPackageButton.spec.tsx — owner: Bhushan (the package button on a completed loan file)
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import * as useMeModule from '../../api/useMe';
import { DownloadPackageButton } from './DownloadPackageButton';
import { completedPackageCase } from './full-package';
import type { LenderCaseResource, LenderCaseStatus } from './types';

vi.mock('../../api/useMe', async () => {
  const actual = await vi.importActual<typeof useMeModule>('../../api/useMe');
  return { ...actual, useMe: vi.fn() };
});

const APP = 'app_01JTESTAPP000000000000001';

const aCase = (status: LenderCaseStatus, attemptNo: number, packageId: string | null = `pkg_${attemptNo}`) =>
  ({ id: `lcs_${attemptNo}`, applicationId: APP, status, attemptNo, packageId }) as LenderCaseResource;

function html(grants: string[], cases: LenderCaseResource[]) {
  vi.mocked(useMeModule.useMe).mockReturnValue({
    data: { grants: grants.map((code) => ({ code, scope: 'TENANT', branchIds: [] })) },
    isLoading: false,
    isError: false,
  } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['lender-cases', APP], cases);
  return renderToString(
    <QueryClientProvider client={client}>
      <DownloadPackageButton applicationId={APP} />
    </QueryClientProvider>,
  );
}

describe('TEST-PKG-BTN the package on a completed loan file', () => {
  it('TEST-PKG-BTN-01 is offered to a person who may submit, when a case has a locked package', () => {
    const out = html(['lender_case.submit'], [aCase('DISBURSED', 1)]);
    expect(out).toContain('data-testid="application.download-package"');
    expect(out).toContain('Download package');
  });

  it('TEST-PKG-BTN-02 is not offered without lender_case.submit', () => {
    expect(html(['application.read'], [aCase('DISBURSED', 1)])).toBe('');
  });

  it('TEST-PKG-BTN-03 is not offered when no case has a locked package', () => {
    expect(html(['lender_case.submit'], [aCase('DISBURSED', 1, null)])).toBe('');
    expect(html(['lender_case.submit'], [])).toBe('');
  });

  it('TEST-PKG-BTN-04 takes the case that carried the loan, over a later refused or open attempt', () => {
    const cases = [aCase('DISBURSED', 1), aCase('REJECTED', 2), aCase('SUBMITTED', 3)];
    expect(completedPackageCase(cases)?.attemptNo).toBe(1);
  });

  it('TEST-PKG-BTN-05 takes the latest among equals, and falls back to whatever has a package', () => {
    expect(completedPackageCase([aCase('CLOSED', 1), aCase('SANCTIONED', 2)])?.attemptNo).toBe(2);
    expect(completedPackageCase([aCase('WITHDRAWN', 1), aCase('REJECTED', 2)])?.attemptNo).toBe(2);
    expect(completedPackageCase([aCase('DISBURSED', 1, null), aCase('SUBMITTED', 2)])?.attemptNo).toBe(2);
    expect(completedPackageCase([])).toBeNull();
  });
});
