// Connector compliance (RBI NBFC RBC Second Amendment Directions 2026, in force 2027-01-01; migration 0173): the signed undertaking
// (101F), the certification (101D) and training (101B) of one connector, what it still lacks, and the DSA list for lenders (101C).
// Activation needs the undertaking and an agreement in force; certification and training are shown so they are closed before a lender
// asks. Records are append-only: a correction or renewal is recorded again and the newest is in force.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  todayDateOnly,
  type ConnectorComplianceKind,
  type ConnectorComplianceRecord,
  type ConnectorComplianceSummary,
  type ConnectorResource,
  type DsaListItem,
} from '@dsa/contracts';
import { apiFetch, errorText, newIdempotencyKey } from '../../api/client';
import { DataTable } from '../../ui';
import { UserName } from '../../shell/display';
import {
  COMPLIANCE_KIND_OPTIONS,
  complianceBody,
  complianceFormErrors,
  dayText,
  dsaListCsv,
  emptyComplianceForm,
  GAP_SHORT,
  GAP_TEXT,
  type ComplianceForm,
} from './connector-compliance-model';

const kindLabel = (kind: ConnectorComplianceKind) =>
  COMPLIANCE_KIND_OPTIONS.find((o) => o.value === kind)?.label ?? kind;

function describeRecord(r: ConnectorComplianceRecord): string {
  switch (r.kind) {
    case 'UNDERTAKING':
      return `${r.documentVersion}, signed ${dayText(r.signedOn)}`;
    case 'CERTIFICATION':
      return `${r.certificationType} by ${r.issuer}, no. ${r.certificateNumber}, ${dayText(r.issuedOn)} to ${dayText(r.validTo)}`;
    case 'TRAINING':
      return `${r.courseName}, completed ${dayText(r.completedOn)}`;
  }
}

/** Fetches every page of the DSA list and saves it as a CSV file. */
async function downloadDsaList(): Promise<number> {
  const items: DsaListItem[] = [];
  let cursor: string | null = null;
  do {
    const page: { data: DsaListItem[]; meta: { nextCursor: string | null } } = await apiFetch(
      `/v1/connectors/dsa-list?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    items.push(...page.data);
    cursor = page.meta.nextCursor;
  } while (cursor);
  const blob = new Blob([dsaListCsv(items)], { type: 'text/csv;charset=utf-8' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dsa-list-${todayDateOnly()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
  return items.length;
}

function StatusCard({
  title,
  ok,
  warn,
  lines,
  testId,
}: {
  title: string;
  ok: boolean;
  warn?: string | null;
  lines: string[];
  testId: string;
}) {
  return (
    <Card variant="outlined" sx={{ height: '100%' }} data-testid={testId}>
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="subtitle2" fontWeight={700}>
            {title}
          </Typography>
          <Chip
            size="small"
            color={ok ? 'success' : warn ? 'warning' : 'error'}
            label={ok ? 'In place' : (warn ?? 'Missing')}
          />
        </Stack>
        {lines.map((l) => (
          <Typography key={l} variant="body2" color="text.secondary">
            {l}
          </Typography>
        ))}
      </CardContent>
    </Card>
  );
}

export function ConnectorComplianceTab({
  connector,
  canManage,
  canExportList,
}: {
  connector: ConnectorResource;
  /** connector.manage: records undertaking, certification and training. */
  canManage: boolean;
  /** connector.manage or connector.read_all: downloads the DSA list. */
  canExportList: boolean;
}) {
  const queryClient = useQueryClient();
  const today = todayDateOnly();
  const compliance = useQuery<ConnectorComplianceSummary>({
    queryKey: ['connector-compliance', connector.id],
    queryFn: () => apiFetch<ConnectorComplianceSummary>(`/v1/connectors/${connector.id}/compliance`),
  });

  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<ComplianceForm>(emptyComplianceForm);
  const [key, setKey] = React.useState('');
  const [touched, setTouched] = React.useState(false);
  const record = useMutation({
    meta: { successMessage: 'Compliance record saved.' },
    mutationFn: () =>
      apiFetch<ConnectorComplianceRecord>(`/v1/connectors/${connector.id}/compliance-records`, {
        method: 'POST',
        idempotencyKey: key,
        body: complianceBody(form),
      }),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['connector-compliance', connector.id] });
      void queryClient.invalidateQueries({ queryKey: ['connector-activity', connector.id] });
    },
  });
  const exportList = useMutation({ mutationFn: downloadDsaList });

  const errors = complianceFormErrors(form, today);
  const openFor = (kind: ConnectorComplianceKind) => {
    setForm(emptyComplianceForm(kind));
    setKey(newIdempotencyKey());
    setTouched(false);
    record.reset();
    setOpen(true);
  };
  // A changed form is a new request; the same form sent again (a retry) keeps its key.
  const edit = (patch: Partial<ComplianceForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setKey(newIdempotencyKey());
  };
  const field = (
    name: keyof ComplianceForm,
    label: string,
    extra: { type?: string; helper?: string } = {},
  ) => (
    <TextField
      label={label}
      type={extra.type ?? 'text'}
      value={form[name]}
      onChange={(e) => edit({ [name]: e.target.value } as Partial<ComplianceForm>)}
      error={touched && !!errors[name]}
      helperText={(touched && errors[name]) || extra.helper}
      InputLabelProps={extra.type === 'date' ? { shrink: true } : undefined}
      inputProps={{ 'data-testid': `con.compliance.${name}` }}
      fullWidth
    />
  );

  if (compliance.isLoading) return <CircularProgress size={24} />;
  if (compliance.isError) return <Alert severity="error">{errorText(compliance.error)}</Alert>;
  const s = compliance.data!;
  const terminated = connector.status === 'TERMINATED';
  const certExpired = s.gaps.includes('CERTIFICATION_EXPIRED');

  return (
    <Stack spacing={3}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
        <Box>
          <Typography variant="h6" fontWeight={700}>
            RBI compliance
          </Typography>
          <Typography variant="body2" color="text.secondary">
            From 1 January 2027 a DSA needs a signed undertaking before any sales work, a certification, and
            trained staff.
          </Typography>
        </Box>
        {canExportList && (
          <Button
            variant="outlined"
            disabled={exportList.isPending}
            onClick={() => exportList.mutate()}
            data-testid="con.compliance.export-dsa-list"
          >
            {exportList.isPending ? 'Preparing…' : 'Download DSA list (CSV)'}
          </Button>
        )}
      </Stack>
      {exportList.isError && <Alert severity="error">{errorText(exportList.error)}</Alert>}
      {exportList.isSuccess && (
        <Alert severity="success" onClose={() => exportList.reset()}>
          DSA list downloaded: {exportList.data} connector{exportList.data === 1 ? '' : 's'}.
        </Alert>
      )}

      {s.activationBlockers.length > 0 ? (
        <Alert severity="error" data-testid="con.compliance.blockers">
          This connector cannot be activated yet:{' '}
          {s.activationBlockers.map((g) => GAP_TEXT[g].replace(/\.$/, '').toLowerCase()).join('; ')}.
        </Alert>
      ) : s.gaps.length > 0 ? (
        <Alert severity="warning" data-testid="con.compliance.gaps">
          Still to close: {s.gaps.map((g) => GAP_SHORT[g].toLowerCase()).join(', ')}.
        </Alert>
      ) : (
        <Alert severity="success" data-testid="con.compliance.complete">
          Everything is in place.
        </Alert>
      )}

      <Grid container spacing={2}>
        <Grid item xs={12} md={6} lg={3}>
          <StatusCard
            testId="con.compliance.card-undertaking"
            title="Signed undertaking"
            ok={!!s.undertaking}
            lines={
              s.undertaking
                ? [s.undertaking.documentVersion ?? '', `Signed ${dayText(s.undertaking.signedOn)}`]
                : ['Needed before activation (101F).']
            }
          />
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <StatusCard
            testId="con.compliance.card-agreement"
            title="Agreement in force"
            ok={!!s.activeAgreement}
            lines={
              s.activeAgreement
                ? [
                    `${dayText(s.activeAgreement.validFrom.slice(0, 10))} to ${dayText(s.activeAgreement.validTo.slice(0, 10))}`,
                    s.activeAgreement.permittedProducts.join(', '),
                  ]
                : ['Needed before activation. Add it on the Agreements tab.']
            }
          />
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <StatusCard
            testId="con.compliance.card-certification"
            title="Certification"
            ok={!!s.certification && !certExpired}
            warn={certExpired ? 'Expired' : null}
            lines={
              s.certification
                ? [
                    `${s.certification.certificationType} (${s.certification.issuer})`,
                    `No. ${s.certification.certificateNumber}`,
                    `Valid to ${dayText(s.certification.validTo)}`,
                  ]
                : ['Not recorded (101D).']
            }
          />
        </Grid>
        <Grid item xs={12} md={6} lg={3}>
          <StatusCard
            testId="con.compliance.card-training"
            title="Training"
            ok={!!s.training}
            lines={
              s.training
                ? [s.training.courseName ?? '', `Completed ${dayText(s.training.completedOn)}`]
                : ['Not recorded (101B).']
            }
          />
        </Grid>
      </Grid>

      {canManage && !terminated && (
        <Stack direction="row" spacing={1} flexWrap="wrap">
          {COMPLIANCE_KIND_OPTIONS.map((o) => (
            <Button
              key={o.value}
              variant="contained"
              size="small"
              onClick={() => openFor(o.value)}
              data-testid={`con.compliance.add-${o.value.toLowerCase()}`}
            >
              Record {o.value === 'UNDERTAKING' ? 'undertaking' : o.value.toLowerCase()}
            </Button>
          ))}
        </Stack>
      )}

      <Box>
        <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
          Records (newest first)
        </Typography>
        <DataTable<ConnectorComplianceRecord>
          dataTestId="con.table.compliance-history"
          data={s.history}
          columns={[
            { id: 'when', header: 'Recorded', render: (r) => new Date(r.recordedAt).toLocaleString('en-IN') },
            { id: 'kind', header: 'Kind', render: (r) => kindLabel(r.kind) },
            { id: 'what', header: 'Details', render: describeRecord },
            { id: 'evidence', header: 'Evidence', render: (r) => r.evidenceRef },
            {
              id: 'by',
              header: 'Recorded by',
              render: (r) => <UserName id={r.recordedBy} fallback="Name not available" />,
            },
          ]}
          keyExtractor={(r) => r.id}
          emptyMessage="Nothing is recorded for this connector yet."
        />
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Record {kindLabel(form.kind).toLowerCase()}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label="What"
              value={form.kind}
              onChange={(e) => {
                setForm(emptyComplianceForm(e.target.value as ConnectorComplianceKind));
                setKey(newIdempotencyKey());
                setTouched(false);
              }}
              inputProps={{ 'data-testid': 'con.compliance.kind' }}
            >
              {COMPLIANCE_KIND_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {o.label}
                </MenuItem>
              ))}
            </TextField>
            {form.kind === 'UNDERTAKING' && (
              <>
                {field('documentVersion', 'Undertaking version', {
                  helper: 'The version of the undertaking / code of conduct the connector signed.',
                })}
                {field('signedOn', 'Signed on', { type: 'date' })}
              </>
            )}
            {form.kind === 'CERTIFICATION' && (
              <>
                {field('certificationType', 'Certification', {
                  helper: 'The certification your banking partners accept.',
                })}
                {field('issuer', 'Issued by')}
                {field('certificateNumber', 'Certificate number')}
                <Stack direction="row" spacing={2}>
                  {field('issuedOn', 'Issued on', { type: 'date' })}
                  {field('validTo', 'Valid to', { type: 'date' })}
                </Stack>
              </>
            )}
            {form.kind === 'TRAINING' && (
              <>
                {field('courseName', 'Course')}
                {field('completedOn', 'Completed on', { type: 'date' })}
              </>
            )}
            {field('evidenceRef', 'Evidence reference', {
              helper:
                'Where the signed copy is kept, for example the uploaded file name. No identity numbers.',
            })}
            <Typography variant="caption" color="text.secondary">
              Records cannot be changed later. To correct one, record it again; the newest is the one in
              force.
            </Typography>
            {record.isError && <Alert severity="error">{errorText(record.error)}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={record.isPending}
            data-testid="con.compliance.submit"
            onClick={() => {
              setTouched(true);
              if (Object.keys(errors).length === 0) record.mutate();
            }}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
