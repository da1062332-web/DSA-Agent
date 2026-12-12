// F-05 lender status from email (Prathamesh's lane, built by Dipanshu): the review queue of lender emails, and the tenant's inbound address.
// An email that matched a lender's automatic rule with confidence has already moved its case; everything else waits here with the suggested case
// and status. Accept applies it (the suggestion, or a corrected case and status) as the person accepting; Reject applies nothing. Only a masked
// excerpt of an email is ever shown: the body is never stored.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import type {
  DeclineReasonCode,
  InboundLenderEmail,
  LenderEmailInboxSecret,
  LenderEmailStatus,
} from '@dsa/contracts';
import { DECLINE_REASON_CODES, LENDER_EMAIL_STATUSES } from '@dsa/contracts';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { DataTable, PageHeader } from '../../ui';
import {
  DECLINE_REASON_TEXT,
  OUTCOME_TEXT,
  STATUS_TEXT,
  acceptLenderEmail,
  fetchInbox,
  fetchLenderEmails,
  issueInboxSecret,
  rejectLenderEmail,
  setInboxActive,
} from './api';

type StateFilter = 'PENDING' | 'APPLIED' | 'REJECTED' | 'ALL';

function InboxPanel({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const inbox = useQuery({ queryKey: ['lender-email', 'inbox'], queryFn: fetchInbox });
  const [issued, setIssued] = useState<LenderEmailInboxSecret | null>(null);
  const [error, setError] = useState<string | null>(null);
  const issue = useMutation({
    mutationFn: () => issueInboxSecret(inbox.data?.version ?? null),
    onSuccess: (data) => {
      setIssued(data);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['lender-email', 'inbox'] });
    },
    onError: (e) => setError(errorText(e)),
  });
  const toggle = useMutation({
    mutationFn: (active: boolean) => setInboxActive(active, inbox.data?.version ?? 0),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lender-email', 'inbox'] }),
    onError: (e) => setError(errorText(e)),
  });
  const data = inbox.data;

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 3 }} data-testid="lenderEmails.inbox">
      <Typography variant="subtitle1" fontWeight={700}>
        Inbound address
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Set your email provider to post each banking partner email here (its inbound parse webhook), signed with the
        secret: header X-Email-Timestamp and X-Email-Signature = v1=HMAC-SHA256(secret, timestamp +
        &quot;.&quot; + body). Attachments are ignored.
      </Typography>
      {inbox.isPending ? (
        <CircularProgress size={20} />
      ) : inbox.isError ? (
        <Alert severity="error">{errorText(inbox.error)}</Alert>
      ) : (
        <Stack spacing={1.5}>
          {data?.configured ? (
            <>
              <Typography
                variant="body2"
                sx={{ wordBreak: 'break-all' }}
                data-testid="lenderEmails.inbox.path"
              >
                Path on the API host: <code>{data.inboundPath}</code>
              </Typography>
              <Typography variant="body2">
                Signing secret ends in: <code>{data.secretHint}</code>
              </Typography>
              <FormControlLabel
                control={
                  <Switch
                    checked={data.active}
                    disabled={!canManage || toggle.isPending}
                    onChange={(e) => toggle.mutate(e.target.checked)}
                    inputProps={{ 'aria-label': 'Inbound address on' }}
                    data-testid="lenderEmails.inbox.active"
                  />
                }
                label={data.active ? 'On: emails are accepted' : 'Off: emails are refused'}
              />
            </>
          ) : (
            <Typography variant="body2">No inbound address yet.</Typography>
          )}
          {canManage && (
            <Box>
              <Button
                variant="outlined"
                size="small"
                disabled={issue.isPending}
                onClick={() => issue.mutate()}
                data-testid="lenderEmails.inbox.issue"
              >
                {data?.configured ? 'Rotate signing secret' : 'Create inbound address'}
              </Button>
            </Box>
          )}
          {issued && (
            <Alert severity="warning" onClose={() => setIssued(null)} data-testid="lenderEmails.inbox.secret">
              Copy this secret into your email provider now. It is not shown again:{' '}
              <code>{issued.signingSecret}</code>
            </Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      )}
    </Paper>
  );
}

function AcceptDialog({ email, onClose }: { email: InboundLenderEmail; onClose: () => void }) {
  const qc = useQueryClient();
  const [caseId, setCaseId] = useState(email.matchedCaseId ?? '');
  const [status, setStatus] = useState<LenderEmailStatus | ''>(email.parsedStatus ?? '');
  const [reason, setReason] = useState<DeclineReasonCode | ''>('');
  const accept = useMutation({
    mutationFn: () =>
      acceptLenderEmail(email, {
        caseId: caseId.trim() || undefined,
        status: status || undefined,
        ...(status === 'REJECTED' && reason ? { declineReasonCode: reason } : {}),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lender-emails'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Apply this email to a banking partner case</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {email.lenderName ?? 'Unknown banking partner'}: {email.excerpt}
        </Typography>
        {!email.senderVerified && (
          <Alert severity="warning" sx={{ mb: 2 }} data-testid="lenderEmails.accept.unverified">
            The sender of this email could not be verified. Check the status with the banking partner before applying
            it.
          </Alert>
        )}
        {accept.isError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorText(accept.error)}
          </Alert>
        )}
        <Stack spacing={2}>
          <TextField
            label="Banking partner case ID"
            value={caseId}
            onChange={(e) => setCaseId(e.target.value)}
            placeholder="lcs_…"
            helperText={
              email.matchedCaseId
                ? 'Suggested from the reference in the email'
                : 'Find the case of this banking partner and paste its ID'
            }
            inputProps={{ 'data-testid': 'lenderEmails.accept.caseId' }}
          />
          <TextField
            select
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as LenderEmailStatus)}
            inputProps={{ 'data-testid': 'lenderEmails.accept.status' }}
          >
            {LENDER_EMAIL_STATUSES.map((s) => (
              <MenuItem key={s} value={s}>
                {STATUS_TEXT[s]}
              </MenuItem>
            ))}
          </TextField>
          {status === 'REJECTED' && (
            <TextField
              select
              label="Banking partner's reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as DeclineReasonCode)}
              helperText="Recorded on the case. Other when the email does not say."
              inputProps={{ 'data-testid': 'lenderEmails.accept.declineReason' }}
            >
              {DECLINE_REASON_CODES.map((r) => (
                <MenuItem key={r} value={r}>
                  {DECLINE_REASON_TEXT[r]}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!caseId.trim() || !status || accept.isPending}
          onClick={() => accept.mutate()}
          data-testid="lenderEmails.accept.save"
        >
          Apply
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function LenderEmailsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const canReview = hasPermission(me.data, 'lender_case.update_status');
  const canSetUp = hasPermission(me.data, 'integration.manage') || hasPermission(me.data, 'integration.read');
  const canManage = hasPermission(me.data, 'integration.manage');
  const [state, setState] = useState<StateFilter>('PENDING');
  const [accepting, setAccepting] = useState<InboundLenderEmail | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const list = useInfiniteQuery({
    queryKey: ['lender-emails', state],
    queryFn: ({ pageParam }) =>
      fetchLenderEmails({ state: state === 'ALL' ? undefined : state, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.meta.nextCursor,
  });
  const reject = useMutation({
    mutationFn: (email: InboundLenderEmail) => rejectLenderEmail(email),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['lender-emails'] });
    },
    onError: (e) => setActionError(errorText(e)),
  });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      <PageHeader
        title="Banking partner emails"
        subtitle="Status emails from banking partners, read against each banking partner's email rule. Set the rules on each banking partner's page."
        dataTestId="lenderEmails.header"
      />
      {canSetUp && <InboxPanel canManage={canManage} />}
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={state}
          onChange={(_e, v: StateFilter | null) => v && setState(v)}
          data-testid="lenderEmails.filter.state"
        >
          <ToggleButton value="PENDING">Waiting for review</ToggleButton>
          <ToggleButton value="APPLIED">Applied</ToggleButton>
          <ToggleButton value="REJECTED">Rejected</ToggleButton>
          <ToggleButton value="ALL">All</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      {actionError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      <DataTable<InboundLenderEmail>
        dataTestId="lenderEmails.table"
        data={rows}
        keyExtractor={(e) => e.id}
        isLoading={list.isPending}
        isError={list.isError}
        error={list.isError ? errorText(list.error) : null}
        emptyMessage={state === 'PENDING' ? 'Nothing is waiting for review.' : 'No banking partner emails here.'}
        columns={[
          {
            id: 'received',
            header: 'Received',
            render: (e) => new Date(e.receivedAt).toLocaleString(),
          },
          {
            id: 'lender',
            header: 'Banking partner',
            render: (e) =>
              e.lenderId ? (
                <RouterLink to={`/lenders/${e.lenderId}`}>{e.lenderName ?? e.lenderId}</RouterLink>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  {e.senderDomain}
                </Typography>
              ),
          },
          { id: 'reference', header: 'Reference', render: (e) => e.parsedReference ?? '—' },
          {
            id: 'status',
            header: 'Status in email',
            render: (e) => (e.parsedStatus ? STATUS_TEXT[e.parsedStatus] : '—'),
          },
          {
            id: 'case',
            header: 'Case',
            render: (e) =>
              e.matchedCaseId ? (
                <RouterLink to={`/lender-cases/${e.matchedCaseId}`}>Open case</RouterLink>
              ) : (
                '—'
              ),
          },
          {
            id: 'excerpt',
            header: 'Excerpt (masked)',
            render: (e) => (
              <Typography variant="body2" sx={{ maxWidth: 360, whiteSpace: 'normal' }}>
                {e.excerpt}
              </Typography>
            ),
          },
          {
            id: 'outcome',
            header: 'Outcome',
            render: (e) => (
              <Stack spacing={0.5} alignItems="flex-start">
                <Chip
                  size="small"
                  label={OUTCOME_TEXT[e.outcome]}
                  color={e.state === 'APPLIED' ? 'success' : e.state === 'REJECTED' ? 'default' : 'warning'}
                />
                {/* Whether DKIM proved the sender: an unverified email may not be from the lender at all. */}
                <Chip
                  size="small"
                  variant="outlined"
                  label={e.senderVerified ? 'Sender verified' : 'Sender not verified'}
                  color={e.senderVerified ? 'success' : 'default'}
                  data-testid={`lenderEmails.sender.${e.id}`}
                />
              </Stack>
            ),
          },
          {
            id: 'actions',
            header: 'Actions',
            align: 'right',
            render: (e) =>
              e.state === 'PENDING' && canReview ? (
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                  <Button
                    size="small"
                    variant="contained"
                    disabled={!e.lenderId}
                    onClick={() => setAccepting(e)}
                    data-testid={`lenderEmails.accept.${e.id}`}
                  >
                    Accept
                  </Button>
                  <Button
                    size="small"
                    color="inherit"
                    disabled={reject.isPending}
                    onClick={() => reject.mutate(e)}
                    data-testid={`lenderEmails.reject.${e.id}`}
                  >
                    Reject
                  </Button>
                </Stack>
              ) : null,
          },
        ]}
      />
      {list.hasNextPage && (
        <Box sx={{ mt: 2, textAlign: 'center' }}>
          <Button
            onClick={() => void list.fetchNextPage()}
            disabled={list.isFetchingNextPage}
            data-testid="lenderEmails.more"
          >
            Load more
          </Button>
        </Box>
      )}
      {accepting && <AcceptDialog email={accepting} onClose={() => setAccepting(null)} />}
    </Container>
  );
}
