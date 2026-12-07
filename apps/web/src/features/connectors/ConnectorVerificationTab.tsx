// Connector verification: the status, the connector's KYC (owner decision 2026-12-07, option A; migration 0169) and the decisions recorded
// against it. The KYC is three steps: staff record the connector's consent to its KYC check (given with the onboarding agreement), record
// the check against that consent (a verification with subject CONNECTOR), and a different user activates the connector on a VERIFIED
// check. A failed check is recorded with the result REJECTED or FLAGGED; there is no separate reject button.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConnectorActivityResource, ConnectorKycConsent, ConnectorResource } from '@dsa/contracts';
import { ApiError, apiFetch, errorText, newIdempotencyKey } from '../../api/client';
import { DataTable, StatusBadge, type ColumnDef } from '../../ui';
import { UserName } from '../../shell/display';
import { activityLabel, verificationHistory } from './connector-workspace-model';
import {
  checkBody,
  checkFormErrors,
  consentBody,
  consentFormErrors,
  CONSENT_CHANNEL_OPTIONS,
  emptyCheckForm,
  emptyConsentForm,
  KYC_CHECK_OPTIONS,
  KYC_RESULT_OPTIONS,
  KYC_STEP_TEXT,
  kycStep,
  type KycCheckForm,
  type KycCheckRow,
  type KycConsentForm,
} from './connector-kyc-model';

/** The states from which the activation action is offered. The API also accepts activation of a suspended connector; the page does not offer it. */
const ACTIVATABLE = ['DRAFT', 'PENDING_VERIFICATION'];
const label = (options: readonly { value: string; label: string }[], value: string) =>
  options.find((o) => o.value === value)?.label ?? value;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN') : '—');

export function ConnectorVerificationTab({
  connector,
  canManage,
  canRecordCheck = false,
  canReadChecks = false,
  onActivate,
}: {
  connector: ConnectorResource;
  /** connector.manage: activation and the KYC consent. */
  canManage: boolean;
  /** verification.perform: records the KYC check. */
  canRecordCheck?: boolean;
  /** verification.read: lists the recorded checks. */
  canReadChecks?: boolean;
  onActivate: () => void;
}) {
  const queryClient = useQueryClient();
  const now = new Date();

  const activity = useQuery<{ items: ConnectorActivityResource[] }>({
    queryKey: ['connector-activity', connector.id],
    queryFn: () =>
      apiFetch<{ items: ConnectorActivityResource[] }>(`/v1/connectors/${connector.id}/activity?limit=100`),
  });
  // 404 means the connector has no active consent yet: a state, not an error.
  const consent = useQuery<ConnectorKycConsent | null>({
    queryKey: ['connector-kyc-consent', connector.id],
    queryFn: async () => {
      try {
        return await apiFetch<ConnectorKycConsent>(`/v1/connectors/${connector.id}/kyc-consent`);
      } catch (err) {
        if (err instanceof ApiError && err.httpStatus === 404) return null;
        throw err;
      }
    },
  });
  const checks = useQuery<KycCheckRow[]>({
    queryKey: ['connector-kyc-checks', connector.id],
    // Whoever may activate the connector reads its checks from the connector route (no verification.read needed); others use the list.
    queryFn: async () =>
      (
        await apiFetch<{ data: KycCheckRow[] }>(
          canManage
            ? `/v1/connectors/${encodeURIComponent(connector.id)}/kyc-checks`
            : `/v1/verifications?subjectType=CONNECTOR&subjectId=${encodeURIComponent(connector.id)}&limit=200`,
        )
      ).data,
    enabled: canReadChecks || canManage,
  });

  const refresh = () => {
    for (const key of ['connector-kyc-consent', 'connector-kyc-checks', 'connector-activity']) {
      void queryClient.invalidateQueries({ queryKey: [key, connector.id] });
    }
    // The activation dialog lists the passed checks from this query.
    void queryClient.invalidateQueries({ queryKey: ['verifications'] });
  };

  const [consentOpen, setConsentOpen] = React.useState(false);
  const [consentForm, setConsentForm] = React.useState<KycConsentForm>(emptyConsentForm);
  const [consentKey, setConsentKey] = React.useState('');
  const [consentTouched, setConsentTouched] = React.useState(false);
  const recordConsent = useMutation({
    meta: { successMessage: 'KYC consent recorded.' },
    mutationFn: () =>
      apiFetch<ConnectorKycConsent>(`/v1/connectors/${connector.id}/kyc-consent`, {
        method: 'POST',
        idempotencyKey: consentKey,
        body: consentBody(consentForm),
      }),
    onSuccess: () => {
      setConsentOpen(false);
      refresh();
    },
  });

  const [checkOpen, setCheckOpen] = React.useState(false);
  const [checkForm, setCheckForm] = React.useState<KycCheckForm>(emptyCheckForm);
  const [checkKey, setCheckKey] = React.useState('');
  const [checkTouched, setCheckTouched] = React.useState(false);
  const recordCheck = useMutation({
    meta: { successMessage: 'KYC check recorded.' },
    mutationFn: (consentId: string) =>
      apiFetch(`/v1/verifications`, {
        method: 'POST',
        idempotencyKey: checkKey,
        body: checkBody(connector.id, consentId, checkForm),
      }),
    onSuccess: () => {
      setCheckOpen(false);
      refresh();
    },
  });

  const activeConsent = consent.data ?? null;
  const step = kycStep(connector.status, activeConsent, checks.data ?? [], now);
  const history = verificationHistory(activity.data?.items ?? []);
  const canActivate = canManage && ACTIVATABLE.includes(connector.status);
  const canAddConsent =
    canManage && connector.status !== 'TERMINATED' && !activeConsent && !consent.isLoading;
  const canAddCheck = canRecordCheck && !!activeConsent && connector.status !== 'TERMINATED';
  const consentErrors = consentFormErrors(consentForm, now);
  const checkErrors = checkFormErrors(checkForm, now);

  const openConsent = () => {
    setConsentForm(emptyConsentForm());
    setConsentKey(newIdempotencyKey());
    setConsentTouched(false);
    recordConsent.reset();
    setConsentOpen(true);
  };
  const openCheck = () => {
    setCheckForm(emptyCheckForm());
    setCheckKey(newIdempotencyKey());
    setCheckTouched(false);
    recordCheck.reset();
    setCheckOpen(true);
  };
  // A changed form is a new request; the same form sent again (a retry) keeps its key.
  const editConsent = (patch: Partial<KycConsentForm>) => {
    setConsentForm((f) => ({ ...f, ...patch }));
    setConsentKey(newIdempotencyKey());
  };
  const editCheck = (patch: Partial<KycCheckForm>) => {
    setCheckForm((f) => ({ ...f, ...patch }));
    setCheckKey(newIdempotencyKey());
  };

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={2} alignItems="center">
        <Typography variant="subtitle1" fontWeight={700}>
          Current status
        </Typography>
        <StatusBadge
          status={
            connector.status === 'ACTIVE'
              ? 'success'
              : connector.status === 'SUSPENDED'
                ? 'danger'
                : 'neutral'
          }
          label={connector.status}
        />
      </Stack>

      {connector.status !== 'TERMINATED' && (
        <Alert severity={step === 'DONE' ? 'success' : 'info'} data-testid="con.kyc.step">
          {KYC_STEP_TEXT[step]}
        </Alert>
      )}

      <Typography variant="subtitle2" fontWeight={700}>
        KYC consent
      </Typography>
      {consent.isLoading ? (
        <CircularProgress size={24} />
      ) : consent.isError ? (
        <Alert severity="error">{errorText(consent.error)}</Alert>
      ) : activeConsent ? (
        <Box data-testid="con.kyc.consent">
          <Typography variant="body2">
            Given by {label(CONSENT_CHANNEL_OPTIONS, activeConsent.channel).toLowerCase()} under notice{' '}
            {activeConsent.noticeVersion}, recorded {day(activeConsent.capturedAt)}
            {activeConsent.expiresAt ? `, valid until ${day(activeConsent.expiresAt)}` : ''}.
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Evidence: {activeConsent.evidenceRef ?? '—'}
          </Typography>
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary" data-testid="con.kyc.no-consent">
          No KYC consent is recorded for this connector.
        </Typography>
      )}

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button
          variant="outlined"
          disabled={!canAddConsent}
          onClick={openConsent}
          data-testid="con.kyc.record-consent"
        >
          Record KYC consent
        </Button>
        <Button
          variant="outlined"
          disabled={!canAddCheck}
          onClick={openCheck}
          title={!activeConsent ? 'Record the KYC consent first.' : undefined}
          data-testid="con.kyc.record-check"
        >
          Record KYC check
        </Button>
        <Button
          variant="contained"
          disabled={!canActivate}
          onClick={onActivate}
          data-testid="con.verification.activate"
        >
          Activate on a verified check
        </Button>
      </Stack>
      {!canManage && (
        <Typography variant="body2" color="text.secondary">
          Recording the consent and activating need connector.manage. You can see the history below.
        </Typography>
      )}
      {canManage && !canRecordCheck && (
        <Typography variant="body2" color="text.secondary">
          Recording a KYC check needs verification.perform.
        </Typography>
      )}

      <Typography variant="subtitle2" fontWeight={700}>
        KYC checks
      </Typography>
      {!(canReadChecks || canManage) ? (
        <Typography variant="body2" color="text.secondary">
          Reading the checks needs verification.read.
        </Typography>
      ) : checks.isLoading ? (
        <CircularProgress size={24} />
      ) : checks.isError ? (
        <Alert severity="error">{errorText(checks.error)}</Alert>
      ) : (
        <Box>
          <DataTable<KycCheckRow>
            dataTestId="con.table.kyc-checks"
            data={checks.data ?? []}
            columns={[
              { id: 'when', header: 'When', render: (c) => new Date(c.performedAt).toLocaleString('en-IN') },
              { id: 'check', header: 'Check', render: (c) => label(KYC_CHECK_OPTIONS, c.checkType) },
              { id: 'result', header: 'Result', render: (c) => label(KYC_RESULT_OPTIONS, c.result) },
              {
                id: 'seen',
                header: 'What was seen',
                render: (c) => c.minimalResult?.statusDescription ?? '—',
              },
              { id: 'masked', header: 'Identifier', render: (c) => c.minimalResult?.maskedIdentifier ?? '—' },
              { id: 'valid', header: 'Valid until', render: (c) => day(c.validityExpiresAt) },
              {
                id: 'by',
                header: 'Recorded by',
                render: (c) => <UserName id={c.performedBy} fallback="Name not available" />,
              },
            ]}
            keyExtractor={(c) => c.id}
            emptyMessage="No KYC check is recorded for this connector yet."
          />
        </Box>
      )}

      <Typography variant="subtitle2" fontWeight={700}>
        Verification history
      </Typography>
      {activity.isLoading ? (
        <CircularProgress size={24} />
      ) : activity.isError ? (
        <Alert severity="error">{errorText(activity.error)}</Alert>
      ) : (
        <Box>
          <DataTable<ConnectorActivityResource>
            dataTestId="con.table.verification-history"
            data={history}
            columns={[
              { id: 'when', header: 'When', render: (h) => new Date(h.occurredAt).toLocaleString('en-IN') },
              {
                id: 'what',
                header: 'Decision',
                render: (h) => activityLabel(h.action),
              } as ColumnDef<ConnectorActivityResource>,
              { id: 'by', header: 'By', render: (h) => h.actorName ?? h.actorId },
              { id: 'reason', header: 'Reason', render: (h) => h.reason ?? '—' },
            ]}
            keyExtractor={(h) => h.id}
            emptyMessage="No verification decisions are recorded for this connector yet."
          />
        </Box>
      )}

      <Dialog open={consentOpen} onClose={() => setConsentOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Record KYC consent</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              The connector's consent to the KYC check of their PAN, identity and address, usually signed with
              the onboarding agreement.
            </Typography>
            <TextField
              select
              label="How it was given"
              value={consentForm.channel}
              onChange={(e) => editConsent({ channel: e.target.value })}
              inputProps={{ 'data-testid': 'con.kyc.consent-channel' }}
            >
              {CONSENT_CHANNEL_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {o.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Consent notice version"
              value={consentForm.noticeVersion}
              onChange={(e) => editConsent({ noticeVersion: e.target.value })}
              error={consentTouched && !!consentErrors.noticeVersion}
              helperText={
                (consentTouched && consentErrors.noticeVersion) || 'The version of the consent text signed.'
              }
              inputProps={{ 'data-testid': 'con.kyc.consent-notice' }}
            />
            <TextField
              label="Evidence reference"
              value={consentForm.evidenceRef}
              onChange={(e) => editConsent({ evidenceRef: e.target.value })}
              error={consentTouched && !!consentErrors.evidenceRef}
              helperText={
                (consentTouched && consentErrors.evidenceRef) ||
                'Where the signed consent is kept, for example the agreement file name. No identity numbers.'
              }
              inputProps={{ 'data-testid': 'con.kyc.consent-evidence' }}
            />
            <TextField
              type="date"
              label="Valid until (optional)"
              value={consentForm.expiresOn}
              onChange={(e) => editConsent({ expiresOn: e.target.value })}
              error={consentTouched && !!consentErrors.expiresOn}
              helperText={consentTouched && consentErrors.expiresOn}
              InputLabelProps={{ shrink: true }}
              inputProps={{ 'data-testid': 'con.kyc.consent-expiry' }}
            />
            {recordConsent.isError && <Alert severity="error">{errorText(recordConsent.error)}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConsentOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={recordConsent.isPending}
            data-testid="con.kyc.consent-submit"
            onClick={() => {
              setConsentTouched(true);
              if (Object.keys(consentErrors).length === 0) recordConsent.mutate();
            }}
          >
            Record consent
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={checkOpen} onClose={() => setCheckOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Record KYC check</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Recorded against the connector's KYC consent. The connector is activated on a Verified check by
              a different user from the one who records it.
            </Typography>
            <Stack direction="row" spacing={2}>
              <TextField
                select
                fullWidth
                label="Check"
                value={checkForm.checkType}
                onChange={(e) => editCheck({ checkType: e.target.value })}
                inputProps={{ 'data-testid': 'con.kyc.check-type' }}
              >
                {KYC_CHECK_OPTIONS.map((o) => (
                  <MenuItem key={o.value} value={o.value}>
                    {o.label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                fullWidth
                label="Result"
                value={checkForm.result}
                onChange={(e) => editCheck({ result: e.target.value })}
                inputProps={{ 'data-testid': 'con.kyc.check-result' }}
              >
                {KYC_RESULT_OPTIONS.map((o) => (
                  <MenuItem key={o.value} value={o.value}>
                    {o.label}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
            <TextField
              label="What was checked and seen"
              value={checkForm.statusDescription}
              onChange={(e) => editCheck({ statusDescription: e.target.value })}
              error={checkTouched && !!checkErrors.statusDescription}
              helperText={
                (checkTouched && checkErrors.statusDescription) ||
                'For example: PAN card seen, name matches the agreement.'
              }
              inputProps={{ 'data-testid': 'con.kyc.check-description' }}
            />
            <TextField
              label="Masked identifier (optional)"
              value={checkForm.maskedIdentifier}
              onChange={(e) => editCheck({ maskedIdentifier: e.target.value })}
              error={checkTouched && !!checkErrors.maskedIdentifier}
              helperText={
                (checkTouched && checkErrors.maskedIdentifier) || 'Masked only, for example XXXXXX1234.'
              }
              inputProps={{ 'data-testid': 'con.kyc.check-masked' }}
            />
            <TextField
              label="Evidence reference"
              value={checkForm.evidenceRef}
              onChange={(e) => editCheck({ evidenceRef: e.target.value })}
              error={checkTouched && !!checkErrors.evidenceRef}
              helperText={
                (checkTouched && checkErrors.evidenceRef) ||
                'Where the copy you checked is kept. No identity numbers.'
              }
              inputProps={{ 'data-testid': 'con.kyc.check-evidence' }}
            />
            <TextField
              type="date"
              label="Valid until (optional)"
              value={checkForm.validUntil}
              onChange={(e) => editCheck({ validUntil: e.target.value })}
              error={checkTouched && !!checkErrors.validUntil}
              helperText={checkTouched && checkErrors.validUntil}
              InputLabelProps={{ shrink: true }}
              inputProps={{ 'data-testid': 'con.kyc.check-valid-until' }}
            />
            <TextField
              label="Notes (optional)"
              multiline
              minRows={2}
              value={checkForm.notes}
              onChange={(e) => editCheck({ notes: e.target.value })}
              error={checkTouched && !!checkErrors.notes}
              helperText={checkTouched && checkErrors.notes}
              inputProps={{ 'data-testid': 'con.kyc.check-notes' }}
            />
            {recordCheck.isError && <Alert severity="error">{errorText(recordCheck.error)}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCheckOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={recordCheck.isPending || !activeConsent}
            data-testid="con.kyc.check-submit"
            onClick={() => {
              setCheckTouched(true);
              if (activeConsent && Object.keys(checkErrors).length === 0)
                recordCheck.mutate(activeConsent.consentId);
            }}
          >
            Record check
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
