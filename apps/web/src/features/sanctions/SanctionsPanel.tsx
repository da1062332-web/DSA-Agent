// apps/web/src/features/sanctions/SanctionsPanel.tsx — owner: Dev 3 (MOD-SND UI)
import { useQuery } from '@tanstack/react-query';
import { statusTag } from '../../ui/status-words';
import { getChecklist } from '../documents/api';
import { readable } from '../documents/model';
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
  FormControlLabel,
  Grid,
  MenuItem,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { DataTable, PageHeader } from '../../ui';
import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { useMe } from '../../api/useMe';
import { Can } from '../../shell/Can';
import { sanctionsApi } from './api';
import { ApplicationName, LenderName } from '../../shell/display';
import type {
  DisbursementTranche,
  RateType,
  RecordSanctionInput,
  RecordTrancheInput,
  Sanction,
  VerifyTrancheInput,
  VoidTrancheInput,
} from './types';
import { KfsReceiptCard } from './KfsReceiptCard';
import { PostSanctionTab } from './PostSanctionTab';
import { RowAction } from '../../shell/RowAction';

/**
 * DEF-R11-07: a YYYY-MM-DD date shown as "5 Dec 2026", read in local time so it never moves a day. Anything else
 * (an older API answer with a timestamp) is shown as it came rather than guessed at.
 */
function formatDateOnly(value: string | null | undefined): string {
  if (!value) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return value;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

interface SanctionsPanelProps {
  lenderCaseId?: string;
  currentUserId?: string;
}

export const SanctionsPanel: React.FC<SanctionsPanelProps> = ({
  lenderCaseId: propLenderCaseId,
  currentUserId: propCurrentUserId,
}) => {
  // SOD-04 (verified_by <> recorded_by) needs the signed-in user; the route renders the panel without the prop.
  const me = useMe();
  const currentUserId = propCurrentUserId ?? me.data?.id;
  const { lenderCaseId: paramLenderCaseId } = useParams<{ lenderCaseId?: string }>();
  const [searchParams] = useSearchParams();
  const queryLenderCaseId = searchParams.get('lenderCaseId');
  const [inputCaseId, setInputCaseId] = useState('');

  const lenderCaseId = propLenderCaseId || paramLenderCaseId || queryLenderCaseId || inputCaseId;
  const [sanctions, setSanctions] = useState<Sanction[]>([]);
  const [tranches, setTranches] = useState<DisbursementTranche[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Dialog visibility states
  const [sanctionDialogOpen, setSanctionDialogOpen] = useState<boolean>(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState<boolean>(false);
  const [trancheDialogOpen, setTrancheDialogOpen] = useState<boolean>(false);
  const [verifyDialogOpen, setVerifyDialogOpen] = useState<boolean>(false);
  const [exceptionDialogOpen, setExceptionDialogOpen] = useState<boolean>(false);
  const [voidDialogOpen, setVoidDialogOpen] = useState<boolean>(false);
  const [selectedTranche, setSelectedTranche] = useState<DisbursementTranche | null>(null);

  // Sanction form. DEF-R11-06: a new sanction starts blank (0 renders as an empty field) and takes the amount and
  // tenure from the application; nothing is pre-filled with figures that belong to no file.
  const blankSanctionForm = (): RecordSanctionInput & { conditionsText?: string } => ({
    amount: 0,
    tenureMonths: 0,
    rateValue: 0,
    rateType: 'FLOATING' as RateType,
    benchmarkText: '',
    feesText: '',
    conditionsText: '',
    sanctionDate: new Date().toISOString().slice(0, 10),
    validUntil: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
    letterDocumentId: '',
  });
  const [sanctionForm, setSanctionForm] = useState<RecordSanctionInput & { conditionsText?: string }>(
    blankSanctionForm,
  );

  // Payout proof is picked from the documents uploaded to this case's application; the server accepts nothing else.
  const proofs = useQuery({
    queryKey: ['payout-proofs', lenderCaseId],
    enabled: trancheDialogOpen && !!lenderCaseId,
    queryFn: async () => {
      const lc = await apiFetch<{ applicationId: string }>(
        `/v1/lender-cases/${encodeURIComponent(lenderCaseId)}`,
      );
      return (await getChecklist(lc.applicationId)).data.filter((item) => item.documentId);
    },
  });

  /** Fills amount and tenure from the lender case's application; leaves them blank if either read fails. */
  const prefillFromApplication = async (caseId: string) => {
    try {
      const lc = await apiFetch<{ applicationId?: string }>(`/v1/lender-cases/${encodeURIComponent(caseId)}`);
      if (!lc.applicationId) return;
      const app = await apiFetch<{
        requestedAmount?: string | { amount?: string } | null;
        tenureMonths?: number | null;
      }>(`/v1/applications/${encodeURIComponent(lc.applicationId)}`);
      // The application answers requestedAmount as "500000.00"; the money object form is accepted too.
      const requested = app.requestedAmount;
      const amount = Number(typeof requested === 'string' ? requested : (requested?.amount ?? 0));
      setSanctionForm((prev) => ({
        ...prev,
        amount: prev.amount || (Number.isFinite(amount) ? amount : 0),
        tenureMonths: prev.tenureMonths || (app.tenureMonths ?? 0),
      }));
    } catch {
      // Prefill is a convenience: the person types the figures from the sanction letter.
    }
  };

  // Cancel form
  const [cancelReason, setCancelReason] = useState<string>('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Tranche form
  const [trancheForm, setTrancheForm] = useState<RecordTrancheInput>({
    amount: 500000,
    disbursedOn: new Date().toISOString().slice(0, 10),
    evidenceDocumentId: '',
  });

  // Form validation errors
  const [sanctionErrors, setSanctionErrors] = useState<{
    amount?: string;
    tenureMonths?: string;
    rateValue?: string;
    validUntil?: string;
  }>({});
  const [trancheErrors, setTrancheErrors] = useState<{
    amount?: string;
  }>({});

  // Verify form
  const [verifyForm, setVerifyForm] = useState<VerifyTrancheInput>({
    decision: 'VERIFY',
    comment: '',
  });

  // Exception form
  const [exceptionReason, setExceptionReason] = useState<string>('');
  const [exceptionError, setExceptionError] = useState<string | null>(null);
  // Shown inside the verify dialog: the page-level alert sits behind the dialog, so a refusal such as EVIDENCE_MISSING was invisible
  // (role test 2026-12-09, O-04).
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Void form
  const [voidReason, setVoidReason] = useState<string>('');
  const [createReplacement, setCreateReplacement] = useState<boolean>(false);
  const [replacementAmount, setReplacementAmount] = useState<number | ''>('');
  const [replacementDisbursedOn, setReplacementDisbursedOn] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [voidError, setVoidError] = useState<string | null>(null);

  const activeSanction = sanctions.find((s) => s.status === 'ACTIVE') ?? sanctions[sanctions.length - 1];

  const fetchSanctions = async () => {
    if (!lenderCaseId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const res = await sanctionsApi.listSanctions(lenderCaseId);
      setSanctions(res.data);

      const active = res.data.find((s) => s.status === 'ACTIVE') ?? res.data[res.data.length - 1];
      if (active) {
        const trancheRes = await sanctionsApi.listTranches(active.id);
        setTranches(trancheRes.data);
      } else {
        setTranches([]);
      }
    } catch (err: any) {
      setError(err.message ?? 'Failed to load loan approvals');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSanctions();
  }, [lenderCaseId]);

  const handleRecordSanction = async () => {
    if (!lenderCaseId) return;
    const errors: { amount?: string; tenureMonths?: string; rateValue?: string; validUntil?: string } = {};

    if (!sanctionForm.amount || isNaN(sanctionForm.amount) || sanctionForm.amount <= 0) {
      errors.amount = 'Approval amount must be greater than zero.';
    }
    if (!sanctionForm.tenureMonths || isNaN(sanctionForm.tenureMonths) || sanctionForm.tenureMonths <= 0) {
      errors.tenureMonths = 'Tenure must be at least 1 month.';
    }
    if (
      sanctionForm.rateValue === undefined ||
      isNaN(sanctionForm.rateValue) ||
      sanctionForm.rateValue <= 0 ||
      sanctionForm.rateValue > 100
    ) {
      errors.rateValue = 'Interest rate must be between 0.01% and 100%.';
    }
    if (
      sanctionForm.validUntil &&
      sanctionForm.sanctionDate &&
      sanctionForm.validUntil < sanctionForm.sanctionDate
    ) {
      errors.validUntil = 'Valid until date cannot precede the approval date.';
    }

    setSanctionErrors(errors);
    if (Object.keys(errors).length > 0) return;

    try {
      setError(null);
      const conditions = sanctionForm.conditionsText
        ? sanctionForm.conditionsText
            .split('\n')
            .map((c) => c.trim())
            .filter((c) => c.length > 0)
        : [];

      await sanctionsApi.recordSanction(lenderCaseId, {
        amount: Number(sanctionForm.amount),
        tenureMonths: Number(sanctionForm.tenureMonths),
        rateValue: Number(sanctionForm.rateValue),
        rateType: sanctionForm.rateType,
        benchmarkText: sanctionForm.benchmarkText?.trim() || null,
        feesText: sanctionForm.feesText?.trim() || null,
        conditions,
        sanctionDate: sanctionForm.sanctionDate,
        validUntil: sanctionForm.validUntil,
        letterDocumentId: sanctionForm.letterDocumentId?.trim() || null,
      });

      setSanctionDialogOpen(false);
      setSanctionErrors({});
      await fetchSanctions();
    } catch (err: any) {
      setError(err.message ?? 'Failed to record approval');
    }
  };

  const handleCancelSanction = async () => {
    if (!activeSanction) return;
    if (!cancelReason || cancelReason.trim().length < 3) {
      setCancelError('Cancellation reason must be at least 3 characters.');
      return;
    }
    try {
      setError(null);
      setCancelError(null);
      await sanctionsApi.cancelSanction(activeSanction.id, cancelReason.trim());
      setCancelDialogOpen(false);
      setCancelReason('');
      await fetchSanctions();
    } catch (err: any) {
      setError(err.message ?? 'Failed to cancel approval');
    }
  };

  const handleRecordTranche = async () => {
    if (!activeSanction) return;
    const errors: { amount?: string } = {};

    if (!trancheForm.amount || isNaN(trancheForm.amount) || trancheForm.amount <= 0) {
      errors.amount = 'Payout amount must be greater than zero.';
    } else if (trancheForm.amount > remainingSanctionLimit) {
      errors.amount = `Payout amount cannot exceed remaining limit of ₹${remainingSanctionLimit.toLocaleString('en-IN')}.`;
    }
    // DEF-R11-01 / ADR-4D-10: UTR and loan account number are not collected or stored in the MVP.

    setTrancheErrors(errors);
    if (Object.keys(errors).length > 0) return;

    try {
      setError(null);
      await sanctionsApi.recordTranche(activeSanction.id, {
        amount: Number(trancheForm.amount),
        disbursedOn: trancheForm.disbursedOn,
        evidenceDocumentId: trancheForm.evidenceDocumentId?.trim() || null,
      });
      setTrancheDialogOpen(false);
      setTrancheErrors({});
      await fetchSanctions();
    } catch (err: any) {
      setError(err.message ?? 'Failed to record payout');
    }
  };

  const handleVerifyTranche = async () => {
    if (!selectedTranche) return;
    try {
      setError(null);
      setVerifyError(null);
      await sanctionsApi.verifyTranche(selectedTranche.id, verifyForm);
      setVerifyDialogOpen(false);
      await fetchSanctions();
    } catch (err: any) {
      setVerifyError(err.message ?? 'Failed to verify payout');
    }
  };

  const handleApproveException = async () => {
    if (!selectedTranche) return;
    if (!exceptionReason || exceptionReason.trim().length < 5) {
      setExceptionError('Exception reason must be at least 5 characters.');
      return;
    }
    try {
      setError(null);
      setExceptionError(null);
      await sanctionsApi.approveException(selectedTranche.id, { reason: exceptionReason.trim() });
      setExceptionDialogOpen(false);
      setExceptionReason('');
      await fetchSanctions();
    } catch (err: any) {
      setExceptionError(err.message ?? 'Failed to approve exception');
    }
  };

  const handleVoidTranche = async () => {
    if (!selectedTranche) return;
    if (!voidReason || voidReason.trim().length < 5) {
      setVoidError('The reason must be at least 5 characters.');
      return;
    }
    // A ticked replacement with no amount or date would cancel the payout and record nothing in its place.
    if (createReplacement && !(Number(replacementAmount) > 0 && replacementDisbursedOn)) {
      setVoidError('Enter the replacement amount and payout date, or untick the replacement.');
      return;
    }
    try {
      setError(null);
      setVoidError(null);
      const payload: VoidTrancheInput = {
        reason: voidReason.trim(),
        createReplacement,
        replacement:
          createReplacement && replacementAmount
            ? {
                amount: Number(replacementAmount),
                disbursedOn: replacementDisbursedOn,
              }
            : undefined,
      };
      await sanctionsApi.voidTranche(selectedTranche.id, payload);
      setVoidDialogOpen(false);
      setVoidReason('');
      setCreateReplacement(false);
      await fetchSanctions();
    } catch (err: any) {
      // Inside the dialog: an error on the panel behind it is never seen.
      setVoidError(err.message ?? 'Could not cancel payout');
    }
  };

  const totalActiveDisbursed = tranches
    .filter((t) => t.status === 'RECORDED' || t.status === 'VERIFIED')
    .reduce((sum, t) => sum + t.amount, 0);

  const remainingSanctionLimit = activeSanction ? activeSanction.amount - totalActiveDisbursed : 0;

  if (!lenderCaseId) {
    return (
      <Box data-testid="sanctions-panel" sx={{ mt: 2, p: 2 }}>
        <Card variant="outlined" sx={{ p: 4, textAlign: 'center', bgcolor: 'grey.50' }}>
          <Typography variant="h6" fontWeight="bold" mb={1}>
            Loan approvals and payouts
          </Typography>
          <Typography color="text.secondary" mb={3}>
            Please select a banking partner case or enter a Banking Partner Case ID to manage loan approvals
            and payouts:
          </Typography>
          <Stack direction="row" spacing={2} justifyContent="center" maxWidth={400} mx="auto">
            <TextField
              size="small"
              fullWidth
              placeholder="Enter Banking Partner Case ID (e.g. lcs_demo_001)"
              value={inputCaseId}
              onChange={(e) => setInputCaseId(e.target.value)}
            />
          </Stack>
        </Card>
      </Box>
    );
  }

  if (loading) {
    return (
      <Box data-testid="sanctions-panel-loading" display="flex" justifyContent="center" p={4}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box data-testid="sanctions-panel" sx={{ mt: 2 }}>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <PageHeader
        title="Loan approvals and payouts"
        subtitle={
          <Box component="span">
            {activeSanction?.applicationId && (
              <>
                Application ID: <ApplicationName id={activeSanction.applicationId} compact linkToApp />
                {' · '}Banking Partner: <LenderName id={activeSanction.lenderId} />
                {' · '}
              </>
            )}
            Loan approvals, payouts in parts and two-person checks
          </Box>
        }
      />

      {/* Sanction Summary Card */}
      <Card variant="outlined" sx={{ mb: 3 }}>
        <CardContent>
          <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
            <Box>
              <Typography variant="h6" fontWeight="bold">
                Banking Partner Approval Details
              </Typography>
              {activeSanction && (
                <Typography variant="body2" color="text.secondary">
                  Version {activeSanction.version} • Approved on {formatDateOnly(activeSanction.sanctionDate)}{' '}
                  • Source: {activeSanction.source}
                </Typography>
              )}
            </Box>
            <Box display="flex" alignItems="center" gap={1}>
              {activeSanction && (
                <Chip
                  label={statusTag(activeSanction.status)}
                  color={
                    activeSanction.status === 'ACTIVE'
                      ? 'success'
                      : activeSanction.status === 'REVISED'
                        ? 'info'
                        : activeSanction.status === 'CANCELLED'
                          ? 'error'
                          : 'default'
                  }
                  size="small"
                  sx={{ mr: 1 }}
                />
              )}
              <Can action="sanction.record">
                <Stack direction="row" spacing={1}>
                  <Button
                    variant="contained"
                    size="small"
                    onClick={() => {
                      if (!activeSanction) {
                        setSanctionForm(blankSanctionForm());
                        setSanctionErrors({});
                        if (lenderCaseId) void prefillFromApplication(lenderCaseId);
                      }
                      if (activeSanction) {
                        setSanctionForm({
                          amount: activeSanction.amount,
                          tenureMonths: activeSanction.tenureMonths,
                          rateValue: activeSanction.rateValue,
                          rateType: activeSanction.rateType,
                          benchmarkText: activeSanction.benchmarkText ?? '',
                          feesText: activeSanction.feesText ?? '',
                          conditionsText: activeSanction.conditions
                            ? activeSanction.conditions.join('\n')
                            : '',
                          sanctionDate: activeSanction.sanctionDate,
                          validUntil: activeSanction.validUntil,
                          letterDocumentId: activeSanction.letterDocumentId ?? '',
                        });
                      }
                      setSanctionDialogOpen(true);
                    }}
                    data-testid="record-sanction-btn"
                  >
                    {activeSanction ? 'Revise Approval Terms' : 'Record Approval'}
                  </Button>
                  {activeSanction && activeSanction.status === 'ACTIVE' && (
                    <Button
                      variant="outlined"
                      color="error"
                      size="small"
                      onClick={() => setCancelDialogOpen(true)}
                      data-testid="cancel-sanction-btn"
                    >
                      Cancel Approval
                    </Button>
                  )}
                </Stack>
              </Can>
            </Box>
          </Box>

          {activeSanction ? (
            <>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={3}>
                  <Typography variant="caption" color="text.secondary">
                    Approval Amount
                  </Typography>
                  <Typography variant="subtitle1" fontWeight="bold">
                    ₹{activeSanction.amount.toLocaleString('en-IN')}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={3}>
                  <Typography variant="caption" color="text.secondary">
                    Tenure & Rate
                  </Typography>
                  <Typography variant="subtitle1">
                    {activeSanction.tenureMonths} mos @ {activeSanction.rateValue}% ({activeSanction.rateType}
                    )
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={3}>
                  <Typography variant="caption" color="text.secondary">
                    Validity Period
                  </Typography>
                  <Typography variant="subtitle1">
                    Until {formatDateOnly(activeSanction.validUntil)}
                  </Typography>
                </Grid>
                <Grid item xs={12} sm={3}>
                  <Typography variant="caption" color="text.secondary">
                    Remaining Limit
                  </Typography>
                  <Typography variant="subtitle1" fontWeight="bold" color="primary">
                    ₹{remainingSanctionLimit.toLocaleString('en-IN')}
                  </Typography>
                </Grid>
              </Grid>

              {/* Extra Sanction Details: Benchmark, Fees, Letter Doc */}
              {(activeSanction.benchmarkText ||
                activeSanction.feesText ||
                activeSanction.letterDocumentId ||
                activeSanction.cancelReason) && (
                <Grid container spacing={2} sx={{ mt: 1, pt: 1, borderTop: 1, borderColor: 'divider' }}>
                  {activeSanction.benchmarkText && (
                    <Grid item xs={12} sm={4}>
                      <Typography variant="caption" color="text.secondary">
                        Benchmark Reference
                      </Typography>
                      <Typography variant="body2">{activeSanction.benchmarkText}</Typography>
                    </Grid>
                  )}
                  {activeSanction.feesText && (
                    <Grid item xs={12} sm={4}>
                      <Typography variant="caption" color="text.secondary">
                        Fee Structure
                      </Typography>
                      <Typography variant="body2">{activeSanction.feesText}</Typography>
                    </Grid>
                  )}
                  {activeSanction.letterDocumentId && (
                    <Grid item xs={12} sm={4}>
                      <Typography variant="caption" color="text.secondary">
                        Approval Letter Document
                      </Typography>
                      <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
                        {activeSanction.letterDocumentId}
                      </Typography>
                    </Grid>
                  )}
                  {activeSanction.cancelReason && (
                    <Grid item xs={12}>
                      <Typography variant="caption" color="error.main">
                        Cancellation Reason
                      </Typography>
                      <Typography variant="body2" color="error.dark">
                        {activeSanction.cancelReason}
                      </Typography>
                    </Grid>
                  )}
                </Grid>
              )}

              {/* Sanction Conditions Precedent */}
              {activeSanction.conditions && activeSanction.conditions.length > 0 && (
                <Box sx={{ mt: 2, pt: 1, borderTop: 1, borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
                    Conditions Precedent ({activeSanction.conditions.length})
                  </Typography>
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    {activeSanction.conditions.map((condition, idx) => (
                      <Chip key={`${idx}-${condition}`} label={condition} size="small" variant="outlined" />
                    ))}
                  </Stack>
                </Box>
              )}
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">
              No approval has been recorded yet for this banking partner case.
            </Typography>
          )}
        </CardContent>
      </Card>

      {/* Migration 0174: the customer's receipt of the lender's Key Facts Statement. */}
      {activeSanction && activeSanction.status !== 'CANCELLED' && (
        <Can
          action="sanction.record"
          fallback={<KfsReceiptCard sanctionId={activeSanction.id} canEdit={false} />}
        >
          <KfsReceiptCard sanctionId={activeSanction.id} canEdit />
        </Can>
      )}

      {/* P4-10: everything between the letter and the money — conditions, documents due, mandate, e-signature. */}
      {activeSanction && (
        <Can
          action="sanction.record"
          fallback={
            // Read-only needs sanction.read (post-sanction-service assertRead). A finance user reaching the sanction through
            // disbursement.read holds neither, so the tab is left out rather than shown refused (role audit OP-06).
            <Can permission="sanction.read">
              <PostSanctionTab sanctionId={activeSanction.id} canEdit={false} />
            </Can>
          }
        >
          <PostSanctionTab sanctionId={activeSanction.id} canEdit />
        </Can>
      )}

      {/* Disbursement Tranches Section */}
      {activeSanction && (
        <Card variant="outlined">
          <CardContent>
            <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
              <Typography variant="h6" fontWeight="bold">
                Loan Payouts
              </Typography>
              <Can action="disbursement.record">
                <Button
                  variant="outlined"
                  size="small"
                  disabled={activeSanction.status !== 'ACTIVE' || remainingSanctionLimit <= 0}
                  onClick={() => {
                    setTrancheForm({
                      amount: Math.min(500000, remainingSanctionLimit),
                      disbursedOn: new Date().toISOString().slice(0, 10),
                      evidenceDocumentId: '',
                    });
                    setTrancheDialogOpen(true);
                  }}
                  data-testid="record-tranche-btn"
                >
                  Record Payout
                </Button>
              </Can>
            </Box>

            {tranches.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No loan payouts recorded yet.
              </Typography>
            ) : (
              <DataTable<(typeof tranches)[number]>
                dataTestId="sanctions.table.tranches"
                data={tranches}
                keyExtractor={(t) => t.id}
                columns={[
                  { id: 'no', header: 'Payout #', render: (t) => `#${t.trancheNo}` },
                  {
                    id: 'amount',
                    header: 'Amount',
                    render: (t) => <Box sx={{ fontWeight: 'bold' }}>₹{t.amount.toLocaleString('en-IN')}</Box>,
                  },
                  { id: 'on', header: 'Paid out on', render: (t) => formatDateOnly(t.disbursedOn) },
                  {
                    id: 'status',
                    header: 'Status',
                    render: (t) => (
                      <Box>
                        <Chip
                          label={statusTag(t.status)}
                          size="small"
                          color={
                            t.status === 'VERIFIED'
                              ? 'success'
                              : t.status === 'RECORDED'
                                ? 'warning'
                                : t.status === 'RETURNED'
                                  ? 'error'
                                  : 'default'
                          }
                        />
                        {t.exceptionApprovalId && (
                          <Tooltip
                            title={t.verificationComment || 'Evidence exception approved by supervisor'}
                          >
                            <Chip
                              label="Exception Approved"
                              size="small"
                              color="info"
                              variant="outlined"
                              sx={{ ml: 0.5, fontSize: '0.68rem' }}
                            />
                          </Tooltip>
                        )}
                        {t.voidReason && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            Cancelled: {t.voidReason}
                          </Typography>
                        )}
                        {t.replacedByTrancheId && (
                          <Typography variant="caption" color="primary.main" display="block">
                            Replaced by {t.replacedByTrancheId}
                          </Typography>
                        )}
                      </Box>
                    ),
                  },
                  {
                    id: 'evidence',
                    header: 'Evidence Doc',
                    render: (t) =>
                      t.evidenceDocumentId ? (
                        <Typography variant="body2" sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                          {t.evidenceDocumentId}
                        </Typography>
                      ) : (
                        <Typography variant="caption" color="warning.main">
                          {t.exceptionApprovalId ? 'None (exception approved)' : 'None (exception required)'}
                        </Typography>
                      ),
                  },
                  {
                    id: 'actions',
                    header: 'Actions',
                    align: 'right',
                    render: (t) => {
                      const isRecorder = currentUserId && t.recordedBy === currentUserId;
                      return (
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                          {/* SOD-04 Verification */}
                          <RowAction allowed={t.status === 'RECORDED'} action="disbursement.verify">
                            <Button
                              size="small"
                              variant="outlined"
                              color="primary"
                              disabled={Boolean(isRecorder)}
                              title={
                                isRecorder ? 'Segregation of duties: Creator cannot verify' : 'Verify Payout'
                              }
                              onClick={() => {
                                setSelectedTranche(t);
                                setVerifyDialogOpen(true);
                              }}
                              data-testid={`verify-tranche-btn-${t.id}`}
                            >
                              {isRecorder ? 'SOD Lock' : 'Verify'}
                            </Button>
                          </RowAction>

                          {/* Exception Approval (for tranches missing evidence document) */}
                          <RowAction
                            allowed={t.status === 'RECORDED' && !t.exceptionApprovalId}
                            action="disbursement.exception_approve"
                          >
                            <Button
                              disabled={Boolean(isRecorder)}
                              title={
                                isRecorder
                                  ? 'Another person must approve the exception for your own payout'
                                  : 'Allow this payout without a proof document'
                              }
                              size="small"
                              variant="outlined"
                              color="warning"
                              onClick={() => {
                                setSelectedTranche(t);
                                setExceptionReason('');
                                setExceptionError(null);
                                setExceptionDialogOpen(true);
                              }}
                              data-testid={`exception-tranche-btn-${t.id}`}
                            >
                              Exception
                            </Button>
                          </RowAction>

                          {/* Void Tranche */}
                          <RowAction
                            allowed={t.status === 'RECORDED' || t.status === 'VERIFIED'}
                            action="disbursement.record"
                          >
                            <Button
                              size="small"
                              variant="outlined"
                              color="error"
                              onClick={() => {
                                setSelectedTranche(t);
                                setVoidReason('');
                                setVoidError(null);
                                setCreateReplacement(false);
                                setReplacementAmount(Number(t.amount));
                                setReplacementDisbursedOn(new Date().toISOString().slice(0, 10));
                                setVoidDialogOpen(true);
                              }}
                              data-testid={`void-tranche-btn-${t.id}`}
                            >
                              Cancel payout
                            </Button>
                          </RowAction>
                        </Stack>
                      );
                    },
                  },
                ]}
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* Record/Revise Sanction Dialog */}
      <Dialog open={sanctionDialogOpen} onClose={() => setSanctionDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {activeSanction ? 'Revise Approval Terms' : 'Record Banking Partner Approval'}
        </DialogTitle>
        <DialogContent dividers>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Approval Amount (₹)"
                type="number"
                fullWidth
                required
                error={Boolean(sanctionErrors.amount)}
                helperText={sanctionErrors.amount}
                value={sanctionForm.amount || ''}
                onChange={(e) => {
                  const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                  setSanctionForm({ ...sanctionForm, amount: val });
                  if (sanctionErrors.amount) setSanctionErrors((prev) => ({ ...prev, amount: undefined }));
                }}
                inputProps={{ min: 0, 'data-testid': 'sanction.amount' }}
                onKeyDown={(e) => {
                  if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Tenure (Months)"
                type="number"
                fullWidth
                required
                error={Boolean(sanctionErrors.tenureMonths)}
                helperText={sanctionErrors.tenureMonths}
                value={sanctionForm.tenureMonths || ''}
                onChange={(e) => {
                  const val = e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value, 10));
                  setSanctionForm({ ...sanctionForm, tenureMonths: val });
                  if (sanctionErrors.tenureMonths)
                    setSanctionErrors((prev) => ({ ...prev, tenureMonths: undefined }));
                }}
                inputProps={{ min: 1, 'data-testid': 'sanction.tenureMonths' }}
                onKeyDown={(e) => {
                  if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Interest Rate (% p.a.)"
                type="number"
                fullWidth
                required
                error={Boolean(sanctionErrors.rateValue)}
                helperText={sanctionErrors.rateValue}
                value={sanctionForm.rateValue || ''}
                onChange={(e) => {
                  const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                  setSanctionForm({ ...sanctionForm, rateValue: val });
                  if (sanctionErrors.rateValue)
                    setSanctionErrors((prev) => ({ ...prev, rateValue: undefined }));
                }}
                inputProps={{ min: 0, step: 0.01, 'data-testid': 'sanction.rateValue' }}
                onKeyDown={(e) => {
                  if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <Select
                fullWidth
                inputProps={{ 'aria-label': 'Rate type' }}
                value={sanctionForm.rateType}
                onChange={(e) => setSanctionForm({ ...sanctionForm, rateType: e.target.value as RateType })}
                data-testid="sanction.rateType"
              >
                <MenuItem value="FLOATING">Floating Rate</MenuItem>
                <MenuItem value="FIXED">Fixed Rate</MenuItem>
              </Select>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Approval Date"
                type="date"
                fullWidth
                InputLabelProps={{ shrink: true }}
                value={sanctionForm.sanctionDate}
                onChange={(e) => setSanctionForm({ ...sanctionForm, sanctionDate: e.target.value })}
                inputProps={{ 'data-testid': 'sanction.date' }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Valid Until"
                type="date"
                fullWidth
                error={Boolean(sanctionErrors.validUntil)}
                helperText={sanctionErrors.validUntil}
                InputLabelProps={{ shrink: true }}
                value={sanctionForm.validUntil}
                onChange={(e) => {
                  setSanctionForm({ ...sanctionForm, validUntil: e.target.value });
                  if (sanctionErrors.validUntil)
                    setSanctionErrors((prev) => ({ ...prev, validUntil: undefined }));
                }}
                inputProps={{ 'data-testid': 'sanction.validUntil' }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Benchmark Reference (e.g. Repo + 2.25%)"
                fullWidth
                value={sanctionForm.benchmarkText ?? ''}
                onChange={(e) => setSanctionForm({ ...sanctionForm, benchmarkText: e.target.value })}
                inputProps={{ maxLength: 200, 'data-testid': 'sanction.benchmarkText' }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Fee Structure (e.g. 0.5% + GST)"
                fullWidth
                value={sanctionForm.feesText ?? ''}
                onChange={(e) => setSanctionForm({ ...sanctionForm, feesText: e.target.value })}
                inputProps={{ maxLength: 500, 'data-testid': 'sanction.feesText' }}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                label="Approval Letter Document ID (from Document Hub)"
                fullWidth
                placeholder="e.g. doc_01JHDFC_SANCTION_LETTER"
                value={sanctionForm.letterDocumentId ?? ''}
                onChange={(e) => setSanctionForm({ ...sanctionForm, letterDocumentId: e.target.value })}
                inputProps={{ 'data-testid': 'sanction.letterDocumentId' }}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                label="Conditions Precedent (one per line)"
                fullWidth
                multiline
                rows={3}
                placeholder="e.g.&#10;Original title deed verification&#10;CIBIL clear score > 750"
                value={sanctionForm.conditionsText ?? ''}
                onChange={(e) => setSanctionForm({ ...sanctionForm, conditionsText: e.target.value })}
                inputProps={{ 'data-testid': 'sanction.conditionsText' }}
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSanctionDialogOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleRecordSanction} data-testid="sanction.save-btn">
            Save Approval
          </Button>
        </DialogActions>
      </Dialog>

      {/* Cancel Sanction Dialog */}
      <Dialog open={cancelDialogOpen} onClose={() => setCancelDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel loan approval</DialogTitle>
        <DialogContent dividers>
          {cancelError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {cancelError}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" mb={2}>
            Cancelling this approval marks the banking partner case as <strong>approval cancelled</strong>.
            This action cannot be reversed.
          </Typography>
          <TextField
            label="Cancellation Reason"
            fullWidth
            required
            multiline
            rows={3}
            placeholder="e.g. Borrower selected competing banking partner with lower interest rate"
            value={cancelReason}
            onChange={(e) => {
              setCancelReason(e.target.value);
              if (cancelError) setCancelError(null);
            }}
            inputProps={{ 'data-testid': 'cancel-sanction-reason' }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelDialogOpen(false)}>Dismiss</Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleCancelSanction}
            data-testid="confirm-cancel-sanction-btn"
          >
            Confirm Cancellation
          </Button>
        </DialogActions>
      </Dialog>

      {/* Record Tranche Dialog */}
      <Dialog open={trancheDialogOpen} onClose={() => setTrancheDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Record Loan Payout</DialogTitle>
        <DialogContent dividers>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid item xs={12}>
              <Alert severity="info">
                Remaining permitted limit: ₹{remainingSanctionLimit.toLocaleString('en-IN')}
              </Alert>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Payout Amount (₹)"
                type="number"
                fullWidth
                required
                error={Boolean(trancheErrors.amount)}
                helperText={trancheErrors.amount}
                value={trancheForm.amount || ''}
                onChange={(e) => {
                  const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value));
                  setTrancheForm({ ...trancheForm, amount: val });
                  if (trancheErrors.amount) setTrancheErrors((prev) => ({ ...prev, amount: undefined }));
                }}
                inputProps={{ min: 0, 'data-testid': 'tranche.amount' }}
                onKeyDown={(e) => {
                  if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Payout date"
                type="date"
                fullWidth
                InputLabelProps={{ shrink: true }}
                value={trancheForm.disbursedOn}
                onChange={(e) => setTrancheForm({ ...trancheForm, disbursedOn: e.target.value })}
                inputProps={{ 'data-testid': 'tranche.date' }}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                select
                fullWidth
                label="Proof document (bank receipt or payment advice)"
                helperText={
                  proofs.isError
                    ? 'The documents could not be loaded.'
                    : 'Only documents uploaded to this application. Without proof, another person must approve an exception before this payout can be verified.'
                }
                value={trancheForm.evidenceDocumentId ?? ''}
                onChange={(e) => setTrancheForm({ ...trancheForm, evidenceDocumentId: e.target.value })}
                inputProps={{ 'data-testid': 'tranche.evidenceDocumentId' }}
                SelectProps={{ displayEmpty: true }}
                InputLabelProps={{ shrink: true }}
              >
                <MenuItem value="">No proof document</MenuItem>
                {(proofs.data ?? []).map((item) => (
                  <MenuItem key={item.documentId} value={item.documentId ?? ''}>
                    {readable(item.documentTypeCode)}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTrancheDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={trancheForm.amount > remainingSanctionLimit}
            onClick={handleRecordTranche}
            data-testid="tranche.save-btn"
          >
            Record Payout
          </Button>
        </DialogActions>
      </Dialog>

      {/* Verify Tranche Dialog (SOD-04) */}
      <Dialog open={verifyDialogOpen} onClose={() => setVerifyDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Independent Verification (SOD-04)</DialogTitle>
        <DialogContent dividers>
          {verifyError && (
            <Alert
              severity="error"
              sx={{ mb: 2 }}
              onClose={() => setVerifyError(null)}
              data-testid="sanctions.verify.error"
            >
              {verifyError}
            </Alert>
          )}
          <Box sx={{ mt: 1 }}>
            <Select
              fullWidth
              inputProps={{ 'aria-label': 'Verification decision' }}
              value={verifyForm.decision}
              onChange={(e) => setVerifyForm({ ...verifyForm, decision: e.target.value as any })}
            >
              <MenuItem value="VERIFY">VERIFY (Approve payment)</MenuItem>
              <MenuItem value="RETURN">RETURN (Reject / Send Back)</MenuItem>
            </Select>

            {verifyForm.decision === 'RETURN' && (
              <TextField
                label="Return Comment / Reason"
                fullWidth
                multiline
                rows={3}
                required
                sx={{ mt: 2 }}
                value={verifyForm.comment}
                onChange={(e) => setVerifyForm({ ...verifyForm, comment: e.target.value })}
              />
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setVerifyDialogOpen(false);
              setVerifyError(null);
            }}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            color={verifyForm.decision === 'VERIFY' ? 'success' : 'error'}
            onClick={handleVerifyTranche}
          >
            Submit Decision
          </Button>
        </DialogActions>
      </Dialog>

      {/* Approve Exception Dialog */}
      <Dialog
        open={exceptionDialogOpen}
        onClose={() => setExceptionDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Approve Evidence Exception</DialogTitle>
        <DialogContent dividers>
          {exceptionError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {exceptionError}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" mb={2}>
            Payout #{selectedTranche?.trancheNo} does not have an attached evidence document. As an authorized
            supervisor, please provide justification to allow verification:
          </Typography>
          <TextField
            label="Exception Reason / Justification"
            fullWidth
            required
            multiline
            rows={3}
            placeholder="e.g. Bank confirmation verified directly via corporate banking portal"
            value={exceptionReason}
            onChange={(e) => {
              setExceptionReason(e.target.value);
              if (exceptionError) setExceptionError(null);
            }}
            inputProps={{ 'data-testid': 'exception-reason-input' }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setExceptionDialogOpen(false)}>Dismiss</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={handleApproveException}
            data-testid="confirm-exception-btn"
          >
            Approve Exception
          </Button>
        </DialogActions>
      </Dialog>

      {/* Void Tranche Dialog */}
      <Dialog open={voidDialogOpen} onClose={() => setVoidDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Cancel Loan Payout #{selectedTranche?.trancheNo}</DialogTitle>
        <DialogContent dividers>
          {voidError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {voidError}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" mb={2}>
            Cancelling this payout adds its amount back to the approved amount still to be paid.
          </Typography>
          <TextField
            label="Reason for cancelling (required)"
            fullWidth
            required
            multiline
            rows={2}
            placeholder="e.g. Erroneous bank account number entered by ops"
            value={voidReason}
            onChange={(e) => {
              setVoidReason(e.target.value);
              if (voidError) setVoidError(null);
            }}
            inputProps={{ 'data-testid': 'void-reason-input' }}
            sx={{ mb: 2 }}
          />

          <FormControlLabel
            control={
              <Checkbox
                checked={createReplacement}
                onChange={(e) => setCreateReplacement(e.target.checked)}
                data-testid="create-replacement-checkbox"
              />
            }
            label="Create immediate replacement payout with corrected details"
          />

          {createReplacement && (
            <Grid container spacing={2} sx={{ mt: 1, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
              <Grid item xs={12} sm={6}>
                <TextField
                  label="Replacement Amount (₹)"
                  type="number"
                  fullWidth
                  value={replacementAmount}
                  onChange={(e) => setReplacementAmount(e.target.value === '' ? '' : Number(e.target.value))}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  label="Payout date"
                  type="date"
                  fullWidth
                  InputLabelProps={{ shrink: true }}
                  value={replacementDisbursedOn}
                  onChange={(e) => setReplacementDisbursedOn(e.target.value)}
                />
              </Grid>
            </Grid>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setVoidDialogOpen(false)}>Dismiss</Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleVoidTranche}
            data-testid="confirm-void-btn"
          >
            Cancel Payout
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
