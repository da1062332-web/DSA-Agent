// The Account Aggregator part of the Banking card (task F-08; owner Vaibhav, built by Bhushan). Staff with bank_analysis.run ask the customer,
// through their Account Aggregator, for a one-time share of statements for a period. The customer approves or rejects on their AA app; the
// chip follows (PENDING, APPROVED, REJECTED, EXPIRED). An approval fetches the data once and starts the bank-statement analysis, whose
// summary the card already shows. The customer's BANK_STATEMENT_AA consent must be on file first (the API checks the same).
import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import { errorText, newIdempotencyKey } from '../../api/client';
import { useToast } from '../../shell/toast';
import {
  AA_STATUS_LABEL,
  aaInProgress,
  aaRangeProblem,
  defaultAaRange,
  fetchLatestAaConsent,
  startAaConsent,
  type AaConsentRequest,
} from './bank-analysis';

const AA_CHIP_COLOR: Record<
  AaConsentRequest['status'],
  'default' | 'info' | 'success' | 'error' | 'warning'
> = {
  PENDING: 'info',
  APPROVED: 'success',
  REJECTED: 'error',
  EXPIRED: 'warning',
};

/** One line: the request's status chip, the period asked for, and what happens next. */
export function AaStatusLine({ request }: { request: AaConsentRequest }) {
  const next =
    request.status === 'PENDING'
      ? 'The customer approves or rejects the request on their Account Aggregator app.'
      : request.status === 'APPROVED'
        ? request.fetchedAt
          ? 'The statements were fetched and sent for analysis.'
          : 'Fetching the statements…'
        : request.status === 'REJECTED'
          ? 'The customer did not share the statements. You can send a new request.'
          : 'The request can no longer be used. You can send a new request.';
  return (
    <Stack spacing={0.5} data-testid="application.banking.aa">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="body2" color="text.secondary">
          Account Aggregator
        </Typography>
        <Chip
          size="small"
          variant="outlined"
          color={AA_CHIP_COLOR[request.status]}
          label={AA_STATUS_LABEL[request.status]}
          data-testid="application.banking.aa-status"
        />
        <Typography variant="body2" color="text.secondary">
          {request.rangeFrom} to {request.rangeTo}
        </Typography>
      </Box>
      <Typography variant="body2" color="text.secondary" data-testid="application.banking.aa-next">
        {next}
      </Typography>
    </Stack>
  );
}

export function AaRequestPanel({
  applicationId,
  canRun,
  canRead,
  consentState,
  primaryCustomerId,
}: {
  applicationId: string;
  canRun: boolean;
  canRead: boolean;
  consentState: 'unknown' | 'present' | 'missing';
  primaryCustomerId: string | null;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState(defaultAaRange);
  const [problem, setProblem] = useState<string | null>(null);
  const [attemptKey, setAttemptKey] = useState(newIdempotencyKey);

  const latest = useQuery({
    queryKey: ['aa-consent', applicationId],
    queryFn: () => fetchLatestAaConsent(applicationId),
    enabled: canRead,
    refetchInterval: (q) => (aaInProgress(q.state.data) ? 30_000 : false),
  });
  // Once the data is fetched an analysis exists: read it now rather than at the next refresh.
  const fetchedAt = latest.data?.fetchedAt ?? null;
  useEffect(() => {
    if (fetchedAt) void qc.invalidateQueries({ queryKey: ['bank-analysis', applicationId] });
  }, [fetchedAt, applicationId, qc]);

  const send = useMutation({
    mutationFn: () => startAaConsent(applicationId, range, attemptKey),
    onSuccess: (r) => {
      qc.setQueryData(['aa-consent', applicationId], r);
      setOpen(false);
      setAttemptKey(newIdempotencyKey());
      toast.success('Request sent to the customer’s Account Aggregator.');
    },
    onError: (err) => toast.error(errorText(err)),
  });

  const busy = aaInProgress(latest.data);
  const submit = () => {
    const p = aaRangeProblem(range.rangeFrom, range.rangeTo);
    setProblem(p);
    if (!p) send.mutate();
  };

  return (
    <Stack spacing={1} sx={{ mt: 2 }}>
      {canRead && latest.data && <AaStatusLine request={latest.data} />}
      {canRun && !open && !busy && (
        <Box>
          <Button
            size="small"
            variant="outlined"
            onClick={() => setOpen(true)}
            data-testid="application.banking.aa-open"
          >
            Fetch through Account Aggregator
          </Button>
        </Box>
      )}
      {open && (
        <Stack spacing={1} data-testid="application.banking.aa-form">
          {consentState === 'missing' ? (
            <Alert
              severity="info"
              action={
                primaryCustomerId ? (
                  <Button
                    size="small"
                    component={RouterLink}
                    to={`/customers/${primaryCustomerId}/consents?record=BANK_STATEMENT_AA`}
                    data-testid="application.banking.aa-record-consent"
                  >
                    Record consent
                  </Button>
                ) : undefined
              }
            >
              The customer has not given consent for an Account Aggregator request yet.
            </Alert>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                The customer gets a one-time request on their Account Aggregator app for the statements of
                this period.
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <TextField
                  type="date"
                  size="small"
                  label="From"
                  value={range.rangeFrom}
                  onChange={(e) => setRange((r) => ({ ...r, rangeFrom: e.target.value }))}
                  InputLabelProps={{ shrink: true }}
                  inputProps={{ 'data-testid': 'application.banking.aa-from' }}
                />
                <TextField
                  type="date"
                  size="small"
                  label="To"
                  value={range.rangeTo}
                  onChange={(e) => setRange((r) => ({ ...r, rangeTo: e.target.value }))}
                  InputLabelProps={{ shrink: true }}
                  inputProps={{ 'data-testid': 'application.banking.aa-to' }}
                />
              </Stack>
              {problem && (
                <Typography variant="body2" color="error" data-testid="application.banking.aa-problem">
                  {problem}
                </Typography>
              )}
            </>
          )}
          <Box sx={{ display: 'flex', gap: 1 }}>
            {consentState !== 'missing' && (
              <Button
                size="small"
                variant="contained"
                disabled={send.isPending}
                onClick={submit}
                data-testid="application.banking.aa-send"
              >
                Send request
              </Button>
            )}
            <Button size="small" onClick={() => setOpen(false)} data-testid="application.banking.aa-cancel">
              Cancel
            </Button>
          </Box>
        </Stack>
      )}
    </Stack>
  );
}
