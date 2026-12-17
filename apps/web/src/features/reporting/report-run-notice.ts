import type { ReportRunDto } from '@dsa/contracts';

/**
 * The success notice after "Run report". The API builds the file during the request and
 * returns the run as COMPLETED (reporting/service.ts startRun), so the notice says the
 * report is ready and offers its download, rather than saying it was queued.
 */
export function reportRunNotice(
  title: string,
  run: ReportRunDto,
): { severity: 'success' | 'error' | 'info'; message: string; run?: ReportRunDto } {
  if (run.status === 'FAILED') {
    return { severity: 'error', message: `"${title}" could not be generated. ${run.errorMessage ?? ''}`.trim() };
  }
  if (run.status !== 'COMPLETED') {
    return {
      severity: 'info',
      message: `"${title}" is being prepared. It will appear under Recent Report Runs below when it is ready.`,
    };
  }
  const rows = `${run.rowCount} ${run.rowCount === 1 ? 'row' : 'rows'}`;
  return {
    severity: 'success',
    message: run.downloadUrl
      ? `"${title}" is ready (${rows}). Download it here or from Recent Report Runs below.`
      : `"${title}" is ready (${rows}). It is listed under Recent Report Runs below.`,
    run,
  };
}

/**
 * The saved file name for a report run. The API writes JSON for a JSON run and CSV for
 * every other format (XLSX included), so only JSON gets its own extension.
 */
export function reportRunFileName(run: Pick<ReportRunDto, 'id' | 'reportCode' | 'resultSummary'>): string {
  const format = String(run.resultSummary?.format ?? 'CSV').toUpperCase();
  const ext = format === 'JSON' ? 'json' : 'csv';
  return `report_${run.reportCode.toLowerCase()}_${run.id}.${ext}`;
}
