import { describe, expect, it } from 'vitest';
import type { ReportRunDto } from '@dsa/contracts';
import { reportRunFileName, reportRunNotice } from './report-run-notice';

const run = (over: Partial<ReportRunDto> = {}): ReportRunDto => ({
  id: 'rpr_01TEST',
  tenantId: 'ten_01TEST',
  reportCode: 'LEAD_PIPELINE',
  status: 'COMPLETED',
  parameters: {},
  rowCount: 42,
  resultSummary: { format: 'CSV' },
  createdBy: 'usr_01TEST',
  createdAt: '2026-12-17T10:00:00.000Z',
  completedAt: '2026-12-17T10:00:00.000Z',
  downloadUrl: '/v1/report-runs/rpr_01TEST/download',
  errorMessage: null,
  ...over,
});

describe('report run notice', () => {
  it('TEST-RPT-RUN-001 a completed run says ready with its row count and offers the download', () => {
    const n = reportRunNotice('Lead Pipeline Register', run());
    expect(n.severity).toBe('success');
    expect(n.message).toContain('is ready (42 rows)');
    expect(n.message).not.toMatch(/queued/i);
    expect(n.run?.id).toBe('rpr_01TEST');
  });

  it('TEST-RPT-RUN-002 a run without a file points to the list; a failed run is an error', () => {
    expect(reportRunNotice('X', run({ downloadUrl: null, rowCount: 1 })).message).toContain('(1 row). It is listed');
    expect(reportRunNotice('X', run({ status: 'FAILED', errorMessage: 'boom' })).severity).toBe('error');
    expect(reportRunNotice('X', run({ status: 'PENDING' })).severity).toBe('info');
  });

  it('TEST-RPT-RUN-003 the file name matches the content the API wrote', () => {
    expect(reportRunFileName(run())).toBe('report_lead_pipeline_rpr_01TEST.csv');
    expect(reportRunFileName(run({ resultSummary: { format: 'JSON' } }))).toMatch(/\.json$/);
    expect(reportRunFileName(run({ resultSummary: { format: 'XLSX' } }))).toMatch(/\.csv$/);
  });
});
