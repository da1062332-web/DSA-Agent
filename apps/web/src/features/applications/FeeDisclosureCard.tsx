// Fees and interest shown to the customer, on /applications/:id (RBI NBFC RBC Second Amendment Directions 2026, 101N; migration 0174).
// Before a file is submitted to a lender, staff record that the customer was shown that lender's interest rate range, processing fee
// and EMI range, how, and where the proof is kept. The server copies the figures from the latest lender match; they are typed in only
// when the lender has no eligible match result. A lender case is not submitted without a disclosure for its lender.
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { FeeDisclosure, LenderMatchRun } from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, apiFetch, errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { LenderSelect } from '../../shell/selectors';
import { UserName } from '../../shell/display';
import { DataTable } from '../../ui';
import {
  DISCLOSURE_CHANNEL_OPTIONS,
  disclosureBody,
  disclosureFormErrors,
  emptyDisclosureForm,
  matchedLenders,
  type DisclosureForm,
} from './fee-disclosure-model';
import { bpsText, rupees } from './lender-matches';

const channelLabel = (c: string) => DISCLOSURE_CHANNEL_OPTIONS.find((o) => o.value === c)?.label ?? c;

export function FeeDisclosureCard({ applicationId }: { applicationId: string }) {
  const me = useMe();
  const canRecord =
    hasPermission(me.data, 'lender_match.run') || hasPermission(me.data, 'lender_case.submit');
  const qc = useQueryClient();
  const base = `/v1/applications/${applicationId}/fee-disclosures`;
  const matchBase = `/v1/applications/${applicationId}/lender-matches`;

  const list = useQuery({
    queryKey: [base],
    queryFn: () => apiFetch<{ data: FeeDisclosure[] }>(base),
  });
  // The same query key as the lender matches card, so both read one cached run.
  const latest = useQuery({
    queryKey: [matchBase, 'latest'],
    queryFn: () =>
      apiFetch<LenderMatchRun>(`${matchBase}/latest`).catch((e: unknown) => {
        if (e instanceof ApiError && (e.httpStatus === 404 || e.httpStatus === 403)) return null;
        throw e;
      }),
  });
  const offered = matchedLenders(latest.data);
  const names = new Map((latest.data?.results ?? []).map((r) => [r.lenderId, r.lenderName]));

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<DisclosureForm>(emptyDisclosureForm);
  const [key, setKey] = useState('');
  const [touched, setTouched] = useState(false);
  const record = useMutation({
    meta: { successMessage: 'Disclosure recorded.' },
    mutationFn: () =>
      apiFetch<FeeDisclosure>(base, { method: 'POST', idempotencyKey: key, body: disclosureBody(form) }),
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: [base] });
    },
  });
  const errors = disclosureFormErrors(form);
  const openDialog = () => {
    setForm({ ...emptyDisclosureForm(offered[0]?.lenderId ?? ''), manual: offered.length === 0 });
    setKey(newIdempotencyKey());
    setTouched(false);
    record.reset();
    setOpen(true);
  };
  // A changed form is a new request; the same form sent again (a retry) keeps its key.
  const edit = (patch: Partial<DisclosureForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setKey(newIdempotencyKey());
  };
  const field = (name: keyof DisclosureForm, label: string, helper?: string) => (
    <TextField
      label={label}
      value={form[name] as string}
      onChange={(e) => edit({ [name]: e.target.value } as Partial<DisclosureForm>)}
      error={touched && !!errors[name]}
      helperText={(touched && errors[name]) || helper}
      inputProps={{ 'data-testid': `application.fee-disclosure.${name}` }}
      fullWidth
    />
  );

  const rows = list.data?.data ?? [];
  return (
    <Card sx={{ mb: 3 }} data-testid="application.fee-disclosure-card">
      <CardHeader
        title="Fees and interest shown to the customer"
        subheader="RBI 101N: before a file goes to a banking partner, the customer must be shown its interest rate and fees."
        action={
          canRecord && (
            <Button
              variant="contained"
              size="small"
              onClick={openDialog}
              data-testid="application.fee-disclosure.add"
            >
              Record disclosure
            </Button>
          )
        }
      />
      <CardContent>
        {list.isError ? (
          <Alert severity="error">{errorText(list.error)}</Alert>
        ) : rows.length === 0 && !list.isLoading ? (
          <Alert severity="warning" data-testid="application.fee-disclosure.none">
            Nothing recorded yet. A banking partner case cannot be submitted until the customer has been shown that
            banking partner's terms.
          </Alert>
        ) : (
          <DataTable<FeeDisclosure>
            dataTestId="application.fee-disclosure.table"
            data={rows}
            columns={[
              { id: 'when', header: 'Shown', render: (d) => new Date(d.disclosedAt).toLocaleString('en-IN') },
              { id: 'lender', header: 'Banking partner', render: (d) => names.get(d.lenderId) ?? d.lenderId },
              {
                id: 'rate',
                header: 'Interest rate',
                render: (d) =>
                  d.rateMinBps === d.rateMaxBps
                    ? bpsText(d.rateMinBps)
                    : `${bpsText(d.rateMinBps)} – ${bpsText(d.rateMaxBps)}`,
              },
              {
                id: 'fee',
                header: 'Processing fee',
                render: (d) =>
                  [rupees(d.processingFee), d.processingFeeBps !== null ? bpsText(d.processingFeeBps) : null]
                    .filter(Boolean)
                    .join(' / ') || '—',
              },
              {
                id: 'emi',
                header: 'EMI',
                render: (d) =>
                  !d.emiMin
                    ? '—'
                    : !d.emiMax || d.emiMax.amount === d.emiMin.amount
                      ? rupees(d.emiMin)
                      : `${rupees(d.emiMin)} – ${rupees(d.emiMax)}`,
              },
              { id: 'other', header: 'Other charges', render: (d) => d.otherCharges ?? '—' },
              { id: 'how', header: 'How', render: (d) => channelLabel(d.channel) },
              {
                id: 'source',
                header: 'Figures',
                render: (d) => (d.matchRunId ? 'From banking partner match' : 'Typed in'),
              },
              {
                id: 'by',
                header: 'Recorded by',
                render: (d) => <UserName id={d.recordedBy} fallback="Name not available" />,
              },
            ]}
            keyExtractor={(d) => d.id}
            emptyMessage="Nothing recorded yet."
          />
        )}
      </CardContent>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Record fees and interest shown</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {offered.length > 0 && (
              <FormControlLabel
                control={
                  <Checkbox
                    checked={form.manual}
                    onChange={(e) =>
                      edit({
                        manual: e.target.checked,
                        lenderId: e.target.checked ? form.lenderId : offered[0]!.lenderId,
                      })
                    }
                    inputProps={{ 'aria-label': 'Type the figures' } as Record<string, string>}
                    data-testid="application.fee-disclosure.manual"
                  />
                }
                label="The banking partner quoted other figures, or is not in the match: type them"
              />
            )}
            {form.manual ? (
              <LenderSelect
                value={form.lenderId}
                onChange={(v) => edit({ lenderId: v ?? '' })}
                error={touched && !!errors.lenderId}
                helperText={(touched && errors.lenderId) || undefined}
                data-testid="application.fee-disclosure.lender"
              />
            ) : (
              <TextField
                select
                label="Banking partner"
                value={form.lenderId}
                onChange={(e) => edit({ lenderId: e.target.value })}
                error={touched && !!errors.lenderId}
                helperText={
                  (touched && errors.lenderId) || 'The rate, fee and EMI come from the latest banking partner match.'
                }
                inputProps={{ 'data-testid': 'application.fee-disclosure.lender' }}
              >
                {offered.map((o) => (
                  <MenuItem key={o.lenderId} value={o.lenderId}>
                    {o.label}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {form.manual && (
              <>
                <Stack direction="row" spacing={2}>
                  {field('rateMinPercent', 'Lowest rate (% a year)')}
                  {field('rateMaxPercent', 'Highest rate (% a year)')}
                </Stack>
                <Stack direction="row" spacing={2}>
                  {field('processingFeePercent', 'Processing fee (%)', 'Optional')}
                  {field('processingFeeRupees', 'Processing fee (₹)', 'Optional')}
                </Stack>
              </>
            )}
            {field(
              'otherCharges',
              'Other charges told (optional)',
              'For example stamp duty, insurance, foreclosure charges.',
            )}
            <TextField
              select
              label="How it was shown"
              value={form.channel}
              onChange={(e) => edit({ channel: e.target.value as DisclosureForm['channel'] })}
              inputProps={{ 'data-testid': 'application.fee-disclosure.channel' }}
            >
              {DISCLOSURE_CHANNEL_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {o.label}
                </MenuItem>
              ))}
            </TextField>
            {field(
              'evidenceRef',
              'Proof',
              'Where the proof is kept: the signed fee sheet, the message or call reference. No identity numbers.',
            )}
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
            data-testid="application.fee-disclosure.submit"
            onClick={() => {
              setTouched(true);
              if (Object.keys(errors).length === 0) record.mutate();
            }}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
