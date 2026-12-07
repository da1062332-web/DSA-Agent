// apps/web/src/features/visits/VisitsPage.tsx — field visit planning (task F-06; owner Bhushan).
// "My day": the RM's planned visits in order, a map link where a location was shared, Mark visited and Missed. "Team": planned against done
// per person for the day, for a manager. A location is sent only when the RM ticks "share my location" and the browser gives one.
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
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  Link,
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
import type { MarkVisitedInput } from '@dsa/contracts';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { ApplicationName, LeadName, UserName } from '../../shell/display';
import { ApplicationSelect, LeadSelect } from '../../shell/selectors';
import { DataTable, PageHeader, type ColumnDef } from '../../ui';
import { requestLocation } from '../workforce/workforce-view';
import {
  createVisitPlan,
  getVisitSummary,
  listVisitPlans,
  markMissed,
  markVisited,
  updateVisitPlan,
  type VisitPlan,
  type VisitSummary,
} from './api';
import {
  VISIT_STATUS_LABEL,
  addDays,
  canCancel,
  canMark,
  dayLabel,
  istToday,
  progressLabel,
  statusColor,
  totals,
  visitMapHref,
} from './visits-view';

type Toast = { type: 'success' | 'error' | 'info'; text: string } | null;

function SubjectName({ plan }: { plan: Pick<VisitPlan, 'subjectType' | 'subjectId'> }) {
  return plan.subjectType === 'LEAD' ? (
    <LeadName id={plan.subjectId} linkToLead />
  ) : (
    <ApplicationName id={plan.subjectId} linkToApp compact />
  );
}

function DayPicker({
  date,
  onChange,
  testId,
}: {
  date: string;
  onChange: (d: string) => void;
  testId: string;
}) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Button size="small" onClick={() => onChange(addDays(date, -1))} data-testid={`${testId}.prev-day`}>
        Previous day
      </Button>
      <TextField
        size="small"
        type="date"
        value={date}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        inputProps={{ 'data-testid': `${testId}.date` }}
        helperText={dayLabel(date)}
      />
      <Button size="small" onClick={() => onChange(addDays(date, 1))} data-testid={`${testId}.next-day`}>
        Next day
      </Button>
      <Button size="small" onClick={() => onChange(istToday())} data-testid={`${testId}.today`}>
        Today
      </Button>
    </Stack>
  );
}

// ---- plan a visit ----------------------------------------------------------------------------------------------------------------

function PlanVisitDialog({
  open,
  date,
  onClose,
  onDone,
}: {
  open: boolean;
  date: string;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [subjectType, setSubjectType] = useState<'LEAD' | 'LOAN_APPLICATION'>('LEAD');
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [visitDate, setVisitDate] = useState(date);
  React.useEffect(() => {
    if (open) setVisitDate(date);
  }, [open, date]);

  const save = useMutation({
    mutationFn: () => createVisitPlan({ visitDate, subjectType, subjectId: subjectId! }),
    onSuccess: () => {
      setSubjectId(null);
      onDone('Visit planned.');
    },
  });

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" data-testid="visits.plan-dialog">
      <DialogTitle>Plan a visit</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
          <FormControl size="small" fullWidth>
            <InputLabel id="visit-subject-type">Visit to</InputLabel>
            <Select
              labelId="visit-subject-type"
              label="Visit to"
              value={subjectType}
              onChange={(e) => {
                setSubjectType(e.target.value as 'LEAD' | 'LOAN_APPLICATION');
                setSubjectId(null);
              }}
              data-testid="visits.plan-subject-type"
            >
              <MenuItem value="LEAD">A lead</MenuItem>
              <MenuItem value="LOAN_APPLICATION">A loan application</MenuItem>
            </Select>
          </FormControl>
          {subjectType === 'LEAD' ? (
            <LeadSelect value={subjectId} onChange={setSubjectId} required data-testid="visits.plan-lead" />
          ) : (
            <ApplicationSelect
              value={subjectId}
              onChange={setSubjectId}
              required
              data-testid="visits.plan-application"
            />
          )}
          <TextField
            size="small"
            type="date"
            label="Visit date"
            InputLabelProps={{ shrink: true }}
            value={visitDate}
            onChange={(e) => setVisitDate(e.target.value)}
            helperText="Today, or up to 60 days ahead."
            inputProps={{ 'data-testid': 'visits.plan-date' }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="visits.plan-cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={!subjectId || !visitDate || save.isPending}
          onClick={() => save.mutate()}
          data-testid="visits.plan-save"
        >
          {save.isPending ? <CircularProgress size={18} /> : 'Plan visit'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- mark visited / missed -------------------------------------------------------------------------------------------------------

function VisitedDialog({
  plan,
  onClose,
  onDone,
}: {
  plan: VisitPlan | null;
  onClose: () => void;
  onDone: (toast: NonNullable<Toast>) => void;
}) {
  const [note, setNote] = useState('');
  // Off by default and asked for explicitly: a location is shared because the RM chose to, not because a screen defaulted it on.
  const [share, setShare] = useState(false);
  React.useEffect(() => {
    if (plan) {
      setNote('');
      setShare(false);
    }
  }, [plan]);

  const save = useMutation({
    mutationFn: async () => {
      const input: MarkVisitedInput = {};
      if (note.trim()) input.note = note.trim();
      let toast: NonNullable<Toast> = { type: 'success', text: 'Visit recorded.' };
      if (share) {
        input.locationConsent = true;
        const attempt = await requestLocation();
        if (attempt.ok) {
          input.location = attempt.location;
          toast = { type: 'success', text: 'Visit recorded with your location.' };
        } else {
          toast = {
            type: 'info',
            text: 'Visit recorded. No location was kept: the browser could not give one.',
          };
        }
      }
      await markVisited(plan!, input);
      return toast;
    },
    onSuccess: (toast) => onDone(toast),
  });

  return (
    <Dialog
      open={plan !== null}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      data-testid="visits.visited-dialog"
    >
      <DialogTitle>Mark visited</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
          <TextField
            size="small"
            label="Note (optional)"
            multiline
            minRows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            inputProps={{ maxLength: 500, 'data-testid': 'visits.visited-note' }}
            helperText="What happened. Do not type a PAN, Aadhaar, account number or date of birth."
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={share}
                onChange={(e) => setShare(e.target.checked)}
                inputProps={
                  {
                    'data-testid': 'visits.visited-share-location',
                  } as React.InputHTMLAttributes<HTMLInputElement>
                }
              />
            }
            label="Share my location with this visit"
          />
          <Typography variant="caption" color="text.secondary">
            Your location is stored with the visit only if you tick this and your browser agrees. Leave it off
            and the visit is recorded without one.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="visits.visited-cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={save.isPending}
          onClick={() => save.mutate()}
          data-testid="visits.visited-save"
        >
          {save.isPending ? <CircularProgress size={18} /> : 'Mark visited'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function MissedDialog({
  plan,
  onClose,
  onDone,
}: {
  plan: VisitPlan | null;
  onClose: () => void;
  onDone: (toast: NonNullable<Toast>) => void;
}) {
  const [reason, setReason] = useState('');
  React.useEffect(() => {
    if (plan) setReason('');
  }, [plan]);
  const save = useMutation({
    mutationFn: () => markMissed(plan!, { reason: reason.trim() }),
    onSuccess: () =>
      onDone({ type: 'success', text: 'Visit marked missed. A follow-up task was added for you.' }),
  });
  return (
    <Dialog open={plan !== null} onClose={onClose} fullWidth maxWidth="sm" data-testid="visits.missed-dialog">
      <DialogTitle>Mark missed</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
          <TextField
            size="small"
            label="Why was it missed?"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            inputProps={{ maxLength: 200, 'data-testid': 'visits.missed-reason' }}
            helperText="At least 3 characters. Do not type a PAN, Aadhaar, account number or date of birth."
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="visits.missed-cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          color="error"
          disabled={reason.trim().length < 3 || save.isPending}
          onClick={() => save.mutate()}
          data-testid="visits.missed-save"
        >
          {save.isPending ? <CircularProgress size={18} /> : 'Mark missed'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- one visit -------------------------------------------------------------------------------------------------------------------

function VisitRow({
  plan,
  index,
  total,
  today,
  busy,
  onVisited,
  onMissed,
  onCancel,
  onMove,
}: {
  plan: VisitPlan;
  index: number;
  total: number;
  today: string;
  busy: boolean;
  onVisited: () => void;
  onMissed: () => void;
  onCancel: () => void;
  onMove: (direction: -1 | 1) => void;
}) {
  const map = visitMapHref(plan);
  return (
    <Card variant="outlined" data-testid="visits.row">
      <CardContent sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="h6" sx={{ minWidth: 28 }} color="text.secondary">
          {index + 1}
        </Typography>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="body1" fontWeight={600}>
            <SubjectName plan={plan} />
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {plan.subjectType === 'LEAD' ? 'Lead' : 'Loan application'}
            {plan.status === 'MISSED' && plan.missReason ? ` · ${plan.missReason}` : ''}
          </Typography>
        </Box>
        <Chip
          size="small"
          label={VISIT_STATUS_LABEL[plan.status]}
          color={statusColor(plan.status)}
          data-testid="visits.row-status"
        />
        {map && (
          <Link href={map} target="_blank" rel="noopener noreferrer" data-testid="visits.row-map">
            View on map
          </Link>
        )}
        {plan.status === 'PLANNED' && (
          <Stack direction="row" spacing={1}>
            <IconButton
              size="small"
              disabled={busy || index === 0}
              onClick={() => onMove(-1)}
              aria-label="Move up"
              data-testid="visits.row-up"
            >
              ↑
            </IconButton>
            <IconButton
              size="small"
              disabled={busy || index === total - 1}
              onClick={() => onMove(1)}
              aria-label="Move down"
              data-testid="visits.row-down"
            >
              ↓
            </IconButton>
            <Button
              size="small"
              variant="contained"
              disabled={busy || !canMark(plan, today)}
              onClick={onVisited}
              data-testid="visits.row-visited"
            >
              Mark visited
            </Button>
            <Button
              size="small"
              color="error"
              variant="outlined"
              disabled={busy || !canMark(plan, today)}
              onClick={onMissed}
              data-testid="visits.row-missed"
            >
              Missed
            </Button>
            {canCancel(plan) && (
              <Button size="small" disabled={busy} onClick={onCancel} data-testid="visits.row-cancel">
                Cancel
              </Button>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

// ---- my day ----------------------------------------------------------------------------------------------------------------------

function MyDay({ setToast }: { setToast: (t: Toast) => void }) {
  const queryClient = useQueryClient();
  const today = istToday();
  const [date, setDate] = useState(today);
  const [planning, setPlanning] = useState(false);
  const [visiting, setVisiting] = useState<VisitPlan | null>(null);
  const [missing, setMissing] = useState<VisitPlan | null>(null);

  const query = useQuery({ queryKey: ['visits', 'mine', date], queryFn: () => listVisitPlans(date) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['visits'] });

  const change = useMutation({
    mutationFn: async (job: () => Promise<unknown>) => job(),
    onSuccess: refresh,
    onError: (err) => {
      setToast({ type: 'error', text: errorText(err) });
      refresh();
    },
  });

  const plans = query.data ?? [];
  const live = plans.filter((p) => p.status === 'PLANNED' || p.status === 'DONE' || p.status === 'MISSED');
  const cancelled = plans.filter((p) => p.status === 'CANCELLED');
  const done = plans.filter((p) => p.status === 'DONE').length;
  const planned = plans.filter((p) => p.status === 'PLANNED');

  const move = (plan: VisitPlan, direction: -1 | 1) => {
    const at = planned.findIndex((p) => p.id === plan.id);
    const other = planned[at + direction];
    if (!other) return;
    // Swap the two slots; when they are equal, nudge so the order really changes.
    const a = other.plannedSlot === plan.plannedSlot ? other.plannedSlot + direction : other.plannedSlot;
    change.mutate(async () => {
      await updateVisitPlan(plan, { plannedSlot: Math.min(50, Math.max(1, a)) });
      if (other.plannedSlot !== plan.plannedSlot)
        await updateVisitPlan(other, { plannedSlot: plan.plannedSlot });
    });
  };

  return (
    <Box data-testid="visits.mine">
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="center"
        flexWrap="wrap"
        sx={{ mb: 2, gap: 1 }}
      >
        <DayPicker date={date} onChange={setDate} testId="visits.mine" />
        <Button variant="contained" onClick={() => setPlanning(true)} data-testid="visits.plan-open">
          Plan a visit
        </Button>
      </Stack>

      {query.isLoading ? (
        <CircularProgress size={24} />
      ) : query.isError ? (
        <Alert severity="error">{errorText(query.error)}</Alert>
      ) : (
        <>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mb: 1 }}
            data-testid="visits.mine-progress"
          >
            {live.length === 0 ? 'No visits planned for this day.' : `${done} of ${live.length} visited`}
          </Typography>
          <Stack spacing={1.5}>
            {live.map((plan, i) => (
              <VisitRow
                key={plan.id}
                plan={plan}
                index={i}
                total={live.length}
                today={today}
                busy={change.isPending}
                onVisited={() => setVisiting(plan)}
                onMissed={() => setMissing(plan)}
                onCancel={() => change.mutate(() => updateVisitPlan(plan, { status: 'CANCELLED' }))}
                onMove={(d) => move(plan, d)}
              />
            ))}
            {cancelled.length > 0 && (
              <Typography variant="caption" color="text.secondary">
                {cancelled.length} cancelled
              </Typography>
            )}
          </Stack>
        </>
      )}

      <PlanVisitDialog
        open={planning}
        date={date}
        onClose={() => setPlanning(false)}
        onDone={(text) => {
          setPlanning(false);
          setToast({ type: 'success', text });
          refresh();
        }}
      />
      <VisitedDialog
        plan={visiting}
        onClose={() => setVisiting(null)}
        onDone={(toast) => {
          setVisiting(null);
          setToast(toast);
          refresh();
        }}
      />
      <MissedDialog
        plan={missing}
        onClose={() => setMissing(null)}
        onDone={(toast) => {
          setMissing(null);
          setToast(toast);
          refresh();
        }}
      />
    </Box>
  );
}

// ---- team ------------------------------------------------------------------------------------------------------------------------

function TeamDay() {
  const [date, setDate] = useState(istToday());
  const [person, setPerson] = useState<string | null>(null);
  const summary = useQuery({ queryKey: ['visits', 'summary', date], queryFn: () => getVisitSummary(date) });
  const detail = useQuery({
    queryKey: ['visits', 'person', date, person],
    queryFn: () => listVisitPlans(date, person!),
    enabled: person !== null,
  });
  const rows = summary.data ?? [];
  const sum = totals(rows);

  const columns: ColumnDef<VisitSummary>[] = [
    { id: 'person', header: 'Person', render: (r) => <UserName id={r.ownerUserId} /> },
    { id: 'planned', header: 'Still planned', align: 'right', render: (r) => r.planned },
    { id: 'done', header: 'Visited', align: 'right', render: (r) => r.done },
    { id: 'missed', header: 'Missed', align: 'right', render: (r) => r.missed },
    { id: 'cancelled', header: 'Cancelled', align: 'right', render: (r) => r.cancelled },
    { id: 'progress', header: 'Progress', render: (r) => progressLabel(r) },
    {
      id: 'open',
      header: '',
      render: (r) => (
        <Button size="small" onClick={() => setPerson(r.ownerUserId)} data-testid="visits.team-open">
          View day
        </Button>
      ),
    },
  ];

  return (
    <Box data-testid="visits.team">
      <Box sx={{ mb: 2 }}>
        <DayPicker
          date={date}
          onChange={(d) => {
            setDate(d);
            setPerson(null);
          }}
          testId="visits.team"
        />
      </Box>
      {summary.isError ? (
        <Alert severity="error">{errorText(summary.error)}</Alert>
      ) : (
        <>
          <Stack direction="row" spacing={1} sx={{ mb: 2 }} data-testid="visits.team-totals">
            <Chip label={`Visited ${sum.done}`} color="success" />
            <Chip label={`Still planned ${sum.planned}`} color="primary" variant="outlined" />
            <Chip label={`Missed ${sum.missed}`} color="error" variant="outlined" />
          </Stack>
          <DataTable<VisitSummary>
            dataTestId="visits.team-table"
            loading={summary.isLoading}
            data={rows}
            keyExtractor={(r) => r.ownerUserId}
            emptyMessage="No visits planned by your team for this day."
            columns={columns}
          />
        </>
      )}
      {person && (
        <Box sx={{ mt: 3 }} data-testid="visits.team-detail">
          <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
            <UserName id={person} />
          </Typography>
          {detail.isLoading ? (
            <CircularProgress size={20} />
          ) : detail.isError ? (
            <Alert severity="error">{errorText(detail.error)}</Alert>
          ) : (
            <Stack spacing={1}>
              {(detail.data ?? []).map((p, i) => {
                const map = visitMapHref(p);
                return (
                  <Card key={p.id} variant="outlined" data-testid="visits.team-detail-row">
                    <CardContent sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography color="text.secondary">{i + 1}</Typography>
                      <Box sx={{ flex: 1 }}>
                        <SubjectName plan={p} />
                        {p.status === 'MISSED' && p.missReason && (
                          <Typography variant="caption" color="text.secondary" display="block">
                            {p.missReason}
                          </Typography>
                        )}
                      </Box>
                      <Chip size="small" label={VISIT_STATUS_LABEL[p.status]} color={statusColor(p.status)} />
                      {map && (
                        <Link href={map} target="_blank" rel="noopener noreferrer">
                          View on map
                        </Link>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
              {(detail.data ?? []).length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  Nothing planned.
                </Typography>
              )}
            </Stack>
          )}
        </Box>
      )}
    </Box>
  );
}

// ---- page ------------------------------------------------------------------------------------------------------------------------

export function VisitsPage() {
  const { data: me } = useMe();
  const canPlan = hasPermission(me, 'activity.create');
  const canManage = hasPermission(me, 'attendance.manage');
  const [tab, setTab] = useState<'mine' | 'team'>(canPlan ? 'mine' : 'team');
  const [toast, setToast] = useState<Toast>(null);
  const active = tab === 'mine' && !canPlan ? 'team' : tab === 'team' && !canManage ? 'mine' : tab;

  return (
    <Box data-testid="visits.page">
      <PageHeader
        title="Field visits"
        subtitle="Plan the day’s visits, mark each one visited or missed, and see how the team is doing."
      />
      {toast && (
        <Alert severity={toast.type} onClose={() => setToast(null)} sx={{ mb: 2 }} data-testid="visits.toast">
          {toast.text}
        </Alert>
      )}
      {canPlan && canManage && (
        <Tabs
          value={active}
          onChange={(_e, next) => setTab(next)}
          sx={{ mb: 3, borderBottom: '1px solid #e2e8f0' }}
        >
          <Tab value="mine" label="My day" data-testid="visits.tab-mine" />
          <Tab value="team" label="Team" data-testid="visits.tab-team" />
        </Tabs>
      )}
      {active === 'mine' && canPlan && <MyDay setToast={setToast} />}
      {active === 'team' && canManage && <TeamDay />}
      {!canPlan && !canManage && <Alert severity="info">You do not have access to field visits.</Alert>}
    </Box>
  );
}
