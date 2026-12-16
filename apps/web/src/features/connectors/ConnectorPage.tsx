// apps/web/src/features/connectors/ConnectorPage.tsx
// Module 27: Connector Management — Interactive Connector Workbench
import React, { useState } from 'react';
import {
  Alert,
  Box,
  Breadcrumbs,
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
  FormControl,
  FormControlLabel,
  Grid,
  InputLabel,
  Link,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, errorText } from '../../api/client';
import {
  ConnectorPortalUsers,
  invitationErrors,
  invitePortalUser,
  newIdempotencyKey,
  PortalPasswordDialog,
  type PortalInviteInput,
} from './ConnectorPortalUsers';
import { hasPermission, useMe } from '../../api/useMe';
import { useList } from '../admin/api';
import { passedVerificationsFor, type VerificationRow } from './activation-verification';
import { ConnectorActivityTab } from './ConnectorActivityTab';
import { ConnectorComplianceTab } from './ConnectorComplianceTab';
import { ConnectorDashboard } from './ConnectorDashboard';
import { ConnectorEarningsTab } from './ConnectorEarningsTab';
import { ConnectorOverviewTab } from './ConnectorOverviewTab';
import { ConnectorShareField } from './ConnectorShareField';
import { shareError, sharePayload } from './connector-share-model';
import { ConnectorReferralsTab } from './ConnectorReferralsTab';
import { ConnectorVerificationTab } from './ConnectorVerificationTab';
import {
  connectorTabLabel,
  DIRECTORY_STATUS_OPTIONS,
  visibleConnectorTabs,
  type ConnectorTabKey,
} from './connector-workspace-model';
import { Can } from '../../shell/Can';
import { InvitePartnerDialog } from '../partner-portal/InvitePartnerDialog'; // F-09
import { PartnerSignupQueue, usePendingSignups } from '../partner-portal/PartnerSignupQueue'; // F-09
import { ConnectorSelect, LeadSelect, UserSelect } from '../../shell/selectors';
import {
  BranchName,
  ConnectorName,
  LeadName,
  UserName,
  displayEmail,
  displayMobile,
  displayPan,
} from '../../shell/display';
import { DataTable, PageHeader } from '../../ui';
import type {
  AttributionChangeRequestResource,
  AttributionDisputeResource,
  ConnectorAgreementResource,
  ConnectorBankAccountResource,
  ConnectorResource,
  ConnectorType,
  CreateAttributionChangeRequestInput,
  CreateConnectorAgreementInput,
  CreateConnectorBankAccountInput,
  CreateConnectorInput,
  ResolveAttributionDisputeInput,
} from '@dsa/contracts';
import { NotSet } from '../../ui/NotSet';
import { RowAction } from '../../shell/RowAction';
import { canPerformAction } from '../../shell/access';
import { normaliseMobile } from '../partner-portal/signup-model';

const STATUS_COLORS: Record<
  string,
  'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning'
> = {
  DRAFT: 'default',
  PENDING_VERIFICATION: 'warning',
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  TERMINATED: 'error',
  PENDING_APPROVAL: 'warning',
  RESOLVED: 'success',
  OPEN: 'error',
  UNDER_REVIEW: 'info',
};

/** A 10-digit Indian mobile gets +91; anything else is left as typed, for the server to judge. */
export function withCountryCode(mobile: string): string {
  return normaliseMobile(mobile) ?? mobile;
}

/** An individual agent has no separate entity name or contact person: the one name entered is saved as both. */
export function connectorNames(input: Partial<CreateConnectorInput>) {
  const { connectorType, legalName, contactPerson } = input;
  return { legalName, contactPerson: connectorType === 'INDIVIDUAL' ? legalName : contactPerson };
}

export function ConnectorPage() {
  const queryClient = useQueryClient();
  const me = useMe();

  // Top-level tab state (when in directory view)
  const [activeMainTab, setActiveMainTab] = useState(0);
  // F-09: the invite dialog, and the queue of partners who signed up from an invite.
  const [inviteOpen, setInviteOpen] = useState(false);

  // Selected Connector for Detail / Workspace view
  const [selectedConnector, setSelectedConnector] = useState<ConnectorResource | null>(null);
  // Inner tab state for the selected connector's workspace
  const [activeConnectorTab, setActiveConnectorTab] = useState<ConnectorTabKey>('overview');

  // Dialog states
  const [createModalOpen, setCreateModalOpen] = useState(false);
  // Create-then-invite: the connector is saved first; the optional portal invitation follows with its own key, so a retry after a
  // failed invitation neither duplicates the connector nor creates a second login.
  const [createKey, setCreateKey] = useState('');
  const [inviteAfterSave, setInviteAfterSave] = useState(false);
  const [initialInvite, setInitialInvite] = useState<PortalInviteInput>({
    displayName: '',
    email: '',
    mobileE164: '',
  });
  const [initialInviteKey, setInitialInviteKey] = useState('');
  // The one-time password of a portal login made together with the connector (temporary passwords on): shown once.
  const [issuedLogin, setIssuedLogin] = useState<{ email: string; password: string } | null>(null);
  const [failedInvite, setFailedInvite] = useState<{
    connectorId: string;
    input: PortalInviteInput;
    idempotencyKey: string;
    message: string;
  } | null>(null);
  const openCreate = () => {
    setCreateKey(newIdempotencyKey('con'));
    setInviteAfterSave(false);
    setInitialInvite({ displayName: '', email: '', mobileE164: '' });
    setInitialInviteKey(newIdempotencyKey('cpu'));
    setNewShare('');
    setCreateModalOpen(true);
  };
  const [activateModalOpen, setActivateModalOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [bankModalOpen, setBankModalOpen] = useState(false);
  const [agreementModalOpen, setAgreementModalOpen] = useState(false);
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);

  const [selectedDispute, setSelectedDispute] = useState<AttributionDisputeResource | null>(null);

  // Filter state
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');

  // Form states
  const [newConnector, setNewConnector] = useState<Partial<CreateConnectorInput>>({
    connectorType: 'INDIVIDUAL',
    legalName: '',
    contactPerson: '',
    mobileE164: '',
    email: '',
    pan: '',
  });

  // P2-03: the optional commission share of a new connector, typed as a percentage.
  const [newShare, setNewShare] = useState('');

  const [activationVerificationId, setActivationVerificationId] = useState('');
  // A suspended connector is reinstated through the activation route, which needs a reason of at least five characters.
  const [activationRemarks, setActivationRemarks] = useState('');
  const [targetStatus, setTargetStatus] = useState<'SUSPENDED' | 'TERMINATED'>('SUSPENDED');
  const [statusReason, setStatusReason] = useState('');

  const [bankAccountInput, setBankAccountInput] = useState<Partial<CreateConnectorBankAccountInput>>({
    accountHolderName: '',
    accountNumber: '',
    ifscCode: '',
  });

  const [agreementInput, setAgreementInput] = useState<Partial<CreateConnectorAgreementInput>>({
    validFrom: new Date().toISOString(),
    validTo: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    permittedProducts: ['HL', 'LAP'],
    shareRuleScope: 'DEFAULT_STANDARD_RATE',
    evidenceRef: 'upl_signed_agreement_sample',
  });

  const [attributionInput, setAttributionInput] = useState<Partial<CreateAttributionChangeRequestInput>>({
    leadId: '',
    proposedConnectorId: '',
    reason: '',
    evidenceRef: 'upl_referral_proof_sample',
  });

  const [disputeResolutionInput, setDisputeResolutionInput] = useState<
    Partial<ResolveAttributionDisputeInput>
  >({
    resolution: 'ATTRIBUTED_TO_FIRST',
    resolvedConnectorId: null,
    resolutionNotes: '',
  });

  // Queries
  const [branchFilter, setBranchFilter] = useState('');
  // The directory is paged by the API's cursor. "Load more" asks for the next page; nothing is fetched until it is asked for.
  const connectorsQuery = useInfiniteQuery({
    queryKey: ['connectors', statusFilter, searchQuery, branchFilter],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (searchQuery) params.set('q', searchQuery);
      if (branchFilter) params.set('branchId', branchFilter);
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<{ items: ConnectorResource[]; nextCursor?: string | null }>(
        `/v1/connectors?${params.toString()}`,
      );
    },
    getNextPageParam: (last) => last.nextCursor ?? null,
  });
  const connectorRows = connectorsQuery.data?.pages.flatMap((page) => page.items) ?? [];
  // Branches for the directory filter. A caller without the branch read gets no options, and the filter stays on "All Branches".
  const branchesQuery = useList<{ id: string; name: string; code: string }>('/v1/branches', {}, 100);
  const branchOptions = branchesQuery.data?.pages.flatMap((page) => page.data) ?? [];

  // Bank details and agreement terms are read only by the roles that manage or approve them (the API refuses the others), so the
  // page does not ask for them otherwise. A relationship manager sees the connector itself, not these.
  const canSeeBankAccounts =
    canPerformAction('connector.bank_account_manage', (code) => hasPermission(me.data, code)) ||
    hasPermission(me.data, 'connector.bank_change_approve');
  const canSeeAgreements = canPerformAction('connector.agreement_manage', (code) =>
    hasPermission(me.data, code),
  );
  // The workspace tabs this caller may read. A tab it may not read is left out; the API refuses those reads as well.
  const canReadReferrals = hasPermission(me.data, 'lead.read');
  const canReadEarnings =
    hasPermission(me.data, 'finance.view') ||
    hasPermission(me.data, 'commission.plan.edit') ||
    hasPermission(me.data, 'commission.plan.approve');
  const canReadAttributionChanges = hasPermission(me.data, 'connector.attribution_change');
  const canReadDisputes = hasPermission(me.data, 'connector.dispute_resolve');
  // F-09: partners who signed up from an invite link. The queue is read by the people who send invites and by the owner who approves.
  const canSeeSignups =
    hasPermission(me.data, 'partner_signup.approve') || hasPermission(me.data, 'connector.manage');
  const pendingSignups = usePendingSignups(canSeeSignups);
  const openConnectorById = async (id: string) => {
    const connector = await apiFetch<ConnectorResource>(`/v1/connectors/${id}`);
    setSelectedConnector(connector);
    setActiveConnectorTab('overview');
    setActiveMainTab(0);
  };
  const visibleTabs = visibleConnectorTabs({
    canReadBank: canSeeBankAccounts,
    canReadAgreements: canSeeAgreements,
    canReadReferrals,
    canReadEarnings,
    canReadAttributions: canReadAttributionChanges || canReadDisputes,
    canReadPortal: hasPermission(me.data, 'connector.portal_user_manage'),
  });
  const tab: ConnectorTabKey = visibleTabs.includes(activeConnectorTab) ? activeConnectorTab : 'overview';

  const selectedBankAccountsQuery = useQuery({
    queryKey: ['connector-bank-accounts', selectedConnector?.id],
    queryFn: async () => {
      if (!selectedConnector) return [];
      const res = await apiFetch<{ items: ConnectorBankAccountResource[] }>(
        `/v1/connectors/${selectedConnector.id}/bank-accounts`,
      );
      return res.items;
    },
    enabled: !!selectedConnector && canSeeBankAccounts,
  });

  const selectedAgreementsQuery = useQuery({
    queryKey: ['connector-agreements', selectedConnector?.id],
    queryFn: async () => {
      if (!selectedConnector) return [];
      const res = await apiFetch<{ items: ConnectorAgreementResource[] }>(
        `/v1/connectors/${selectedConnector.id}/agreements`,
      );
      return res.items;
    },
    enabled: !!selectedConnector && canSeeAgreements,
  });

  // The passed verifications for the selected connector, for the activation dialog. Read only while the dialog is open, and only by a user
  // who may read verifications. Activation still checks the record on the server.
  // A connector.manage holder (who may activate) reads this connector's own checks from the connector route, so the tenant administrator,
  // who holds no verification.read (migration 0104), can still choose the check. Everyone else needs verification.read.
  const canManageConnector = hasPermission(me.data, 'connector.manage');
  const canReadVerifications = canManageConnector || hasPermission(me.data, 'verification.read');
  const passedVerificationsQuery = useQuery({
    queryKey: ['verifications', 'VERIFIED', selectedConnector?.id, canManageConnector],
    queryFn: async () => {
      if (!selectedConnector) return [];
      const id = encodeURIComponent(selectedConnector.id);
      const res = await apiFetch<{ data: VerificationRow[] }>(
        canManageConnector
          ? `/v1/connectors/${id}/kyc-checks`
          : `/v1/verifications?result=VERIFIED&subjectId=${id}&limit=200`,
      );
      return res.data;
    },
    enabled: activateModalOpen && !!selectedConnector && canReadVerifications,
  });
  const passedVerifications = passedVerificationsFor(
    selectedConnector?.id ?? '',
    passedVerificationsQuery.data ?? [],
  );
  const activationValue = passedVerifications.some((v) => v.id === activationVerificationId)
    ? activationVerificationId
    : '';
  const activationHelp = !canReadVerifications
    ? 'You need permission to read verifications to choose one.'
    : passedVerificationsQuery.isLoading
      ? 'Loading verifications...'
      : passedVerifications.length === 0
        ? 'No passed verification for this connector.'
        : 'Choose the verification that supports this activation.';

  const attributionRequestsQuery = useQuery({
    enabled: canReadAttributionChanges,
    queryKey: ['attribution-change-requests'],
    queryFn: async () => {
      const res = await apiFetch<{ items: AttributionChangeRequestResource[] }>(
        '/v1/attribution-change-requests',
      );
      return res.items;
    },
  });

  const disputesQuery = useQuery({
    enabled: canReadDisputes,
    queryKey: ['attribution-disputes'],
    queryFn: async () => {
      const res = await apiFetch<{ items: AttributionDisputeResource[] }>('/v1/attribution-disputes');
      return res.items;
    },
  });

  // Mutations
  const createConnectorMutation = useMutation({
    meta: { successMessage: 'Connector created.' },
    mutationFn: async (data: CreateConnectorInput) => {
      return apiFetch<ConnectorResource>('/v1/connectors', {
        method: 'POST',
        headers: {
          // One key per opened dialog: a repeated click or a retry returns the same connector instead of creating another.
          'Idempotency-Key': createKey || newIdempotencyKey('con'),
        },
        body: JSON.stringify(data),
      });
    },
    onSuccess: async (created) => {
      queryClient.invalidateQueries({ queryKey: ['connectors'] });
      setCreateModalOpen(false);
      setSelectedConnector(created);
      if (!inviteAfterSave) {
        setActiveConnectorTab('overview');
        return;
      }
      setActiveConnectorTab('portal');
      try {
        const invited = await invitePortalUser(created.id, initialInvite, initialInviteKey);
        setFailedInvite(null);
        if (invited.temporaryPassword)
          setIssuedLogin({ email: invited.email, password: invited.temporaryPassword });
      } catch (err) {
        // The connector stays saved; the Portal Access tab offers a retry with the same invitation key.
        setFailedInvite({
          connectorId: created.id,
          input: initialInvite,
          idempotencyKey: initialInviteKey,
          message: errorText(err),
        });
      }
      queryClient.invalidateQueries({ queryKey: ['connector-portal-users', created.id] });
    },
  });

  const activateConnectorMutation = useMutation({
    meta: { successMessage: 'Connector activated.' },
    mutationFn: async ({
      id,
      lockVersion,
      verificationId,
      remarks,
    }: {
      id: string;
      lockVersion: number;
      verificationId: string;
      remarks?: string;
    }) => {
      return apiFetch<ConnectorResource>(`/v1/connectors/${id}/activation`, {
        method: 'POST',
        headers: {
          'If-Match': `"${lockVersion}"`,
          'Idempotency-Key': `act_idem_${Date.now()}`,
        },
        body: JSON.stringify(remarks ? { verificationId, remarks } : { verificationId }),
      });
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['connectors'] });
      if (selectedConnector && selectedConnector.id === updated.id) {
        setSelectedConnector(updated);
      }
      setActivateModalOpen(false);
    },
  });

  const updateStatusMutation = useMutation({
    meta: { successMessage: 'Connector status updated.' },
    mutationFn: async ({
      id,
      lockVersion,
      targetStatus,
      reason,
    }: {
      id: string;
      lockVersion: number;
      targetStatus: string;
      reason: string;
    }) => {
      return apiFetch<ConnectorResource>(`/v1/connectors/${id}/status`, {
        method: 'POST',
        headers: {
          'If-Match': `"${lockVersion}"`,
          'Idempotency-Key': `stat_idem_${Date.now()}`,
        },
        body: JSON.stringify({ targetStatus, reason }),
      });
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['connectors'] });
      if (selectedConnector && selectedConnector.id === updated.id) {
        setSelectedConnector(updated);
      }
      setStatusModalOpen(false);
    },
  });

  const createBankAccountMutation = useMutation({
    meta: { successMessage: 'Bank account added.' },
    mutationFn: async ({
      connectorId,
      data,
    }: {
      connectorId: string;
      data: CreateConnectorBankAccountInput;
    }) => {
      return apiFetch<ConnectorBankAccountResource>(`/v1/connectors/${connectorId}/bank-accounts`, {
        method: 'POST',
        headers: {
          'Idempotency-Key': `bank_idem_${Date.now()}`,
        },
        body: JSON.stringify(data),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['connector-bank-accounts'] });
      setBankModalOpen(false);
    },
  });

  const approveBankAccountMutation = useMutation({
    meta: { successMessage: 'Bank account approved.' },
    mutationFn: async ({ connectorId, accountId }: { connectorId: string; accountId: string }) => {
      return apiFetch<ConnectorBankAccountResource>(
        `/v1/connectors/${connectorId}/bank-accounts/${accountId}/approval`,
        {
          method: 'POST',
          body: JSON.stringify({ remarks: 'Approved from workbench' }),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['connector-bank-accounts'] });
    },
  });

  const createAgreementMutation = useMutation({
    meta: { successMessage: 'Agreement saved.' },
    mutationFn: async ({
      connectorId,
      data,
    }: {
      connectorId: string;
      data: CreateConnectorAgreementInput;
    }) => {
      return apiFetch<ConnectorAgreementResource>(`/v1/connectors/${connectorId}/agreements`, {
        method: 'POST',
        headers: {
          'Idempotency-Key': `agr_idem_${Date.now()}`,
        },
        body: JSON.stringify(data),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['connector-agreements'] });
      setAgreementModalOpen(false);
    },
  });

  const createAttributionMutation = useMutation({
    meta: { successMessage: 'Referral change requested.' },
    mutationFn: async (data: CreateAttributionChangeRequestInput) => {
      return apiFetch<AttributionChangeRequestResource>('/v1/attribution-change-requests', {
        method: 'POST',
        headers: {
          'Idempotency-Key': `car_idem_${Date.now()}`,
        },
        body: JSON.stringify(data),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['attribution-change-requests'] });
      setReassignModalOpen(false);
    },
  });

  const approveAttributionMutation = useMutation({
    meta: { successMessage: 'Referral change approved.' },
    mutationFn: async ({ id, lockVersion }: { id: string; lockVersion: number }) => {
      return apiFetch<AttributionChangeRequestResource>(`/v1/attribution-change-requests/${id}/approval`, {
        method: 'POST',
        headers: {
          'If-Match': `"${lockVersion}"`,
        },
        body: JSON.stringify({ remarks: 'Approved by authorized operator' }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['attribution-change-requests'] });
    },
  });

  const resolveDisputeMutation = useMutation({
    meta: { successMessage: 'Dispute resolved.' },
    mutationFn: async ({
      id,
      lockVersion,
      data,
    }: {
      id: string;
      lockVersion: number;
      data: ResolveAttributionDisputeInput;
    }) => {
      return apiFetch<AttributionDisputeResource>(`/v1/attribution-disputes/${id}/resolution`, {
        method: 'POST',
        headers: {
          'If-Match': `"${lockVersion}"`,
        },
        body: JSON.stringify(data),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['attribution-disputes'] });
      setDisputeModalOpen(false);
    },
  });

  // ==========================================
  // VIEW: INDIVIDUAL CONNECTOR WORKSPACE
  // ==========================================
  if (selectedConnector) {
    return (
      <Box>
        <PortalPasswordDialog issued={issuedLogin} onClose={() => setIssuedLogin(null)} />
        {/* Navigation Breadcrumbs & Back Button */}
        <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2 }}>
          <Button
            size="small"
            variant="text"
            onClick={() => setSelectedConnector(null)}
            sx={{ fontWeight: 600, color: 'text.secondary' }}
          >
            ← Back to Directory
          </Button>
          <Breadcrumbs aria-label="breadcrumb">
            <Link
              underline="hover"
              color="inherit"
              sx={{ cursor: 'pointer', fontSize: '0.875rem' }}
              onClick={() => setSelectedConnector(null)}
            >
              Connectors
            </Link>
            <Typography color="text.primary" sx={{ fontSize: '0.875rem', fontWeight: 600 }}>
              {selectedConnector.legalName}
            </Typography>
          </Breadcrumbs>
        </Stack>

        <PageHeader
          title={selectedConnector.legalName}
          badge={
            <Stack direction="row" spacing={1} alignItems="center">
              <Chip
                label={selectedConnector.status}
                color={STATUS_COLORS[selectedConnector.status] || 'default'}
                size="small"
                sx={{ fontWeight: 600 }}
              />
              <Chip
                label={selectedConnector.connectorType}
                size="small"
                variant="outlined"
                sx={{ fontWeight: 500 }}
              />
            </Stack>
          }
          subtitle={
            <Typography variant="body2" color="text.secondary">
              <strong>Contact:</strong> {selectedConnector.contactPerson} • <strong>Mobile:</strong>{' '}
              {displayMobile(selectedConnector.mobileE164)} • <strong>Email:</strong>{' '}
              {displayEmail(selectedConnector.email)} • <strong>PAN:</strong>{' '}
              <span style={{ fontFamily: 'monospace' }}>{displayPan(selectedConnector.panMasked)}</span>
            </Typography>
          }
          actions={
            <Stack direction="row" spacing={1}>
              {selectedConnector.status === 'DRAFT' && (
                <Can action="connector.manage">
                  <Button
                    size="small"
                    color="success"
                    variant="contained"
                    onClick={() => setActivateModalOpen(true)}
                  >
                    Activate Connector
                  </Button>
                </Can>
              )}
              {selectedConnector.status === 'ACTIVE' && (
                <Can action="connector.manage">
                  <Button
                    size="small"
                    color="warning"
                    variant="outlined"
                    onClick={() => {
                      setTargetStatus('SUSPENDED');
                      setStatusModalOpen(true);
                    }}
                  >
                    Suspend
                  </Button>
                </Can>
              )}
              {selectedConnector.status === 'SUSPENDED' && (
                <Can action="connector.manage">
                  <Button
                    size="small"
                    color="primary"
                    variant="outlined"
                    onClick={() => setActivateModalOpen(true)}
                  >
                    Reinstate
                  </Button>
                </Can>
              )}
            </Stack>
          }
        />

        {/* Contextual Tabs inside this Connector */}
        <Paper sx={{ mb: 3, borderRadius: 2 }}>
          <Tabs
            value={tab}
            onChange={(_, v) => setActiveConnectorTab(v as ConnectorTabKey)}
            variant="scrollable"
            scrollButtons="auto"
          >
            {visibleTabs.map((key) => (
              <Tab
                key={key}
                value={key}
                label={connectorTabLabel(key, {
                  bank: selectedBankAccountsQuery.data?.length || 0,
                  agreements: selectedAgreementsQuery.data?.length || 0,
                })}
                data-testid={key === 'portal' ? 'con.tab.portal-users' : undefined}
              />
            ))}
          </Tabs>
        </Paper>

        {tab === 'overview' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <ConnectorOverviewTab
                connector={selectedConnector}
                canReadReferrals={canReadReferrals}
                canReadPortalUsers={hasPermission(me.data, 'connector.portal_user_manage')}
                agreementCount={selectedAgreementsQuery.data?.length || 0}
                bankAccountCount={canSeeBankAccounts ? selectedBankAccountsQuery.data?.length || 0 : null}
                canManage={hasPermission(me.data, 'connector.manage')}
                onConnectorChanged={setSelectedConnector}
              />
            </CardContent>
          </Card>
        )}

        {tab === 'verification' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <ConnectorVerificationTab
                connector={selectedConnector}
                canManage={hasPermission(me.data, 'connector.manage')}
                canRecordCheck={hasPermission(me.data, 'verification.perform')}
                canReadChecks={canReadVerifications}
                onActivate={() => setActivateModalOpen(true)}
              />
            </CardContent>
          </Card>
        )}

        {tab === 'compliance' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <ConnectorComplianceTab
                connector={selectedConnector}
                canManage={hasPermission(me.data, 'connector.manage')}
                canExportList={
                  hasPermission(me.data, 'connector.manage') || hasPermission(me.data, 'connector.read_all')
                }
              />
            </CardContent>
          </Card>
        )}

        {tab === 'referrals' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <ConnectorReferralsTab connectorId={selectedConnector.id} />
            </CardContent>
          </Card>
        )}

        {tab === 'earnings' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <ConnectorEarningsTab connectorId={selectedConnector.id} />
            </CardContent>
          </Card>
        )}

        {tab === 'activity' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <ConnectorActivityTab connectorId={selectedConnector.id} />
            </CardContent>
          </Card>
        )}

        {/* CONNECTOR TAB: Profile & Details */}
        {tab === 'profile' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                Profile & Operational Registration
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                Primary registration entity, tax numbers, and assigned branch relationship details.
              </Typography>

              <Grid container spacing={3}>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      LEGAL NAME
                    </Typography>
                    <Typography variant="body1" fontWeight={600}>
                      {selectedConnector.legalName}
                    </Typography>
                  </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      ENTITY TYPE
                    </Typography>
                    <Typography variant="body1" fontWeight={600}>
                      {selectedConnector.connectorType}
                    </Typography>
                  </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      PAN (PERMANENT ACCOUNT NUMBER)
                    </Typography>
                    <Typography variant="body1" fontWeight={600} sx={{ fontFamily: 'monospace' }}>
                      {displayPan(selectedConnector.panMasked)}
                    </Typography>
                  </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      GSTIN
                    </Typography>
                    <Typography variant="body1" fontWeight={600} sx={{ fontFamily: 'monospace' }}>
                      {selectedConnector.gstin || 'Not registered / exempt'}
                    </Typography>
                  </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      PRIMARY BRANCH
                    </Typography>
                    <Box sx={{ mt: 0.5 }}>
                      <BranchName
                        id={selectedConnector.primaryBranchId}
                        fallback="Default Branch"
                        typographyProps={{ fontWeight: 600, variant: 'body1' }}
                      />
                    </Box>
                  </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      RELATIONSHIP MANAGER (INTERNAL STAFF)
                    </Typography>
                    <Box sx={{ mt: 0.5 }}>
                      <UserName
                        id={selectedConnector.relationshipOwnerUserId}
                        fallback="Unassigned"
                        typographyProps={{ fontWeight: 600, variant: 'body1' }}
                      />
                    </Box>
                  </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      ONBOARDED ON
                    </Typography>
                    <Typography variant="body1" fontWeight={600}>
                      {new Date(selectedConnector.createdAt).toLocaleDateString()}
                    </Typography>
                  </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={4}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      VERSION LOCK
                    </Typography>
                    <Typography variant="body1" fontWeight={600} sx={{ fontFamily: 'monospace' }}>
                      v{selectedConnector.lockVersion}
                    </Typography>
                  </Paper>
                </Grid>
              </Grid>
            </CardContent>
          </Card>
        )}

        {/* CONNECTOR TAB 1: Bank Accounts & SOD */}
        {tab === 'bank' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Box>
                  <Typography variant="h6" fontWeight={700}>
                    Bank Accounts & Dual-Control SOD
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Requires Dual-Control Separation of Duties (SOD). The account creator cannot approve the
                    bank details. A 24-hr cooling period applies after activation.
                  </Typography>
                  {!canSeeBankAccounts && (
                    <Alert severity="info" sx={{ mt: 1 }}>
                      Bank details are shown only to connector managers and bank-change approvers. An empty
                      list here does not mean there are no accounts.
                    </Alert>
                  )}
                </Box>
                <Can action="connector.bank_account_manage">
                  <Button
                    variant="contained"
                    color="primary"
                    size="small"
                    onClick={() => {
                      setBankAccountInput({
                        accountHolderName: selectedConnector.legalName,
                        accountNumber: '',
                        ifscCode: '',
                      });
                      setBankModalOpen(true);
                    }}
                  >
                    + Add Bank Account
                  </Button>
                </Can>
              </Stack>

              {selectedBankAccountsQuery.isLoading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
                  <CircularProgress size={24} />
                </Box>
              ) : selectedBankAccountsQuery.data && selectedBankAccountsQuery.data.length > 0 ? (
                <DataTable<(typeof selectedBankAccountsQuery.data)[number]>
                  dataTestId="con.table.bank-accounts"
                  data={selectedBankAccountsQuery.data}
                  keyExtractor={(acc) => acc.id}
                  columns={[
                    {
                      id: 'holder',
                      header: 'Account Holder',
                      render: (acc) => <Box sx={{ fontWeight: 600 }}>{acc.accountHolderName}</Box>,
                    },
                    {
                      id: 'masked',
                      header: 'Account Number (Masked)',
                      render: (acc) => <Box sx={{ fontFamily: 'monospace' }}>{acc.accountMasked}</Box>,
                    },
                    {
                      id: 'ifsc',
                      header: 'IFSC Code',
                      render: (acc) => <Box sx={{ fontFamily: 'monospace' }}>{acc.ifscCode}</Box>,
                    },
                    {
                      id: 'status',
                      header: 'Status',
                      render: (acc) => (
                        <Chip
                          label={acc.status}
                          color={STATUS_COLORS[acc.status] || 'default'}
                          size="small"
                          sx={{ fontWeight: 600 }}
                        />
                      ),
                    },
                    {
                      id: 'cooling',
                      header: 'Cooling Period',
                      render: (acc) =>
                        acc.coolingUntil ? (
                          <Typography variant="caption" color="warning.main">
                            Until {new Date(acc.coolingUntil).toLocaleTimeString()}
                          </Typography>
                        ) : (
                          <NotSet />
                        ),
                    },
                    {
                      id: 'createdBy',
                      header: 'Created By',
                      render: (acc) => <UserName id={acc.createdBy} />,
                    },
                    {
                      id: 'sod',
                      header: 'Dual-Control SOD Actions',
                      align: 'right',
                      render: (acc) => (
                        <>
                          {acc.status === 'PENDING_APPROVAL' && (
                            <Can action="connector.bank_change_approve">
                              {/* SOD: whoever added the account cannot approve it, so say so instead of offering a refusal. */}
                              <Button
                                size="small"
                                color="success"
                                variant="contained"
                                disabled={acc.createdBy === me.data?.id}
                                onClick={() =>
                                  approveBankAccountMutation.mutate({
                                    connectorId: selectedConnector.id,
                                    accountId: acc.id,
                                  })
                                }
                              >
                                {acc.createdBy === me.data?.id
                                  ? 'Someone else must approve'
                                  : 'Approve (SOD)'}
                              </Button>
                            </Can>
                          )}
                          {acc.status === 'ACTIVE' && (
                            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                              <Chip
                                label="✓ Approved (Dual-Control Verified)"
                                color="success"
                                size="small"
                                sx={{
                                  fontWeight: 600,
                                  bgcolor: 'rgba(46, 125, 50, 0.12)',
                                  color: 'success.main',
                                }}
                              />
                              {acc.approvedBy && (
                                <Typography variant="caption" sx={{ color: 'text.secondary', mt: 0.5 }}>
                                  Approver: <UserName id={acc.approvedBy} />
                                </Typography>
                              )}
                            </Box>
                          )}
                          {acc.status === 'DISABLED' && (
                            <Chip label="Disabled" size="small" variant="outlined" color="default" />
                          )}
                        </>
                      ),
                    },
                  ]}
                />
              ) : (
                <Alert severity="info">
                  No bank account for this connector yet. Add one so payouts can be sent.
                </Alert>
              )}
            </CardContent>
          </Card>
        )}

        {/* CONNECTOR TAB 2: Agreements & Rate Cards */}
        {tab === 'agreements' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Box>
                  <Typography variant="h6" fontWeight={700}>
                    Commercial Agreements & Commission Rate Scope
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Governs permitted product eligibility and rate cards without duplicating commission engine
                    calculations.
                  </Typography>
                  {!canSeeAgreements && (
                    <Alert severity="info" sx={{ mt: 1 }}>
                      Agreement terms are shown only to connector managers. An empty list here does not mean
                      there are no agreements.
                    </Alert>
                  )}
                </Box>
                <Can action="connector.agreement_manage">
                  <Button
                    variant="contained"
                    color="primary"
                    size="small"
                    onClick={() => setAgreementModalOpen(true)}
                  >
                    + Create Agreement
                  </Button>
                </Can>
              </Stack>

              {selectedAgreementsQuery.isLoading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
                  <CircularProgress size={24} />
                </Box>
              ) : selectedAgreementsQuery.data && selectedAgreementsQuery.data.length > 0 ? (
                <DataTable<(typeof selectedAgreementsQuery.data)[number]>
                  dataTestId="con.table.agreements"
                  data={selectedAgreementsQuery.data}
                  keyExtractor={(agr) => agr.id}
                  columns={[
                    { id: 'version', header: 'Version', render: (agr) => `v${agr.version}` },
                    {
                      id: 'products',
                      header: 'Permitted Products',
                      render: (agr) => (
                        <Stack direction="row" spacing={0.5}>
                          {agr.permittedProducts.map((p) => (
                            <Chip key={p} label={p} size="small" />
                          ))}
                        </Stack>
                      ),
                    },
                    {
                      id: 'scope',
                      header: 'Rule Scope',
                      render: (agr) => <Box sx={{ fontWeight: 600 }}>{agr.shareRuleScope}</Box>,
                    },
                    {
                      id: 'validity',
                      header: 'Validity Period',
                      render: (agr) => (
                        <>
                          {new Date(agr.validFrom).toLocaleDateString()} –{' '}
                          {new Date(agr.validTo).toLocaleDateString()}
                        </>
                      ),
                    },
                    {
                      id: 'status',
                      header: 'Status',
                      render: (agr) => (
                        <Chip
                          label={agr.status}
                          color={STATUS_COLORS[agr.status] || 'default'}
                          size="small"
                          sx={{ fontWeight: 600 }}
                        />
                      ),
                    },
                  ]}
                />
              ) : (
                <Alert severity="info">No active commission agreements attached to this connector yet.</Alert>
              )}
            </CardContent>
          </Card>
        )}

        {/* CONNECTOR TAB 4: Portal Access & Users */}
        {tab === 'portal' && (
          <ConnectorPortalUsers
            connector={selectedConnector}
            failedInvite={
              failedInvite && failedInvite.connectorId === selectedConnector.id ? failedInvite : null
            }
            onFailedInviteResolved={() => setFailedInvite(null)}
          />
        )}

        {/* CONNECTOR TAB 3: Attributions & Disputes */}
        {tab === 'attributions' && (
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Box>
                  <Typography variant="h6" fontWeight={700}>
                    Referral history and conflicts
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    View referral requests and duplicate referral disputes concerning{' '}
                    {selectedConnector.legalName}.
                  </Typography>
                </Box>
                <Can action="connector.attribution_change">
                  <Button
                    variant="outlined"
                    color="primary"
                    size="small"
                    onClick={() => {
                      setAttributionInput({
                        leadId: '',
                        proposedConnectorId: selectedConnector.id,
                        reason: '',
                        evidenceRef: 'upl_referral_proof_sample',
                      });
                      setReassignModalOpen(true);
                    }}
                  >
                    + Request referral credit
                  </Button>
                </Can>
              </Stack>

              <Alert severity="info" sx={{ mb: 2 }}>
                The first person to refer a customer keeps the credit, unless a referral change request is
                approved.
              </Alert>
            </CardContent>
          </Card>
        )}

        {/* Common Modals that operate on selectedConnector */}
        {/* Dialog: Activate Connector */}
        <Dialog open={activateModalOpen} onClose={() => setActivateModalOpen(false)} maxWidth="xs" fullWidth>
          <DialogTitle>Activate Connector</DialogTitle>
          <DialogContent>
            <Typography variant="body2" sx={{ mb: 2 }}>
              Activation requires evidence of a passed verification record in Verifications.
            </Typography>
            <TextField
              select
              size="small"
              fullWidth
              label="Passed verification"
              required
              value={activationValue}
              onChange={(e) => setActivationVerificationId(e.target.value)}
              disabled={passedVerifications.length === 0}
              helperText={activationHelp}
            >
              {passedVerifications.map((v) => (
                <MenuItem key={v.id} value={v.id}>
                  {v.label}
                </MenuItem>
              ))}
            </TextField>
            {selectedConnector.status === 'SUSPENDED' && (
              <TextField
                size="small"
                fullWidth
                multiline
                minRows={2}
                label="Reason for reinstating (at least 5 characters)"
                required
                value={activationRemarks}
                onChange={(e) => setActivationRemarks(e.target.value)}
                sx={{ mt: 2 }}
              />
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setActivateModalOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              color="success"
              disabled={
                !activationVerificationId ||
                (selectedConnector.status === 'SUSPENDED' && activationRemarks.trim().length < 5)
              }
              onClick={() => {
                activateConnectorMutation.mutate({
                  id: selectedConnector.id,
                  lockVersion: selectedConnector.lockVersion,
                  verificationId: activationVerificationId,
                  remarks: selectedConnector.status === 'SUSPENDED' ? activationRemarks.trim() : undefined,
                });
              }}
            >
              Confirm Activation
            </Button>
          </DialogActions>
        </Dialog>

        {/* Dialog: Status Transition */}
        <Dialog open={statusModalOpen} onClose={() => setStatusModalOpen(false)} maxWidth="xs" fullWidth>
          <DialogTitle>Change Connector Status</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <FormControl fullWidth size="small">
                <InputLabel id="connector-target-status">Target Status</InputLabel>
                <Select
                  labelId="connector-target-status"
                  value={targetStatus}
                  label="Target Status"
                  onChange={(e) => setTargetStatus(e.target.value as any)}
                >
                  <MenuItem value="SUSPENDED">SUSPENDED (hold payouts and block portal)</MenuItem>
                  <MenuItem value="TERMINATED">ENDED (permanently blocked)</MenuItem>
                </Select>
              </FormControl>
              <TextField
                size="small"
                label="Transition Reason"
                multiline
                rows={3}
                required
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setStatusModalOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              color="warning"
              disabled={!statusReason}
              onClick={() => {
                updateStatusMutation.mutate({
                  id: selectedConnector.id,
                  lockVersion: selectedConnector.lockVersion,
                  targetStatus,
                  reason: statusReason,
                });
              }}
            >
              Apply Transition
            </Button>
          </DialogActions>
        </Dialog>

        {/* Dialog: Add Bank Account */}
        <Dialog open={bankModalOpen} onClose={() => setBankModalOpen(false)} maxWidth="xs" fullWidth>
          <DialogTitle>Add Bank Account</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                size="small"
                label="Account Holder Name"
                required
                value={bankAccountInput.accountHolderName}
                onChange={(e) =>
                  setBankAccountInput({ ...bankAccountInput, accountHolderName: e.target.value })
                }
              />
              <TextField
                size="small"
                label="Account Number (9-18 digits)"
                required
                value={bankAccountInput.accountNumber}
                onChange={(e) => setBankAccountInput({ ...bankAccountInput, accountNumber: e.target.value })}
              />
              <TextField
                size="small"
                label="IFSC Code"
                placeholder="HDFC0001234"
                required
                value={bankAccountInput.ifscCode}
                onChange={(e) =>
                  setBankAccountInput({ ...bankAccountInput, ifscCode: e.target.value.toUpperCase() })
                }
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setBankModalOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              disabled={!bankAccountInput.accountNumber || !bankAccountInput.ifscCode}
              onClick={() => {
                createBankAccountMutation.mutate({
                  connectorId: selectedConnector.id,
                  data: bankAccountInput as CreateConnectorBankAccountInput,
                });
              }}
            >
              Submit for Approval
            </Button>
          </DialogActions>
        </Dialog>

        {/* Dialog: Create Agreement */}
        <Dialog
          open={agreementModalOpen}
          onClose={() => setAgreementModalOpen(false)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>New Commission Agreement</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                size="small"
                label="Rule Set Scope / Rate Card"
                required
                value={agreementInput.shareRuleScope}
                onChange={(e) => setAgreementInput({ ...agreementInput, shareRuleScope: e.target.value })}
              />
              <TextField
                size="small"
                label="Signed Evidence Reference (Upload Link / Storage Key)"
                required
                value={agreementInput.evidenceRef}
                onChange={(e) => setAgreementInput({ ...agreementInput, evidenceRef: e.target.value })}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAgreementModalOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              onClick={() => {
                createAgreementMutation.mutate({
                  connectorId: selectedConnector.id,
                  data: agreementInput as CreateConnectorAgreementInput,
                });
              }}
            >
              Create Agreement
            </Button>
          </DialogActions>
        </Dialog>

        {/* Dialog: Request Reattribution */}
        <Dialog open={reassignModalOpen} onClose={() => setReassignModalOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Request referral change</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <LeadSelect
                size="small"
                label="Lead"
                required
                value={attributionInput.leadId}
                onChange={(id) => setAttributionInput({ ...attributionInput, leadId: id ?? '' })}
              />
              <ConnectorSelect
                size="small"
                label="Proposed Connector"
                required
                value={attributionInput.proposedConnectorId}
                onChange={(id) => setAttributionInput({ ...attributionInput, proposedConnectorId: id ?? '' })}
              />
              <TextField
                size="small"
                label="Justification Reason"
                multiline
                rows={3}
                required
                value={attributionInput.reason}
                onChange={(e) => setAttributionInput({ ...attributionInput, reason: e.target.value })}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setReassignModalOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              disabled={
                !attributionInput.leadId || !attributionInput.proposedConnectorId || !attributionInput.reason
              }
              onClick={() =>
                createAttributionMutation.mutate(attributionInput as CreateAttributionChangeRequestInput)
              }
            >
              Submit Request
            </Button>
          </DialogActions>
        </Dialog>
      </Box>
    );
  }

  // ==========================================
  // VIEW: TOP-LEVEL DIRECTORY & WORKBENCH
  // ==========================================
  return (
    <Box>
      <PageHeader
        title="Connectors"
        subtitle="Connector onboarding, bank accounts and referral disputes"
        actions={
          <Stack direction="row" spacing={1}>
            <Can action="connector.manage">
              <Button
                variant="outlined"
                onClick={() => setInviteOpen(true)}
                sx={{ fontWeight: 600 }}
                data-testid="con.invite-partner"
              >
                Invite a partner
              </Button>
            </Can>
            <Can action="connector.manage">
              <Button
                variant="contained"
                color="primary"
                onClick={openCreate}
                sx={{ fontWeight: 600, px: 3 }}
              >
                + Add Connector
              </Button>
            </Can>
          </Stack>
        }
      />

      {/* Main Tabs */}
      <Paper sx={{ mb: 3, borderRadius: 2 }}>
        <Tabs
          value={activeMainTab}
          onChange={(_, v) => setActiveMainTab(v)}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab value={0} label="Directory" />
          {/* The API lists these only for connector.attribution_change and connector.dispute_resolve, so the others do not see the tab. */}
          {canReadAttributionChanges && (
            <Tab value={1} label={`Referral requests (${attributionRequestsQuery.data?.length || 0})`} />
          )}
          {canReadDisputes && (
            <Tab value={2} label={`Disputes & Duplicate Referrals (${disputesQuery.data?.length || 0})`} />
          )}
          {canSeeSignups && (
            <Tab
              value={3}
              label={`Sign-ups (${pendingSignups.data?.data.length ?? 0})`}
              data-testid="con.tab-signups"
            />
          )}
        </Tabs>
      </Paper>

      {/* TAB 0: Directory & Onboarding */}
      {activeMainTab === 0 && (
        <Card variant="outlined" sx={{ borderRadius: 2 }}>
          <CardContent sx={{ p: 3 }}>
            <ConnectorDashboard />

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
              <TextField
                size="small"
                label="Search by Name, Contact, or Email"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                sx={{ minWidth: { xs: 0, sm: 320 } }}
              />
              <FormControl size="small" sx={{ width: 200 }} disabled={branchOptions.length === 0}>
                <InputLabel id="connector-branch">Branch</InputLabel>
                <Select
                  labelId="connector-branch"
                  value={branchFilter}
                  label="Branch"
                  onChange={(e) => setBranchFilter(e.target.value)}
                >
                  <MenuItem value="">All Branches</MenuItem>
                  {branchOptions.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.code} · {b.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ width: 180 }}>
                <InputLabel id="connector-status">Status</InputLabel>
                <Select
                  labelId="connector-status"
                  value={statusFilter}
                  label="Status"
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <MenuItem value="">All Statuses</MenuItem>
                  {DIRECTORY_STATUS_OPTIONS.map((s) => (
                    <MenuItem key={s} value={s}>
                      {s}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Stack>

            {connectorsQuery.hasNextPage && (
              <Button
                variant="outlined"
                size="small"
                sx={{ mb: 2 }}
                disabled={connectorsQuery.isFetchingNextPage}
                onClick={() => connectorsQuery.fetchNextPage()}
              >
                {connectorsQuery.isFetchingNextPage ? 'Loading…' : 'Load more connectors'}
              </Button>
            )}

            {connectorsQuery.isLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
                <CircularProgress />
              </Box>
            ) : connectorRows.length > 0 ? (
              <DataTable<ConnectorResource>
                dataTestId="con.table.connectors"
                data={connectorRows}
                keyExtractor={(con) => con.id}
                columns={[
                  {
                    id: 'connector',
                    header: 'Connector',
                    render: (con) => <ConnectorName id={con.id} typographyProps={{ fontWeight: 600 }} />,
                  },
                  {
                    id: 'legal',
                    header: 'Legal Name / Contact',
                    render: (con) => (
                      <>
                        <Typography variant="body2" fontWeight={600} color="primary.main">
                          {con.legalName}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {con.contactPerson}
                        </Typography>
                      </>
                    ),
                  },
                  {
                    id: 'type',
                    header: 'Type',
                    render: (con) => <Chip label={con.connectorType} size="small" variant="outlined" />,
                  },
                  {
                    id: 'pan',
                    header: 'PAN (Masked)',
                    render: (con) => <Box sx={{ fontFamily: 'monospace' }}>{displayPan(con.panMasked)}</Box>,
                  },
                  {
                    id: 'contact',
                    header: 'Email / Mobile',
                    render: (con) => (
                      <>
                        <Typography variant="body2">{displayEmail(con.email)}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {displayMobile(con.mobileE164)}
                        </Typography>
                      </>
                    ),
                  },
                  {
                    id: 'status',
                    header: 'Status',
                    render: (con) => (
                      <Chip
                        label={con.status}
                        color={STATUS_COLORS[con.status] || 'default'}
                        size="small"
                        sx={{ fontWeight: 600 }}
                      />
                    ),
                  },
                  {
                    id: 'actions',
                    header: 'Actions',
                    align: 'right',
                    render: (con) => (
                      <Stack
                        direction="row"
                        spacing={1}
                        justifyContent="flex-end"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => {
                            setSelectedConnector(con);
                            setActiveConnectorTab('overview');
                          }}
                          data-testid={`con.view.${con.id}`}
                        >
                          View
                        </Button>
                        <RowAction allowed={con.status === 'DRAFT'} action="connector.manage">
                          <Button
                            size="small"
                            color="success"
                            variant="contained"
                            onClick={() => {
                              setSelectedConnector(con);
                              setActivateModalOpen(true);
                            }}
                          >
                            Activate
                          </Button>
                        </RowAction>
                        <RowAction allowed={con.status === 'ACTIVE'} action="connector.manage">
                          <Button
                            size="small"
                            color="warning"
                            variant="outlined"
                            onClick={() => {
                              setSelectedConnector(con);
                              setTargetStatus('SUSPENDED');
                              setStatusModalOpen(true);
                            }}
                          >
                            Suspend
                          </Button>
                        </RowAction>
                        <RowAction allowed={con.status === 'SUSPENDED'} action="connector.manage">
                          <Button
                            size="small"
                            color="primary"
                            variant="outlined"
                            onClick={() => {
                              setSelectedConnector(con);
                              setActivateModalOpen(true);
                            }}
                          >
                            Reinstate
                          </Button>
                        </RowAction>
                      </Stack>
                    ),
                  },
                ]}
              />
            ) : (
              <Alert severity="info">No connectors found matching filter criteria.</Alert>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 1: Attribution Requests (SOD-09) */}
      {activeMainTab === 1 && (
        <Card variant="outlined" sx={{ borderRadius: 2 }}>
          <CardContent sx={{ p: 3 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Box>
                <Typography variant="h6" fontWeight={700}>
                  Referral Change Requests
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Enforces SOD-09: Requester cannot approve their own change request. Reassignment executes
                  through security-definer function.
                </Typography>
              </Box>
              <Can action="connector.attribution_change">
                <Button
                  variant="contained"
                  color="primary"
                  size="small"
                  onClick={() => setReassignModalOpen(true)}
                >
                  + Request referral change
                </Button>
              </Can>
            </Stack>

            {attributionRequestsQuery.isLoading ? (
              <CircularProgress size={24} />
            ) : attributionRequestsQuery.data && attributionRequestsQuery.data.length > 0 ? (
              <DataTable<(typeof attributionRequestsQuery.data)[number]>
                dataTestId="con.table.attribution"
                data={attributionRequestsQuery.data}
                keyExtractor={(req) => req.id}
                columns={[
                  { id: 'lead', header: 'Lead', render: (req) => <LeadName id={req.leadId} linkToLead /> },
                  {
                    id: 'previous',
                    header: 'Previous Connector',
                    render: (req) => <ConnectorName id={req.previousConnectorId} fallback="None (Organic)" />,
                  },
                  {
                    id: 'proposed',
                    header: 'Proposed Connector',
                    render: (req) => (
                      <ConnectorName id={req.proposedConnectorId} typographyProps={{ fontWeight: 600 }} />
                    ),
                  },
                  { id: 'reason', header: 'Reason', render: (req) => req.reason },
                  {
                    id: 'status',
                    header: 'Status',
                    render: (req) => (
                      <Chip
                        label={req.status}
                        color={STATUS_COLORS[req.status] || 'default'}
                        size="small"
                        sx={{ fontWeight: 600 }}
                      />
                    ),
                  },
                  {
                    id: 'requester',
                    header: 'Requester',
                    render: (req) => (
                      <Box>
                        <UserName
                          id={req.requesterId}
                          typographyProps={{ fontWeight: 600, variant: 'body2' }}
                        />
                      </Box>
                    ),
                  },
                  {
                    id: 'actions',
                    header: 'Actions',
                    align: 'right',
                    render: (req) => (
                      <RowAction allowed={req.status === 'PENDING'}>
                        <Button
                          size="small"
                          color="success"
                          variant="contained"
                          onClick={() =>
                            approveAttributionMutation.mutate({
                              id: req.id,
                              lockVersion: req.lockVersion,
                            })
                          }
                        >
                          Approve (SOD-09)
                        </Button>
                      </RowAction>
                    ),
                  },
                ]}
              />
            ) : (
              <Alert severity="info">No referral change requests pending.</Alert>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: Disputes & Duplicate Referrals */}
      {/* TAB 3: partners who signed up from an invite link (F-09) */}
      {activeMainTab === 3 && canSeeSignups && (
        <Card variant="outlined" sx={{ borderRadius: 2 }}>
          <CardContent sx={{ p: 3 }}>
            <PartnerSignupQueue onOpenConnector={openConnectorById} />
          </CardContent>
        </Card>
      )}
      <InvitePartnerDialog open={inviteOpen} onClose={() => setInviteOpen(false)} />

      {activeMainTab === 2 && (
        <Card variant="outlined" sx={{ borderRadius: 2 }}>
          <CardContent sx={{ p: 3 }}>
            <Box sx={{ mb: 2 }}>
              <Typography variant="h6" fontWeight={700}>
                Referral disputes
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Triggered automatically by DecisionPort `DK-lead.duplicate` returning `ATTRIBUTION_CONFLICT`.
              </Typography>
            </Box>

            {disputesQuery.isLoading ? (
              <CircularProgress size={24} />
            ) : disputesQuery.data && disputesQuery.data.length > 0 ? (
              <DataTable<(typeof disputesQuery.data)[number]>
                dataTestId="con.table.disputes"
                data={disputesQuery.data}
                keyExtractor={(disp) => disp.id}
                columns={[
                  { id: 'lead', header: 'Lead', render: (disp) => <LeadName id={disp.leadId} linkToLead /> },
                  {
                    id: 'claimants',
                    header: 'Claimant Connectors',
                    render: (disp) => (
                      <Stack spacing={0.5}>
                        {disp.claimantConnectorIds.map((cid) => (
                          <Box key={cid}>
                            <ConnectorName id={cid} typographyProps={{ fontWeight: 600, variant: 'body2' }} />
                            <Typography
                              variant="caption"
                              sx={{ fontFamily: 'monospace', color: 'text.secondary', display: 'block' }}
                            >
                              {cid}
                            </Typography>
                          </Box>
                        ))}
                      </Stack>
                    ),
                  },
                  {
                    id: 'resolution',
                    header: 'Resolution',
                    render: (disp) => disp.resolution || 'Waiting for decision',
                  },
                  {
                    id: 'winner',
                    header: 'Winner Connector',
                    render: (disp) =>
                      disp.resolvedConnectorId ? (
                        <Box>
                          <ConnectorName
                            id={disp.resolvedConnectorId}
                            typographyProps={{ fontWeight: 600, variant: 'body2' }}
                          />
                        </Box>
                      ) : (
                        <NotSet />
                      ),
                  },
                  {
                    id: 'status',
                    header: 'Status',
                    render: (disp) => (
                      <Chip
                        label={disp.status}
                        color={STATUS_COLORS[disp.status] || 'default'}
                        size="small"
                        sx={{ fontWeight: 600 }}
                      />
                    ),
                  },
                  {
                    id: 'actions',
                    header: 'Actions',
                    align: 'right',
                    render: (disp) => (
                      <RowAction allowed={disp.status !== 'RESOLVED'} action="connector.dispute_resolve">
                        <Button
                          size="small"
                          color="primary"
                          variant="contained"
                          onClick={() => {
                            setSelectedDispute(disp);
                            setDisputeModalOpen(true);
                          }}
                        >
                          Decide
                        </Button>
                      </RowAction>
                    ),
                  },
                ]}
              />
            ) : (
              <Alert severity="info">No active referral disputes found.</Alert>
            )}
          </CardContent>
        </Card>
      )}

      {/* Dialog: Create Connector */}
      <Dialog open={createModalOpen} onClose={() => setCreateModalOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Add New Connector</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <FormControl fullWidth size="small">
              <InputLabel id="connector-connector-entity-type">Connector Entity Type</InputLabel>
              <Select
                labelId="connector-connector-entity-type"
                value={newConnector.connectorType}
                label="Connector Entity Type"
                onChange={(e) =>
                  setNewConnector({ ...newConnector, connectorType: e.target.value as ConnectorType })
                }
              >
                <MenuItem value="INDIVIDUAL">Individual Agent</MenuItem>
                <MenuItem value="PROPRIETORSHIP">Proprietorship Firm</MenuItem>
                <MenuItem value="PARTNERSHIP">Partnership Firm</MenuItem>
                <MenuItem value="PVT_LTD">Private Limited Company</MenuItem>
                <MenuItem value="LLP">Limited Liability Partnership (LLP)</MenuItem>
              </Select>
            </FormControl>
            <TextField
              size="small"
              label={
                newConnector.connectorType === 'INDIVIDUAL' ? 'Full name (as on PAN)' : 'Legal Entity Name'
              }
              required
              value={newConnector.legalName}
              onChange={(e) => setNewConnector({ ...newConnector, legalName: e.target.value })}
              inputProps={{ 'data-testid': 'connectors.create.legal-name' }}
            />
            {newConnector.connectorType !== 'INDIVIDUAL' && (
              <TextField
                size="small"
                label="Contact Person"
                required
                value={newConnector.contactPerson}
                onChange={(e) => setNewConnector({ ...newConnector, contactPerson: e.target.value })}
                inputProps={{ 'data-testid': 'connectors.create.contact-person' }}
              />
            )}
            <Grid container spacing={2}>
              <Grid item xs={6}>
                <TextField
                  size="small"
                  fullWidth
                  label="Mobile"
                  placeholder="9876543210"
                  required
                  value={newConnector.mobileE164}
                  onChange={(e) => setNewConnector({ ...newConnector, mobileE164: e.target.value })}
                  onBlur={(e) =>
                    setNewConnector({ ...newConnector, mobileE164: withCountryCode(e.target.value) })
                  }
                />
              </Grid>
              <Grid item xs={6}>
                <TextField
                  size="small"
                  fullWidth
                  label="Email"
                  type="email"
                  required
                  value={newConnector.email}
                  onChange={(e) => setNewConnector({ ...newConnector, email: e.target.value })}
                />
              </Grid>
            </Grid>
            <TextField
              size="small"
              label="Permanent Account Number (PAN)"
              placeholder="ABCDE1234F"
              required
              value={newConnector.pan}
              onChange={(e) => setNewConnector({ ...newConnector, pan: e.target.value.toUpperCase() })}
              helperText="Encrypted via AES-256-GCM. Never logged or stored plaintext."
            />
            <UserSelect
              value={newConnector.relationshipOwnerUserId ?? null}
              onChange={(id) =>
                setNewConnector({ ...newConnector, relationshipOwnerUserId: id ?? undefined })
              }
              label="Relationship manager (internal staff)"
              helperText="The relationship manager who answers for this partner."
              staffOnly
              roleCode="ROLE-RM"
              required
              data-testid="connector-form.owner"
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={inviteAfterSave}
                  onChange={(e) => setInviteAfterSave(e.target.checked)}
                  data-testid="connector-form.invite-after-save"
                />
              }
              label="Invite a portal user after saving"
            />
            <ConnectorShareField value={newShare} onChange={setNewShare} />
            {inviteAfterSave && (
              <>
                <Typography variant="caption" color="text.secondary">
                  The portal user is an external person at the connector, not the relationship manager. They
                  receive an e-mail to set a password; no password is entered here.
                </Typography>
                <TextField
                  size="small"
                  label="Portal user's full name"
                  required
                  value={initialInvite.displayName}
                  onChange={(e) => setInitialInvite({ ...initialInvite, displayName: e.target.value })}
                  error={!!initialInvite.displayName && !!invitationErrors(initialInvite).displayName}
                />
                <TextField
                  size="small"
                  label="Portal user's email"
                  type="email"
                  required
                  value={initialInvite.email}
                  onChange={(e) => setInitialInvite({ ...initialInvite, email: e.target.value })}
                  error={!!initialInvite.email && !!invitationErrors(initialInvite).email}
                />
                <TextField
                  size="small"
                  label="Portal user's mobile (optional)"
                  value={initialInvite.mobileE164 ?? ''}
                  onChange={(e) => setInitialInvite({ ...initialInvite, mobileE164: e.target.value })}
                  onBlur={(e) =>
                    setInitialInvite({ ...initialInvite, mobileE164: withCountryCode(e.target.value) })
                  }
                  error={!!invitationErrors(initialInvite).mobileE164}
                />
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateModalOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={
              createConnectorMutation.isPending ||
              !newConnector.legalName ||
              !newConnector.pan ||
              !newConnector.email ||
              !newConnector.relationshipOwnerUserId ||
              shareError(newShare) !== null ||
              (inviteAfterSave && Object.keys(invitationErrors(initialInvite)).length > 0)
            }
            onClick={() => {
              // The relationship manager is chosen, never defaulted to whoever opens the form: the server requires an active staff owner.
              createConnectorMutation.mutate({
                ...newConnector,
                ...connectorNames(newConnector),
                ...sharePayload(newShare),
                primaryBranchId: newConnector.primaryBranchId || me.data?.primaryBranchId,
              } as CreateConnectorInput);
            }}
          >
            Create (Draft)
          </Button>
        </DialogActions>
      </Dialog>

      {/* Dialog: Request Reattribution */}
      <Dialog open={reassignModalOpen} onClose={() => setReassignModalOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Request referral change</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <LeadSelect
              size="small"
              label="Lead"
              required
              value={attributionInput.leadId}
              onChange={(id) => setAttributionInput({ ...attributionInput, leadId: id ?? '' })}
            />
            <ConnectorSelect
              size="small"
              label="Proposed Connector"
              required
              value={attributionInput.proposedConnectorId}
              onChange={(id) => setAttributionInput({ ...attributionInput, proposedConnectorId: id ?? '' })}
            />
            <TextField
              size="small"
              label="Justification Reason"
              multiline
              rows={3}
              required
              value={attributionInput.reason}
              onChange={(e) => setAttributionInput({ ...attributionInput, reason: e.target.value })}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReassignModalOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={
              !attributionInput.leadId || !attributionInput.proposedConnectorId || !attributionInput.reason
            }
            onClick={() =>
              createAttributionMutation.mutate(attributionInput as CreateAttributionChangeRequestInput)
            }
          >
            Submit Request
          </Button>
        </DialogActions>
      </Dialog>

      {/* Dialog: Adjudicate Dispute */}
      <Dialog open={disputeModalOpen} onClose={() => setDisputeModalOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Decide referral dispute</DialogTitle>
        <DialogContent>
          {selectedDispute && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2">
                <strong>Lead:</strong> <LeadName id={selectedDispute.leadId} linkToLead />
              </Typography>
              <Typography variant="body2">
                <strong>Claimants:</strong> {selectedDispute.claimantConnectorIds.join(', ')}
              </Typography>
              <FormControl fullWidth size="small">
                <InputLabel id="connector-resolution-finding">Resolution Finding</InputLabel>
                <Select
                  labelId="connector-resolution-finding"
                  value={disputeResolutionInput.resolution}
                  label="Resolution Finding"
                  onChange={(e) =>
                    setDisputeResolutionInput({
                      ...disputeResolutionInput,
                      resolution: e.target.value as any,
                    })
                  }
                >
                  <MenuItem value="ATTRIBUTED_TO_CLAIMANT">Give referral credit to this partner</MenuItem>
                  <MenuItem value="ATTRIBUTED_TO_FIRST">Retain First Direct Connector</MenuItem>
                  <MenuItem value="SPLIT_COMMISSION">Split Commission Split Model</MenuItem>
                  <MenuItem value="DISMISSED_ORGANIC">Dismiss: the customer came directly</MenuItem>
                </Select>
              </FormControl>
              <ConnectorSelect
                size="small"
                label="Winning Connector (if applicable)"
                value={disputeResolutionInput.resolvedConnectorId || null}
                onChange={(id) =>
                  setDisputeResolutionInput({
                    ...disputeResolutionInput,
                    resolvedConnectorId: id,
                  })
                }
              />
              <TextField
                size="small"
                label="Decision notes"
                multiline
                rows={3}
                required
                value={disputeResolutionInput.resolutionNotes}
                onChange={(e) =>
                  setDisputeResolutionInput({
                    ...disputeResolutionInput,
                    resolutionNotes: e.target.value,
                  })
                }
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDisputeModalOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="success"
            disabled={!disputeResolutionInput.resolutionNotes}
            onClick={() => {
              if (selectedDispute) {
                resolveDisputeMutation.mutate({
                  id: selectedDispute.id,
                  lockVersion: selectedDispute.lockVersion,
                  data: disputeResolutionInput as ResolveAttributionDisputeInput,
                });
              }
            }}
          >
            Submit Ruling
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
