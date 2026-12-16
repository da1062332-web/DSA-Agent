// The DPDP personal data breach register, a tab of the Privacy page (migration 0176; privacy.manage). Record a breach as soon as it is
// known; intimate the Data Protection Board without delay and give it the detailed report within 72 hours of detection; tell the affected
// people and the lenders whose customers are affected; close it once all of that is recorded. Each notice time is recorded once.
import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  FormHelperText,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BREACH_DATA_CATEGORIES,
  BREACH_SEVERITIES,
  breachClosureGaps,
  type BreachStatus,
  type DataBreach,
} from '@dsa/contracts';
import { apiFetch, errorText, newIdempotencyKey } from '../../api/client';
import { DataTable } from '../../ui';
import {
  CATEGORY_LABEL,
  NOTICE_FIELDS,
  SEVERITY_LABEL,
  STATUS_LABEL,
  breachBody,
  breachFormErrors,
  deadlineText,
  emptyBreachForm,
  updateBody,
  updateErrors,
  type BreachForm,
  type UpdateForm,
} from './breach-model';

const KEY = ['data-breaches'];
const NEXT: Record<BreachStatus, BreachStatus[]> = {
  DETECTED: ['DETECTED', 'CONTAINED', 'CLOSED'],
  CONTAINED: ['CONTAINED', 'CLOSED'],
  CLOSED: ['CLOSED'],
};
const when = (v: string | null) => (v ? new Date(v).toLocaleString('en-IN') : '—');

export function DataBreachesTab() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: KEY,
    queryFn: () => apiFetch<{ data: DataBreach[] }>('/v1/data-breaches?limit=200'),
  });

  // Record
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<BreachForm>(emptyBreachForm);
  const [key, setKey] = useState('');
  const [touched, setTouched] = useState(false);
  const errors = breachFormErrors(form);
  const create = useMutation({
    meta: { successMessage: 'Breach recorded. The Board report is due within 72 hours.' },
    mutationFn: () =>
      apiFetch<DataBreach>('/v1/data-breaches', {
        method: 'POST',
        idempotencyKey: key,
        body: breachBody(form),
      }),
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  const edit = (patch: Partial<BreachForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setKey(newIdempotencyKey());
  };

  // Update
  const [selected, setSelected] = useState<DataBreach | null>(null);
  const [upd, setUpd] = useState<UpdateForm>({
    status: 'DETECTED',
    containmentNote: '',
    closureNote: '',
    notices: {},
  });
  const update = useMutation({
    meta: { successMessage: 'Breach updated.' },
    mutationFn: () =>
      apiFetch<DataBreach>(`/v1/data-breaches/${selected!.id}`, {
        method: 'PATCH',
        headers: { 'If-Match': `"${selected!.version}"` },
        body: updateBody(selected!, upd),
      }),
    onSuccess: () => {
      setSelected(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  const openUpdate = (b: DataBreach) => {
    setUpd({ status: b.status, containmentNote: b.containmentNote ?? '', closureNote: '', notices: {} });
    update.reset();
    setSelected(b);
  };
  const updProblem = selected ? updateErrors(selected, upd) : null;
  const closeGaps =
    selected && upd.status === 'CLOSED'
      ? breachClosureGaps({
          boardIntimatedAt: selected.boardIntimatedAt ?? (upd.notices.boardIntimatedAt || null),
          boardReportAt: selected.boardReportAt ?? (upd.notices.boardReportAt || null),
          principalsNotifiedAt: selected.principalsNotifiedAt ?? (upd.notices.principalsNotifiedAt || null),
          affectedEstimate: selected.affectedEstimate,
        })
      : [];

  const rows = list.data?.data ?? [];
  const overdue = rows.filter((b) => b.boardReportOverdue).length;

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }} data-testid="privacy.breaches">
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', md: 'flex-start' }}
        sx={{ mb: 2 }}
        gap={2}
      >
        <Box>
          <Typography variant="h6" fontWeight={700}>
            Personal data breaches (DPDP)
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Record a breach as soon as it is known. Intimate the Data Protection Board without delay, give it
            a detailed report within 72 hours, and tell the affected people and the banking partners concerned.
          </Typography>
        </Box>
        <Button
          variant="contained"
          color="error"
          sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
          onClick={() => {
            setForm(emptyBreachForm());
            setKey(newIdempotencyKey());
            setTouched(false);
            create.reset();
            setOpen(true);
          }}
          data-testid="privacy.breaches.add"
        >
          Record a breach
        </Button>
      </Stack>
      {overdue > 0 && (
        <Alert severity="error" sx={{ mb: 2 }} data-testid="privacy.breaches.overdue">
          {overdue} breach{overdue === 1 ? '' : 'es'} past the 72-hour Board report deadline.
        </Alert>
      )}
      {list.isError && <Alert severity="error">{errorText(list.error)}</Alert>}
      <DataTable<DataBreach>
        dataTestId="privacy.breaches.table"
        data={rows}
        columns={[
          { id: 'detected', header: 'Detected', render: (b) => when(b.detectedAt) },
          { id: 'title', header: 'Breach', render: (b) => b.title },
          { id: 'severity', header: 'Severity', render: (b) => SEVERITY_LABEL[b.severity] },
          { id: 'status', header: 'Status', render: (b) => STATUS_LABEL[b.status] },
          {
            id: 'deadline',
            header: 'Board report',
            render: (b) => (
              <Chip
                size="small"
                color={b.boardReportAt ? 'success' : b.boardReportOverdue ? 'error' : 'warning'}
                label={deadlineText(b)}
              />
            ),
          },
          {
            id: 'notices',
            header: 'Notices sent',
            render: (b) => NOTICE_FIELDS.filter((n) => b[n.field]).length + ' of 4',
          },
          {
            id: 'act',
            header: '',
            render: (b) =>
              b.status === 'CLOSED' ? (
                <Typography variant="body2" color="text.secondary">
                  Closed {when(b.closedAt)}
                </Typography>
              ) : (
                <Button size="small" onClick={() => openUpdate(b)} data-testid="privacy.breaches.update">
                  Update
                </Button>
              ),
          },
        ]}
        keyExtractor={(b) => b.id}
        emptyMessage="No breach recorded."
      />

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Record a personal data breach</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Title"
              value={form.title}
              onChange={(e) => edit({ title: e.target.value })}
              error={touched && !!errors.title}
              helperText={touched && errors.title}
              inputProps={{ 'data-testid': 'privacy.breaches.title' }}
            />
            <TextField
              label="What happened"
              multiline
              minRows={3}
              value={form.description}
              onChange={(e) => edit({ description: e.target.value })}
              error={touched && !!errors.description}
              helperText={
                (touched && errors.description) ||
                'Describe the breach. Do not type identity or account numbers.'
              }
              inputProps={{ 'data-testid': 'privacy.breaches.description' }}
            />
            <TextField
              select
              label="Severity"
              value={form.severity}
              onChange={(e) => edit({ severity: e.target.value as BreachForm['severity'] })}
            >
              {BREACH_SEVERITIES.map((s) => (
                <MenuItem key={s} value={s}>
                  {SEVERITY_LABEL[s]}
                </MenuItem>
              ))}
            </TextField>
            <Box>
              <Typography variant="body2" fontWeight={600}>
                Data involved
              </Typography>
              <FormGroup row>
                {BREACH_DATA_CATEGORIES.map((c) => (
                  <FormControlLabel
                    key={c}
                    control={
                      <Checkbox
                        checked={form.dataCategories.includes(c)}
                        onChange={(e) =>
                          edit({
                            dataCategories: e.target.checked
                              ? [...form.dataCategories, c]
                              : form.dataCategories.filter((x) => x !== c),
                          })
                        }
                      />
                    }
                    label={CATEGORY_LABEL[c]}
                  />
                ))}
              </FormGroup>
              {touched && errors.dataCategories && (
                <FormHelperText error>{errors.dataCategories}</FormHelperText>
              )}
            </Box>
            <Stack direction="row" spacing={2}>
              <TextField
                label="People affected (estimate)"
                value={form.affectedEstimate}
                onChange={(e) => edit({ affectedEstimate: e.target.value })}
                error={touched && !!errors.affectedEstimate}
                helperText={
                  (touched && errors.affectedEstimate) || 'Leave empty if not known yet; 0 if nobody.'
                }
                fullWidth
              />
              <TextField
                type="datetime-local"
                label="Detected at"
                value={form.detectedAt}
                onChange={(e) => edit({ detectedAt: e.target.value })}
                error={touched && !!errors.detectedAt}
                helperText={(touched && errors.detectedAt) || 'Empty means now. The 72 hours run from here.'}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
            </Stack>
            {create.isError && <Alert severity="error">{errorText(create.error)}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="error"
            disabled={create.isPending}
            data-testid="privacy.breaches.submit"
            onClick={() => {
              setTouched(true);
              if (Object.keys(errors).length === 0) create.mutate();
            }}
          >
            Record
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!selected} onClose={() => setSelected(null)} fullWidth maxWidth="sm">
        <DialogTitle>Update: {selected?.title}</DialogTitle>
        {selected && (
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Alert severity={selected.boardReportOverdue ? 'error' : 'info'}>
                Board report due {when(selected.boardReportDueAt)} ({deadlineText(selected)}).
              </Alert>
              <TextField
                select
                label="Status"
                value={upd.status}
                onChange={(e) => setUpd((u) => ({ ...u, status: e.target.value as BreachStatus }))}
                inputProps={{ 'data-testid': 'privacy.breaches.status' }}
              >
                {NEXT[selected.status].map((s) => (
                  <MenuItem key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="How it was contained"
                multiline
                minRows={2}
                value={upd.containmentNote}
                onChange={(e) => setUpd((u) => ({ ...u, containmentNote: e.target.value }))}
                helperText={upd.status === 'CONTAINED' ? 'Needed to mark it contained.' : undefined}
              />
              <Typography variant="body2" fontWeight={600}>
                Notices sent (recorded once; leave empty if not sent yet)
              </Typography>
              {NOTICE_FIELDS.map((n) =>
                selected[n.field] ? (
                  <Typography key={n.field} variant="body2">
                    {n.label}: {when(selected[n.field])}
                  </Typography>
                ) : (
                  <TextField
                    key={n.field}
                    type="datetime-local"
                    label={n.label}
                    value={upd.notices[n.field] ?? ''}
                    onChange={(e) =>
                      setUpd((u) => ({ ...u, notices: { ...u.notices, [n.field]: e.target.value } }))
                    }
                    InputLabelProps={{ shrink: true }}
                    inputProps={{ 'data-testid': `privacy.breaches.${n.field}` }}
                  />
                ),
              )}
              {upd.status === 'CLOSED' && (
                <TextField
                  label="Closure note"
                  multiline
                  minRows={2}
                  value={upd.closureNote}
                  onChange={(e) => setUpd((u) => ({ ...u, closureNote: e.target.value }))}
                  helperText="What was done, and what changes so it does not happen again."
                />
              )}
              {closeGaps.length > 0 && (
                <Alert severity="warning">
                  Before closing, record:{' '}
                  {closeGaps
                    .map(
                      (g) =>
                        ({
                          BOARD_INTIMATION: 'Board intimation',
                          BOARD_REPORT: 'Board report',
                          PRINCIPALS_NOTICE: 'notice to the affected people',
                        })[g],
                    )
                    .join(', ')}
                  .
                </Alert>
              )}
              {update.isError && <Alert severity="error">{errorText(update.error)}</Alert>}
            </Stack>
          </DialogContent>
        )}
        <DialogActions>
          <Button onClick={() => setSelected(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={update.isPending || !!updProblem || closeGaps.length > 0}
            onClick={() => update.mutate()}
            data-testid="privacy.breaches.save"
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
