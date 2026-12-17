import { statusTag } from '../../ui/status-words';
import React, { useId, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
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
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputLabel,
  Menu,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { DataTable } from '../../ui';
import { Can, useCan } from '../../shell/Can';
import { MoreVertIcon } from '../../shell/icons';
import { ApplicationSelect } from '../../shell/selectors';
import { LenderName } from '../../shell/display';
import {
  ApiError,
  buildPackage,
  createLenderCase,
  fetchLenderCases,
  fetchApplicationDocuments,
  fetchLenderCaseQueries,
  recordLenderQuery,
  recordQueryResponse,
  submitLenderCase,
  updateLenderCaseStatus,
} from './api';
import type { DeclineReasonCode, LenderCaseResource, LenderCaseStatus, SubmissionChannel } from './types';
import { LenderAttemptFields, type LenderAttemptValue } from './LenderAttemptFields';
import { oldestOpenLenderQuery } from './lender-query';
import { packageErrorText } from './package-error';
import { NotSet } from '../../ui/NotSet';
import { RowAction } from '../../shell/RowAction';
import { errorText } from '../../api/client';
import { downloadFullPackage, needsPackageFile, PACKAGE_NEXT_STEP } from './full-package';
import { DEFAULT_IDENTITY_REASON, identityMessage, identityReasonProblem } from './form-identity';
import { applicationNumber } from '../applications/loan-file';

/**
 * What the panel says when the lender attempts cannot be listed. A user without lender_case.read (for example a relationship
 * manager) gets 403: that is a role boundary, not a failure, so it is said plainly and without the red error styling.
 */
export function lenderCasesLoadError(err: unknown): { severity: 'info' | 'error'; text: string } {
  if (err instanceof ApiError && (err.httpStatus === 403 || err.code === 'FORBIDDEN')) {
    return {
      severity: 'info',
      text: 'Your role cannot view banking partner attempts. Loan Operations sends this application to banking partners and tracks the attempts here.',
    };
  }
  return {
    severity: 'error',
    text: 'Banking partner attempts could not be loaded. Refresh the page to try again.',
  };
}

interface LenderCasePanelProps {
  applicationId?: string;
  productCategory?: string;
}

export type CaseActionId =
  | 'submit'
  | 'build_package'
  | 'download_package'
  | 'update_status'
  | 'query'
  | 'respond_query'
  | 'payout'
  | 'approval'
  | 'withdraw'
  | 'view_details';

export interface CaseActionItem {
  id: CaseActionId;
  label: string;
  permission?: string;
  variant?: 'contained' | 'outlined';
  color?: 'primary' | 'warning' | 'success' | 'error';
  testId?: string;
}

export interface CaseActionPlan {
  primary: CaseActionItem;
  secondary: CaseActionItem[];
}

export interface CaseActionPermissions {
  canSubmit: boolean;
  canUpdateStatus: boolean;
  canSanction: boolean;
  canDisburse: boolean;
}

/**
 * Picks the single next-step primary button for a banking partner attempt row and tucks secondary actions into the
 * overflow menu so rows stay uncluttered and never overflow horizontally.
 */
export function buildCaseActionPlan(status: LenderCaseStatus, perms: CaseActionPermissions): CaseActionPlan {
  const withdrawItem: CaseActionItem | null = perms.canUpdateStatus
    ? {
        id: 'withdraw',
        label: 'Withdraw',
        permission: 'lender_case.update_status',
        color: 'error',
        testId: 'lender-case.withdraw',
      }
    : null;
  const viewDetailsItem: CaseActionItem = { id: 'view_details', label: 'View Details' };
  // The application and its locked documents as one file, for a portal upload, an email or the branch docket.
  const downloadItems: CaseActionItem[] = perms.canSubmit
    ? [
        {
          id: 'download_package',
          label: 'Download package',
          permission: 'lender_case.submit',
          testId: 'lender-case.download-package',
        },
      ]
    : [];

  switch (status) {
    case 'DRAFT':
      return {
        primary: {
          id: 'submit',
          label: 'Submit',
          permission: 'lender_case.submit',
          variant: 'contained',
          color: 'primary',
        },
        secondary: [
          ...(perms.canSubmit
            ? [{ id: 'build_package' as const, label: 'Build Package', permission: 'lender_case.submit' }]
            : []),
          viewDetailsItem,
          ...(withdrawItem ? [withdrawItem] : []),
        ],
      };

    case 'PACKAGE_READY':
      return {
        primary: {
          id: 'submit',
          label: 'Submit',
          permission: 'lender_case.submit',
          variant: 'contained',
          color: 'primary',
        },
        secondary: [...downloadItems, viewDetailsItem, ...(withdrawItem ? [withdrawItem] : [])],
      };

    case 'QUERY_RAISED':
      return {
        primary: {
          id: 'respond_query',
          label: 'Respond to Query',
          permission: 'lender_case.update_status',
          variant: 'contained',
          color: 'warning',
        },
        secondary: [...downloadItems, viewDetailsItem, ...(withdrawItem ? [withdrawItem] : [])],
      };

    case 'SUBMITTED':
    case 'UNDER_PROCESSING':
    case 'QUERY_RESPONDED':
      return {
        primary: {
          id: 'update_status',
          label: 'Update Status',
          permission: 'lender_case.update_status',
          variant: 'outlined',
          color: 'primary',
          testId: 'lender-case.update-status',
        },
        secondary: [
          ...(perms.canUpdateStatus
            ? [{ id: 'query' as const, label: 'Raise Query', permission: 'lender_case.update_status' }]
            : []),
          ...(perms.canSanction
            ? [
                {
                  id: 'approval' as const,
                  label: 'Approval',
                  permission: 'sanction.record',
                  testId: 'lender-case.open-sanction',
                },
              ]
            : []),
          ...downloadItems,
          viewDetailsItem,
          ...(withdrawItem ? [withdrawItem] : []),
        ],
      };

    case 'SANCTIONED':
      if (perms.canDisburse || !perms.canSanction) {
        return {
          primary: {
            id: 'payout',
            label: 'Loan payout',
            permission: 'disbursement.record',
            variant: 'contained',
            color: 'success',
          },
          secondary: [
            ...(perms.canSanction
              ? [
                  {
                    id: 'approval' as const,
                    label: 'Approval',
                    permission: 'sanction.record',
                    testId: 'lender-case.open-sanction',
                  },
                ]
              : []),
            viewDetailsItem,
            ...(withdrawItem ? [withdrawItem] : []),
          ],
        };
      }
      return {
        primary: {
          id: 'approval',
          label: 'Approval',
          permission: 'sanction.record',
          variant: 'outlined',
          color: 'primary',
          testId: 'lender-case.open-sanction',
        },
        secondary: [viewDetailsItem, ...(withdrawItem ? [withdrawItem] : [])],
      };

    case 'PARTIALLY_DISBURSED':
    case 'DISBURSED':
      if (perms.canSanction) {
        return {
          primary: {
            id: 'approval',
            label: 'Approval',
            permission: 'sanction.record',
            variant: 'outlined',
            color: 'primary',
            testId: 'lender-case.open-sanction',
          },
          secondary: [viewDetailsItem],
        };
      }
      return {
        primary: { id: 'view_details', label: 'View Details', variant: 'outlined' },
        secondary: [],
      };

    default:
      return {
        primary: { id: 'view_details', label: 'View Details', variant: 'outlined' },
        secondary: [],
      };
  }
}

const statusColors: Record<
  LenderCaseStatus,
  'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning'
> = {
  DRAFT: 'default',
  PACKAGE_READY: 'info',
  SUBMITTED: 'primary',
  UNDER_PROCESSING: 'info',
  QUERY_RAISED: 'warning',
  QUERY_RESPONDED: 'secondary',
  SANCTIONED: 'success',
  REJECTED: 'error',
  WITHDRAWN: 'default',
  SANCTION_EXPIRED: 'error',
  SANCTION_CANCELLED: 'error',
  PARTIALLY_DISBURSED: 'success',
  DISBURSED: 'success',
  CLOSED: 'default',
};

export function LenderCasePanel({
  applicationId: propAppId,
  productCategory,
}: LenderCasePanelProps = {}): React.ReactElement {
  const { applicationId: paramAppId } = useParams<{ applicationId?: string }>();
  const [searchParams] = useSearchParams();
  const queryAppId = searchParams.get('applicationId');
  const [inputAppId, setInputAppId] = useState('');

  const applicationId = propAppId || paramAppId || queryAppId || inputAppId;

  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const menuId = useId();
  const canSubmit = useCan('lender_case.submit');
  const canUpdateStatus = useCan('lender_case.update_status');
  // The clear PAN, date of birth, mobile and email on the bank form need this permission (and, at the API, a reason and a step-up).
  const canRevealIdentity = useCan('customer.reveal_sensitive');
  const canSanction = useCan('sanction.record');
  const canDisburse = useCan('disbursement.record');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [rowMenuAnchor, setRowMenuAnchor] = useState<HTMLElement | null>(null);
  const [rowMenuCase, setRowMenuCase] = useState<LenderCaseResource | null>(null);

  // Dialog states
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [attempt, setAttempt] = useState<LenderAttemptValue>({
    lenderId: '',
    empanelmentId: '',
    productVersionId: '',
  });

  const [submitDialogOpen, setSubmitDialogOpen] = useState(false);
  const [activeCase, setActiveCase] = useState<LenderCaseResource | null>(null);
  const [submitChannel, setSubmitChannel] = useState<SubmissionChannel>('PORTAL');
  const [submitReference, setSubmitReference] = useState('');
  const [includeIdentity, setIncludeIdentity] = useState(true);
  const [identityReason, setIdentityReason] = useState(DEFAULT_IDENTITY_REASON);

  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [newStatus, setNewStatus] = useState<LenderCaseStatus>('UNDER_PROCESSING');
  const [declineReason, setDeclineReason] = useState<DeclineReasonCode>('POLICY');
  const [reasonText, setReasonText] = useState('');
  const [statusReference, setStatusReference] = useState('');

  const [queryDialogOpen, setQueryDialogOpen] = useState(false);
  const [queryText, setQueryText] = useState('');

  const [responseDialogOpen, setResponseDialogOpen] = useState(false);
  const [responseText, setResponseText] = useState('');

  const {
    data: cases = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['lender-cases', applicationId],
    queryFn: () => fetchLenderCases(applicationId),
    enabled: !!applicationId,
  });

  /** Refreshes the attempt list, the parent loan file, and every case screen that shows a case's queries, history or package. */
  const refreshCaseViews = () => {
    queryClient.invalidateQueries({ queryKey: ['lender-cases', applicationId] });
    queryClient.invalidateQueries({ queryKey: ['lender-case'] });
    queryClient.invalidateQueries({ queryKey: ['lender-case-queries'] });
    queryClient.invalidateQueries({ queryKey: ['lender-case-history'] });
    queryClient.invalidateQueries({ queryKey: ['lender-case-package'] });
    if (applicationId) {
      queryClient.invalidateQueries({
        predicate: (q) =>
          q.queryKey.some(
            (part) => typeof part === 'string' && part.startsWith(`/v1/applications/${applicationId}`),
          ),
      });
      queryClient.invalidateQueries({ queryKey: ['/v1/applications'] });
    }
  };

  /** Opens the status dialog with the target status already chosen (used by the row actions). */
  const openStatusDialog = (caseItem: LenderCaseResource, status: LenderCaseStatus) => {
    setErrorMessage(null);
    setActiveCase(caseItem);
    setNewStatus(status);
    setReasonText('');
    setStatusReference(caseItem.lenderReference ?? '');
    setStatusDialogOpen(true);
  };

  const closeRowMenu = () => {
    setRowMenuAnchor(null);
    setRowMenuCase(null);
  };

  const runCaseAction = (caseItem: LenderCaseResource, actionId: CaseActionId) => {
    closeRowMenu();
    switch (actionId) {
      case 'submit':
        setErrorMessage(null);
        setActiveCase(caseItem);
        setSubmitChannel('PORTAL');
        // Starts as the application number, so the package and the case carry one number the branch can quote. It stays
        // editable for the banking partner's own number.
        setSubmitReference(caseItem.lenderReference || applicationNumber(caseItem.applicationId));
        setSubmitDialogOpen(true);
        return;
      case 'build_package':
        setErrorMessage(null);
        packageMutation.mutate(caseItem);
        return;
      case 'download_package':
        setErrorMessage(null);
        setSuccessMessage(null);
        downloadMutation.mutate(caseItem);
        return;
      case 'update_status':
        openStatusDialog(caseItem, 'UNDER_PROCESSING');
        return;
      case 'query':
        setErrorMessage(null);
        setActiveCase(caseItem);
        setQueryText('');
        setQueryDialogOpen(true);
        return;
      case 'respond_query':
        setErrorMessage(null);
        setActiveCase(caseItem);
        setResponseText('');
        setResponseDocumentIds([]);
        setResponseDialogOpen(true);
        return;
      case 'payout':
        openStatusDialog(caseItem, 'DISBURSED');
        return;
      case 'withdraw':
        openStatusDialog(caseItem, 'WITHDRAWN');
        return;
      case 'approval':
        navigate(`/sanctions/${caseItem.id}`);
        return;
      case 'view_details':
        navigate(`/lender-cases/${caseItem.id}`);
        return;
    }
  };

  // The lender's queries on the case being answered. The response goes to the oldest unanswered one.
  const openQueriesQuery = useQuery({
    queryKey: ['lender-case-queries', activeCase?.id],
    queryFn: () => fetchLenderCaseQueries(activeCase!.id),
    enabled: responseDialogOpen && !!activeCase,
  });
  const openQuery = openQueriesQuery.data ? oldestOpenLenderQuery(openQueriesQuery.data) : null;

  // The documents of this application a response may attach. The dialog shows their types, never their ids.
  const [responseDocumentIds, setResponseDocumentIds] = useState<string[]>([]);
  const applicationDocumentsQuery = useQuery({
    queryKey: ['lender-case-documents', applicationId],
    queryFn: () => fetchApplicationDocuments(applicationId!),
    enabled: responseDialogOpen && !!applicationId,
  });

  const createMutation = useMutation({
    meta: { successMessage: 'Banking partner case created.' },
    mutationFn: () => {
      if (!applicationId) throw new Error('Application ID is required to create a banking partner attempt.');
      return createLenderCase(applicationId, attempt);
    },
    onSuccess: () => {
      refreshCaseViews();
      setCreateDialogOpen(false);
      setAttempt({ lenderId: '', empanelmentId: '', productVersionId: '' });
      setSuccessMessage('New banking partner attempt created successfully.');
      setErrorMessage(null);
    },
    onError: (err: any) => {
      setErrorMessage(err.message || 'Failed to create banking partner attempt.');
    },
  });

  const packageMutation = useMutation({
    meta: { successMessage: 'Submission package built.' },
    mutationFn: (caseItem: LenderCaseResource) => buildPackage(caseItem.id, {}, `"${caseItem.lockVersion}"`),
    onSuccess: () => {
      refreshCaseViews();
      setSuccessMessage('Documents bundled and locked.');
      setErrorMessage(null);
    },
    onError: (err: any) => {
      // 422 here is a business rule (no lender-sharing consent, or documents still open): say which, and what to do.
      setErrorMessage(packageErrorText(err));
    },
  });

  // The application and the case's locked documents, saved as one file. The API refuses a case with no locked package.
  const downloadMutation = useMutation({
    mutationFn: (caseItem: LenderCaseResource) =>
      downloadFullPackage(caseItem.applicationId, caseItem, {
        identityReason: canRevealIdentity ? DEFAULT_IDENTITY_REASON : null,
      }),
    onSuccess: ({ fileName, identity }) => {
      setSuccessMessage(`The full package (${fileName}) was downloaded.${identityMessage(identity)}`);
      setErrorMessage(null);
    },
    onError: (err: unknown) => {
      setErrorMessage(`The package could not be downloaded. ${errorText(err)}`);
    },
  });

  // What is sent as the reason for reading the identity details; null leaves the form masked and the API is not asked.
  const identityReasonToSend =
    canRevealIdentity && includeIdentity && needsPackageFile(submitChannel) ? identityReason.trim() : null;
  const identityReasonBlocksSubmit =
    identityReasonToSend !== null && identityReasonProblem(identityReasonToSend) !== null;

  const submitMutation = useMutation({
    meta: { successMessage: 'Case submitted to the banking partner.' },
    mutationFn: async () => {
      if (!activeCase) throw new Error('No active case');
      let targetCase = activeCase;
      if (targetCase.status === 'DRAFT') {
        let pkgRes: Awaited<ReturnType<typeof buildPackage>>;
        try {
          pkgRes = await buildPackage(targetCase.id, {}, `"${targetCase.lockVersion}"`);
        } catch (err: unknown) {
          throw new Error(packageErrorText((err ?? {}) as Parameters<typeof packageErrorText>[0]));
        }
        targetCase = pkgRes.case;
        setActiveCase(targetCase);
        refreshCaseViews();
      }
      await submitLenderCase(
        targetCase.id,
        { channel: submitChannel, lenderReference: submitReference || undefined },
        `"${targetCase.lockVersion}"`,
      );
      // Submitted. A portal, an email or a branch docket needs the full package as a file, so it is saved now. If that fails the
      // submission still stands; the row menu's Download package gets it again.
      if (!needsPackageFile(submitChannel))
        return { channel: submitChannel, fileName: null, identity: '', downloadError: null };
      try {
        const { fileName, identity } = await downloadFullPackage(targetCase.applicationId, targetCase, {
          identityReason: identityReasonToSend,
        });
        return { channel: submitChannel, fileName, identity: identityMessage(identity), downloadError: null };
      } catch (err: unknown) {
        return { channel: submitChannel, fileName: null, identity: '', downloadError: errorText(err) };
      }
    },
    onSuccess: (result) => {
      refreshCaseViews();
      setSubmitDialogOpen(false);
      setActiveCase(null);
      setSubmitReference('');
      setIdentityReason(DEFAULT_IDENTITY_REASON);
      setErrorMessage(null);
      if (result.fileName) {
        setSuccessMessage(
          `Banking partner case successfully submitted. The full package (${result.fileName}) was downloaded: ${PACKAGE_NEXT_STEP[result.channel] ?? ''}${result.identity}`.trim(),
        );
      } else {
        setSuccessMessage('Banking partner case successfully submitted.');
        if (result.downloadError) {
          setErrorMessage(
            `The package could not be downloaded. ${result.downloadError} Use Download package in the row menu to try again.`,
          );
        }
      }
    },
    onError: (err: any) => {
      setErrorMessage(err.message || 'Failed to submit banking partner case.');
    },
  });

  const statusMutation = useMutation({
    meta: { successMessage: 'Case status updated.' },
    mutationFn: () => {
      if (!activeCase) throw new Error('No active case');
      return updateLenderCaseStatus(
        activeCase.id,
        {
          toStatus: newStatus,
          declineReasonCode: newStatus === 'REJECTED' ? declineReason : undefined,
          reasonText: reasonText || undefined,
          lenderReference: statusReference.trim() || undefined,
        },
        `"${activeCase.lockVersion}"`,
      );
    },
    onSuccess: () => {
      refreshCaseViews();
      setStatusDialogOpen(false);
      setActiveCase(null);
      setSuccessMessage('Status updated successfully.');
      setErrorMessage(null);
    },
    onError: (err: any) => {
      setErrorMessage(err.message || 'Failed to update status.');
    },
  });

  const queryMutation = useMutation({
    meta: { successMessage: 'Banking partner query recorded.' },
    mutationFn: () => {
      if (!activeCase) throw new Error('No active case');
      return recordLenderQuery(activeCase.id, { text: queryText }, `"${activeCase.lockVersion}"`);
    },
    onSuccess: () => {
      refreshCaseViews();
      setQueryDialogOpen(false);
      setActiveCase(null);
      setQueryText('');
      setSuccessMessage('Query recorded successfully.');
      setErrorMessage(null);
    },
    onError: (err: any) => {
      setErrorMessage(err.message || 'Failed to record query.');
    },
  });

  const responseMutation = useMutation({
    meta: { successMessage: 'Response recorded.' },
    mutationFn: () => {
      if (!activeCase) throw new Error('No active case');
      if (!openQuery) throw new Error('There is no open banking partner query to answer.');
      return recordQueryResponse(openQuery.id, {
        text: responseText,
        documentReferences: responseDocumentIds,
      });
    },
    onSuccess: () => {
      refreshCaseViews();
      setResponseDialogOpen(false);
      setActiveCase(null);
      setResponseText('');
      setResponseDocumentIds([]);
      setSuccessMessage('Query response recorded.');
      setErrorMessage(null);
    },
    onError: (err: any) => {
      setErrorMessage(err.message || 'Failed to record query response.');
    },
  });

  return (
    <Card variant="outlined" sx={{ my: 2 }}>
      <CardContent>
        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="center"
          flexWrap="wrap"
          useFlexGap
          spacing={2}
          mb={2}
        >
          <Box>
            <Typography variant="h6" component="h2" fontWeight="bold">
              Banking Partner Attempts
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Send to one or several banking partners, with locked document sets and overall status.
            </Typography>
          </Box>
          <Can action="lender_case.submit">
            <Button
              variant="contained"
              color="primary"
              disabled={!applicationId}
              onClick={() => {
                setErrorMessage(null);
                setCreateDialogOpen(true);
              }}
            >
              + New Banking Partner Attempt
            </Button>
          </Can>
        </Stack>

        {errorMessage && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErrorMessage(null)}>
            {errorMessage}
          </Alert>
        )}

        {successMessage && (
          <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccessMessage(null)}>
            {successMessage}
          </Alert>
        )}

        {!applicationId ? (
          <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', bgcolor: 'grey.50' }}>
            <Typography variant="subtitle1" fontWeight={600} mb={1}>
              No Application Selected
            </Typography>
            <Typography color="text.secondary" mb={2}>
              Choose the application whose banking partner attempts you want to see:
            </Typography>
            <Stack direction="row" spacing={2} justifyContent="center" maxWidth={400} mx="auto">
              <ApplicationSelect
                size="small"
                fullWidth
                label="Application"
                placeholder="Select Application..."
                value={inputAppId || null}
                onChange={(id) => setInputAppId(id ?? '')}
              />
            </Stack>
          </Paper>
        ) : isLoading ? (
          <Box display="flex" justifyContent="center" p={4}>
            <CircularProgress />
          </Box>
        ) : error ? (
          (() => {
            const loadError = lenderCasesLoadError(error);
            return (
              <Alert severity={loadError.severity} data-testid="lender-case.list.loadError">
                {loadError.text}
              </Alert>
            );
          })()
        ) : cases.length === 0 ? (
          <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', bgcolor: 'grey.50' }}>
            <Typography color="text.secondary">
              No banking partner attempts recorded yet for this application. Click "+ New Banking Partner
              Attempt" to start.
            </Typography>
          </Paper>
        ) : (
          <DataTable<(typeof cases)[number]>
            dataTestId="lc.table.cases"
            data={cases}
            keyExtractor={(c) => c.id}
            columns={[
              {
                id: 'attempt',
                header: 'Attempt',
                render: (c) => <Chip label={`#${c.attemptNo}`} size="small" variant="outlined" />,
              },
              {
                id: 'lender',
                header: 'Banking partner',
                render: (c) => <LenderName id={c.lenderId} typographyProps={{ fontWeight: 500 }} />,
              },
              {
                id: 'status',
                header: 'Status',
                render: (c) => (
                  <>
                    <Chip
                      label={statusTag(c.status)}
                      size="small"
                      color={statusColors[c.status] || 'default'}
                    />
                    {c.declineReasonCode && (
                      <Typography variant="caption" display="block" color="error">
                        {c.declineReasonCode}
                      </Typography>
                    )}
                  </>
                ),
              },
              { id: 'channel', header: 'Channel', render: (c) => c.submissionChannel || <NotSet /> },
              { id: 'reference', header: 'Reference', render: (c) => c.lenderReference || <NotSet /> },
              {
                id: 'submitted',
                header: 'Submitted At',
                render: (c) => (c.submittedAt ? new Date(c.submittedAt).toLocaleDateString() : <NotSet />),
              },
              {
                id: 'actions',
                header: 'Actions',
                align: 'right',
                render: (c) => {
                  const plan = buildCaseActionPlan(c.status, {
                    canSubmit,
                    canUpdateStatus,
                    canSanction,
                    canDisburse,
                  });
                  const primaryButton = (
                    <Button
                      size="small"
                      variant={plan.primary.variant ?? 'outlined'}
                      color={plan.primary.color ?? 'primary'}
                      onClick={() => runCaseAction(c, plan.primary.id)}
                      disabled={
                        (plan.primary.id === 'submit' || plan.primary.id === 'build_package') &&
                        packageMutation.isPending
                      }
                      data-testid={plan.primary.testId}
                      sx={{ whiteSpace: 'nowrap' }}
                    >
                      {plan.primary.label}
                    </Button>
                  );
                  const menuOpen = Boolean(rowMenuAnchor) && rowMenuCase?.id === c.id;

                  return (
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
                      {plan.primary.permission ? (
                        <RowAction allowed action={plan.primary.permission}>
                          {primaryButton}
                        </RowAction>
                      ) : (
                        primaryButton
                      )}
                      {plan.secondary.length > 0 && (
                        <Tooltip title="More actions" arrow>
                          <IconButton
                            size="small"
                            aria-label="More actions"
                            aria-haspopup="menu"
                            aria-expanded={menuOpen ? 'true' : 'false'}
                            aria-controls={menuOpen ? menuId : undefined}
                            data-testid="lender-case.more-actions"
                            onClick={(e) => {
                              setRowMenuAnchor(e.currentTarget);
                              setRowMenuCase(c);
                            }}
                          >
                            <MoreVertIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </Stack>
                  );
                },
              },
            ]}
          />
        )}

        {/* Row Overflow Actions Menu */}
        <Menu
          id={menuId}
          anchorEl={rowMenuAnchor}
          open={Boolean(rowMenuAnchor && rowMenuCase)}
          onClose={closeRowMenu}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          {rowMenuCase &&
            buildCaseActionPlan(rowMenuCase.status, {
              canSubmit,
              canUpdateStatus,
              canSanction,
              canDisburse,
            }).secondary.map((item) => [
              item.id === 'withdraw' ? <Divider key={`${item.id}-div`} /> : null,
              <MenuItem
                key={item.id}
                onClick={() => runCaseAction(rowMenuCase, item.id)}
                data-testid={item.testId}
                sx={item.color === 'error' ? { color: 'error.main' } : undefined}
              >
                {item.label}
              </MenuItem>,
            ])}
        </Menu>

        {/* Create Lender Attempt Dialog */}
        <Dialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>New Banking Partner Attempt</DialogTitle>
          <DialogContent dividers>
            {errorMessage && (
              <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErrorMessage(null)}>
                {errorMessage}
              </Alert>
            )}
            <Box sx={{ mt: 1 }}>
              <LenderAttemptFields value={attempt} onChange={setAttempt} productCategory={productCategory} />
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateDialogOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              onClick={() => createMutation.mutate()}
              disabled={
                createMutation.isPending ||
                !attempt.lenderId ||
                !attempt.productVersionId ||
                !attempt.empanelmentId
              }
              data-testid="lender-case.create.submit"
            >
              Create Attempt
            </Button>
          </DialogActions>
        </Dialog>

        {/* Submit to Lender Dialog */}
        <Dialog open={submitDialogOpen} onClose={() => setSubmitDialogOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Submit Package to Banking partner</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {errorMessage && (
                <Alert severity="error" onClose={() => setErrorMessage(null)}>
                  {errorMessage}
                </Alert>
              )}
              {activeCase?.status === 'DRAFT' && (
                <Alert severity="info">
                  Verified documents will be bundled and locked automatically before submitting.
                </Alert>
              )}
              <FormControl fullWidth>
                <InputLabel id="lc-submit-channel">Submission Channel</InputLabel>
                <Select
                  labelId="lc-submit-channel"
                  value={submitChannel}
                  label="Submission Channel"
                  onChange={(e) => setSubmitChannel(e.target.value as SubmissionChannel)}
                >
                  <MenuItem value="PORTAL">Banking partner's portal</MenuItem>
                  <MenuItem value="EMAIL">Encrypted Email Delivery</MenuItem>
                  <MenuItem value="API">Direct Banking partner API</MenuItem>
                  <MenuItem value="PHYSICAL">Physical Branch Docket</MenuItem>
                </Select>
              </FormControl>
              {needsPackageFile(submitChannel) && (
                <Alert severity="info" data-testid="lender-case.submit.package-note">
                  The full package downloads when you confirm: the application and its documents in one file.
                  Then {PACKAGE_NEXT_STEP[submitChannel]}
                </Alert>
              )}
              {needsPackageFile(submitChannel) && canRevealIdentity && (
                <Box>
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={includeIdentity}
                        onChange={(e) => setIncludeIdentity(e.target.checked)}
                        inputProps={{ 'data-testid': 'lender-case.submit.identity' } as object}
                      />
                    }
                    label="Fill in PAN, date of birth, mobile and email on the form"
                  />
                  {includeIdentity && (
                    <TextField
                      label="Reason for showing them"
                      value={identityReason}
                      onChange={(e) => setIdentityReason(e.target.value)}
                      error={identityReasonProblem(identityReason) !== null}
                      helperText={
                        identityReasonProblem(identityReason) ??
                        'Kept in the audit log with who asked. Only people who agreed to share their details with this banking partner are filled in. You may be asked for your authenticator code.'
                      }
                      fullWidth
                      sx={{ mt: 1 }}
                      inputProps={{ 'data-testid': 'lender-case.submit.identity-reason' }}
                    />
                  )}
                </Box>
              )}
              <TextField
                label="Banking Partner Reference / Application Number"
                value={submitReference}
                onChange={(e) => setSubmitReference(e.target.value)}
                placeholder="e.g. HDFC-APP-2026-9901"
                helperText="Filled with our application number. Replace it with the banking partner's own number when they give you one, here or later in Update Status."
                fullWidth
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setSubmitDialogOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              color="primary"
              onClick={() => submitMutation.mutate()}
              disabled={submitMutation.isPending || identityReasonBlocksSubmit}
            >
              {submitMutation.isPending
                ? needsPackageFile(submitChannel)
                  ? 'Submitting and preparing the package…'
                  : 'Submitting…'
                : 'Confirm Submission'}
            </Button>
          </DialogActions>
        </Dialog>

        {/* Update Status Dialog */}
        <Dialog open={statusDialogOpen} onClose={() => setStatusDialogOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Update Case Status</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {errorMessage && (
                <Alert severity="error" onClose={() => setErrorMessage(null)}>
                  {errorMessage}
                </Alert>
              )}
              <FormControl fullWidth>
                <InputLabel id="lc-target-status">Target Status</InputLabel>
                <Select
                  labelId="lc-target-status"
                  value={newStatus}
                  label="Target Status"
                  onChange={(e) => setNewStatus(e.target.value as LenderCaseStatus)}
                >
                  <MenuItem value="UNDER_PROCESSING">Under processing</MenuItem>
                  <MenuItem value="SANCTIONED">Approved (Sanctioned)</MenuItem>
                  <MenuItem value="REJECTED">Rejected</MenuItem>
                  <MenuItem value="PARTIALLY_DISBURSED">Partly paid out</MenuItem>
                  <MenuItem value="DISBURSED">Paid out</MenuItem>
                  <MenuItem value="WITHDRAWN">Withdrawn</MenuItem>
                </Select>
              </FormControl>

              {newStatus === 'REJECTED' && (
                <FormControl fullWidth required>
                  <InputLabel id="lc-decline-reason">Decline Reason Code</InputLabel>
                  <Select
                    labelId="lc-decline-reason"
                    value={declineReason}
                    label="Decline Reason Code"
                    onChange={(e) => setDeclineReason(e.target.value as DeclineReasonCode)}
                  >
                    <MenuItem value="POLICY">Policy Out of Bounds</MenuItem>
                    <MenuItem value="INCOME">Income too low for the EMI</MenuItem>
                    <MenuItem value="CREDIT_HISTORY">Credit Score / Bureau Derogatory</MenuItem>
                    <MenuItem value="DOCUMENTATION">Documentation Incomplete</MenuItem>
                    <MenuItem value="LOCATION">Geo-Location Unserviceable</MenuItem>
                    <MenuItem value="CUSTOMER_DECLINED">Customer Declined Offer</MenuItem>
                    <MenuItem value="OTHER">Other Reason</MenuItem>
                  </Select>
                </FormControl>
              )}

              <TextField
                label="Banking Partner Reference / Application Number"
                value={statusReference}
                onChange={(e) => setStatusReference(e.target.value)}
                helperText="Their number for this file. Their status emails find the case by it."
                inputProps={{ maxLength: 100, 'data-testid': 'lender-case.status.reference' }}
                fullWidth
              />

              <TextField
                label="Reason / Remarks Note"
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                multiline
                rows={3}
                fullWidth
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setStatusDialogOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              onClick={() => statusMutation.mutate()}
              disabled={statusMutation.isPending}
            >
              Update Status
            </Button>
          </DialogActions>
        </Dialog>

        {/* Record Query Dialog */}
        <Dialog open={queryDialogOpen} onClose={() => setQueryDialogOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Raise Banking Partner Query</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {errorMessage && (
                <Alert severity="error" onClose={() => setErrorMessage(null)}>
                  {errorMessage}
                </Alert>
              )}
              <TextField
                label="Query Description"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                multiline
                rows={3}
                fullWidth
                required
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setQueryDialogOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              color="warning"
              onClick={() => queryMutation.mutate()}
              disabled={queryMutation.isPending || !queryText.trim()}
            >
              Raise Query
            </Button>
          </DialogActions>
        </Dialog>

        {/* Respond to Query Dialog */}
        <Dialog
          open={responseDialogOpen}
          onClose={() => setResponseDialogOpen(false)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>Respond to Banking Partner Query</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {errorMessage && (
                <Alert severity="error" onClose={() => setErrorMessage(null)}>
                  {errorMessage}
                </Alert>
              )}
              {openQueriesQuery.isLoading ? (
                <CircularProgress size={24} />
              ) : openQuery ? (
                <Paper variant="outlined" sx={{ p: 2, bgcolor: 'grey.50' }}>
                  <Typography variant="caption" color="text.secondary">
                    The banking partner asks (
                    {openQueriesQuery.data?.filter((q) => !q.respondedAt).length ?? 0} open)
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>
                    {openQuery.text}
                  </Typography>
                  {openQuery.requestedItems.length > 0 && (
                    <Stack direction="row" spacing={0.5} sx={{ mt: 1, flexWrap: 'wrap' }}>
                      {openQuery.requestedItems.map((item) => (
                        <Chip
                          key={item}
                          label={item.replace(/_/g, ' ').toLowerCase()}
                          size="small"
                          variant="outlined"
                        />
                      ))}
                    </Stack>
                  )}
                </Paper>
              ) : (
                <Alert severity="info">There is no open banking partner query on this case.</Alert>
              )}
              <TextField
                label="Response Details"
                value={responseText}
                onChange={(e) => setResponseText(e.target.value)}
                multiline
                rows={3}
                fullWidth
                required
              />
              <FormControl fullWidth>
                <InputLabel id="lc-response-documents">Attach documents</InputLabel>
                <Select
                  labelId="lc-response-documents"
                  multiple
                  label="Attach documents"
                  value={responseDocumentIds}
                  onChange={(e) => setResponseDocumentIds(e.target.value as string[])}
                  renderValue={(ids) => `${ids.length} selected`}
                  data-testid="lender-case.response.documents"
                >
                  {(applicationDocumentsQuery.data ?? []).map((d) => (
                    <MenuItem key={d.documentId} value={d.documentId}>
                      <Checkbox checked={responseDocumentIds.includes(d.documentId)} />
                      {d.documentTypeCode.replace(/_/g, ' ').toLowerCase()} ·{' '}
                      {d.status.replace(/_/g, ' ').toLowerCase()}
                    </MenuItem>
                  ))}
                </Select>
                <FormHelperText>
                  {applicationDocumentsQuery.data?.length
                    ? 'Only documents uploaded for this application are offered.'
                    : 'No documents are uploaded for this application yet.'}
                </FormHelperText>
              </FormControl>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setResponseDialogOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              color="primary"
              onClick={() => responseMutation.mutate()}
              disabled={responseMutation.isPending || !openQuery || !responseText.trim()}
              data-testid="lender-case.response.submit"
            >
              Submit Response
            </Button>
          </DialogActions>
        </Dialog>
      </CardContent>
    </Card>
  );
}
