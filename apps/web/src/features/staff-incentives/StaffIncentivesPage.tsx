// apps/web/src/features/staff-incentives/StaffIncentivesPage.tsx — staff incentives (task F-04; finance lane, owner Devyani, built by Bhushan).
// "Monthly runs": prepare a month that has ended, read its lines, adjust a line with a reason, cancel a draft, approve it (someone other
// than the preparer, with step-up) and download the payroll file. "Plans": who is paid on what, by slab. "My incentives" (/my-incentives,
// open to every staff user): the signed-in user's own lines of approved months.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import type { IncentiveMetricCode } from '@dsa/contracts';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { DataTable, PageHeader, type ColumnDef } from '../../ui';
import {
  adjustLine,
  approveRun,
  cancelRun,
  createPlan,
  downloadPayrollFile,
  getRun,
  listMine,
  listPlans,
  listRuns,
  prepareRun,
  updatePlan,
  type IncentiveLine,
  type IncentivePlan,
  type IncentiveRun,
  type MyIncentiveItem,
} from './api';
import {
  COMMON_ROLES,
  METRIC_LABEL,
  OUTCOME_LABEL,
  RUN_STATUS_LABEL,
  adjustmentFromText,
  lastClosedMonth,
  metricValue,
  monthLabel,
  rupees,
  slabText,
  slabsFromDraft,
  type SlabDraft,
} from './incentives-view';

type Toast = { type: 'success' | 'error'; text: string } | null;
type SetToast = (t: Toast) => void;

const statusColor = (s: string) => (s === 'APPROVED' ? 'success' : s === 'CANCELLED' ? 'default' : 'warning');

// ---- monthly runs ------------------------------------------------------------------------------------------------------------------

function RunsTab({
  setToast,
  canManage,
  canApprove,
  canExport,
  meId,
}: {
  setToast: SetToast;
  canManage: boolean;
  canApprove: boolean;
  canExport: boolean;
  meId: string | undefined;
}) {
  const qc = useQueryClient();
  const runs = useQuery({ queryKey: ['staff-incentives', 'runs'], queryFn: listRuns });
  const [selected, setSelected] = useState<string | null>(null);
  const [period, setPeriod] = useState(lastClosedMonth(new Date()));
  const prepare = useMutation({
    mutationFn: () => prepareRun(period),
    onSuccess: (run) => {
      setToast({
        type: 'success',
        text: `${monthLabel(run.period)} prepared: ${run.lineCount} lines, ${rupees(run.totalAmount)}.`,
      });
      setSelected(run.id);
      void qc.invalidateQueries({ queryKey: ['staff-incentives'] });
    },
    onError: (e) => setToast({ type: 'error', text: errorText(e) }),
  });

  const columns: ColumnDef<IncentiveRun>[] = [
    { id: 'period', header: 'Month', render: (r) => monthLabel(r.period) },
    {
      id: 'status',
      header: 'Status',
      render: (r) => <Chip size="small" label={RUN_STATUS_LABEL[r.status]} color={statusColor(r.status)} />,
    },
    { id: 'lines', header: 'Lines', align: 'right', render: (r) => r.lineCount },
    { id: 'total', header: 'Total', align: 'right', render: (r) => rupees(r.totalAmount) },
    { id: 'exported', header: 'Payroll file', render: (r) => (r.exportedAt ? 'Downloaded' : '—') },
  ];

  return (
    <Stack spacing={3}>
      {canManage && (
        <Card variant="outlined">
          <CardContent>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
              <TextField
                type="month"
                label="Month"
                size="small"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                inputProps={{ max: lastClosedMonth(new Date()), 'data-testid': 'incentives.prepare-month' }}
                InputLabelProps={{ shrink: true }}
              />
              <Button
                variant="contained"
                disabled={!period || prepare.isPending}
                onClick={() => prepare.mutate()}
                data-testid="incentives.prepare"
              >
                Prepare month
              </Button>
              <Typography variant="body2" color="text.secondary">
                Works out each person’s incentive from their approved target and what they achieved. A month
                can be prepared once it has ended.
              </Typography>
            </Stack>
          </CardContent>
        </Card>
      )}
      <DataTable
        columns={columns}
        data={runs.data ?? []}
        keyExtractor={(r) => r.id}
        isLoading={runs.isLoading}
        isError={runs.isError}
        error={runs.error}
        onRetry={() => void runs.refetch()}
        onRowClick={(r) => setSelected(r.id)}
        emptyTitle="No months prepared yet"
        emptyDescription="Prepare a month that has ended to work out the incentives."
        dataTestId="incentives.runs"
      />
      {selected && (
        <RunDetail
          id={selected}
          setToast={setToast}
          canManage={canManage}
          canApprove={canApprove}
          canExport={canExport}
          meId={meId}
          onClose={() => setSelected(null)}
        />
      )}
    </Stack>
  );
}

function RunDetail({
  id,
  setToast,
  canManage,
  canApprove,
  canExport,
  meId,
  onClose,
}: {
  id: string;
  setToast: SetToast;
  canManage: boolean;
  canApprove: boolean;
  canExport: boolean;
  meId: string | undefined;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const run = useQuery({ queryKey: ['staff-incentives', 'run', id], queryFn: () => getRun(id) });
  const [adjusting, setAdjusting] = useState<IncentiveLine | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['staff-incentives'] });
  const approve = useMutation({
    mutationFn: () => approveRun(run.data!),
    onSuccess: (r) => {
      setToast({
        type: 'success',
        text: `${monthLabel(r.period)} approved. The payroll file can now be downloaded.`,
      });
      refresh();
    },
    onError: (e) => setToast({ type: 'error', text: errorText(e) }),
  });
  const download = useMutation({
    mutationFn: () => downloadPayrollFile(run.data!),
    onSuccess: refresh,
    onError: (e) => setToast({ type: 'error', text: errorText(e) }),
  });

  if (run.isLoading) return <Typography color="text.secondary">Loading…</Typography>;
  if (run.isError || !run.data) return <Alert severity="error">{errorText(run.error)}</Alert>;
  const r = run.data;
  const draft = r.status === 'DRAFT';
  const preparedByMe = r.preparedBy === meId;

  const columns: ColumnDef<IncentiveLine>[] = [
    { id: 'name', header: 'Person', render: (l) => l.userDisplayName },
    { id: 'plan', header: 'Plan', render: (l) => l.planName },
    {
      id: 'target',
      header: 'Target',
      align: 'right',
      render: (l) => metricValue(l.metricCode, l.targetValue),
    },
    {
      id: 'actual',
      header: 'Achieved',
      align: 'right',
      render: (l) => metricValue(l.metricCode, l.actualValue),
    },
    {
      id: 'pct',
      header: '%',
      align: 'right',
      render: (l) => (l.achievementPct === null ? '—' : `${l.achievementPct}%`),
    },
    { id: 'outcome', header: 'Result', render: (l) => OUTCOME_LABEL[l.outcome] ?? l.outcome },
    {
      id: 'adjust',
      header: 'Adjustment',
      align: 'right',
      render: (l) =>
        l.adjustmentAmount === '0.00' ? (
          '—'
        ) : (
          <span title={l.adjustmentReason ?? ''}>{rupees(l.adjustmentAmount)}</span>
        ),
    },
    {
      id: 'final',
      header: 'To pay',
      align: 'right',
      render: (l) => <strong>{rupees(l.finalAmount)}</strong>,
    },
    ...(draft && canManage
      ? [
          {
            id: 'actions',
            header: '',
            render: (l: IncentiveLine) => (
              <Button size="small" onClick={() => setAdjusting(l)} data-testid={`incentives.adjust-${l.id}`}>
                Adjust
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <Card variant="outlined" data-testid="incentives.run-detail">
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 2 }}>
          <Box>
            <Typography variant="h6">
              {monthLabel(r.period)}{' '}
              <Chip
                size="small"
                label={RUN_STATUS_LABEL[r.status]}
                color={statusColor(r.status)}
                sx={{ ml: 1 }}
              />
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {r.lineCount} lines · total {rupees(r.totalAmount)}
              {r.cancelReason ? ` · cancelled: ${r.cancelReason}` : ''}
            </Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose} data-testid="incentives.run-close">
            ×
          </IconButton>
        </Stack>
        <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
          {draft && canApprove && (
            <Button
              variant="contained"
              disabled={preparedByMe || approve.isPending}
              onClick={() => approve.mutate()}
              data-testid="incentives.approve"
            >
              Approve
            </Button>
          )}
          {draft && canManage && (
            <Button color="error" onClick={() => setCancelling(true)} data-testid="incentives.cancel-open">
              Cancel draft
            </Button>
          )}
          {r.status === 'APPROVED' && canExport && (
            <Button
              variant="contained"
              disabled={download.isPending}
              onClick={() => download.mutate()}
              data-testid="incentives.payroll-file"
            >
              Download payroll file
            </Button>
          )}
        </Stack>
        {draft && canApprove && preparedByMe && (
          <Alert severity="info" sx={{ mb: 2 }}>
            You prepared this month, so someone else must approve it.
          </Alert>
        )}
        {draft && (
          <Alert severity="info" sx={{ mb: 2 }}>
            A draft is never recalculated. If targets or figures change, cancel it and prepare the month
            again.
          </Alert>
        )}
        <DataTable
          columns={columns}
          data={r.lines}
          keyExtractor={(l) => l.id}
          emptyTitle="No lines"
          emptyDescription="No one held a role with an active plan in this month, or none of the lines are in your scope."
          dataTestId="incentives.lines"
        />
      </CardContent>
      {adjusting && (
        <AdjustDialog
          line={adjusting}
          onClose={() => setAdjusting(null)}
          onDone={() => {
            setAdjusting(null);
            setToast({ type: 'success', text: 'Adjustment saved.' });
            refresh();
          }}
        />
      )}
      {cancelling && (
        <CancelDialog
          run={r}
          onClose={() => setCancelling(false)}
          onDone={() => {
            setCancelling(false);
            setToast({ type: 'success', text: 'Draft cancelled. The month can be prepared again.' });
            refresh();
          }}
        />
      )}
    </Card>
  );
}

function AdjustDialog({
  line,
  onClose,
  onDone,
}: {
  line: IncentiveLine;
  onClose: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = useState(line.adjustmentAmount === '0.00' ? '' : line.adjustmentAmount);
  const [reason, setReason] = useState(line.adjustmentReason ?? '');
  const parsed = adjustmentFromText(amount || '0');
  const save = useMutation({
    mutationFn: () =>
      adjustLine(line, { adjustmentAmount: parsed!, reason: parsed === '0.00' ? null : reason.trim() }),
    onSuccess: onDone,
  });
  const needsReason = parsed !== null && parsed !== '0.00';
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Adjust {line.userDisplayName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Calculated {rupees(line.calculatedAmount)}. Enter a positive or negative amount in rupees; 0
            removes the adjustment.
          </Typography>
          <TextField
            label="Adjustment (₹)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={parsed === null}
            helperText={parsed === null ? 'Enter an amount such as 500 or -250.50' : ' '}
            inputProps={{ 'data-testid': 'incentives.adjust-amount', inputMode: 'decimal' }}
          />
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={!needsReason}
            multiline
            minRows={2}
            inputProps={{ maxLength: 300, 'data-testid': 'incentives.adjust-reason' }}
          />
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="incentives.adjust-close">
          Close
        </Button>
        <Button
          variant="contained"
          disabled={parsed === null || (needsReason && reason.trim().length < 3) || save.isPending}
          onClick={() => save.mutate()}
          data-testid="incentives.adjust-save"
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function CancelDialog({
  run,
  onClose,
  onDone,
}: {
  run: IncentiveRun;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const cancel = useMutation({ mutationFn: () => cancelRun(run, reason.trim()), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Cancel the {monthLabel(run.period)} draft</DialogTitle>
      <DialogContent>
        <TextField
          label="Why"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          fullWidth
          multiline
          minRows={2}
          sx={{ mt: 1 }}
          inputProps={{ maxLength: 300, 'data-testid': 'incentives.cancel-reason' }}
        />
        {cancel.isError && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {errorText(cancel.error)}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="incentives.cancel-close">
          Keep the draft
        </Button>
        <Button
          color="error"
          variant="contained"
          disabled={reason.trim().length < 3 || cancel.isPending}
          onClick={() => cancel.mutate()}
          data-testid="incentives.cancel-confirm"
        >
          Cancel draft
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- plans -------------------------------------------------------------------------------------------------------------------------

function PlansTab({ setToast, canManage }: { setToast: SetToast; canManage: boolean }) {
  const qc = useQueryClient();
  const plans = useQuery({ queryKey: ['staff-incentives', 'plans'], queryFn: listPlans });
  const [creating, setCreating] = useState(false);
  const retire = useMutation({
    mutationFn: (p: IncentivePlan) => updatePlan(p, { status: 'RETIRED' }),
    onSuccess: (p) => {
      setToast({ type: 'success', text: `${p.name} retired.` });
      void qc.invalidateQueries({ queryKey: ['staff-incentives', 'plans'] });
    },
    onError: (e) => setToast({ type: 'error', text: errorText(e) }),
  });
  const roleLabel = (code: string) => COMMON_ROLES.find((r) => r.code === code)?.label ?? code;
  const columns: ColumnDef<IncentivePlan>[] = [
    { id: 'name', header: 'Plan', render: (p) => p.name },
    { id: 'role', header: 'Paid to', render: (p) => roleLabel(p.roleCode) },
    { id: 'metric', header: 'On', render: (p) => METRIC_LABEL[p.metricCode] },
    {
      id: 'slabs',
      header: 'Slabs',
      render: (p) => (
        <Box>
          {p.slabs.map((s) => (
            <Typography key={s.minAchievementPct} variant="body2">
              {slabText(s)}
            </Typography>
          ))}
          {p.capAmount && (
            <Typography variant="body2" color="text.secondary">
              At most {rupees(p.capAmount)}
            </Typography>
          )}
        </Box>
      ),
    },
    {
      id: 'months',
      header: 'Months',
      render: (p) => `${monthLabel(p.effectiveFrom)} – ${p.effectiveTo ? monthLabel(p.effectiveTo) : 'open'}`,
    },
    { id: 'status', header: 'Status', render: (p) => (p.status === 'ACTIVE' ? 'Active' : 'Retired') },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: '',
            render: (p: IncentivePlan) =>
              p.status === 'ACTIVE' ? (
                <Button
                  size="small"
                  color="error"
                  disabled={retire.isPending}
                  onClick={() => retire.mutate(p)}
                  data-testid={`incentives.plan-retire-${p.id}`}
                >
                  Retire
                </Button>
              ) : null,
          },
        ]
      : []),
  ];
  return (
    <Stack spacing={2}>
      {canManage && (
        <Box>
          <Button variant="contained" onClick={() => setCreating(true)} data-testid="incentives.plan-new">
            New plan
          </Button>
        </Box>
      )}
      <DataTable
        columns={columns}
        data={plans.data ?? []}
        keyExtractor={(p) => p.id}
        isLoading={plans.isLoading}
        isError={plans.isError}
        error={plans.error}
        onRetry={() => void plans.refetch()}
        emptyTitle="No plans yet"
        emptyDescription="A plan says which role is paid, on which target, and how much for each slab of achievement."
        dataTestId="incentives.plans"
      />
      {creating && (
        <PlanDialog
          onClose={() => setCreating(false)}
          onDone={(p) => {
            setCreating(false);
            setToast({ type: 'success', text: `${p.name} created.` });
            void qc.invalidateQueries({ queryKey: ['staff-incentives', 'plans'] });
          }}
        />
      )}
    </Stack>
  );
}

function PlanDialog({ onClose, onDone }: { onClose: () => void; onDone: (p: IncentivePlan) => void }) {
  const [name, setName] = useState('');
  const [roleCode, setRoleCode] = useState('ROLE-RM');
  const [metricCode, setMetricCode] = useState<IncentiveMetricCode>('LEAD_COUNT');
  const [kind, setKind] = useState<'FIXED' | 'RATE'>('FIXED');
  const [rows, setRows] = useState<SlabDraft[]>([{ minPct: '100', value: '' }]);
  const [cap, setCap] = useState('');
  const [from, setFrom] = useState(lastClosedMonth(new Date()));
  const [to, setTo] = useState('');
  const effectiveKind = metricCode === 'DISBURSEMENT_AMOUNT' ? kind : 'FIXED';
  const built = slabsFromDraft(rows, effectiveKind);
  const capOk = cap.trim() === '' || /^\d{1,12}(\.\d{1,2})?$/.test(cap.trim());
  const save = useMutation({
    mutationFn: () =>
      createPlan({
        name: name.trim(),
        roleCode,
        metricCode,
        slabs: built.slabs!,
        capAmount: cap.trim() ? Number(cap).toFixed(2) : null,
        effectiveFrom: from,
        effectiveTo: to || null,
      }),
    onSuccess: onDone,
  });
  const setRow = (i: number, patch: Partial<SlabDraft>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid =
    name.trim().length >= 2 &&
    /^ROLE-[A-Z][A-Z-]{1,40}$/.test(roleCode) &&
    built.error === null &&
    capOk &&
    !!from;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>New incentive plan</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            inputProps={{ maxLength: 80, 'data-testid': 'incentives.plan-name' }}
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              select
              label="Paid to"
              value={COMMON_ROLES.some((r) => r.code === roleCode) ? roleCode : 'OTHER'}
              onChange={(e) => setRoleCode(e.target.value === 'OTHER' ? 'ROLE-' : e.target.value)}
              fullWidth
              inputProps={{ 'data-testid': 'incentives.plan-role' }}
            >
              {COMMON_ROLES.map((r) => (
                <MenuItem key={r.code} value={r.code}>
                  {r.label}
                </MenuItem>
              ))}
              <MenuItem value="OTHER">Another role…</MenuItem>
            </TextField>
            {!COMMON_ROLES.some((r) => r.code === roleCode) && (
              <TextField
                label="Role code"
                value={roleCode}
                onChange={(e) => setRoleCode(e.target.value.toUpperCase())}
                fullWidth
                inputProps={{ 'data-testid': 'incentives.plan-role-code' }}
              />
            )}
          </Stack>
          <FormControl fullWidth>
            <InputLabel id="inc-metric">Paid on</InputLabel>
            <Select
              labelId="inc-metric"
              label="Paid on"
              value={metricCode}
              onChange={(e) => setMetricCode(e.target.value as IncentiveMetricCode)}
              inputProps={{ 'data-testid': 'incentives.plan-metric' }}
            >
              {(Object.keys(METRIC_LABEL) as IncentiveMetricCode[]).map((m) => (
                <MenuItem key={m} value={m}>
                  {METRIC_LABEL[m]}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          {metricCode === 'DISBURSEMENT_AMOUNT' && (
            <TextField
              select
              label="Each slab pays"
              value={kind}
              onChange={(e) => setKind(e.target.value as 'FIXED' | 'RATE')}
              inputProps={{ 'data-testid': 'incentives.plan-kind' }}
            >
              <MenuItem value="FIXED">A fixed amount</MenuItem>
              <MenuItem value="RATE">A percentage of the amount disbursed</MenuItem>
            </TextField>
          )}
          <Typography variant="subtitle2">Slabs (achievement against the approved monthly target)</Typography>
          {rows.map((r, i) => (
            <Stack key={i} direction="row" spacing={1} alignItems="center">
              <TextField
                label="From %"
                size="small"
                value={r.minPct}
                onChange={(e) => setRow(i, { minPct: e.target.value })}
                inputProps={{ inputMode: 'numeric', 'data-testid': `incentives.slab-min-${i}` }}
              />
              <TextField
                label={effectiveKind === 'FIXED' ? 'Pays (₹)' : 'Pays (% of disbursed)'}
                size="small"
                value={r.value}
                onChange={(e) => setRow(i, { value: e.target.value })}
                inputProps={{ inputMode: 'decimal', 'data-testid': `incentives.slab-value-${i}` }}
              />
              <Button
                size="small"
                disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((_r, j) => j !== i))}
                data-testid={`incentives.slab-remove-${i}`}
              >
                Remove
              </Button>
            </Stack>
          ))}
          <Box>
            <Button
              size="small"
              disabled={rows.length >= 10}
              onClick={() => setRows([...rows, { minPct: '', value: '' }])}
              data-testid="incentives.slab-add"
            >
              Add slab
            </Button>
          </Box>
          {built.error && rows.some((r) => r.value !== '') && <Alert severity="warning">{built.error}</Alert>}
          <TextField
            label="Most paid to one person in a month (₹, optional)"
            value={cap}
            onChange={(e) => setCap(e.target.value)}
            error={!capOk}
            inputProps={{ inputMode: 'decimal', 'data-testid': 'incentives.plan-cap' }}
          />
          <Stack direction="row" spacing={2}>
            <TextField
              type="month"
              label="First month"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              InputLabelProps={{ shrink: true }}
              inputProps={{ 'data-testid': 'incentives.plan-from' }}
            />
            <TextField
              type="month"
              label="Last month (optional)"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              InputLabelProps={{ shrink: true }}
              inputProps={{ 'data-testid': 'incentives.plan-to' }}
            />
          </Stack>
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="incentives.plan-close">
          Close
        </Button>
        <Button
          variant="contained"
          disabled={!valid || save.isPending}
          onClick={() => save.mutate()}
          data-testid="incentives.plan-save"
        >
          Create plan
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- my incentives -----------------------------------------------------------------------------------------------------------------

function MineTab() {
  const mine = useQuery({ queryKey: ['staff-incentives', 'me'], queryFn: listMine });
  const columns: ColumnDef<MyIncentiveItem>[] = [
    { id: 'period', header: 'Month', render: (m) => monthLabel(m.period) },
    { id: 'plan', header: 'Plan', render: (m) => m.planName },
    {
      id: 'target',
      header: 'Target',
      align: 'right',
      render: (m) => metricValue(m.metricCode, m.targetValue),
    },
    {
      id: 'actual',
      header: 'Achieved',
      align: 'right',
      render: (m) => metricValue(m.metricCode, m.actualValue),
    },
    {
      id: 'pct',
      header: '%',
      align: 'right',
      render: (m) => (m.achievementPct === null ? '—' : `${m.achievementPct}%`),
    },
    { id: 'outcome', header: 'Result', render: (m) => OUTCOME_LABEL[m.outcome] ?? m.outcome },
    {
      id: 'final',
      header: 'Incentive',
      align: 'right',
      render: (m) => <strong>{rupees(m.finalAmount)}</strong>,
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={mine.data ?? []}
      keyExtractor={(m) => `${m.period}-${m.planName}`}
      isLoading={mine.isLoading}
      isError={mine.isError}
      error={mine.error}
      onRetry={() => void mine.refetch()}
      emptyTitle="No approved incentives yet"
      emptyDescription="Your incentive for a month shows here once finance has approved that month."
      dataTestId="incentives.mine"
    />
  );
}

// ---- page --------------------------------------------------------------------------------------------------------------------------

export function StaffIncentivesPage() {
  const { data: me } = useMe();
  const canManage = hasPermission(me, 'incentive.manage');
  const canApprove = hasPermission(me, 'incentive.approve');
  const canRead = canManage || canApprove || hasPermission(me, 'incentive.read');
  const canExport = (canManage || canApprove) && hasPermission(me, 'export.run');
  const [tab, setTab] = useState<'runs' | 'plans'>('runs');
  const [toast, setToast] = useState<Toast>(null);

  return (
    <Box data-testid="incentives.page">
      <PageHeader
        title="Staff incentives"
        subtitle="Monthly incentives for staff, paid by slab of achievement against each person’s approved target."
      />
      {toast && (
        <Alert
          severity={toast.type}
          onClose={() => setToast(null)}
          sx={{ mb: 2 }}
          data-testid="incentives.toast"
        >
          {toast.text}
        </Alert>
      )}
      {!canRead && <Alert severity="info">You do not have access to staff incentives.</Alert>}
      {canRead && (
        <>
          <Tabs
            value={tab}
            onChange={(_e, next) => setTab(next)}
            sx={{ mb: 3, borderBottom: '1px solid #e2e8f0' }}
          >
            <Tab value="runs" label="Monthly runs" data-testid="incentives.tab-runs" />
            <Tab value="plans" label="Plans" data-testid="incentives.tab-plans" />
          </Tabs>
          {tab === 'runs' && (
            <RunsTab
              setToast={setToast}
              canManage={canManage}
              canApprove={canApprove}
              canExport={canExport}
              meId={me?.id}
            />
          )}
          {tab === 'plans' && <PlansTab setToast={setToast} canManage={canManage} />}
        </>
      )}
    </Box>
  );
}

/** /my-incentives: every staff user's own incentives of approved months. */
export function MyIncentivesPage() {
  return (
    <Box data-testid="incentives.my-page">
      <PageHeader
        title="My incentives"
        subtitle="Your monthly incentive, once finance has approved the month."
      />
      <MineTab />
    </Box>
  );
}
