// apps/web/src/features/reporting/MisExtractsPanel.spec.tsx — P4-05 standard MIS extracts screen (owner: Bhushan). Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MisExtractsPanel, misExtractPath, parseRecipients } from './MisExtractsPanel';

const grants = vi.hoisted(() => ({ codes: ['report.read', 'export.run', 'report.schedule'] as string[] }));

vi.mock('../../api/useMe', () => ({
  useMe: () => ({ data: { id: 'usr_01JTESTUSER' }, isLoading: false }),
  hasPermission: (_me: unknown, code: string) => grants.codes.includes(code),
}));
vi.mock('./api', () => ({
  useCreateReportSchedule: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

const render = () =>
  renderToString(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}
    >
      <MisExtractsPanel />
    </QueryClientProvider>,
  );

describe('P4-05 MIS extracts panel', () => {
  it('TEST-RPT-MIS-UI-001 lists the five extracts with their filters, download and schedule', () => {
    const html = render();
    for (const code of ['RPT_MIS_RAW', 'RPT_WIP', 'RPT_SUD', 'RPT_GO_NO_GO', 'RPT_REJECT_REASONS'])
      expect(html).toContain(`data-testid="reporting.mis.report.${code}"`);
    expect(html).toContain('Raw-data MIS');
    expect(html).toContain('data-testid="reporting.mis.from"');
    expect(html).toContain('data-testid="reporting.mis.lender"');
    expect(html).toContain('data-testid="reporting.mis.branch"');
    expect(html).toContain('data-testid="reporting.mis.download"');
    expect(html).toContain('data-testid="reporting.mis.schedule"');
  });

  it('TEST-RPT-MIS-UI-002 without export.run the screen explains instead of offering a download', () => {
    grants.codes = ['report.read'];
    try {
      const html = render();
      expect(html).toContain('reporting.mis.no-access');
      expect(html).not.toContain('reporting.mis.download');
    } finally {
      grants.codes = ['report.read', 'export.run', 'report.schedule'];
    }
  });

  it('TEST-RPT-MIS-UI-003 schedule is hidden without a schedule permission', () => {
    grants.codes = ['report.read', 'export.run'];
    try {
      expect(render()).not.toContain('reporting.mis.schedule"');
    } finally {
      grants.codes = ['report.read', 'export.run', 'report.schedule'];
    }
  });

  it('TEST-RPT-MIS-UI-004 the extract path carries only the filters the report takes', () => {
    expect(misExtractPath('RPT_SUD', {})).toBe('/v1/reports/RPT_SUD/extract');
    expect(
      misExtractPath('RPT_SUD', {
        from: '2026-11-01',
        to: '2026-11-30',
        lenderId: 'lnd_1',
        branchId: 'brn_1',
      }),
    ).toBe('/v1/reports/RPT_SUD/extract?from=2026-11-01&to=2026-11-30&lenderId=lnd_1&branchId=brn_1');
    // Go/No-Go has no lender filter: a lender left selected from another report is not sent (the API would refuse it).
    expect(misExtractPath('RPT_GO_NO_GO', { lenderId: 'lnd_1', branchId: 'brn_1' })).toBe(
      '/v1/reports/RPT_GO_NO_GO/extract?branchId=brn_1',
    );
  });

  it('TEST-RPT-MIS-UI-005 recipients must all be email addresses', () => {
    expect(parseRecipients('owner@example.test, ops@example.test')).toEqual([
      'owner@example.test',
      'ops@example.test',
    ]);
    expect(parseRecipients('owner@example.test; not-an-email')).toBeNull();
    expect(parseRecipients('   ')).toBeNull();
  });
});
