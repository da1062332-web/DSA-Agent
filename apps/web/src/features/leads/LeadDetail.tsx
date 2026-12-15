// /leads/:id (owner: Dev 5; DSA Notion MODULE 7; QA plan Modules 06 and 07). The lead, its lifecycle actions (SUB-LEAD.06, .09,
// .10), assignment (CMP-LEAD.05.2 assign dialog), duplicate flag, and its activity and follow-up tasks.
import { useState } from 'react';
import { useNavigate, useParams, Link as RouterLink } from 'react-router-dom';
import { DISQUALIFY_REASON_TYPES, PREFERRED_LANGUAGE_LABELS, type PreferredLanguage } from '@dsa/contracts';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  Grid,
  InputLabel,
  Menu,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { hasPermission, moduleEnabled, useMe } from '../../api/useMe';
import { Can } from '../../shell/Can';
import { UserPicker } from '../admin/components';
import { useLookup, type UserSummary } from '../admin/api';
import {
  fetchLeadById,
  fetchLeadAssignments,
  transitionLead,
  assignLead,
  convertLead,
  restoreLead,
  rerouteLead,
  ApiError,
} from './api';
import { isStaleRecordText, plainErrorMessage } from '../../api/client';
import {
  canLogActivityOnLead,
  convertsInsteadOfCall,
  isCallableLeadState,
  isEligibleLeadAssignee,
  leadActions,
  offerHandover,
} from './lead-actions';
import { ConvertNowDialog } from './ConvertNowDialog';
import { duplicateFlagLabel, moneyLabel, productLabel, sentenceCase, sourceLabel } from './lead-labels';
import { LeadFollowUps } from './LeadFollowUps';
import { LeadEditDialog } from './LeadEditDialog';
import { groupedLabel, istDateTime, pickableReasons, reasonText } from './enquiry';
import { useReasonMasters } from './useReasonMasters';
import { ShowNumberButton } from './ShowNumberButton';
import { TelecallerActions } from './TelecallerActions';
import { CallPanel } from '../telephony/CallPanel'; // P4-14
import { useToast } from '../../shell/toast';
import { UserSelect } from '../../shell/selectors';
import {
  CustomerName,
  ConnectorName,
  LeadName,
  UserName,
  displayEmail,
  displayMobile,
} from '../../shell/display';
import { duplicateCandidates } from './duplicate-text';
import { leadStateToast } from './lead-toast';
import { PageHeader, AppButton } from '../../ui';
import type { ConversionResponse, LeadResource } from './types';
import { applicationNumber } from '../applications/loan-file';
import { NotSet } from '../../ui/NotSet';
import { RecordLink } from '../../ui/RecordLink';
import { ReportProblemButton } from '../support/ReportProblemButton'; // P4-12 (Dipanshu)

/** "Created 1 Dec 2026", or null when the value is missing or not a date. */
function readableDate(
  value: string | null | undefined,
  format: Intl.DateTimeFormatOptions,
  label: string,
): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : `${label} ${d.toLocaleString('en-IN', format)}`;
}

export function LeadDetail() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const me = useMe();
  const navigate = useNavigate();
  const toast = useToast();

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Modal states
  const [editOpen, setEditOpen] = useState(false);
  const [qualifyOpen, setQualifyOpen] = useState(false);
  const [qualApplicantType, setQualApplicantType] = useState('SALARIED');
  const [qualMonthlyIncome, setQualMonthlyIncome] = useState('');
  const [qualTenure, setQualTenure] = useState('');
  const [qualAmount, setQualAmount] = useState('');
  const [qualError, setQualError] = useState<string | null>(null);
  const [qualifyErrors, setQualifyErrors] = useState<{ tenure?: string; amount?: string; income?: string }>(
    {},
  );

  const [disqualifyOpen, setDisqualifyOpen] = useState(false);
  // P4-01: the reason comes from the tenant's lists (Disqualified or Not interested); the API derives the coarse code.
  const [disqualifyReasonId, setDisqualifyReasonId] = useState('');
  const reasonMasters = useReasonMasters();
  const allReasons = reasonMasters.data ?? [];
  const disqualifyReasons = pickableReasons(allReasons, DISQUALIFY_REASON_TYPES);

  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('CUSTOMER_REQUESTED');
  const [reopenError, setReopenError] = useState<string | null>(null);

  const [assignOpen, setAssignOpen] = useState(false);
  const [assignUserId, setAssignUserId] = useState<string | null>(null);
  const [assignReason, setAssignReason] = useState('MANUAL');
  const [transferOpenTasks, setTransferOpenTasks] = useState(true);

  // Same cached user list as the Assign picker; used to see whether the lead's owner is already a relationship manager (TC-LEAD-WF2-010).
  const usersLookup = useLookup<UserSummary>('/v1/users', { status: 'ACTIVE' });

  // TC-LEAD-WF2-021: the rule lives in lead-actions.ts so it can be tested; telecallers are offered.
  const isLeadEligible = (u: UserSummary) => isEligibleLeadAssignee(u, lead?.branchId);

  const [archiveOpen, setArchiveOpen] = useState(false);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreReason, setRestoreReason] = useState('');

  const [conversionResult, setConversionResult] = useState<ConversionResponse | null>(null);
  const [convertNowOpen, setConvertNowOpen] = useState(false);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['lead', id],
    queryFn: () => (id ? fetchLeadById(id) : Promise.reject(new Error('Missing lead id'))),
    enabled: !!id,
    retry: (failureCount, err: any) => {
      const status = err?.httpStatus ?? err?.status;
      if (status && [400, 401, 403, 404, 422].includes(status)) return false;
      return failureCount < 2;
    },
  });

  const assignmentsQuery = useQuery({
    queryKey: ['lead-assignments', id],
    queryFn: () => (id ? fetchLeadAssignments(id) : Promise.resolve([])),
    enabled: !!id,
  });

  const lead = data?.lead;
  const etag = data?.etag;

  // Mutations. Each one confirms with one toast and reports a refusal once, in the page's own alert (with Refresh for a stale
  // record), so meta.handled keeps the app-wide toasts out (re-test 2 2026-12-03, LEAD-09: two messages for one action).
  const transitionMutation = useMutation({
    meta: { handled: true },
    mutationFn: (variables: Parameters<typeof transitionLead>[1]) => {
      if (!id || !etag) throw new Error('Missing lead ID or ETag');
      return transitionLead(id, variables, etag);
    },
    onSuccess: (result) => {
      // Show the lead the API answered with at once, so the page and its buttons follow the new state without a reload (re-test
      // 2026-12-02, LEAD-09: after Reopen the page still said DISQUALIFIED); the read below then confirms it.
      queryClient.setQueryData(['lead', id], result);
      toast.success(leadStateToast(result.lead.state));
      setSuccessMessage(null);
      setErrorMessage(null);
      setQualifyOpen(false);
      setDisqualifyOpen(false);
      setReopenOpen(false);
      setArchiveOpen(false);
      setDisqualifyReasonId('');
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['lead-enquiry-history', id] });
      // Disqualifying or archiving cancels the owner's open tasks on the lead (DEF-05), so the task panel and the timeline are read again
      // (final re-test 2026-12-03, LEAD-09: the cancelled first-contact task showed as open until a reload).
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['timeline', 'LEAD', id] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setErrorMessage(plainErrorMessage(err.code, err.message));
      } else {
        setErrorMessage((err as Error).message);
      }
    },
  });

  const assignMutation = useMutation({
    meta: { handled: true },
    mutationFn: (variables: { toUserId?: string; reasonCode: string; transferOpenTasks?: boolean }) => {
      if (!id || !etag) throw new Error('Missing lead ID or ETag');
      return assignLead(id, variables, etag);
    },
    onSuccess: (result) => {
      // TC-LEAD-WF2-024: show the owner the API answered with at once, so the Assigned chip turns green without a reload; the read below confirms it.
      queryClient.setQueryData(['lead', id], result);
      toast.success('Lead assigned.');
      setSuccessMessage(null);
      setErrorMessage(null);
      setAssignOpen(false);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['lead-assignments', id] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setErrorMessage(plainErrorMessage(err.code, err.message));
      } else {
        setErrorMessage((err as Error).message);
      }
    },
  });

  // Shared by Convert (a qualified lead) and the Convert dialog of an interested lead (convert-now.ts).
  const onConverted = (result: ConversionResponse) => {
    // The conversion card below names the customer and the application; the toast only confirms.
    setConversionResult(result);
    toast.success('Lead converted to an application.');
    setSuccessMessage(null);
    setErrorMessage(null);
    setConvertNowOpen(false);
    // The lead is CONVERTED as soon as the call succeeds: show that at once, so the Convert and Disqualify buttons go away without a
    // reload (manual test report 2026-12-02, DEF-16), then read the lead again for its new version.
    queryClient.setQueryData<{ lead: LeadResource; etag: string }>(['lead', id], (old) =>
      old
        ? {
            ...old,
            lead: {
              ...old.lead,
              state: 'CONVERTED',
              customerId: result.customerId,
              applicationId: result.applicationId,
            },
          }
        : old,
    );
    queryClient.invalidateQueries({ queryKey: ['lead', id] });
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['timeline', 'LEAD', id] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
  };

  const convertMutation = useMutation({
    meta: { handled: true },
    mutationFn: () => {
      if (!id || !etag) throw new Error('Missing lead ID or ETag');
      return convertLead(id, etag);
    },
    onSuccess: onConverted,
    onError: (err) => {
      if (err instanceof ApiError) {
        setErrorMessage(plainErrorMessage(err.code, err.message));
      } else {
        setErrorMessage((err as Error).message);
      }
    },
  });

  const restoreMutation = useMutation({
    meta: { handled: true },
    mutationFn: () => {
      if (!id || !etag) throw new Error('Missing lead ID or ETag');
      return restoreLead(id, restoreReason.trim(), etag);
    },
    onSuccess: () => {
      toast.success('Lead restored.');
      setRestoreOpen(false);
      setRestoreReason('');
      setErrorMessage(null);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
    },
    onError: (err) =>
      setErrorMessage(
        err instanceof ApiError ? plainErrorMessage(err.code, err.message) : (err as Error).message,
      ),
  });

  const rerouteMutation = useMutation({
    meta: { handled: true },
    mutationFn: () => {
      if (!id || !etag) throw new Error('Missing lead ID or ETag');
      return rerouteLead(id, etag);
    },
    onSuccess: () => {
      toast.success('Routing decision re-run.');
      setErrorMessage(null);
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
    },
    onError: (err) =>
      setErrorMessage(
        err instanceof ApiError ? plainErrorMessage(err.code, err.message) : (err as Error).message,
      ),
  });

  if (isLoading) {
    return (
      <Container maxWidth={false} disableGutters sx={{ py: 8, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress />
      </Container>
    );
  }

  if (isError || !lead) {
    return (
      <Container maxWidth={false} disableGutters>
        <Alert severity="error" sx={{ mb: 3 }}>
          {(error as Error)?.message || 'Lead not found or access denied.'}
        </Alert>
        <Button component={RouterLink} to="/leads" variant="contained">
          Back to Leads
        </Button>
      </Container>
    );
  }

  const isTransitionPending =
    transitionMutation.isPending ||
    convertMutation.isPending ||
    assignMutation.isPending ||
    restoreMutation.isPending ||
    rerouteMutation.isPending;
  const canComplain =
    hasPermission(me.data, 'complaint.create') || hasPermission(me.data, 'complaint.manage');
  const canMerge = hasPermission(me.data, 'lead.merge');
  const applicationId = conversionResult?.applicationId ?? lead.applicationId ?? null;
  // The state decides which actions apply; the user's permissions decide which of those are offered (audit F-12).
  const actions = leadActions(lead.state, (code) => hasPermission(me.data, code));
  // A lead that has already said yes is not called again: Convert to Loan Application takes the place of Call and Qualify.
  const skipCall = convertsInsteadOfCall(lead, actions);
  const latestAssignment =
    assignmentsQuery.data && assignmentsQuery.data.length > 0 ? assignmentsQuery.data[0] : null;

  return (
    <Container maxWidth={false} disableGutters>
      <PageHeader
        backTo="/leads"
        title={lead.fullName}
        badge={
          <Stack direction="row" spacing={1} alignItems="center">
            <Chip
              label={sentenceCase(lead.state)}
              color={lead.state === 'QUALIFIED' ? 'success' : lead.state === 'CONVERTED' ? 'primary' : 'info'}
            />
            {lead.duplicateFlag !== 'NONE' && (
              <Chip
                label={duplicateFlagLabel(lead.duplicateFlag)}
                color="warning"
                variant="outlined"
                data-testid="lead.duplicate-flag"
              />
            )}
          </Stack>
        }
        subtitle={
          <>
            <Typography component="span" display="block" variant="body2" color="text.secondary">
              {/* A missing or unreadable date is left out rather than shown as "Invalid Date". */}
              {[
                readableDate(lead.createdAt, { dateStyle: 'medium' }, 'Created'),
                readableDate(lead.updatedAt, { dateStyle: 'medium', timeStyle: 'short' }, 'updated'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Typography>
            {lead.duplicateFlag !== 'NONE' && (
              <Typography
                component="span"
                display="block"
                variant="body2"
                color="warning.main"
                data-testid="lead.duplicate-candidates"
              >
                May duplicate:{' '}
                {/* One link per distinct lead, named (DEF-17, manual test report 2026-12-02: two "Possible match" links opened the same
                    lead). */}
                {duplicateCandidates(lead.id, lead.duplicateCandidateIds).length === 0
                  ? 'an existing lead'
                  : duplicateCandidates(lead.id, lead.duplicateCandidateIds).map((c, i) => (
                      <span key={c}>
                        {i > 0 && ', '}
                        <LeadName
                          id={c}
                          linkToLead
                          showCategory={false}
                          typographyProps={{ component: 'span', variant: 'body2' }}
                          fallback={<RecordLink to={`/leads/${c}`}>Possible match {i + 1}</RecordLink>}
                        />
                      </span>
                    ))}
                {canMerge && (
                  <>
                    {' · '}
                    <RecordLink to="/leads/duplicates">Review duplicates</RecordLink>
                  </>
                )}
              </Typography>
            )}
          </>
        }
        actions={
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {/* P4-12 (Dipanshu): report a system problem against this lead and its state. */}
            <ReportProblemButton referenceType="LEAD" referenceId={lead.id} stage={lead.state} />
            {/* P3-01: the telecaller's call outcome and handover to the branch RM. */}
            {etag && (
              <Can permission="lead.update">
                <TelecallerActions
                  lead={lead}
                  etag={etag}
                  canLogCall={!!lead.ownerUserId}
                  showCall={!skipCall}
                  canHandOver={offerHandover({
                    ownerUserId: lead.ownerUserId,
                    me: me.data,
                    ownerRoleNames: usersLookup.data?.find((u) => u.id === lead.ownerUserId)?.assignedRoles,
                  })}
                  onLogged={(result) => {
                    setErrorMessage(null);
                    setSuccessMessage(
                      result.callOutcome.callbackDueAt
                        ? `Call logged. Callback reminder set for ${new Date(result.callOutcome.callbackDueAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}.`
                        : 'Call logged.',
                    );
                    void queryClient.invalidateQueries({ queryKey: ['lead', id] });
                    void queryClient.invalidateQueries({ queryKey: ['timeline', 'LEAD', id] });
                    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
                  }}
                  onHandedOver={() => {
                    toast.success(`${lead.fullName} was handed over to the relationship manager.`);
                    void queryClient.invalidateQueries({ queryKey: ['leads'] });
                    navigate('/leads/calls');
                  }}
                  onError={(message) => {
                    setSuccessMessage(null);
                    setErrorMessage(message);
                  }}
                />
              </Can>
            )}
            {actions.edit && etag && (
              <Can permission="lead.update">
                <AppButton
                  variant="outlined"
                  disabled={isTransitionPending}
                  onClick={() => setEditOpen(true)}
                  data-testid="lead.action.edit"
                >
                  Edit details
                </AppButton>
              </Can>
            )}

            {actions.qualify && !skipCall && (
              <Can permission="lead.qualify">
                <AppButton
                  variant="success"
                  disabled={isTransitionPending}
                  onClick={() => {
                    setQualAmount(lead.indicativeAmount?.amount ?? '');
                    setQualifyOpen(true);
                  }}
                  data-testid="lead.action.qualify"
                >
                  Qualify Lead
                </AppButton>
              </Can>
            )}
            {actions.disqualify && (
              <Can permission="lead.qualify">
                <AppButton
                  variant="danger"
                  disabled={isTransitionPending}
                  onClick={() => setDisqualifyOpen(true)}
                  data-testid="lead.action.disqualify"
                >
                  Disqualify
                </AppButton>
              </Can>
            )}

            {actions.reopen && (
              <Can permission="lead.reopen">
                <AppButton
                  variant="secondary"
                  disabled={isTransitionPending}
                  onClick={() => setReopenOpen(true)}
                  data-testid="lead.action.reopen"
                >
                  Reopen Lead
                </AppButton>
              </Can>
            )}

            {actions.convert && (
              <Can permission="application.create">
                <AppButton
                  variant="primary"
                  disabled={isTransitionPending}
                  loading={convertMutation.isPending}
                  onClick={() => convertMutation.mutate()}
                  data-testid="lead.action.convert"
                >
                  Convert to Loan Application
                </AppButton>
              </Can>
            )}

            {/* An interested lead that is not qualified yet: applicant type and amount, then mark in progress, qualify and convert. */}
            {skipCall && actions.convertNow && etag && (
              <AppButton
                variant="primary"
                disabled={isTransitionPending}
                onClick={() => setConvertNowOpen(true)}
                data-testid="lead.action.convert-now"
              >
                Convert to Loan Application
              </AppButton>
            )}

            {actions.restore && (
              <AppButton
                variant="primary"
                disabled={isTransitionPending}
                onClick={() => setRestoreOpen(true)}
                data-testid="lead.action.restore"
              >
                Restore
              </AppButton>
            )}

            {/* TC-LEAD-WF2-011 and -019: Assign and Reassign are offered once, in the assignment banner below, not in the action bar. */}

            {/* TC-LEAD-WF2-013: re-running routing on an owned lead can remove its owner. An owned lead is changed with Reassign instead. */}
            {actions.reroute && !lead.ownerUserId && (
              <AppButton
                variant="ghost"
                disabled={isTransitionPending}
                loading={rerouteMutation.isPending}
                onClick={() => rerouteMutation.mutate()}
                data-testid="lead.action.reroute"
              >
                Re-run routing
              </AppButton>
            )}

            {actions.archive && (
              <AppButton
                variant="ghost"
                disabled={isTransitionPending}
                onClick={() => setArchiveOpen(true)}
                data-testid="lead.action.archive"
              >
                Archive
              </AppButton>
            )}

            {/* Status-only changes without a call record. Log call moves the state by itself, so these sit in a menu instead of
                the main row (P3-01); the test ids are unchanged. */}
            {(actions.attemptContact || actions.markInProgress) && hasPermission(me.data, 'lead.update') && (
              <>
                <AppButton
                  variant="ghost"
                  disabled={isTransitionPending}
                  onClick={(e) => setMoreAnchor(e.currentTarget)}
                  aria-haspopup="menu"
                  data-testid="lead.action.more"
                >
                  More
                </AppButton>
                <Menu anchorEl={moreAnchor} open={!!moreAnchor} onClose={() => setMoreAnchor(null)}>
                  {actions.attemptContact && (
                    <MenuItem
                      onClick={() => {
                        setMoreAnchor(null);
                        transitionMutation.mutate({ transitionCode: 'T-LEAD-01' });
                      }}
                      data-testid="lead.action.attempt-contact"
                    >
                      Mark contact attempted
                    </MenuItem>
                  )}
                  {actions.markInProgress && (
                    <MenuItem
                      onClick={() => {
                        setMoreAnchor(null);
                        transitionMutation.mutate({ transitionCode: 'T-LEAD-02' });
                      }}
                      data-testid="lead.action.in-progress"
                    >
                      Mark in progress
                    </MenuItem>
                  )}
                </Menu>
              </>
            )}
            {/* The Complaint link is not repeated here: the "Customer complaints" card lower on the page has it (2026-12-15). */}
          </Stack>
        }
      />

      {/* Notifications */}
      {successMessage && (
        <Alert severity="success" sx={{ mb: 3 }} onClose={() => setSuccessMessage(null)}>
          {successMessage}
        </Alert>
      )}
      {errorMessage && (
        <Alert
          severity="error"
          sx={{ mb: 3 }}
          action={
            isStaleRecordText(errorMessage) ? (
              <Button color="inherit" size="small" onClick={() => refetch()}>
                Refresh
              </Button>
            ) : undefined
          }
          onClose={() => setErrorMessage(null)}
        >
          {errorMessage}
        </Alert>
      )}

      {/* Lead Ownership & Assignment Banner */}
      <Card
        variant="outlined"
        sx={{
          mb: 3,
          p: 2,
          bgcolor: 'background.paper',
          border: 1,
          borderColor: 'divider',
          borderRadius: 2,
        }}
        data-testid="lead.assignment-banner"
      >
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} sm={6} md={3.5}>
            <Typography
              variant="caption"
              color="text.secondary"
              fontWeight={600}
              sx={{ letterSpacing: '0.04em', textTransform: 'uppercase' }}
              display="block"
            >
              Assigned To
            </Typography>
            <Box sx={{ mt: 0.5, display: 'flex', alignItems: 'center', gap: 1 }}>
              <Chip
                size="small"
                label={lead.ownerUserId ? 'Assigned' : lead.ownerQueueId ? 'Team queue' : 'Unassigned'}
                color={lead.ownerUserId ? 'success' : 'default'}
                variant={lead.ownerUserId ? 'filled' : 'outlined'}
                sx={{ fontWeight: 600, height: 22 }}
              />
              <Typography variant="body1" fontWeight={700}>
                <UserName id={lead.ownerUserId} fallback={lead.ownerQueueId ? 'Team queue' : 'Unassigned'} />
              </Typography>
            </Box>
          </Grid>

          <Grid item xs={12} sm={6} md={3}>
            <Typography
              variant="caption"
              color="text.secondary"
              fontWeight={600}
              sx={{ letterSpacing: '0.04em', textTransform: 'uppercase' }}
              display="block"
            >
              Assigned By
            </Typography>
            <Typography variant="body1" fontWeight={600} sx={{ mt: 0.5 }}>
              {latestAssignment ? (
                <UserName id={latestAssignment.actor} fallback="System" />
              ) : lead.ownerUserId && !assignmentsQuery.isLoading ? (
                'At creation'
              ) : (
                '—'
              )}
            </Typography>
          </Grid>

          <Grid item xs={12} sm={6} md={3.5}>
            <Typography
              variant="caption"
              color="text.secondary"
              fontWeight={600}
              sx={{ letterSpacing: '0.04em', textTransform: 'uppercase' }}
              display="block"
            >
              Assigned Time & Reason
            </Typography>
            <Box sx={{ mt: 0.5, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Typography variant="body2" color="text.primary">
                {latestAssignment
                  ? istDateTime(latestAssignment.assignedAt)
                  : lead.ownerUserId && !assignmentsQuery.isLoading
                    ? istDateTime(lead.createdAt)
                    : '—'}
              </Typography>
              {latestAssignment?.reasonCode && (
                <Chip
                  size="small"
                  label={sentenceCase(latestAssignment.reasonCode)}
                  sx={{ height: 20, fontSize: '0.7rem' }}
                />
              )}
            </Box>
          </Grid>

          <Grid
            item
            xs={12}
            sm={6}
            md={2}
            sx={{ display: 'flex', justifyContent: { xs: 'flex-start', md: 'flex-end' } }}
          >
            {actions.assign && (
              <Can permission="lead.assign">
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => setAssignOpen(true)}
                  disabled={isTransitionPending}
                  data-testid="lead.action.assign-banner"
                >
                  {lead.ownerUserId ? 'Reassign' : 'Assign'}
                </Button>
              </Can>
            )}
          </Grid>
        </Grid>
      </Card>

      {/* Conversion Result Box */}
      {conversionResult && (
        <Card sx={{ mb: 3, bgcolor: 'primary.50', border: 1, borderColor: 'primary.200' }}>
          <CardContent>
            <Typography variant="h6" color="primary.main" fontWeight="bold" gutterBottom>
              Lead Converted Successfully
            </Typography>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <Typography variant="body2" color="text.secondary">
                  Customer Created / Linked:
                </Typography>
                <Typography variant="body1" fontWeight="medium">
                  {/* The conversion answer carries ids only: the customer is shown by name, the application by its number. */}
                  {conversionResult.customerNumber ? (
                    <RecordLink to={`/customers/${conversionResult.customerId}`}>
                      {conversionResult.customerNumber}
                    </RecordLink>
                  ) : (
                    <CustomerName
                      id={conversionResult.customerId}
                      linkToProfile
                      typographyProps={{ fontWeight: 'bold' }}
                    />
                  )}
                </Typography>
                <Button
                  component={RouterLink}
                  to={`/customers/${conversionResult.customerId}/consents`}
                  variant="contained"
                  color="primary"
                  size="small"
                  sx={{ mt: 1 }}
                >
                  Manage Customer DPDP Consents →
                </Button>
              </Grid>
              <Grid item xs={12} sm={6}>
                <Typography variant="body2" color="text.secondary">
                  Loan Application Created:
                </Typography>
                <Typography variant="body1" fontWeight="medium">
                  <RecordLink to={`/applications/${conversionResult.applicationId}`}>
                    {conversionResult.applicationNumber || applicationNumber(conversionResult.applicationId)}
                  </RecordLink>
                </Typography>
              </Grid>
            </Grid>
          </CardContent>
        </Card>
      )}

      {lead.state === 'CONVERTED' && lead.customerId && !conversionResult && (
        <Card sx={{ mb: 3, bgcolor: 'success.50', border: 1, borderColor: 'success.200' }}>
          <CardContent>
            <Typography variant="h6" color="success.main" fontWeight="bold" gutterBottom>
              Lead Converted to Customer
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
              <Typography variant="body1">
                Linked Customer:{' '}
                <CustomerName id={lead.customerId} linkToProfile typographyProps={{ fontWeight: 'bold' }} />
              </Typography>
              <Button
                component={RouterLink}
                to={`/customers/${lead.customerId}/consents`}
                variant="contained"
                color="success"
                size="small"
              >
                Manage Customer DPDP Consents →
              </Button>
              <Button
                component={RouterLink}
                to={applicationId ? `/applications/${applicationId}` : '/applications'}
                variant="outlined"
                color="primary"
                size="small"
                data-testid="lead.converted.application"
              >
                {applicationId ? 'Open Loan Application →' : 'View Loan Applications →'}
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      {/* Details Grid */}
      <Grid container spacing={3}>
        {/* Contact & Personal Information */}
        <Grid item xs={12} md={6}>
          <Card sx={{ height: '100%' }}>
            <CardContent>
              <Typography variant="h6" gutterBottom fontWeight="semibold">
                Contact Information
              </Typography>
              <Divider sx={{ mb: 2 }} />
              <Stack spacing={1.5}>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Full Name
                  </Typography>
                  <Typography variant="body1">{lead.fullName}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Masked Mobile
                  </Typography>
                  <Typography variant="body1" fontWeight="medium">
                    {displayMobile(lead.mobileMasked)}
                  </Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Masked Email
                  </Typography>
                  <Typography variant="body1">{displayEmail(lead.emailMasked) || <NotSet />}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Pincode
                  </Typography>
                  <Typography variant="body1">{lead.pincode || <NotSet />}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Preferred language
                  </Typography>
                  <Typography variant="body1" data-testid="lead.preferred-language">
                    {lead.preferredLanguage ? (
                      (PREFERRED_LANGUAGE_LABELS[lead.preferredLanguage as PreferredLanguage] ??
                      lead.preferredLanguage)
                    ) : (
                      <NotSet />
                    )}
                  </Typography>
                </Box>
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        {/* Loan Requirement & Qualification */}
        <Grid item xs={12} md={6}>
          <Card sx={{ height: '100%' }}>
            <CardContent>
              <Typography variant="h6" gutterBottom fontWeight="semibold">
                Loan & Qualification Details
              </Typography>
              <Divider sx={{ mb: 2 }} />
              <Stack spacing={1.5}>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Product Category
                  </Typography>
                  <Typography variant="body1">{productLabel(lead.productCategory)}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Estimated Amount
                  </Typography>
                  <Typography variant="body1">{moneyLabel(lead.indicativeAmount) ?? <NotSet />}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Priority
                  </Typography>
                  <Typography variant="body1">{sentenceCase(lead.priority)}</Typography>
                </Box>
                {lead.qualApplicantType && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Applicant Type (Qualified)
                    </Typography>
                    <Typography variant="body1">{sentenceCase(lead.qualApplicantType)}</Typography>
                  </Box>
                )}
                {lead.qualRequestedAmount && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Requested Amount (Qualified)
                    </Typography>
                    <Typography variant="body1">{moneyLabel(lead.qualRequestedAmount)}</Typography>
                  </Box>
                )}
                {lead.qualTenureMonths && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Tenure (Qualified)
                    </Typography>
                    <Typography variant="body1">{lead.qualTenureMonths} months</Typography>
                  </Box>
                )}
                {lead.disqualificationReason && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Disqualification Reason
                    </Typography>
                    <Typography variant="body1" color="error" data-testid="lead.disqualification-reason">
                      {reasonText(allReasons, lead.reasonId) ?? sentenceCase(lead.disqualificationReason)}
                    </Typography>
                  </Box>
                )}
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        {/* Attribution & Ownership */}
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom fontWeight="semibold">
                Referral
              </Typography>
              <Divider sx={{ mb: 2 }} />
              <Stack spacing={1.5}>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Source
                  </Typography>
                  <Typography variant="body1">{sourceLabel(lead.source)}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Campaign
                  </Typography>
                  <Typography variant="body1">{lead.campaign || <NotSet />}</Typography>
                </Box>
                {moduleEnabled(me.data, 'MOD-CON') && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Connector / Partner
                    </Typography>
                    <Box sx={{ mt: 0.5 }}>
                      <ConnectorName
                        id={lead.connectorId}
                        fallback="Direct / Organic"
                        typographyProps={{ variant: 'body1' }}
                      />
                    </Box>
                  </Box>
                )}
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Referred At
                  </Typography>
                  <Typography variant="body1">
                    {lead.referredAt ? istDateTime(lead.referredAt) : <NotSet />}
                  </Typography>
                </Box>
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        {/* Ownership & System */}
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom fontWeight="semibold">
                Ownership & Assignment
              </Typography>
              <Divider sx={{ mb: 2 }} />
              <Stack spacing={1.5}>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Current Assignee
                  </Typography>
                  <Box sx={{ mt: 0.5 }}>
                    <UserName
                      id={lead.ownerUserId}
                      fallback={lead.ownerQueueId ? 'Team queue' : 'Unassigned'}
                      typographyProps={{ variant: 'body1', fontWeight: 600 }}
                    />
                  </Box>
                </Box>
                {latestAssignment && (
                  <>
                    <Box>
                      <Typography variant="caption" color="text.secondary">
                        Assigned By (Actor)
                      </Typography>
                      <Box sx={{ mt: 0.5 }}>
                        <UserName
                          id={latestAssignment.actor}
                          fallback="System"
                          typographyProps={{ variant: 'body1' }}
                        />
                      </Box>
                    </Box>
                    <Box>
                      <Typography variant="caption" color="text.secondary">
                        Last Assigned At
                      </Typography>
                      <Typography variant="body1">{istDateTime(latestAssignment.assignedAt)}</Typography>
                    </Box>
                    {latestAssignment.reasonCode && (
                      <Box>
                        <Typography variant="caption" color="text.secondary">
                          Assignment Reason
                        </Typography>
                        <Typography variant="body1">{sentenceCase(latestAssignment.reasonCode)}</Typography>
                      </Box>
                    )}
                  </>
                )}
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Owner Queue ID
                  </Typography>
                  <Typography variant="body1">{lead.ownerQueueId ? 'Team queue' : <NotSet />}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Contact Attempts
                  </Typography>
                  <Typography variant="body1">{lead.contactAttempts}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Created At
                  </Typography>
                  <Typography variant="body1">{istDateTime(lead.createdAt)}</Typography>
                </Box>
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        {/* Assignment History */}
        {assignmentsQuery.data && assignmentsQuery.data.length > 0 && (
          <Grid item xs={12}>
            <Card data-testid="lead.assignment-history">
              <CardContent>
                <Typography variant="h6" gutterBottom fontWeight="semibold">
                  Assignment History
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Record of who assigned the lead, previous owners, and timestamps.
                </Typography>
                <Divider sx={{ mb: 2 }} />
                <Stack spacing={2} divider={<Divider flexItem />}>
                  {assignmentsQuery.data.map((asg) => (
                    <Box
                      key={asg.id}
                      sx={{
                        display: 'flex',
                        flexDirection: { xs: 'column', sm: 'row' },
                        justifyContent: 'space-between',
                        alignItems: { sm: 'center' },
                        gap: 1,
                      }}
                    >
                      <Box>
                        <Typography variant="body1" fontWeight="medium">
                          Assigned To:{' '}
                          <UserName
                            id={asg.toUserId}
                            fallback={asg.toQueueId ? 'Team queue' : 'Unassigned'}
                          />
                          {asg.fromUserId && (
                            <Typography component="span" variant="body2" color="text.secondary">
                              {' '}
                              (reassigned from <UserName id={asg.fromUserId} fallback="Unassigned" />)
                            </Typography>
                          )}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block">
                          Assigned by:{' '}
                          <strong>
                            <UserName id={asg.actor} fallback="System" />
                          </strong>
                          {asg.reasonCode ? ` · Reason: ${sentenceCase(asg.reasonCode)}` : ''}
                        </Typography>
                      </Box>
                      <Typography variant="body2" color="text.secondary">
                        {istDateTime(asg.assignedAt)}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Grid>
        )}

        {/* P4-14: the call log with recordings. No calling system is connected, so the panel offers Show number (the lead's number, to
            dial from the agent's own phone) for a lead that is still called, and says so for one that is not. */}
        <Grid item xs={12}>
          <CallPanel
            subjectType="LEAD"
            subjectId={lead.id}
            action={
              isCallableLeadState(lead.state) && hasPermission(me.data, 'lead.update') ? (
                <ShowNumberButton lead={lead} />
              ) : undefined
            }
            note={
              isCallableLeadState(lead.state)
                ? undefined
                : `This lead is ${lead.state.toLowerCase().replace(/_/g, ' ')}, so it is not called from here.`
            }
          />
        </Grid>

        {/* Activity and follow-up tasks (QA Modules 06, 07) */}
        <Grid item xs={12}>
          {/* TC-LEAD-WF2-032: an activity is logged on an owned lead only; the server refuses an out-of-scope one. */}
          <LeadFollowUps
            subjectType="LEAD"
            subjectId={lead.id}
            canLog={canLogActivityOnLead({
              ownerUserId: lead.ownerUserId,
              ownerQueueId: lead.ownerQueueId,
              branchId: lead.branchId,
              me: me.data,
            })}
            queueOwned={!lead.ownerUserId && !!lead.ownerQueueId}
          />
        </Grid>

        {/* Grievance & Complaints Integration */}
        {canComplain && (
          <Grid item xs={12}>
            <Card sx={{ bgcolor: 'background.paper', border: 1, borderColor: 'divider' }}>
              <CardContent>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  justifyContent="space-between"
                  alignItems={{ sm: 'center' }}
                  spacing={2}
                >
                  <Box>
                    <Typography variant="h6" fontWeight="semibold">
                      Customer complaints
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Registered complaints for this lead are linked to the Complaints module.
                    </Typography>
                  </Box>
                  <Button
                    variant="contained"
                    color="warning"
                    component={RouterLink}
                    to={`/complaints?complainantType=LEAD&complainantId=${lead.id}`}
                    data-testid="lead.view-grievances"
                  >
                    Manage Lead Complaints →
                  </Button>
                </Stack>
              </CardContent>
            </Card>
          </Grid>
        )}
      </Grid>

      {/* Edit details (API-LEAD-004) */}
      {editOpen && etag && (
        <LeadEditDialog
          lead={lead}
          etag={etag}
          onClose={() => setEditOpen(false)}
          onSaved={(saved) => {
            setEditOpen(false);
            setErrorMessage(null);
            setSuccessMessage('Lead details updated.');
            queryClient.setQueryData(['lead', id], saved);
            void queryClient.invalidateQueries({ queryKey: ['lead', id] });
            void queryClient.invalidateQueries({ queryKey: ['leads'] });
          }}
          onReload={async () => {
            const latest = await refetch();
            return latest.isError ? undefined : latest.data;
          }}
        />
      )}

      {convertNowOpen && etag && (
        <ConvertNowDialog
          lead={lead}
          etag={etag}
          open
          onClose={() => setConvertNowOpen(false)}
          onStep={(step) => {
            // Each step moves the lead: show it at once so a retry after a failure starts from its real state and version.
            queryClient.setQueryData(['lead', id], step);
            void queryClient.invalidateQueries({ queryKey: ['lead-enquiry-history', id] });
          }}
          onConverted={onConverted}
        />
      )}

      {/* Qualify Dialog (T-LEAD-04) */}
      <Dialog open={qualifyOpen} onClose={() => setQualifyOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Qualify Lead (T-LEAD-04)</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Provide qualification details before marking this lead as QUALIFIED.
          </DialogContentText>
          {qualError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {qualError}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth>
              <InputLabel id="qual-applicant-type-label">Applicant Type</InputLabel>
              <Select
                labelId="qual-applicant-type-label"
                value={qualApplicantType}
                label="Applicant Type"
                onChange={(e) => setQualApplicantType(e.target.value)}
                data-testid="qualify.applicantType"
              >
                <MenuItem value="SALARIED">Salaried</MenuItem>
                <MenuItem value="SELF_EMPLOYED_PROFESSIONAL">Self-Employed Professional</MenuItem>
                <MenuItem value="SELF_EMPLOYED_BUSINESS">Self-Employed Business</MenuItem>
                <MenuItem value="NON_INDIVIDUAL">Non-Individual / Entity</MenuItem>
              </Select>
            </FormControl>
            <TextField
              fullWidth
              required
              label="Monthly Income (INR)"
              value={qualMonthlyIncome}
              error={Boolean(qualifyErrors.income)}
              helperText={qualifyErrors.income}
              onChange={(e) => {
                setQualMonthlyIncome(e.target.value.replace(/[^0-9.]/g, ''));
                if (qualifyErrors.income) setQualifyErrors((prev) => ({ ...prev, income: undefined }));
              }}
              onKeyDown={(e) => {
                if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
              }}
              placeholder="e.g. 75000"
              data-testid="qualify.monthlyIncome"
            />
            <TextField
              fullWidth
              required
              label="Requested Loan Amount (INR)"
              value={qualAmount}
              error={Boolean(qualifyErrors.amount)}
              helperText={qualifyErrors.amount}
              onChange={(e) => {
                setQualAmount(e.target.value.replace(/[^0-9.]/g, ''));
                if (qualifyErrors.amount) {
                  setQualifyErrors((prev) => ({ ...prev, amount: undefined }));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
              }}
              placeholder="e.g. 500000"
              data-testid="qualify.amount"
              inputProps={{ 'data-testid': 'qualify.requestedAmount' }}
            />
            <TextField
              fullWidth
              label="Tenure (months)"
              value={qualTenure}
              error={Boolean(qualifyErrors.tenure)}
              helperText={qualifyErrors.tenure ?? 'Optional'}
              onChange={(e) => {
                setQualTenure(e.target.value.replace(/\D/g, ''));
                if (qualifyErrors.tenure) setQualifyErrors((prev) => ({ ...prev, tenure: undefined }));
              }}
              placeholder="e.g. 36"
              inputProps={{ inputMode: 'numeric', maxLength: 3, 'data-testid': 'qualify.tenure' }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setQualifyOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="success"
            onClick={() => {
              const errors: { tenure?: string; amount?: string; income?: string } = {};
              const tenure = qualTenure ? Number(qualTenure) : null;
              if (tenure !== null && (tenure < 1 || tenure > 480)) {
                errors.tenure = 'Enter a tenure from 1 to 480 months.';
              }
              const numAmt = Number(qualAmount.trim());
              if (!qualAmount.trim() || isNaN(numAmt) || numAmt <= 0) {
                errors.amount = 'Enter a valid loan amount greater than zero.';
              }
              const numInc = Number(qualMonthlyIncome.trim());
              if (!qualMonthlyIncome.trim() || isNaN(numInc) || numInc <= 0) {
                errors.income = 'Enter a valid monthly income greater than zero.';
              }
              if (Object.keys(errors).length > 0) {
                setQualifyErrors(errors);
                setQualError('Applicant type, monthly income, and requested amount are required.');
                return;
              }
              setQualError(null);
              setQualifyErrors({});

              const formattedAmt = /^\d+$/.test(qualAmount.trim())
                ? `${qualAmount.trim()}.00`
                : /^\d+\.\d$/.test(qualAmount.trim())
                  ? `${qualAmount.trim()}0`
                  : qualAmount.trim();
              transitionMutation.mutate({
                transitionCode: 'T-LEAD-04',
                qualification: {
                  applicantType: qualApplicantType,
                  requestedAmount: {
                    amount: formattedAmt,
                    currency: 'INR',
                  },
                  tenureMonths: tenure,
                  // TC-WF3-003: the income is kept on the lead and copied to the customer profile at conversion.
                  monthlyIncome: numInc,
                },
                qualApplicantType,
                qualRequestedAmount: {
                  amount: formattedAmt,
                  currency: 'INR',
                },
              });
            }}
            disabled={transitionMutation.isPending}
            data-testid="qualify.submit"
          >
            Submit Qualification
          </Button>
        </DialogActions>
      </Dialog>

      {/* Reopen Dialog (T-LEAD-06) */}
      <Dialog open={reopenOpen} onClose={() => setReopenOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Reopen Lead (T-LEAD-06)</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Provide a mandatory reason for reopening this lead back to NEW status.
          </DialogContentText>
          {reopenError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {reopenError}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth>
              <InputLabel id="reopen-reason-label">Reason Code</InputLabel>
              <Select
                labelId="reopen-reason-label"
                value={reopenReason}
                label="Reason Code"
                onChange={(e) => setReopenReason(e.target.value)}
                data-testid="reopen.reason"
              >
                <MenuItem value="CUSTOMER_REQUESTED">Customer Requested Re-evaluation</MenuItem>
                <MenuItem value="NEW_INFORMATION_RECEIVED">New Information Received</MenuItem>
                <MenuItem value="CONTACT_DETAILS_UPDATED">Contact Details Updated</MenuItem>
                <MenuItem value="CREDIT_PROFILE_IMPROVED">Credit Profile Improved</MenuItem>
                <MenuItem value="OTHER">Other / Manager Override</MenuItem>
              </Select>
            </FormControl>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReopenOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() => {
              if (!reopenReason || !reopenReason.trim()) {
                setReopenError('Reopen reason is required.');
                return;
              }
              setReopenError(null);
              transitionMutation.mutate({
                transitionCode: 'T-LEAD-06',
                reasonCode: reopenReason.trim(),
              });
            }}
            disabled={transitionMutation.isPending}
            data-testid="reopen.submit"
          >
            Confirm Reopen
          </Button>
        </DialogActions>
      </Dialog>

      {/* Disqualify Dialog (T-LEAD-05) */}
      <Dialog open={disqualifyOpen} onClose={() => setDisqualifyOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Disqualify Lead (T-LEAD-05)</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>Select reason for disqualifying this lead.</DialogContentText>
          <FormControl fullWidth sx={{ mt: 1 }}>
            <InputLabel id="disqual-reason-label">Disqualification Reason</InputLabel>
            <Select
              labelId="disqual-reason-label"
              value={disqualifyReasonId}
              label="Disqualification Reason"
              onChange={(e) => setDisqualifyReasonId(e.target.value)}
              data-testid="disqualify.reason"
            >
              {disqualifyReasons.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {groupedLabel(r, true)}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          {reasonMasters.isError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              The reason list could not be loaded.
            </Alert>
          )}
          {!reasonMasters.isLoading && !reasonMasters.isError && !disqualifyReasons.length && (
            <Alert severity="info" sx={{ mt: 2 }}>
              No active reasons. An administrator can add them under Configuration &gt; Reason lists.
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDisqualifyOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="error"
            onClick={() =>
              transitionMutation.mutate({
                transitionCode: 'T-LEAD-05',
                reasonId: disqualifyReasonId,
              })
            }
            disabled={!disqualifyReasonId || transitionMutation.isPending}
            data-testid="disqualify.submit"
          >
            Confirm Disqualification
          </Button>
        </DialogActions>
      </Dialog>

      {/* Assign Dialog (CMP-LEAD.05.2, API-LEAD-006) */}
      <Dialog open={assignOpen} onClose={() => setAssignOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{lead.ownerUserId ? 'Reassign Lead' : 'Assign Lead'}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {lead.ownerUserId ? (
              <>
                Current owner: <UserName id={lead.ownerUserId} />. Choose a new owner for this lead.
              </>
            ) : (
              'Choose the new owner. The API refuses an owner who cannot hold leads in this branch (INVALID_ASSIGNEE).'
            )}
          </DialogContentText>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Box data-testid="assign.userId">
              <UserPicker
                multiple={false}
                label={lead.ownerUserId ? 'Reassign to' : 'New owner'}
                value={assignUserId}
                onChange={setAssignUserId}
                exclude={lead.ownerUserId ? [lead.ownerUserId] : []}
                showRoles={true}
                filter={isLeadEligible}
              />
            </Box>
            <FormControl fullWidth>
              <InputLabel id="assign-reason-label">Reason Code</InputLabel>
              <Select
                labelId="assign-reason-label"
                value={assignReason}
                label="Reason Code"
                onChange={(e) => setAssignReason(e.target.value)}
              >
                <MenuItem value="MANUAL">Manual reassignment</MenuItem>
                <MenuItem value="REBALANCE">Workload rebalance</MenuItem>
                <MenuItem value="OWNER_INACTIVE">Current owner inactive</MenuItem>
              </Select>
            </FormControl>
            <FormControlLabel
              control={
                <Checkbox
                  checked={transferOpenTasks}
                  onChange={(e) => setTransferOpenTasks(e.target.checked)}
                />
              }
              label="Move the lead's open tasks to the new owner"
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAssignOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() =>
              assignMutation.mutate({
                toUserId: assignUserId ?? undefined,
                reasonCode: assignReason,
                transferOpenTasks,
              })
            }
            disabled={assignMutation.isPending || !assignUserId}
            data-testid="assign.submit"
          >
            {lead.ownerUserId ? 'Reassign Lead' : 'Assign Lead'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Archive Dialog (T-LEAD-07, SUB-LEAD.10) */}
      <Dialog open={archiveOpen} onClose={() => setArchiveOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Archive Lead</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The lead leaves the working lists and its retention timer starts. It can be restored later.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setArchiveOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            disabled={transitionMutation.isPending}
            onClick={() => transitionMutation.mutate({ transitionCode: 'T-LEAD-07', reasonCode: 'INACTIVE' })}
            data-testid="archive.submit"
          >
            Archive
          </Button>
        </DialogActions>
      </Dialog>

      {/* Restore Dialog (API-LEAD-014) */}
      <Dialog open={restoreOpen} onClose={() => setRestoreOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Restore Lead</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            The lead returns to the state it was archived from.
          </DialogContentText>
          <TextField
            fullWidth
            required
            label="Reason"
            value={restoreReason}
            onChange={(e) => setRestoreReason(e.target.value)}
            helperText="3 to 200 characters. No identity or account numbers."
            inputProps={{ maxLength: 200, 'data-testid': 'restore.reason' }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRestoreOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={restoreMutation.isPending || restoreReason.trim().length < 3}
            onClick={() => restoreMutation.mutate()}
            data-testid="restore.submit"
          >
            Restore
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
