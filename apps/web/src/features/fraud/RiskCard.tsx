// The Risk card of an application (P4-16, guest work in Dipanshu's applications feature; API-FRD-001, 003 and 004). The band of the latest fraud and risk
// check (low, medium, high), the reasons behind it, what the fraud vendor said, whether the application was put on hold, and the override. A failed read is an
// error with a Retry button, never an empty card. Reading and running need fraud.read; the override needs fraud.override and a reason. Nothing identifying is
// shown: a reason is a sentence and a count, never another applicant's number or name.
//   RiskCardView       what is drawn, from plain props (tested by rendering to a string)
//   OverrideFormView   the form inside the override dialog (tested the same way)
//   RiskCard           loads the check, runs it, overrides it, and keeps the application page in step
import type { FraudCheckResource } from '@dsa/contracts';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { loadLatestFraudCheck, overrideFraudCheck, runFraudCheck } from './fraud-client';
import { canOverride, canReadFraud, canRunCheck, reasonProblem, riskBadge, vendorLine } from './fraud-view';

export interface RiskCardViewProps {
  state: 'LOADING' | 'ERROR' | 'EMPTY' | 'LOADED';
  check: FraudCheckResource | null;
  error: string | null;
  mayRun: boolean;
  mayOverride: boolean;
  running: boolean;
  runError: string | null;
  onRun: () => void;
  onOverride: () => void;
  onRetry: () => void;
}

const defaultTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function RiskCardView(props: RiskCardViewProps & { formatTime?: (iso: string) => string }) {
  const { state, check, error, mayRun, mayOverride, running, runError, onRun, onOverride, onRetry } = props;
  const time = props.formatTime ?? defaultTime;
  const runButton = mayRun ? (
    <Button size="small" variant="outlined" disabled={running} onClick={onRun} data-testid="fraud.run">
      {running ? 'Checking…' : check ? 'Run again' : 'Run check'}
    </Button>
  ) : null;
  return (
    <Card data-testid="fraud.card" variant="outlined">
      <CardHeader
        title="Fraud and risk"
        titleTypographyProps={{ variant: 'subtitle1' }}
        action={state === 'LOADED' || state === 'EMPTY' ? runButton : null}
      />
      <CardContent>
        {state === 'LOADING' && (
          <Typography variant="body2" color="text.secondary" data-testid="fraud.loading">
            Loading…
          </Typography>
        )}
        {state === 'ERROR' && (
          <Alert
            severity="error"
            data-testid="fraud.error"
            action={
              <Button color="inherit" size="small" onClick={onRetry} data-testid="fraud.retry">
                Retry
              </Button>
            }
          >
            {error ?? 'The fraud and risk check could not be read.'}
          </Alert>
        )}
        {state === 'EMPTY' && (
          <Typography variant="body2" color="text.secondary" data-testid="fraud.empty">
            No check has been run for this application yet.
          </Typography>
        )}
        {state === 'LOADED' && check && (
          <CheckBody check={check} mayOverride={mayOverride} onOverride={onOverride} time={time} />
        )}
        {runError && (
          <Alert severity="error" sx={{ mt: 1.5 }} data-testid="fraud.run-error">
            {runError}
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

function CheckBody({
  check,
  mayOverride,
  onOverride,
  time,
}: {
  check: FraudCheckResource;
  mayOverride: boolean;
  onOverride: () => void;
  time: (iso: string) => string;
}) {
  const badge = riskBadge(check);
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip size="small" color={badge.tone} label={badge.label} data-testid="fraud.band" />
        <Typography variant="caption" color="text.secondary" data-testid="fraud.checked-at">
          Checked {time(check.checkedAt)}
        </Typography>
      </Stack>
      <Typography variant="body2" data-testid="fraud.explanation">
        {badge.explanation}
      </Typography>
      {check.hits.length > 0 && (
        <Stack component="ul" spacing={0.75} sx={{ m: 0, p: 0, listStyle: 'none' }} data-testid="fraud.hits">
          {check.hits.map((hit) => (
            <Stack
              component="li"
              key={`${hit.code}-${hit.reason}`}
              direction="row"
              spacing={1}
              alignItems="flex-start"
              data-testid={`fraud.hit.${hit.code}`}
            >
              <Chip
                size="small"
                variant="outlined"
                color={hit.severity === 'HIGH' ? 'error' : 'warning'}
                label={hit.severity === 'HIGH' ? 'High' : 'Medium'}
              />
              <Typography variant="body2">{hit.reason}</Typography>
            </Stack>
          ))}
        </Stack>
      )}
      <Typography variant="caption" color="text.secondary" data-testid="fraud.vendor">
        {vendorLine(check.vendor)}
      </Typography>
      {mayOverride && (
        <Box>
          <Button
            size="small"
            variant="contained"
            color="warning"
            onClick={onOverride}
            data-testid="fraud.override"
          >
            Override…
          </Button>
        </Box>
      )}
    </Stack>
  );
}

export interface OverrideFormViewProps {
  reason: string;
  onReason: (value: string) => void;
  pending: boolean;
  error: string | null;
  onSubmit: () => void;
  onCancel: () => void;
}

/** The form of the override dialog. A reason is required: it goes in the audit trail with the name of the person who gives it. */
export function OverrideFormView({
  reason,
  onReason,
  pending,
  error,
  onSubmit,
  onCancel,
}: OverrideFormViewProps) {
  const problem = reasonProblem(reason);
  return (
    <>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" data-testid="fraud.override-help">
            Overriding lifts the hold this check put on the application. Say why in plain words: the reason is
            kept in the audit trail with your name.
          </Typography>
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => onReason(e.target.value)}
            multiline
            minRows={2}
            autoComplete="off"
            error={reason.trim() !== '' && problem !== null}
            helperText={
              reason.trim() !== '' && problem
                ? problem
                : '5 to 500 characters. For example: relative, verified.'
            }
            inputProps={{ 'data-testid': 'fraud.override-reason', maxLength: 600 }}
          />
          {error && (
            <Alert severity="error" data-testid="fraud.override-error">
              {error}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={pending} data-testid="fraud.override-cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          color="warning"
          onClick={onSubmit}
          disabled={pending || problem !== null}
          data-testid="fraud.override-submit"
        >
          {pending ? 'Overriding…' : 'Override and lift the hold'}
        </Button>
      </DialogActions>
    </>
  );
}

export function RiskCard({ applicationId }: { applicationId: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const can = (code: string) => hasPermission(me.data, code);
  const key = ['fraud-check', applicationId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => loadLatestFraudCheck(applicationId),
    enabled: canReadFraud(can),
  });
  const refreshApplication = () => {
    void qc.invalidateQueries({ queryKey: [`/v1/applications/${applicationId}`] });
    void qc.invalidateQueries({ queryKey: ['/v1/applications'] });
  };

  // One key per intended check: a retry after an error repeats the same request, a later check is a new one.
  const runKey = useRef(newIdempotencyKey());
  const run = useMutation({
    meta: { handled: true },
    mutationFn: () => runFraudCheck(applicationId, runKey.current),
    onSuccess: (check) => {
      runKey.current = newIdempotencyKey();
      qc.setQueryData(key, check);
      refreshApplication();
    },
  });

  const [overriding, setOverriding] = useState(false);
  const [reason, setReason] = useState('');
  const overrideKey = useRef(newIdempotencyKey());
  const check = query.data ?? null;
  const override = useMutation({
    meta: { handled: true },
    mutationFn: () =>
      overrideFraudCheck(applicationId, check!.id, check!.version, reason.trim(), overrideKey.current),
    onSuccess: (result) => {
      overrideKey.current = newIdempotencyKey();
      setOverriding(false);
      setReason('');
      qc.setQueryData(key, result);
      refreshApplication();
    },
  });

  if (!canReadFraud(can)) return null;
  const close = () => {
    setOverriding(false);
    setReason('');
    override.reset();
  };
  return (
    <>
      <RiskCardView
        state={query.isLoading ? 'LOADING' : query.isError ? 'ERROR' : check ? 'LOADED' : 'EMPTY'}
        check={check}
        error={query.error ? errorText(query.error) : null}
        mayRun={canRunCheck(can)}
        mayOverride={canOverride(check, can)}
        running={run.isPending}
        runError={run.isError ? errorText(run.error) : null}
        onRun={() => run.mutate()}
        onOverride={() => {
          override.reset();
          setOverriding(true);
        }}
        onRetry={() => void query.refetch()}
      />
      <Dialog open={overriding} onClose={pendingSafe(override.isPending, close)} fullWidth maxWidth="sm">
        <DialogTitle>Override the fraud result</DialogTitle>
        <OverrideFormView
          reason={reason}
          onReason={setReason}
          pending={override.isPending}
          error={override.isError ? errorText(override.error) : null}
          onSubmit={() => override.mutate()}
          onCancel={close}
        />
      </Dialog>
    </>
  );
}

/** A dialog that is waiting for the server does not close under the person's hands. */
const pendingSafe = (pending: boolean, close: () => void) => () => {
  if (!pending) close();
};
