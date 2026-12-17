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
import { readConfig } from '../../config';
import { DataTable, PageHeader } from '../../ui';
import {
  DECLINE_REASON_TEXT,
  OUTCOME_TEXT,
  STATUS_TEXT,
  acceptLenderEmail,
  fetchInbox,
  fetchLenderEmails,
  fetchServiceState,
  issueInboxSecret,
  rejectLenderEmail,
  setInboxActive,
  simulateLenderEmail,
} from './api';
import { EmailCase, LenderCasePicker } from './EmailCase';

type StateFilter = 'PENDING' | 'APPLIED' | 'REJECTED' | 'ALL';

/** The full address the email service posts to: the API's base and the inbox's path. */
function inboundAddress(path: string): string {
  const config = readConfig();
  const base = config.success ? config.data.VITE_API_BASE_URL.replace(/\/+$/, '') : '';
  return `${base}${path}`;
}

const isThisComputer = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(url);

/** A value to hand to the email service: always readable, so it can be copied by hand when the clipboard is refused. */
function CopyValue({ label, value, testId }: { label: string; value: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Typography variant="body2" sx={{ wordBreak: 'break-all' }} data-testid={testId}>
        {label}: <code>{value}</code>
      </Typography>
      <Button
        size="small"
        onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}
        data-testid={`${testId}.copy`}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </Stack>
  );
}

/** One line for everyone on the page: can a banking partner's email arrive, and when did the last one. */
function ServiceStatus({ canManage }: { canManage: boolean }) {
  const state = useQuery({ queryKey: ['lender-email', 'status'], queryFn: fetchServiceState });
  if (state.isPending) return null;
  if (state.isError)
    return (
      <Alert severity="error" sx={{ mb: 2 }}>
        {errorText(state.error)}
      </Alert>
    );
  const { configured, active, lastReceivedAt } = state.data;
  const last = lastReceivedAt ? new Date(lastReceivedAt).toLocaleString() : null;
  return (
    <Alert
      severity={!configured || !active ? 'warning' : last ? 'success' : 'info'}
      sx={{ mb: 2 }}
      data-testid="lenderEmails.serviceStatus"
    >
      {!configured
        ? `Email service: not set up, so banking partner emails cannot arrive. ${
            canManage ? 'Create the inbound address below.' : 'Ask your Owner to set it up.'
          }`
        : !active
          ? 'Email service: off. Banking partner emails are refused.'
          : last
            ? `Email service: on. Last email received ${last}.`
            : 'Email service: on, but no email has arrived yet.'}
    </Alert>
  );
}

/**
 * A made-up email, for testing and demonstration (API-LEM-012). It goes through the same rules a banking partner's email goes through, so
 * what you see here is what a real one would do. It carries no authentication, so it is never counted as verified and never moves a case on
 * its own, and it is marked in the list below.
 */
function SimulatePanel() {
  const qc = useQueryClient();
  const [from, setFrom] = useState('testbank@gmail.com');
  const [subject, setSubject] = useState('HDFC-1007 logged in');
  const [text, setText] = useState('Your file has been received.');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const send = useMutation({
    mutationFn: () => simulateLenderEmail({ from, subject, text }),
    onSuccess: () => {
      setError(null);
      setSent(true);
      void qc.invalidateQueries({ queryKey: ['lender-emails'] });
      void qc.invalidateQueries({ queryKey: ['lender-email', 'status'] });
    },
    onError: (e) => {
      setSent(false);
      setError(errorText(e));
    },
  });
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }} data-testid="lenderEmails.simulate">
      <Typography variant="subtitle1" gutterBottom>
        Send a test email
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Puts a made-up email through the same rules a banking partner&apos;s email goes through, so you can
        see what would happen without waiting for one to arrive. It is marked as a test, is never counted as
        verified, and never moves a case on its own.
      </Typography>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {sent && !error && (
        <Alert severity="success" sx={{ mb: 2 }}>
          Added to the list below.
        </Alert>
      )}
      <Stack spacing={2}>
        <TextField
          size="small"
          label="From"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          data-testid="lenderEmails.simulate.from"
        />
        <TextField
          size="small"
          label="Subject"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          data-testid="lenderEmails.simulate.subject"
        />
        <TextField
          size="small"
          label="Body"
          value={text}
          multiline
          minRows={2}
          onChange={(e) => setText(e.target.value)}
          data-testid="lenderEmails.simulate.text"
        />
        <Box>
          <Button
            variant="contained"
            disabled={send.isPending || from.trim().length < 3}
            onClick={() => send.mutate()}
            data-testid="lenderEmails.simulate.send"
          >
            {send.isPending ? 'Sending\u2026' : 'Send test email'}
          </Button>
        </Box>
      </Stack>
    </Paper>
  );
}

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
      void qc.invalidateQueries({ queryKey: ['lender-email'] });
    },
    onError: (e) => setError(errorText(e)),
  });
  const toggle = useMutation({
    mutationFn: (active: boolean) => setInboxActive(active, inbox.data?.version ?? 0),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lender-email'] }),
    onError: (e) => setError(errorText(e)),
  });
  const data = inbox.data;
  const address = data?.inboundPath ? inboundAddress(data.inboundPath) : null;

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 3 }} data-testid="lenderEmails.inbox">
      <Typography variant="subtitle1" fontWeight={700}>
        Inbound address
      </Typography>
      <Typography variant="body2" color="text.secondary" component="ol" sx={{ mb: 1.5, pl: 2.5 }}>
        <li>Create the inbound address and copy the address and the secret.</li>
        <li>Put both into your email service (see the setup guide). Attachments are ignored.</li>
        <li>Open each banking partner and set its &quot;Status from email&quot; rule.</li>
      </Typography>
      {inbox.isPending ? (
        <CircularProgress size={20} />
      ) : inbox.isError ? (
        <Alert severity="error">{errorText(inbox.error)}</Alert>
      ) : (
        <Stack spacing={1.5}>
          {data?.configured && address ? (
            <>
              <CopyValue label="Inbound address" value={address} testId="lenderEmails.inbox.path" />
              {isThisComputer(address) && (
                <Alert severity="warning" data-testid="lenderEmails.inbox.localWarning">
                  This address is on this computer, so no email service can reach it. Create the address on
                  the deployed website.
                </Alert>
              )}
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
              Copy this secret into your email service now. It is not shown again.
              <CopyValue
                label="Secret"
                value={issued.signingSecret}
                testId="lenderEmails.inbox.secretValue"
              />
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
      void qc.invalidateQueries({ queryKey: ['lender-case'] });
      void qc.invalidateQueries({ queryKey: ['lender-cases'] });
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
            The sender of this email could not be verified. Check the status with the banking partner before
            applying it.
          </Alert>
        )}
        {accept.isError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorText(accept.error)}
          </Alert>
        )}
        <Stack spacing={2}>
          <LenderCasePicker
            lenderId={email.lenderId ?? ''}
            value={caseId}
            onChange={setCaseId}
            helperText={
              email.matchedCaseId
                ? 'Found by the number in the email'
                : 'No case has the number in this email. Choose the loan file it is about.'
            }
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
      <ServiceStatus canManage={canManage} />
      {canSetUp && <InboxPanel canManage={canManage} />}
      {canManage && <SimulatePanel />}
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
        emptyMessage={
          state === 'PENDING' ? 'Nothing is waiting for review.' : 'No banking partner emails here.'
        }
        columns={[
          {
            id: 'received',
            header: 'Received',
            // Date over time, so the column stays narrow (the table fits without a sideways scroll).
            render: (e) => {
              const at = new Date(e.receivedAt);
              return (
                <Box sx={{ whiteSpace: 'nowrap' }}>
                  {at.toLocaleDateString('en-IN', { dateStyle: 'medium' })}
                  <Typography variant="caption" display="block" color="text.secondary">
                    {at.toLocaleTimeString('en-IN', { timeStyle: 'short' })}
                  </Typography>
                </Box>
              );
            },
          },
          {
            id: 'lender',
            header: 'Banking partner',
            // The reference read from the email sits under the partner, as on the cases list, instead of in its own column.
            render: (e) => (
              <Box>
                {e.lenderId ? (
                  <RouterLink to={`/lenders/${e.lenderId}`}>{e.lenderName ?? e.lenderId}</RouterLink>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    {e.senderDomain}
                  </Typography>
                )}
                {e.parsedReference && (
                  <Typography variant="caption" display="block" color="text.secondary">
                    Ref: {e.parsedReference}
                  </Typography>
                )}
              </Box>
            ),
          },
          {
            id: 'status',
            header: 'Status in email',
            render: (e) => (e.parsedStatus ? STATUS_TEXT[e.parsedStatus] : '—'),
          },
          {
            id: 'case',
            header: 'Case',
            render: (e) => (e.matchedCaseId ? <EmailCase caseId={e.matchedCaseId} /> : '—'),
          },
          {
            id: 'excerpt',
            header: 'Excerpt (masked)',
            render: (e) => (
              <Typography variant="body2" sx={{ minWidth: 180, maxWidth: 260, whiteSpace: 'normal' }}>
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
                {e.simulated && (
                  <Chip
                    size="small"
                    variant="outlined"
                    label="Simulated"
                    color="info"
                    data-testid={`lenderEmails.simulated.${e.id}`}
                  />
                )}
              </Stack>
            ),
          },
          {
            id: 'actions',
            header: 'Actions',
            align: 'right',
            render: (e) =>
              e.state === 'PENDING' && canReview ? (
                <Stack spacing={0.5} alignItems="flex-end">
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
