import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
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
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { errorText } from '../../api/client';
import { ConnectorSelect } from '../connectors/ConnectorSelect';
import { hasPermission, useMe } from '../../api/useMe';
import { Can } from '../../shell/Can';
import { ConnectorName, LenderName } from '../../shell/display';
import { fetchLenders } from '../lenders/api';
import type { Lender } from '../lenders/types';
import { DataTable, PageHeader, StatCard, StatCardGrid, StatusBadge, type ColumnDef } from '../../ui';
import {
  approveCommissionPlan,
  approveRecalculationProposal,
  calculateCommission,
  createClawback,
  createCommissionPlan,
  createRecalculationProposal,
  fetchCalculations,
  fetchCommissionPlans,
  fetchPayables,
  fetchRecalculationProposals,
} from './api';
import type {
  CalculateCommissionInput,
  CommissionBasis,
  CommissionCalculation,
  CommissionPayable,
  CommissionPlan,
  CreateClawbackInput,
  CreateCommissionPlanInput,
  CreateRecalculationProposalInput,
  QualifyingEvent,
  ProductCategory,
  RecalculationProposal,
  RoundingMode,
} from './types';
import { PRODUCT_CATEGORIES } from './types';
import { RowAction } from '../../shell/RowAction';
import { NotSet } from '../../ui/NotSet';
import { CommissionSlabEditor } from './CommissionSlabEditor';
import { connectorShareFields } from './connector-share-fields';

export function CommissionDashboardPage() {
  const me = useMe();
  const currentUserId = me.data?.id;

  const canEditPlan = hasPermission(me.data, 'commission.plan.edit');
  const canApprovePlan = hasPermission(me.data, 'commission.plan.approve');
  const canCreateClawback = hasPermission(me.data, 'adjustment.create');
  const canApproveRecalc = hasPermission(me.data, 'adjustment.approve');

  const [activeTab, setActiveTab] = useState<number>(0);
  // P2-01: which plan's payout grid the Rate Slabs tab is showing.
  const [slabPlanId, setSlabPlanId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Data states
  const [plans, setPlans] = useState<CommissionPlan[]>([]);
  const [calculations, setCalculations] = useState<CommissionCalculation[]>([]);
  const [payables, setPayables] = useState<CommissionPayable[]>([]);
  const [lenders, setLenders] = useState<Lender[]>([]);

  // Create Plan Dialog
  const [createPlanOpen, setCreatePlanOpen] = useState<boolean>(false);
  const [planLenderId, setPlanLenderId] = useState<string>('');
  const [planQualifyingEvent, setPlanQualifyingEvent] = useState<QualifyingEvent>('DISBURSEMENT');
  const [planBasis, setPlanBasis] = useState<CommissionBasis>('DISBURSED_AMOUNT');
  const [planRoundingMode, setPlanRoundingMode] = useState<RoundingMode>('HALF_UP');
  const [planClawbackDays, setPlanClawbackDays] = useState<number>(90);
  const [planRuleSetId, setPlanRuleSetId] = useState<string>('');
  const [savingPlan, setSavingPlan] = useState<boolean>(false);
  const [planError, setPlanError] = useState<string | null>(null);

  // Calculate Commission Dialog
  const [calcDialogOpen, setCalcDialogOpen] = useState<boolean>(false);
  const [calcLenderId, setCalcLenderId] = useState<string>('');
  const [calcTrancheId, setCalcTrancheId] = useState<string>('');
  const [calcBasisAmount, setCalcBasisAmount] = useState<string>('5000000.00');
  const [calcRate, setCalcRate] = useState<number>(0.015);
  // P2-01: the engine has no default rate any more. Either the plan's grid prices the tranche (and the product
  // category decides which band), or the user states a rate explicitly for a correction.
  const [calcPricing, setCalcPricing] = useState<'SLAB' | 'CUSTOM'>('SLAB');
  const [calcProductCategory, setCalcProductCategory] = useState<ProductCategory>('PL');
  // P2-03: no connector is preselected, and the share is empty by default: the API then pays the connector's own configured share (70% when it has none).
  // A value typed here is a manual correction and wins over the connector's share.
  const [calcConnectorId, setCalcConnectorId] = useState<string>('');
  const [calcConnectorShare, setCalcConnectorShare] = useState<string>('');
  const [calculating, setCalculating] = useState<boolean>(false);
  const [calcError, setCalcError] = useState<string | null>(null);

  // Record Clawback Dialog
  const [clawbackDialogOpen, setClawbackDialogOpen] = useState<boolean>(false);
  const [selectedPayable, setSelectedPayable] = useState<CommissionPayable | null>(null);
  const [clawbackAmount, setClawbackAmount] = useState<string>('');
  const [clawbackReason, setClawbackReason] = useState<string>('Early loan foreclosure within 90 days');
  const [clawbackEvidence, setClawbackEvidence] = useState<string>('lender_clawback_notice_2026.pdf');
  const [savingClawback, setSavingClawback] = useState<boolean>(false);
  const [clawbackError, setClawbackError] = useState<string | null>(null);

  // Recalculation Proposal Dialog
  const [recalcDialogOpen, setRecalcDialogOpen] = useState<boolean>(false);
  const [recalcReason, setRecalcReason] = useState<string>('Quarterly rate revision adjustment');
  const [recalcCalcIds, setRecalcCalcIds] = useState<string>('');
  const [savingRecalc, setSavingRecalc] = useState<boolean>(false);
  const [recalcError, setRecalcError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<RecalculationProposal[]>([]);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [plansRes, calcsRes, payRes, lendRes, propsRes] = await Promise.all([
        fetchCommissionPlans({ limit: 50 }),
        fetchCalculations({ limit: 50 }),
        fetchPayables({ limit: 50 }),
        fetchLenders({ limit: 100 }),
        fetchRecalculationProposals(),
      ]);
      setPlans(plansRes.data);
      setCalculations(calcsRes.data);
      setPayables(payRes.data);
      setLenders(lendRes.data);
      setProposals(propsRes.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planLenderId) {
      setPlanError('Please select a banking partner.');
      return;
    }
    try {
      setSavingPlan(true);
      setPlanError(null);
      const input: CreateCommissionPlanInput = {
        lenderId: planLenderId,
        qualifyingEvent: planQualifyingEvent,
        basis: planBasis,
        roundingMode: planRoundingMode,
        clawbackWindowDays: planClawbackDays,
        ruleSetId: planRuleSetId.trim() || undefined,
      };
      await createCommissionPlan(input);
      setSuccessMsg('Commission plan created in DRAFT. Pending two-person approval (SOD-02).');
      setCreatePlanOpen(false);
      await loadData();
    } catch (err) {
      setPlanError(errorText(err));
    } finally {
      setSavingPlan(false);
    }
  };

  const handleApprovePlan = async (plan: CommissionPlan) => {
    if (plan.createdBy === currentUserId) {
      setError('Maker-Checker Violation (SOD-02): Plan creator cannot approve their own commission plan.');
      return;
    }
    try {
      setError(null);
      await approveCommissionPlan(plan.id, plan.lockVersion);
      setSuccessMsg(`Commission plan ${plan.id} approved and marked ACTIVE.`);
      await loadData();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleCalculateCommission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!calcLenderId || !calcTrancheId.trim()) {
      setCalcError('Banking partner and Payout ID are required.');
      return;
    }
    try {
      setCalculating(true);
      setCalcError(null);
      const input: CalculateCommissionInput = {
        lenderId: calcLenderId,
        trancheId: calcTrancheId.trim(),
        basisAmount: calcBasisAmount.trim(),
        ...(calcPricing === 'CUSTOM' ? { customRate: calcRate } : { productCategory: calcProductCategory }),
        connectorId: calcConnectorId.trim() || undefined,
        // Only a share typed on purpose is sent; empty means "use the connector's own share".
        ...connectorShareFields(calcConnectorId, calcConnectorShare),
      };
      const res = await calculateCommission(input);
      setSuccessMsg(
        `Calculated ₹${res.calculation.grossAmount} commission (Payable: ₹${res.payable?.amount ?? '0.00'}).`,
      );
      setCalcDialogOpen(false);
      setCalcTrancheId('');
      await loadData();
    } catch (err) {
      setCalcError(errorText(err));
    } finally {
      setCalculating(false);
    }
  };

  const handleOpenClawback = (payable: CommissionPayable) => {
    setSelectedPayable(payable);
    setClawbackAmount(payable.amount);
    setClawbackError(null);
    setClawbackDialogOpen(true);
  };

  const handleSaveClawback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPayable) return;
    try {
      setSavingClawback(true);
      setClawbackError(null);
      const input: CreateClawbackInput = {
        calculationId: selectedPayable.calculationId,
        payableId: selectedPayable.id,
        amount: clawbackAmount.trim(),
        reason: clawbackReason.trim(),
        evidenceRef: clawbackEvidence.trim() || undefined,
      };
      await createClawback(input);
      setSuccessMsg(`Take-back registered for payable ${selectedPayable.id}. Payable placed ON_HOLD.`);
      setClawbackDialogOpen(false);
      await loadData();
    } catch (err) {
      setClawbackError(errorText(err));
    } finally {
      setSavingClawback(false);
    }
  };

  const handleCreateRecalc = async (e: React.FormEvent) => {
    e.preventDefault();
    const ids = recalcCalcIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) {
      setRecalcError('Please specify at least one affected calculation ID.');
      return;
    }
    try {
      setSavingRecalc(true);
      setRecalcError(null);
      const input: CreateRecalculationProposalInput = {
        reason: recalcReason.trim(),
        affectedCalculationIds: ids,
      };
      const prop = await createRecalculationProposal(input);
      setProposals([prop, ...proposals]);
      setSuccessMsg(`Recalculation proposal ${prop.id} submitted for checker approval (SOD-07).`);
      setRecalcDialogOpen(false);
    } catch (err) {
      setRecalcError(errorText(err));
    } finally {
      setSavingRecalc(false);
    }
  };

  const handleApproveRecalc = async (propId: string) => {
    try {
      setError(null);
      const res = await approveRecalculationProposal(propId);
      setSuccessMsg(`Proposal approved: ${res.supersededCalculationsCount} calculation(s) superseded.`);
      await loadData();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const getPayableChipColor = (state: string) => {
    switch (state) {
      case 'ELIGIBLE':
        return 'success';
      case 'ON_HOLD':
        return 'warning';
      case 'IN_PAYOUT':
        return 'info';
      case 'PAID':
        return 'primary';
      case 'REVERSED':
        return 'error';
      default:
        return 'default';
    }
  };

  // Plan codes read as words in the table ("DISBURSED_AMOUNT" → "disbursed amount").
  const words = (code: string | null | undefined) => (code ? code.replace(/_/g, ' ').toLowerCase() : '');
  const capitalised = (code: string | null | undefined) => {
    const w = words(code);
    return w.charAt(0).toUpperCase() + w.slice(1);
  };

  // Related plan terms share a column (rule set under the partner, basis under the event, take-back under rounding), so the table
  // fits its card without a sideways scroll.
  const planColumns: ColumnDef<CommissionPlan>[] = [
    {
      id: 'lender',
      header: 'Banking partner',
      accessor: (p) => (
        <Box>
          <LenderName id={p.lenderId} typographyProps={{ fontWeight: 600 }} />
          <Typography variant="caption" color="text.secondary" display="block">
            {p.ruleSetId ? 'Custom rule set' : 'Default rule set'}
          </Typography>
        </Box>
      ),
    },
    {
      id: 'qualifyingEvent',
      header: 'Commission on',
      accessor: (p) => (
        <Box>
          <Typography variant="body2">{capitalised(p.qualifyingEvent)}</Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            on {words(p.basis)}
          </Typography>
        </Box>
      ),
    },
    {
      id: 'rules',
      header: 'Rules',
      accessor: (p) => (
        <Box sx={{ whiteSpace: 'nowrap' }}>
          <Typography variant="body2">{p.clawbackWindowDays}-day take-back</Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            Rounding: {words(p.roundingMode)}
          </Typography>
        </Box>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (p) => <StatusBadge status={p.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (p) => (
        <RowAction allowed={p.status === 'DRAFT' && canApprovePlan}>
          <Button
            size="small"
            variant="contained"
            color="success"
            disabled={p.createdBy === currentUserId}
            onClick={() => handleApprovePlan(p)}
            title="Two-person approval (SOD-02): someone other than the plan's author approves it"
            sx={{ whiteSpace: 'nowrap' }}
          >
            Approve
          </Button>
        </RowAction>
      ),
    },
  ];

  const calcColumns: ColumnDef<CommissionCalculation>[] = [
    {
      id: 'lender',
      header: 'Banking partner',
      accessor: (c) => <LenderName id={c.lenderId} />,
    },
    {
      id: 'basisAmount',
      header: 'Basis Amount (₹)',
      accessor: (c) => `₹${Number(c.basisAmount).toLocaleString('en-IN')}`,
    },
    {
      id: 'productCategory',
      header: 'Product',
      accessor: (c) => c.productCategory ?? <NotSet>Any</NotSet>,
    },
    {
      id: 'rate',
      header: 'Rate',
      accessor: (c) => `${(Number(c.rate) * 100).toFixed(2)}%`,
    },
    {
      id: 'slab',
      header: 'Priced by',
      // Which band the rate came from. "Custom rate" is not a gap in the data: a manual correction has no band.
      accessor: (c) =>
        c.slabId ? (
          <Typography variant="body2" title={c.slabId}>
            Slab band
          </Typography>
        ) : (
          <NotSet>Custom rate</NotSet>
        ),
    },
    {
      id: 'grossAmount',
      header: 'Gross Amount (₹)',
      accessor: (c) => <strong>₹{Number(c.grossAmount).toLocaleString('en-IN')}</strong>,
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (c) => <StatusBadge status={c.status} />,
    },
  ];

  const payableColumns: ColumnDef<CommissionPayable>[] = [
    {
      id: 'connector',
      header: 'Connector',
      accessor: (p) => <ConnectorName id={p.connectorId} typographyProps={{ fontWeight: 600 }} />,
    },
    {
      id: 'shareRate',
      header: 'Share Rate',
      accessor: (p) => `${(Number(p.shareRate) * 100).toFixed(1)}%`,
    },
    {
      id: 'amount',
      header: 'Payable Amount (₹)',
      accessor: (p) => <strong>₹{Number(p.amount).toLocaleString('en-IN')}</strong>,
    },
    {
      id: 'state',
      header: 'State',
      accessor: (p) => <StatusBadge status={p.state} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (p) => (
        <RowAction allowed={canCreateClawback && p.state === 'ELIGIBLE'}>
          <Button size="small" color="warning" onClick={() => handleOpenClawback(p)}>
            Commission take-back
          </Button>
        </RowAction>
      ),
    },
  ];

  const proposalColumns: ColumnDef<RecalculationProposal>[] = [
    { id: 'reason', header: 'Reason', accessor: (pr) => <strong>{pr.reason}</strong> },
    {
      id: 'affected',
      header: 'Affected Calculations',
      accessor: (pr) => pr.affectedCalculationIds.join(', '),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (pr) => <StatusBadge status={pr.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (pr) => (
        <RowAction allowed={pr.status === 'PENDING' && canApproveRecalc}>
          <Button
            size="small"
            variant="contained"
            color="success"
            disabled={pr.createdBy === currentUserId}
            onClick={() => handleApproveRecalc(pr.id)}
          >
            Approve (SOD-07)
          </Button>
        </RowAction>
      ),
    },
  ];

  return (
    <Container maxWidth={false} disableGutters>
      <PageHeader
        title="Commission Management Hub"
        subtitle="Banking partner plans, calculations for each payout, sharing and take-backs"
        actions={
          <Stack direction="row" spacing={1}>
            {canEditPlan && activeTab === 0 && (
              <Button
                variant="contained"
                onClick={() => {
                  setPlanError(null);
                  setCreatePlanOpen(true);
                }}
              >
                Add Commission Plan
              </Button>
            )}
            {activeTab === 1 && (
              <Can action="commission.calculate">
                <Button
                  variant="contained"
                  onClick={() => {
                    setCalcError(null);
                    setCalcDialogOpen(true);
                  }}
                >
                  Calculate Commission
                </Button>
              </Can>
            )}
            {activeTab === 2 && canEditPlan && (
              <Button
                variant="contained"
                onClick={() => {
                  setRecalcError(null);
                  setRecalcDialogOpen(true);
                }}
              >
                New Recalculation Proposal
              </Button>
            )}
          </Stack>
        }
      />

      {/* KPI Stat Cards */}
      <StatCardGrid columns={{ xs: 12, sm: 6, md: 3 }} sx={{ mb: 3 }}>
        <StatCard
          title="Commission Plans"
          value={plans.length}
          subtext="Active & draft banking partner agreements"
        />
        <StatCard
          title="Calculations"
          value={calculations.length}
          subtext="Payout calculations"
          colorVariant="primary"
        />
        <StatCard
          title="Connector Payables"
          value={payables.length}
          subtext="Connector revenue shares"
          colorVariant="secondary"
        />
        <StatCard
          title="Recalc Proposals"
          value={proposals.length}
          subtext="Pending audit & adjustments"
          colorVariant="warning"
        />
      </StatCardGrid>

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
          <Tab label="1. Commission Plans" />
          <Tab label="2. Calculations & Connector Payables" />
          <Tab label="3. Recalculation Proposals" />
          <Tab label="4. Rate Slabs" />
        </Tabs>
      </Paper>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 6 }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          {/* TAB 1: Commission Plans */}
          {activeTab === 0 && (
            <Card>
              <CardHeader
                title="Banking Partner Commission Plans"
                subheader="One ACTIVE plan per banking partner with two-person approval (SOD-02)"
              />
              <Divider />
              <DataTable<CommissionPlan>
                columns={planColumns}
                data={plans}
                emptyTitle="No commission plans configured. Add a plan to enable loan payout commission calculations."
              />
            </Card>
          )}

          {/* TAB 2: Calculations & Payables */}
          {activeTab === 1 && (
            <Stack spacing={4}>
              <Card>
                <CardHeader
                  title="Earned Commission Calculations"
                  subheader="Saved calculation for each loan payout"
                />
                <Divider />
                <DataTable<CommissionCalculation>
                  columns={calcColumns}
                  data={calculations}
                  emptyTitle='No calculations generated yet. Click "Calculate Commission" above.'
                />
              </Card>

              <Card>
                <CardHeader
                  title="Connector Payables Register"
                  subheader="Connector commission shares, with take-back rules"
                />
                <Divider />
                <DataTable<CommissionPayable>
                  columns={payableColumns}
                  data={payables}
                  emptyTitle="No connector payables registered."
                />
              </Card>
            </Stack>
          )}

          {/* TAB 3: Recalculation Proposals */}
          {activeTab === 2 && (
            <Card>
              <CardHeader
                title="Commission Recalculation Proposals"
                subheader="Two-person approval for replacing old calculations (SOD-07)"
              />
              <Divider />
              <DataTable<RecalculationProposal>
                columns={proposalColumns}
                data={proposals}
                emptyTitle="No recalculation proposals pending review."
              />
            </Card>
          )}

          {/* TAB 4: Rate Slabs (P2-01) */}
          {activeTab === 3 && (
            <Stack spacing={3}>
              <Card>
                <CardHeader
                  title="Banking partner payout grid"
                  subheader="Pick a plan to see the volume bands its calculations are priced on."
                />
                <Divider />
                <CardContent>
                  <TextField
                    select
                    size="small"
                    label="Commission plan"
                    value={slabPlanId}
                    onChange={(e) => setSlabPlanId(e.target.value)}
                    sx={{ minWidth: { xs: 0, sm: 340 }, width: { xs: '100%', sm: 'auto' } }}
                    inputProps={{ 'data-testid': 'commission.slab-plan' }}
                  >
                    {plans.map((p) => (
                      <MenuItem key={p.id} value={p.id}>
                        {lenders.find((l) => l.id === p.lenderId)?.name ?? p.lenderId} — {p.status}
                      </MenuItem>
                    ))}
                  </TextField>
                </CardContent>
              </Card>

              {slabPlanId ? (
                (() => {
                  const selected = plans.find((p) => p.id === slabPlanId);
                  return selected ? <CommissionSlabEditor plan={selected} canEdit={canEditPlan} /> : null;
                })()
              ) : (
                <Alert severity="info">Select a commission plan above to see or edit its payout grid.</Alert>
              )}
            </Stack>
          )}
        </>
      )}

      {/* Create Commission Plan Modal */}
      <Dialog open={createPlanOpen} onClose={() => setCreatePlanOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleCreatePlan}>
          <DialogTitle>Create Commission Plan</DialogTitle>
          <DialogContent>
            {planError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {planError}
              </Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <FormControl fullWidth required>
                <InputLabel id="commission-dashboard-banking-partner">Banking partner</InputLabel>
                <Select
                  labelId="commission-dashboard-banking-partner"
                  value={planLenderId}
                  label="Banking partner"
                  onChange={(e) => setPlanLenderId(e.target.value)}
                >
                  {lenders.map((l) => (
                    <MenuItem key={l.id} value={l.id}>
                      {l.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl fullWidth>
                <InputLabel id="commission-dashboard-qualifying-event">Qualifying Event</InputLabel>
                <Select
                  labelId="commission-dashboard-qualifying-event"
                  value={planQualifyingEvent}
                  label="Qualifying Event"
                  onChange={(e) => setPlanQualifyingEvent(e.target.value as QualifyingEvent)}
                >
                  <MenuItem value="DISBURSEMENT">Loan payout (Standard)</MenuItem>
                  <MenuItem value="SANCTION">Loan Approval</MenuItem>
                  <MenuItem value="FIRST_EMI">First EMI Paid</MenuItem>
                </Select>
              </FormControl>
              <FormControl fullWidth>
                <InputLabel id="commission-dashboard-calculation-basis">Calculation Basis</InputLabel>
                <Select
                  labelId="commission-dashboard-calculation-basis"
                  value={planBasis}
                  label="Calculation Basis"
                  onChange={(e) => setPlanBasis(e.target.value as CommissionBasis)}
                >
                  <MenuItem value="DISBURSED_AMOUNT">Amount Paid Out (Standard)</MenuItem>
                  <MenuItem value="SANCTION_AMOUNT">Approved Loan Amount</MenuItem>
                  <MenuItem value="NET_LOAN">Net Loan Amount</MenuItem>
                </Select>
              </FormControl>
              <FormControl fullWidth>
                <InputLabel id="commission-dashboard-rounding-mode">Rounding Mode</InputLabel>
                <Select
                  labelId="commission-dashboard-rounding-mode"
                  value={planRoundingMode}
                  label="Rounding Mode"
                  onChange={(e) => setPlanRoundingMode(e.target.value as RoundingMode)}
                >
                  <MenuItem value="HALF_UP">Half Up (Financial Standard)</MenuItem>
                  <MenuItem value="FLOOR">Floor (Round Down)</MenuItem>
                  <MenuItem value="CEIL">Ceiling (Round Up)</MenuItem>
                </Select>
              </FormControl>
              <TextField
                fullWidth
                type="number"
                label="Take-back period (days)"
                value={planClawbackDays}
                onChange={(e) => setPlanClawbackDays(Math.max(0, Number(e.target.value)))}
                inputProps={{ min: 0 }}
                onKeyDown={(e) => {
                  if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                }}
              />
              <TextField
                fullWidth
                label="Rule Set ID (DK-commission.calculate)"
                placeholder="rs_comm_standard_01"
                value={planRuleSetId}
                onChange={(e) => setPlanRuleSetId(e.target.value)}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreatePlanOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={savingPlan}>
              {savingPlan ? <CircularProgress size={24} /> : 'Create Plan'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Calculate Commission Modal */}
      <Dialog open={calcDialogOpen} onClose={() => setCalcDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleCalculateCommission}>
          <DialogTitle>Calculate commission for a loan payout</DialogTitle>
          <DialogContent>
            {calcError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {calcError}
              </Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <FormControl fullWidth required>
                <InputLabel id="commission-dashboard-banking-partner-2">Banking partner</InputLabel>
                <Select
                  labelId="commission-dashboard-banking-partner-2"
                  value={calcLenderId}
                  label="Banking partner"
                  onChange={(e) => setCalcLenderId(e.target.value)}
                >
                  {lenders.map((l) => (
                    <MenuItem key={l.id} value={l.id}>
                      {l.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <TextField
                required
                fullWidth
                label="Loan payout ID"
                placeholder="tranche_disb_001"
                value={calcTrancheId}
                onChange={(e) => setCalcTrancheId(e.target.value)}
              />
              <TextField
                required
                fullWidth
                label="Amount the commission is worked out on (₹)"
                value={calcBasisAmount}
                onChange={(e) => setCalcBasisAmount(e.target.value)}
              />
              <TextField
                select
                fullWidth
                label="Rate comes from"
                value={calcPricing}
                onChange={(e) => setCalcPricing(e.target.value as 'SLAB' | 'CUSTOM')}
                inputProps={{ 'data-testid': 'commission.calc-pricing' }}
              >
                <MenuItem value="SLAB">The plan&apos;s payout grid</MenuItem>
                <MenuItem value="CUSTOM">A rate I state here</MenuItem>
              </TextField>
              {calcPricing === 'SLAB' ? (
                <TextField
                  select
                  required
                  fullWidth
                  label="Product"
                  helperText="Decides which band of the grid applies, together with the banking partner's volume this month"
                  value={calcProductCategory}
                  onChange={(e) => setCalcProductCategory(e.target.value as ProductCategory)}
                  inputProps={{ 'data-testid': 'commission.calc-product' }}
                >
                  {PRODUCT_CATEGORIES.map((c) => (
                    <MenuItem key={c} value={c}>
                      {c}
                    </MenuItem>
                  ))}
                </TextField>
              ) : (
                <TextField
                  required
                  fullWidth
                  type="number"
                  inputProps={{ min: 0, step: 0.001, 'data-testid': 'commission.calc-custom-rate' }}
                  label="Commission Rate (e.g. 0.015 for 1.5%)"
                  helperText="Recorded as a custom rate, with no band behind it"
                  value={calcRate}
                  onChange={(e) => setCalcRate(Math.max(0, Number(e.target.value)))}
                  onKeyDown={(e) => {
                    if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                  }}
                />
              )}
              <ConnectorSelect
                label="Referred by connector"
                placeholder="Optional: select sourcing partner..."
                value={calcConnectorId || null}
                onChange={(id) => setCalcConnectorId(id ?? '')}
                helperText="Select the partner earning referral commission split"
              />
              <TextField
                fullWidth
                type="number"
                inputProps={{ min: 0, max: 1, step: 0.05 }}
                label="Override share (optional, e.g. 0.70 for 70%)"
                helperText="Leave empty to pay the connector's own commission share. The DSA keeps the rest."
                disabled={!calcConnectorId}
                value={calcConnectorShare}
                onChange={(e) => setCalcConnectorShare(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
                }}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCalcDialogOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={calculating}>
              {calculating ? <CircularProgress size={24} /> : 'Execute Calculation'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Record Clawback Modal */}
      <Dialog open={clawbackDialogOpen} onClose={() => setClawbackDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleSaveClawback}>
          <DialogTitle>Record commission taken back</DialogTitle>
          <DialogContent>
            {clawbackError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {clawbackError}
              </Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                required
                fullWidth
                label="Amount taken back (₹)"
                value={clawbackAmount}
                onChange={(e) => setClawbackAmount(e.target.value)}
              />
              <TextField
                required
                fullWidth
                label="Reason"
                value={clawbackReason}
                onChange={(e) => setClawbackReason(e.target.value)}
              />
              <TextField
                fullWidth
                label="Evidence Reference"
                value={clawbackEvidence}
                onChange={(e) => setClawbackEvidence(e.target.value)}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setClawbackDialogOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" color="warning" disabled={savingClawback}>
              {savingClawback ? <CircularProgress size={24} /> : 'Confirm Take-back'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Recalculation Proposal Modal */}
      <Dialog open={recalcDialogOpen} onClose={() => setRecalcDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleCreateRecalc}>
          <DialogTitle>New Recalculation Proposal</DialogTitle>
          <DialogContent>
            {recalcError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {recalcError}
              </Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                required
                fullWidth
                label="Reason for Recalculation"
                value={recalcReason}
                onChange={(e) => setRecalcReason(e.target.value)}
              />
              <TextField
                required
                fullWidth
                label="Affected Calculation IDs (comma-separated)"
                placeholder="ccal_01, ccal_02"
                value={recalcCalcIds}
                onChange={(e) => setRecalcCalcIds(e.target.value)}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRecalcDialogOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={savingRecalc}>
              {savingRecalc ? <CircularProgress size={24} /> : 'Submit Proposal'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </Container>
  );
}
