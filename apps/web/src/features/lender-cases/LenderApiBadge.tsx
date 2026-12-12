// The live status badge of a lender case (P4-11, guest work in Devyani's lender-cases feature; API-LAC-004 and API-LAC-005). Says whether the case's status is
// fed by its lender's API and when it last synced, and offers "Push again" for a case submitted by the API channel that the lender has not taken. A failed
// read is an error with a Retry button, never an empty line. Nothing configurable or secret is shown here; that is the lender page's connection card.
//   ApiBadgeView   what is drawn, from plain props (tested by rendering to a string)
//   LenderApiBadge loads the status and runs the push
import type { LenderCaseApiStatus, LenderCaseStatus, SubmissionChannel } from '@dsa/contracts';
import { Alert, Button, Chip, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { apiBadge, canPushAgain, lastSyncLine } from './api-status';
import { fetchLenderCaseApiStatus, pushLenderCaseAgain } from './lender-api-status-client';

export interface ApiBadgeViewProps {
  state: 'LOADING' | 'ERROR' | 'LOADED';
  status: LenderCaseApiStatus | null;
  error: string | null;
  mayPush: boolean;
  pushing: boolean;
  /** The push was booked (shown until the next read). */
  pushed: boolean;
  pushError: string | null;
  onPush: () => void;
  onRetry: () => void;
}

export function ApiBadgeView(props: ApiBadgeViewProps) {
  const { state, status, error, mayPush, pushing, pushed, pushError, onPush, onRetry } = props;
  if (state === 'LOADING') return null;
  if (state === 'ERROR') {
    return (
      <Alert
        severity="error"
        data-testid="lender-case.api-error"
        action={
          <Button color="inherit" size="small" onClick={onRetry} data-testid="lender-case.api-retry">
            Retry
          </Button>
        }
      >
        {error ?? 'The banking partner API status could not be read.'}
      </Alert>
    );
  }
  const badge = status ? apiBadge(status) : null;
  if (!status || !badge) return null;
  return (
    <Stack spacing={1} data-testid="lender-case.api">
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip size="small" color={badge.tone} label={badge.label} data-testid="lender-case.api-badge" />
        <Typography
          variant="caption"
          color={badge.failed ? 'error' : 'text.secondary'}
          data-testid="lender-case.api-last-sync"
        >
          {lastSyncLine(status)}
        </Typography>
        {mayPush && (
          <Button
            size="small"
            variant="outlined"
            disabled={pushing || pushed}
            onClick={onPush}
            data-testid="lender-case.api-push"
          >
            {pushing ? 'Pushing…' : pushed ? 'Push booked' : 'Push again'}
          </Button>
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary" data-testid="lender-case.api-text">
        {badge.explanation}
      </Typography>
      {pushed && (
        <Alert severity="info" data-testid="lender-case.api-pushed">
          The push is booked. The banking partner's reference appears on this case when the banking partner takes it.
        </Alert>
      )}
      {pushError && (
        <Alert severity="error" data-testid="lender-case.api-push-error">
          {pushError}
        </Alert>
      )}
    </Stack>
  );
}

export function LenderApiBadge({
  caseId,
  status,
  submissionChannel,
  lenderReference,
}: {
  caseId: string;
  status: LenderCaseStatus;
  submissionChannel?: SubmissionChannel | null;
  lenderReference?: string | null;
}) {
  const me = useMe();
  const qc = useQueryClient();
  const key = ['lender-case-api-status', caseId];
  const query = useQuery({ queryKey: key, queryFn: () => fetchLenderCaseApiStatus(caseId) });
  // One key per intended push: a retry after an error repeats the same request, a later push is a new one.
  const pushKey = useRef(newIdempotencyKey());
  const push = useMutation({
    meta: { handled: true },
    mutationFn: () => pushLenderCaseAgain(caseId, pushKey.current),
    onSuccess: () => {
      pushKey.current = newIdempotencyKey();
      qc.invalidateQueries({ queryKey: key });
    },
  });
  const data = query.data ?? null;
  return (
    <ApiBadgeView
      state={query.isLoading ? 'LOADING' : query.isError ? 'ERROR' : 'LOADED'}
      status={data}
      error={query.error ? errorText(query.error) : null}
      mayPush={canPushAgain({ status, submissionChannel, lenderReference }, !!data?.connected, (code) =>
        hasPermission(me.data, code),
      )}
      pushing={push.isPending}
      pushed={push.isSuccess}
      pushError={push.isError ? errorText(push.error) : null}
      onPush={() => push.mutate()}
      onRetry={() => void query.refetch()}
    />
  );
}
