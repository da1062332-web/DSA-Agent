import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardHeader,
  Checkbox,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { errorText } from '../../api/client';
import { ConnectorSelect } from '../connectors/ConnectorSelect';
import { hasPermission, useMe } from '../../api/useMe';
import { canPerformAction } from '../../shell/access';
import { ConnectorName, UserName } from '../../shell/display';
import { fetchPayables } from '../commission/api';
import type { CommissionPayable } from '../commission/types';
import { DataTable, PageHeader, StatCard, StatCardGrid, StatusBadge, type ColumnDef } from '../../ui';
import {
  approvePayoutRequest,
  cancelPayoutRequest,
  createPayoutBatch,
  createPayoutRequest,
  disbursePayoutGateway,
  dispatchPayoutBatchGateway,
  downloadBankFile,
  fetchPayoutRequestById,
  fetchPayoutRequests,
  recordPayoutFailure,
  recordPayoutPayment,
} from './api';
import type {
  ApprovePayoutRequestInput,
  CreatePayoutBatchInput,
  CreatePayoutRequestInput,
  PayoutBatch,
  PayoutRequest,
  PayoutRequestStatus,
  RecordPayoutFailureInput,
  RecordPayoutPaymentInput,
} from './types';
import { NotSet } from '../../ui/NotSet';
import { formatPaidOn, splitPayouts } from './payout-lists';
import { RowAction } from '../../shell/RowAction';
import { PayoutTaxLines, TdsRegisterDownload } from './PayoutTaxPanels';

/** The order of the tabs, left to right. Payment Done is first: it is the page's record of what has been paid. */
const TAB = { paid: 0, requests: 1, approval: 2, payment: 3 } as const;

export function PayoutsDashboardPage() {
  const me = useMe();
  const currentUserId = me.data?.id;

  const canRequestPayout = hasPermission(me.data, 'payout.request');
  const canApprovePayout = hasPermission(me.data, 'payout.approve');
  const canRecordPayment = hasPermission(me.data, 'payout.record_payment');
  // Batches, the bank file and the gateway are their own permission (payout.disburse), separate from recording a payment.
  const canDisburse = canPerformAction('payout.disburse', (code) => hasPermission(me.data, code));
  // F-01: the TDS register is an export of invoice data, so it needs both.
  const canExportTds = hasPermission(me.data, 'invoice.view') && hasPermission(me.data, 'export.run');

  const [activeTab, setActiveTab] = useState<number>(TAB.paid);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [requests, setRequests] = useState<PayoutRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('');

  // Create Payout Request Dialog
  const [createDialogOpen, setCreateDialogOpen] = useState<boolean>(false);
  const [selectedConnector, setSelectedConnector] = useState<string>('con_001');
  const [eligiblePayables, setEligiblePayables] = useState<CommissionPayable[]>([]);
  const [selectedPayableIds, setSelectedPayableIds] = useState<string[]>([]);
  const [loadingPayables, setLoadingPayables] = useState<boolean>(false);
  const [submittingRequest, setSubmittingRequest] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Review / Approval Dialog
  const [approvalDialogOpen, setApprovalDialogOpen] = useState<boolean>(false);
  const [selectedRequest, setSelectedRequest] = useState<PayoutRequest | null>(null);
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [comment, setComment] = useState<string>('Reviewed and approved for payment');
  const [approving, setApproving] = useState<boolean>(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  // Record Payment Dialog
  const [paymentDialogOpen, setPaymentDialogOpen] = useState<boolean>(false);
  const [paymentUtr, setPaymentUtr] = useState<string>('');
  const [recordingPayment, setRecordingPayment] = useState<boolean>(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Record Failure Dialog
  const [failureDialogOpen, setFailureDialogOpen] = useState<boolean>(false);
  const [failureReason, setFailureReason] = useState<string>('Beneficiary account number mismatch');
  const [recordingFailure, setRecordingFailure] = useState<boolean>(false);
  const [failureError, setFailureError] = useState<string | null>(null);

  // Batch Generation State
  const [createdBatches, setCreatedBatches] = useState<PayoutBatch[]>([]);
  const [batching, setBatching] = useState<boolean>(false);

  const loadRequests = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetchPayoutRequests({
        status: statusFilter || undefined,
        limit: 100,
      });
      setRequests(res.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRequests();
  }, [statusFilter]);

  const loadEligiblePayablesForConnector = async (connectorId: string) => {
    try {
      setLoadingPayables(true);
      const res = await fetchPayables({ connectorId, state: 'ELIGIBLE', limit: 100 });
      setEligiblePayables(res.data);
      setSelectedPayableIds(res.data.map((p) => p.id));
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setLoadingPayables(false);
    }
  };

  const handleOpenCreateDialog = () => {
    setCreateError(null);
    setCreateDialogOpen(true);
    loadEligiblePayablesForConnector(selectedConnector);
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedPayableIds.length === 0) {
      setCreateError('Please select at least one eligible payable.');
      return;
    }
    try {
      setSubmittingRequest(true);
      setCreateError(null);
      const input: CreatePayoutRequestInput = {
        connectorId: selectedConnector,
        origin: 'FINANCE',
        payableIds: selectedPayableIds,
      };
      const res = await createPayoutRequest(input);
      setSuccessMsg(`Payout request ${res.id} created for ₹${res.total}. Submitted for approval.`);
      setCreateDialogOpen(false);
      await loadRequests();
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setSubmittingRequest(false);
    }
  };

  const handleOpenApprovalDialog = async (req: PayoutRequest) => {
    try {
      const full = await fetchPayoutRequestById(req.id);
      setSelectedRequest(full);
      setApprovalError(null);
      setApprovalDialogOpen(true);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleApprovalSubmit = async () => {
    if (!selectedRequest) return;
    if (selectedRequest.submittedBy === currentUserId) {
      setApprovalError(
        'Maker-Checker Violation (SOD-03): Submitter cannot approve their own payout request.',
      );
      return;
    }
    try {
      setApproving(true);
      setApprovalError(null);
      const input: ApprovePayoutRequestInput = {
        decision,
        comment: comment.trim() || undefined,
      };
      await approvePayoutRequest(selectedRequest.id, input);
      setSuccessMsg(`Payout request ${selectedRequest.id} marked as ${decision}.`);
      setApprovalDialogOpen(false);
      await loadRequests();
    } catch (err) {
      setApprovalError(errorText(err));
    } finally {
      setApproving(false);
    }
  };

  const handleCancelRequest = async (id: string) => {
    try {
      setError(null);
      await cancelPayoutRequest(id);
      setSuccessMsg(`Payout request ${id} cancelled. Associated payables unlocked to ELIGIBLE.`);
      await loadRequests();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleOpenPaymentDialog = (req: PayoutRequest) => {
    setSelectedRequest(req);
    setPaymentUtr(`UTR${Math.floor(1000000000 + Math.random() * 9000000000)}`);
    setPaymentError(null);
    setPaymentDialogOpen(true);
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) return;
    if (!paymentUtr.trim()) {
      setPaymentError('Bank reference (UTR) is required.');
      return;
    }
    try {
      setRecordingPayment(true);
      setPaymentError(null);
      const input: RecordPayoutPaymentInput = {
        paymentRef: paymentUtr.trim(),
      };
      await recordPayoutPayment(selectedRequest.id, input);
      setSuccessMsg(`Payment recorded for payout ${selectedRequest.id}. Payables marked PAID.`);
      setPaymentDialogOpen(false);
      await loadRequests();
    } catch (err) {
      setPaymentError(errorText(err));
    } finally {
      setRecordingPayment(false);
    }
  };

  const handleOpenFailureDialog = (req: PayoutRequest) => {
    setSelectedRequest(req);
    setFailureError(null);
    setFailureDialogOpen(true);
  };

  const handleFailureSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) return;
    if (!failureReason.trim()) {
      setFailureError('Failure reason is required.');
      return;
    }
    try {
      setRecordingFailure(true);
      setFailureError(null);
      const input: RecordPayoutFailureInput = {
        failureReason: failureReason.trim(),
      };
      await recordPayoutFailure(selectedRequest.id, input);
      setSuccessMsg(
        `Payment failure recorded for payout ${selectedRequest.id}. Payables returned to ELIGIBLE.`,
      );
      setFailureDialogOpen(false);
      await loadRequests();
    } catch (err) {
      setFailureError(errorText(err));
    } finally {
      setRecordingFailure(false);
    }
  };

  const handleGenerateBatch = async () => {
    const approvedIds = requests.filter((r) => r.status === 'APPROVED').map((r) => r.id);
    if (approvedIds.length === 0) {
      setError('No APPROVED payout requests available to batch.');
      return;
    }
    try {
      setBatching(true);
      setError(null);
      const input: CreatePayoutBatchInput = { payoutIds: approvedIds };
      const batch = await createPayoutBatch(input);
      setCreatedBatches([batch, ...createdBatches]);
      // P3-04. Say which of the two happened. A batch with no file is not a failure, but telling someone it was
      // "generated" when there is nothing to upload is how a payout run goes quiet for a week.
      setSuccessMsg(
        batch.fileObjectKey
          ? `Bank export batch ${batch.id} generated with ${approvedIds.length} payout(s).`
          : `Batch ${batch.id} recorded with ${approvedIds.length} payout(s), but no bank file was written: no payee bank account could be resolved. Check that each connector has an approved bank account, then generate again.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBatching(false);
    }
  };

  const handleDownloadBankFile = async (batchId: string) => {
    try {
      await downloadBankFile(batchId);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const [disbursingId, setDisbursingId] = useState<string | null>(null);

  const handleGatewayDisburse = async (req: PayoutRequest) => {
    try {
      setDisbursingId(req.id);
      setError(null);
      const res = await disbursePayoutGateway(req.id, 'IMPS');
      setSuccessMsg(
        `Net-banking payment sent! Total ₹${Number(req.total).toLocaleString(
          'en-IN',
        )} settled via IMPS. Bank UTR: ${res.utrNumber}`,
      );
      await loadRequests();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDisbursingId(null);
    }
  };

  const handleBatchGatewayDispatch = async (batchId: string) => {
    try {
      setBatching(true);
      setError(null);
      const res = await dispatchPayoutBatchGateway(batchId, 'IMPS');
      setSuccessMsg(
        `Net-banking batch paid! Total ₹${Number(res.totalDisbursed).toLocaleString(
          'en-IN',
        )} paid across ${res.results?.length ?? 0} payout(s).`,
      );
      await loadRequests();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBatching(false);
    }
  };

  const getStatusColor = (status: PayoutRequestStatus) => {
    switch (status) {
      case 'SUBMITTED':
        return 'warning';
      case 'APPROVED':
        return 'info';
      case 'PAYMENT_RECORDED':
        return 'success';
      case 'REJECTED':
      case 'PAYMENT_FAILED':
        return 'error';
      case 'CANCELLED':
        return 'default';
      default:
        return 'default';
    }
  };

  const { open: openRequests, pendingApprovals, readyForPayment, paid: paidPayouts } = splitPayouts(requests);

  const selectedTotalPaise = eligiblePayables
    .filter((p) => selectedPayableIds.includes(p.id))
    .reduce((sum, p) => sum + Number(p.amount), 0);

  const requestColumns: ColumnDef<PayoutRequest>[] = [
    {
      id: 'connector',
      header: 'Connector',
      accessor: (r) => <ConnectorName id={r.connectorId} typographyProps={{ fontWeight: 500 }} />,
    },
    {
      id: 'origin',
      header: 'Origin',
      accessor: (r) => r.origin,
    },
    {
      id: 'total',
      header: 'Total Amount (₹)',
      accessor: (r) => <strong>₹{Number(r.total).toLocaleString('en-IN')}</strong>,
    },
    {
      id: 'paymentRef',
      header: 'Payment Ref',
      accessor: (r) => r.paymentRefMasked || <NotSet />,
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (r) => <StatusBadge status={r.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (r) => (
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <RowAction allowed={r.status === 'SUBMITTED' && canRequestPayout}>
            <Button size="small" color="error" onClick={() => handleCancelRequest(r.id)}>
              Cancel
            </Button>
          </RowAction>
          <RowAction allowed={r.status === 'SUBMITTED' && canApprovePayout}>
            <Button size="small" variant="outlined" onClick={() => handleOpenApprovalDialog(r)}>
              Review
            </Button>
          </RowAction>
        </Stack>
      ),
    },
  ];

  const approvalColumns: ColumnDef<PayoutRequest>[] = [
    {
      id: 'connector',
      header: 'Connector',
      accessor: (req) => <ConnectorName id={req.connectorId} typographyProps={{ fontWeight: 500 }} />,
    },
    {
      id: 'total',
      header: 'Total Amount (₹)',
      accessor: (req) => <strong>₹{Number(req.total).toLocaleString('en-IN')}</strong>,
    },
    {
      id: 'submittedBy',
      header: 'Submitted By',
      accessor: (req) => <UserName id={req.submittedBy} />,
    },
    {
      id: 'submittedAt',
      header: 'Submitted At',
      accessor: (req) => new Date(req.submittedAt).toLocaleDateString(),
    },
    {
      id: 'action',
      header: 'Action',
      align: 'right',
      accessor: (req) => (
        <Button
          size="small"
          variant="contained"
          color="primary"
          disabled={req.submittedBy === currentUserId || !canApprovePayout}
          onClick={() => handleOpenApprovalDialog(req)}
        >
          Review & Decide (SOD-03)
        </Button>
      ),
    },
  ];

  const paidColumns: ColumnDef<PayoutRequest>[] = [
    {
      id: 'connector',
      header: 'Connector',
      accessor: (p) => <ConnectorName id={p.connectorId} typographyProps={{ fontWeight: 500 }} />,
    },
    {
      id: 'gross',
      header: 'Gross (₹)',
      accessor: (p) => (p.grossTotal ? `₹${Number(p.grossTotal).toLocaleString('en-IN')}` : <NotSet />),
    },
    {
      id: 'tds',
      header: 'TDS (₹)',
      accessor: (p) => (p.tdsTotal ? `₹${Number(p.tdsTotal).toLocaleString('en-IN')}` : <NotSet />),
    },
    {
      id: 'total',
      header: 'Paid (₹)',
      accessor: (p) => <strong>₹{Number(p.total).toLocaleString('en-IN')}</strong>,
    },
    {
      id: 'paymentRef',
      header: 'Payment Ref',
      accessor: (p) => p.paymentRefMasked || <NotSet />,
    },
    {
      id: 'paidOn',
      header: 'Paid On',
      accessor: (p) => formatPaidOn(p.paidOn) || <NotSet />,
    },
  ];

  const readyPaymentColumns: ColumnDef<PayoutRequest>[] = [
    {
      id: 'connector',
      header: 'Connector',
      accessor: (p) => <ConnectorName id={p.connectorId} typographyProps={{ fontWeight: 500 }} />,
    },
    {
      id: 'total',
      header: 'Total (₹)',
      accessor: (p) => <strong>₹{Number(p.total).toLocaleString('en-IN')}</strong>,
    },
    {
      id: 'actions',
      header: 'Payment Actions',
      align: 'right',
      accessor: (p) => (
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          {canDisburse && (
            <Button
              size="small"
              variant="contained"
              color="primary"
              disabled={disbursingId === p.id}
              onClick={() => handleGatewayDisburse(p)}
            >
              {disbursingId === p.id ? <CircularProgress size={16} /> : 'Net-Banking API'}
            </Button>
          )}
          {canRecordPayment && (
            <Button
              size="small"
              variant="outlined"
              color="success"
              onClick={() => handleOpenPaymentDialog(p)}
            >
              Record UTR
            </Button>
          )}
          {canRecordPayment && (
            <Button size="small" color="error" onClick={() => handleOpenFailureDialog(p)}>
              Mark Failed
            </Button>
          )}
        </Stack>
      ),
    },
  ];

  const batchColumns: ColumnDef<PayoutBatch>[] = [
    {
      id: 'count',
      header: 'Payouts Count',
      accessor: (b) => b.payoutIds.length,
    },
    {
      id: 'hash',
      header: 'SHA-256 Integrity Hash',
      accessor: (b) => <code>{b.fileSha256 ? `${b.fileSha256.slice(0, 24)}...` : '—'}</code>,
    },
    {
      id: 'actions',
      header: 'Payment actions',
      align: 'right',
      accessor: (b) => (
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          {canDisburse && (
            <Button
              size="small"
              variant="contained"
              color="primary"
              disabled={batching}
              onClick={() => handleBatchGatewayDispatch(b.id)}
            >
              Gateway Dispatch
            </Button>
          )}
          {canDisburse && (
            <Button
              size="small"
              variant="outlined"
              // No file, nothing to download: the endpoint would answer 404 and the button would look broken.
              disabled={!b.fileObjectKey}
              title={b.fileObjectKey ? undefined : 'No bank file was written for this batch.'}
              onClick={() => handleDownloadBankFile(b.id)}
              data-testid="payouts.download-bank-file"
            >
              Download bank file
            </Button>
          )}
        </Stack>
      ),
    },
  ];

  return (
    <Container maxWidth={false} disableGutters>
      <PageHeader
        title="Payouts"
        subtitle="Connector payouts: two-person approval, bank batches and payment records"
        actions={
          canRequestPayout && (
            <Button variant="contained" onClick={handleOpenCreateDialog}>
              Create Payout Request
            </Button>
          )
        }
      />

      {/* KPI Stats */}
      <StatCardGrid columns={{ xs: 12, sm: 6, md: 2.4 }} sx={{ mb: 3 }}>
        <StatCard title="Total Requests" value={requests.length} subtext="Registered payouts" />
        <StatCard
          title="Pending Approvals"
          value={pendingApprovals.length}
          subtext="Waiting for a second person"
          colorVariant="warning"
        />
        <StatCard
          title="Ready for Payment"
          value={readyForPayment.length}
          subtext="Approved for bank payment"
          colorVariant="info"
        />
        <StatCard
          title="Paid"
          value={paidPayouts.length}
          subtext="Payment recorded"
          colorVariant="success"
          dataTestId="payouts.stat.paid"
        />
        <StatCard
          title="Completed Batches"
          value={createdBatches.length}
          subtext="Exported payment files"
          colorVariant="success"
        />
      </StatCardGrid>

      {canExportTds && (
        <Paper sx={{ p: 2, mb: 3 }}>
          <TdsRegisterDownload />
        </Paper>
      )}

      {successMsg && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccessMsg(null)}>
          {successMsg}
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Paper sx={{ mb: 3 }}>
        <Tabs value={activeTab} onChange={(_, val) => setActiveTab(val)}>
          <Tab label={`1. Payment Done (${paidPayouts.length})`} data-testid="payouts.tab.payment-done" />
          <Tab label={`2. Payout Requests (${openRequests.length})`} />
          <Tab label={`3. Approval Queue (${pendingApprovals.length})`} />
          <Tab label={`4. Payment Recording & Batches (${readyForPayment.length})`} />
        </Tabs>
      </Paper>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 6 }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          {/* TAB 1: Payment Done: the payouts whose bank payment is recorded */}
          {activeTab === TAB.paid && (
            <Card data-testid="payouts.paid-card">
              <CardHeader
                title={`Payment Done (${paidPayouts.length})`}
                subheader="Payouts whose bank payment is done: the amount after TDS, the masked bank reference and the day it was paid"
              />
              <Divider />
              <DataTable<PayoutRequest>
                columns={paidColumns}
                data={paidPayouts}
                emptyTitle="No payments recorded yet."
              />
            </Card>
          )}

          {/* TAB 2: Payout Requests List */}
          {activeTab === TAB.requests && (
            <Card>
              <CardHeader
                title="Payout Requests Register"
                subheader="Connector payout requests enforcing one live payout line per payable (BR-DOM-025). A paid payout is on the Payment Done tab."
                action={
                  <FormControl size="small" sx={{ width: 180 }}>
                    <InputLabel id="payouts-dashboard-status">Status</InputLabel>
                    <Select
                      labelId="payouts-dashboard-status"
                      value={statusFilter}
                      label="Status"
                      onChange={(e) => setStatusFilter(e.target.value)}
                    >
                      <MenuItem value="">All Statuses</MenuItem>
                      <MenuItem value="SUBMITTED">Submitted</MenuItem>
                      <MenuItem value="APPROVED">Approved</MenuItem>
                      <MenuItem value="PAYMENT_FAILED">Failed</MenuItem>
                      <MenuItem value="CANCELLED">Cancelled</MenuItem>
                    </Select>
                  </FormControl>
                }
              />
              <Divider />
              <DataTable<PayoutRequest>
                columns={requestColumns}
                data={openRequests}
                emptyTitle="No payout requests found."
              />
            </Card>
          )}

          {/* TAB 3: Approval Queue */}
          {activeTab === TAB.approval && (
            <Card>
              <CardHeader
                title="Maker-Checker Approval Queue"
                subheader="Requester cannot approve their own payout request (SOD-03). Dynamic payable eligibility is checked."
              />
              <Divider />
              <DataTable<PayoutRequest>
                columns={approvalColumns}
                data={pendingApprovals}
                emptyTitle="No payout requests currently waiting for approval."
              />
            </Card>
          )}

          {/* TAB 4: Payment Recording & Batches */}
          {activeTab === TAB.payment && (
            <Stack spacing={4}>
              <Card>
                <CardHeader
                  title="Approved Payouts Ready for Payment"
                  subheader="Record bank reference (UTR) or record bank payment failures"
                  action={
                    canDisburse &&
                    readyForPayment.length > 0 && (
                      <Button
                        variant="contained"
                        color="secondary"
                        onClick={handleGenerateBatch}
                        disabled={batching}
                      >
                        {batching ? (
                          <CircularProgress size={24} />
                        ) : (
                          `Generate Bank Batch (${readyForPayment.length})`
                        )}
                      </Button>
                    )
                  }
                />
                <Divider />
                <DataTable<PayoutRequest>
                  columns={readyPaymentColumns}
                  data={readyForPayment}
                  emptyTitle="No approved payouts waiting for payment execution."
                />
              </Card>

              {createdBatches.length > 0 && (
                <Card>
                  <CardHeader
                    title="Exported Bank Batches"
                    subheader="Batches with SHA-256 integrity hash for secure bank transfer files"
                  />
                  <Divider />
                  <DataTable<PayoutBatch>
                    columns={batchColumns}
                    data={createdBatches}
                    emptyTitle="No batches generated yet."
                  />
                </Card>
              )}
            </Stack>
          )}
        </>
      )}

      {/* Create Payout Request Modal */}
      <Dialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)} maxWidth="md" fullWidth>
        <form onSubmit={handleCreateRequest}>
          <DialogTitle>Create Payout Request from Eligible Payables</DialogTitle>
          <DialogContent>
            {createError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {createError}
              </Alert>
            )}
            <Grid container spacing={2} sx={{ mt: 0.5 }}>
              <Grid item xs={12} sm={6}>
                <ConnectorSelect
                  label="Select Sourcing Connector"
                  placeholder="Search partner to load payable lines..."
                  value={selectedConnector || null}
                  onChange={(id) => {
                    const next = id ?? '';
                    setSelectedConnector(next);
                    loadEligiblePayablesForConnector(next);
                  }}
                  helperText="Select a registered partner to view their accrued, eligible payout items"
                />
              </Grid>
              <Grid item xs={12} sm={6} display="flex" alignItems="center">
                <Typography variant="h6" fontWeight={700} color="primary.main">
                  Selected Total: ₹{selectedTotalPaise.toLocaleString('en-IN')}
                </Typography>
              </Grid>
            </Grid>

            <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>
              Select Eligible Payables:
            </Typography>

            {loadingPayables ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', p: 3 }}>
                <CircularProgress size={24} />
              </Box>
            ) : eligiblePayables.length === 0 ? (
              <Alert severity="info">No ELIGIBLE payables found for connector {selectedConnector}.</Alert>
            ) : (
              <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 260 }}>
                <Table size="small">
                  <TableHead sx={{ bgcolor: 'grey.100' }}>
                    <TableRow>
                      <TableCell padding="checkbox">
                        <Checkbox
                          checked={selectedPayableIds.length === eligiblePayables.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedPayableIds(eligiblePayables.map((p) => p.id));
                            } else {
                              setSelectedPayableIds([]);
                            }
                          }}
                        />
                      </TableCell>
                      <TableCell>
                        <strong>Share Rate</strong>
                      </TableCell>
                      <TableCell>
                        <strong>Amount (₹)</strong>
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {eligiblePayables.map((p) => {
                      const isChecked = selectedPayableIds.includes(p.id);
                      return (
                        <TableRow key={p.id}>
                          <TableCell padding="checkbox">
                            <Checkbox
                              checked={isChecked}
                              onChange={() => {
                                if (isChecked) {
                                  setSelectedPayableIds(selectedPayableIds.filter((id) => id !== p.id));
                                } else {
                                  setSelectedPayableIds([...selectedPayableIds, p.id]);
                                }
                              }}
                            />
                          </TableCell>
                          <TableCell>{(Number(p.shareRate) * 100).toFixed(0)}%</TableCell>
                          <TableCell>
                            <strong>₹{Number(p.amount).toLocaleString('en-IN')}</strong>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateDialogOpen(false)}>Cancel</Button>
            <Button
              type="submit"
              variant="contained"
              disabled={submittingRequest || selectedPayableIds.length === 0}
            >
              {submittingRequest ? <CircularProgress size={24} /> : 'Submit Payout Request'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Approval / Review Modal */}
      <Dialog open={approvalDialogOpen} onClose={() => setApprovalDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Maker-Checker Payout Review</DialogTitle>
        <DialogContent>
          {approvalError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {approvalError}
            </Alert>
          )}
          <Typography variant="body2" sx={{ mb: 2 }}>
            Reviewing this payout request for connector{' '}
            <strong>
              <ConnectorName id={selectedRequest?.connectorId} />
            </strong>
            . Net to pay: <strong>₹{selectedRequest?.total}</strong>.
          </Typography>
          {selectedRequest && <PayoutTaxLines payout={selectedRequest} />}

          <Stack spacing={2}>
            <FormControl fullWidth>
              <InputLabel id="payouts-dashboard-decision">Decision</InputLabel>
              <Select
                labelId="payouts-dashboard-decision"
                value={decision}
                label="Decision"
                onChange={(e) => setDecision(e.target.value as 'APPROVED' | 'REJECTED')}
              >
                <MenuItem value="APPROVED">Approve for Payment</MenuItem>
                <MenuItem value="REJECTED">Reject Payout Request</MenuItem>
              </Select>
            </FormControl>
            <TextField
              fullWidth
              multiline
              rows={3}
              label="Reviewer Comments"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setApprovalDialogOpen(false)}>Cancel</Button>
          <Button
            onClick={handleApprovalSubmit}
            variant="contained"
            color={decision === 'APPROVED' ? 'success' : 'error'}
            disabled={approving}
          >
            {approving ? <CircularProgress size={24} /> : `Confirm ${decision}`}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Record Bank Payment Modal */}
      <Dialog open={paymentDialogOpen} onClose={() => setPaymentDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handlePaymentSubmit} noValidate>
          <DialogTitle>Record Bank Payment Reference (UTR)</DialogTitle>
          <DialogContent>
            {paymentError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {paymentError}
              </Alert>
            )}
            <Typography variant="body2" sx={{ mb: 2 }}>
              Enter the bank Unique Transaction Reference (UTR) for payout this payout (₹
              {selectedRequest?.total}).
            </Typography>
            <TextField
              required
              fullWidth
              label="Bank UTR / Transaction Reference"
              placeholder="e.g. UTR1029384756"
              value={paymentUtr}
              error={Boolean(paymentError)}
              helperText={paymentError}
              onChange={(e) => {
                setPaymentUtr(e.target.value);
                if (paymentError) setPaymentError(null);
              }}
              inputProps={{ 'data-testid': 'payment.utr' }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPaymentDialogOpen(false)}>Cancel</Button>
            <Button
              type="submit"
              variant="contained"
              color="success"
              disabled={recordingPayment}
              data-testid="payment.submit"
            >
              {recordingPayment ? <CircularProgress size={24} /> : 'Record Payment'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Record Failure Modal */}
      <Dialog open={failureDialogOpen} onClose={() => setFailureDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleFailureSubmit} noValidate>
          <DialogTitle>Record Bank Payment Failure</DialogTitle>
          <DialogContent>
            {failureError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {failureError}
              </Alert>
            )}
            <Typography variant="body2" sx={{ mb: 2 }}>
              Recording a payment failure will mark this payout as <code>PAYMENT_FAILED</code> and return all
              constituent payables back to <code>ELIGIBLE</code>.
            </Typography>
            <TextField
              required
              fullWidth
              label="Failure Reason"
              value={failureReason}
              error={Boolean(failureError)}
              helperText={failureError}
              onChange={(e) => {
                setFailureReason(e.target.value);
                if (failureError) setFailureError(null);
              }}
              inputProps={{ 'data-testid': 'payment.failureReason' }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setFailureDialogOpen(false)}>Cancel</Button>
            <Button
              type="submit"
              variant="contained"
              color="error"
              disabled={recordingFailure}
              data-testid="payment.failureSubmit"
            >
              {recordingFailure ? <CircularProgress size={24} /> : 'Record Failure'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </Container>
  );
}
