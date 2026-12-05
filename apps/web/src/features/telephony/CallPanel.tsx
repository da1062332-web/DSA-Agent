// Call button and call log on a lead or a customer (task P4-14, owner: Bhushan). "Call" rings the agent's registered phone first and then
// bridges the customer (API-TEL-001); the live status is polled every three seconds until the call ends (API-TEL-005). The log
// (API-TEL-004) lists outgoing, incoming and missed calls with masked numbers; "Play recording" asks for a five-minute link (API-TEL-003,
// audited) and opens it in a new tab. Numbers are shown masked only.
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import type { TelephonyCallDto } from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError, newIdempotencyKey, plainErrorMessage } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { DetailCard } from '../../ui';
import {
  CALL_STATUS_LABELS,
  DIRECTION_LABELS,
  durationLabel,
  getCall,
  isCallOpen,
  listCalls,
  myAgentNumber,
  recordingHref,
  recordingLink,
  startCall,
  type CallSubjectType,
} from './api';

const POLL_MS = 3000;

const errorText = (e: unknown) =>
  e instanceof ApiError ? plainErrorMessage(e.code, e.message) : 'The call could not be placed. Try again.';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

export function CallPanel({ subjectType, subjectId }: { subjectType: CallSubjectType; subjectId: string }) {
  const me = useMe();
  const canCall = hasPermission(me.data, 'telephony.call');
  const canHear = hasPermission(me.data, 'call_recording.read');
  const qc = useQueryClient();
  const logKey = ['telephony', 'calls', subjectType, subjectId];
  const [liveId, setLiveId] = useState<string | null>(null);
  const [clickKey, setClickKey] = useState(newIdempotencyKey);
  const [linkError, setLinkError] = useState<string | null>(null);

  const mine = useQuery({
    queryKey: ['telephony', 'me'],
    queryFn: myAgentNumber,
    enabled: canCall,
    staleTime: 60_000,
  });
  const log = useQuery({ queryKey: logKey, queryFn: () => listCalls(subjectType, subjectId) });
  const live = useQuery({
    queryKey: ['telephony', 'call', liveId],
    queryFn: () => getCall(liveId!),
    enabled: !!liveId,
    refetchInterval: (q) => {
      const data = q.state.data as TelephonyCallDto | undefined;
      return data && !isCallOpen(data.status) ? false : POLL_MS;
    },
  });
  // Each new live status refreshes the log row too; the ended call's CALL activity then shows in the lead's timeline.
  const liveStatus = live.data?.status;
  useEffect(() => {
    if (!liveStatus) return;
    void qc.invalidateQueries({ queryKey: ['telephony', 'calls', subjectType, subjectId] });
    if (!isCallOpen(liveStatus))
      void qc.invalidateQueries({ queryKey: ['timeline', subjectType, subjectId] });
  }, [liveStatus, qc, subjectType, subjectId]);

  const call = useMutation({
    mutationFn: () => startCall(subjectType, subjectId, clickKey),
    onSuccess: (c) => {
      setLiveId(c.id);
      setClickKey(newIdempotencyKey());
      void qc.invalidateQueries({ queryKey: logKey });
    },
    onError: () => setClickKey(newIdempotencyKey()),
  });

  const play = useMutation({
    mutationFn: (id: string) => recordingLink(id),
    onMutate: () => setLinkError(null),
    onSuccess: (link) => {
      window.open(recordingHref(link), '_blank', 'noopener,noreferrer');
    },
    onError: (e) => setLinkError(errorText(e)),
  });

  const current = live.data;
  const busy = call.isPending || (!!current && isCallOpen(current.status));
  const notMapped = canCall && mine.data && !mine.data.configured;

  return (
    <DetailCard
      title="Calls"
      dataTestId="telephony.panel"
      actions={
        canCall ? (
          <Button
            variant="contained"
            size="small"
            data-testid="telephony.call"
            disabled={busy || !!notMapped}
            onClick={() => call.mutate()}
          >
            {call.isPending ? 'Calling…' : 'Call'}
          </Button>
        ) : undefined
      }
    >
      <Stack spacing={1.5}>
        {canCall && mine.data?.configured && (
          <Typography variant="body2" color="text.secondary" data-testid="telephony.my-number">
            Your phone {mine.data.numberMasked} rings first, then the customer is connected.
          </Typography>
        )}
        {notMapped && (
          <Alert severity="info" data-testid="telephony.not-mapped">
            Your phone number is not set up for calling. Ask an administrator to add it in Settings ›
            Telephony.
          </Alert>
        )}
        {call.isError && (
          <Alert severity="error" data-testid="telephony.error">
            {errorText(call.error)}
          </Alert>
        )}
        {current && (
          <Alert
            severity={
              isCallOpen(current.status) ? 'info' : current.status === 'COMPLETED' ? 'success' : 'warning'
            }
            icon={isCallOpen(current.status) ? <CircularProgress size={18} /> : undefined}
            data-testid="telephony.live-status"
          >
            {CALL_STATUS_LABELS[current.status]}
            {current.customerNumberMasked ? ` · ${current.customerNumberMasked}` : ''}
            {!isCallOpen(current.status) && current.durationSeconds !== null
              ? ` · ${durationLabel(current.durationSeconds)}`
              : ''}
          </Alert>
        )}
        {linkError && (
          <Alert severity="error" data-testid="telephony.recording-error">
            {linkError}
          </Alert>
        )}

        {log.isLoading ? (
          <CircularProgress size={20} />
        ) : log.isError ? (
          <Alert severity="warning">The call log could not be loaded.</Alert>
        ) : (log.data?.data.length ?? 0) === 0 ? (
          <Typography variant="body2" color="text.secondary" data-testid="telephony.empty">
            No calls yet.
          </Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" data-testid="telephony.log">
              <TableHead>
                <TableRow>
                  <TableCell>When</TableCell>
                  <TableCell>Call</TableCell>
                  <TableCell>Number</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Duration</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {log.data!.data.map((c) => (
                  <TableRow key={c.id} data-testid={`telephony.log-row.${c.id}`}>
                    <TableCell>{when(c.startedAt ?? c.createdAt)}</TableCell>
                    <TableCell>{DIRECTION_LABELS[c.direction]}</TableCell>
                    <TableCell>{c.customerNumberMasked ?? '—'}</TableCell>
                    <TableCell>
                      <Chip size="small" label={CALL_STATUS_LABELS[c.status]} />
                    </TableCell>
                    <TableCell>{durationLabel(c.durationSeconds)}</TableCell>
                    <TableCell align="right">
                      {canHear && c.recordingAvailable && (
                        <Button
                          size="small"
                          data-testid={`telephony.recording.${c.id}`}
                          disabled={play.isPending}
                          onClick={() => play.mutate(c.id)}
                        >
                          Play recording
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Stack>
    </DetailCard>
  );
}
