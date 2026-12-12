// apps/web/src/features/reporting/MisExtractsPanel.tsx — P4-05 standard MIS extracts (owner: Bhushan, guest work in MOD-RPT; folder owner
// Dipanshu told). Lists the five MIS extracts with their filters (period, lender, branch), downloads the CSV streamed by
// GET /v1/reports/{code}/extract, and schedules a report to email recipients through POST /v1/report-schedules. Mobile and email are
// masked by the API; this screen never sees a raw value.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { MIS_REPORT_CODES, MIS_REPORTS, type MisReportCode } from '@dsa/contracts';
import { apiDownload, apiFetch, errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { useCreateReportSchedule } from './api';

interface Option {
  id: string;
  name: string;
}

/** Lenders and branches for the pickers. A user who may not list them still filters by typing the id. */
function useOptions(path: string) {
  return useQuery<{ data: Option[] }>({
    queryKey: ['reporting', 'mis-options', path],
    queryFn: () => apiFetch<{ data: Option[] }>(path, { query: { limit: 200 } }),
    retry: false,
    staleTime: 5 * 60_000,
  });
}

/** The query string of an extract: only the filters the report takes, only the ones filled in. */
export function misExtractPath(
  code: MisReportCode,
  f: { from?: string; to?: string; lenderId?: string; branchId?: string },
): string {
  const takes = MIS_REPORTS[code].filters;
  const qs = new URLSearchParams();
  if (takes.includes('PERIOD')) {
    if (f.from) qs.set('from', f.from);
    if (f.to) qs.set('to', f.to);
  }
  if (takes.includes('LENDER') && f.lenderId) qs.set('lenderId', f.lenderId.trim());
  if (takes.includes('BRANCH') && f.branchId) qs.set('branchId', f.branchId.trim());
  const s = qs.toString();
  return `/v1/reports/${code}/extract${s ? `?${s}` : ''}`;
}

/** Recipients typed as a comma- or space-separated list; returns null when any of them is not an email address. */
export function parseRecipients(text: string): string[] | null {
  const list = text
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0 || list.length > 10) return null;
  return list.every((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) ? list : null;
}

function IdPicker(props: {
  label: string;
  testId: string;
  value: string;
  onChange: (v: string) => void;
  options: Option[] | undefined;
}) {
  const { label, testId, value, onChange, options } = props;
  if (!options)
    return (
      <TextField
        fullWidth
        size="small"
        label={`${label} id`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputProps={{ 'data-testid': testId }}
      />
    );
  return (
    <TextField
      select
      fullWidth
      size="small"
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      inputProps={{ 'data-testid': testId }}
    >
      <MenuItem value="">All</MenuItem>
      {options.map((o) => (
        <MenuItem key={o.id} value={o.id}>
          {o.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

export function MisExtractsPanel() {
  const me = useMe().data;
  const canRead =
    hasPermission(me, 'report.read') ||
    hasPermission(me, 'report.manage') ||
    hasPermission(me, 'config.manage');
  const canExport = hasPermission(me, 'export.run') || hasPermission(me, 'config.manage');
  const canSchedule =
    canRead &&
    canExport &&
    (hasPermission(me, 'report.schedule') ||
      hasPermission(me, 'report.manage') ||
      hasPermission(me, 'config.manage'));

  const lenders = useOptions('/v1/lenders');
  const branches = useOptions('/v1/branches');

  const [code, setCode] = useState<MisReportCode>('RPT_MIS_RAW');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [lenderId, setLenderId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [frequency, setFrequency] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [recipients, setRecipients] = useState('');
  const createSchedule = useCreateReportSchedule();

  const info = MIS_REPORTS[code];
  const takes = (k: 'PERIOD' | 'LENDER' | 'BRANCH') => info.filters.includes(k);

  const download = async () => {
    setError(null);
    setDownloading(true);
    try {
      await apiDownload(misExtractPath(code, { from, to, lenderId, branchId }), `${code}.csv`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setDownloading(false);
    }
  };

  const recipientList = parseRecipients(recipients);
  const submitSchedule = () => {
    if (!recipientList) return;
    const filters: Record<string, string> = {};
    if (takes('LENDER') && lenderId.trim()) filters.lenderId = lenderId.trim();
    if (takes('BRANCH') && branchId.trim()) filters.branchId = branchId.trim();
    createSchedule.mutate(
      { reportCode: code, frequency, filters, recipientEmails: recipientList, recipientScope: 'TENANT' },
      {
        onSuccess: () => {
          setScheduleOpen(false);
          setRecipients('');
        },
      },
    );
  };

  if (!canRead || !canExport)
    return (
      <Alert severity="info" data-testid="reporting.mis.no-access">
        MIS extracts need both report access and the export permission. Ask an administrator if you need them.
      </Alert>
    );

  return (
    <Box data-testid="reporting.mis.panel">
      <Typography variant="h6" fontWeight={600}>
        Standard MIS extracts
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Download a CSV now or email it on a schedule. Mobile numbers and emails are masked, rows follow your
        branch scope, and every extract is recorded in the audit trail with the filters used.
      </Typography>

      <Grid container spacing={2} sx={{ mb: 3 }}>
        {MIS_REPORT_CODES.map((c) => (
          <Grid item key={c} xs={12} sm={6} md={4}>
            <Card
              variant="outlined"
              data-testid={`reporting.mis.report.${c}`}
              onClick={() => setCode(c)}
              sx={{
                cursor: 'pointer',
                height: '100%',
                borderColor: c === code ? 'primary.main' : undefined,
                borderWidth: c === code ? 2 : 1,
              }}
            >
              <CardContent>
                <Typography fontWeight={600}>{MIS_REPORTS[c].title}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>
                  {MIS_REPORTS[c].description}
                </Typography>
                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                  {MIS_REPORTS[c].filters.map((f) => (
                    <Chip key={f} size="small" label={f.toLowerCase()} />
                  ))}
                </Box>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Card variant="outlined">
        <CardContent>
          <Typography fontWeight={600} sx={{ mb: 2 }}>
            {info.title}: filters
          </Typography>
          <Grid container spacing={2}>
            {takes('PERIOD') && (
              <>
                <Grid item xs={12} sm={6} md={3}>
                  <TextField
                    fullWidth
                    size="small"
                    type="date"
                    label={`From (${info.periodBasis.toLowerCase()})`}
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    InputLabelProps={{ shrink: true }}
                    inputProps={{ 'data-testid': 'reporting.mis.from' }}
                  />
                </Grid>
                <Grid item xs={12} sm={6} md={3}>
                  <TextField
                    fullWidth
                    size="small"
                    type="date"
                    label="To"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    InputLabelProps={{ shrink: true }}
                    inputProps={{ 'data-testid': 'reporting.mis.to' }}
                  />
                </Grid>
              </>
            )}
            {takes('LENDER') && (
              <Grid item xs={12} sm={6} md={3}>
                <IdPicker
                  label="Banking partner"
                  testId="reporting.mis.lender"
                  value={lenderId}
                  onChange={setLenderId}
                  options={lenders.data?.data}
                />
              </Grid>
            )}
            {takes('BRANCH') && (
              <Grid item xs={12} sm={6} md={3}>
                <IdPicker
                  label="Branch"
                  testId="reporting.mis.branch"
                  value={branchId}
                  onChange={setBranchId}
                  options={branches.data?.data}
                />
              </Grid>
            )}
          </Grid>
          {error && (
            <Alert severity="error" sx={{ mt: 2 }} data-testid="reporting.mis.error">
              {error}
            </Alert>
          )}
          <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
            <Button
              variant="contained"
              disabled={downloading}
              onClick={() => void download()}
              data-testid="reporting.mis.download"
            >
              {downloading ? 'Preparing…' : 'Download CSV'}
            </Button>
            {canSchedule && (
              <Button
                variant="outlined"
                onClick={() => setScheduleOpen(true)}
                data-testid="reporting.mis.schedule"
              >
                Schedule
              </Button>
            )}
          </Box>
        </CardContent>
      </Card>

      <Dialog open={scheduleOpen} onClose={() => setScheduleOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Schedule {info.title}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Each run is emailed at 09:00 IST and covers the period just ended (yesterday, last Monday to
            Sunday, or last month)
            {code === 'RPT_WIP' || code === 'RPT_SUD' ? '; this report is a snapshot of the day it runs' : ''}
            . It keeps the banking partner and branch chosen above and never shows more than you can see today.
          </Typography>
          <TextField
            select
            fullWidth
            size="small"
            label="Frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as typeof frequency)}
            sx={{ mb: 2 }}
            inputProps={{ 'data-testid': 'reporting.mis.schedule-frequency' }}
          >
            <MenuItem value="DAILY">Daily</MenuItem>
            <MenuItem value="WEEKLY">Weekly (Monday)</MenuItem>
            <MenuItem value="MONTHLY">Monthly (1st)</MenuItem>
          </TextField>
          <TextField
            fullWidth
            size="small"
            label="Recipient emails"
            helperText="Separate addresses with commas. Up to 10."
            value={recipients}
            error={recipients.length > 0 && !recipientList}
            onChange={(e) => setRecipients(e.target.value)}
            inputProps={{ 'data-testid': 'reporting.mis.schedule-recipients' }}
          />
          {createSchedule.error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorText(createSchedule.error)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setScheduleOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={!recipientList || createSchedule.isPending}
            onClick={submitSchedule}
            data-testid="reporting.mis.schedule-save"
          >
            Save schedule
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
