// Reason lists for this tenant (owner: Bhushan; task P4-01). Configuration > Reason lists.
// One list per reason type (Not interested, Disqualified, Qualified not converted, Lender rejected). A config.manage holder adds a
// reason (POST /v1/reason-masters), renames or reorders it, and retires or reactivates it (PATCH, If-Match). Nothing is deleted: a
// retired reason still shows on the leads that carry it, but cannot be picked again.
import React, { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  freeTextNoS3,
  REASON_TYPE_LABELS,
  REASON_TYPES,
  type ReasonMaster,
  type ReasonType,
} from '@dsa/contracts';
import { ApiError, apiFetch } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';

const QUERY_KEY = ['reason-masters'];

/** A code from a label: "Rate too high" → RATE_TOO_HIGH. */
export function codeFromLabel(label: string): string {
  return label
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

const errorText = (err: unknown) =>
  err instanceof ApiError && err.httpStatus === 409
    ? 'Someone else changed this reason. The list has been reloaded; try again.'
    : err instanceof Error
      ? err.message
      : 'The change was not saved.';

export function ReasonMastersPanel() {
  const { data: me } = useMe();
  const canManage = hasPermission(me, 'config.manage') || hasPermission(me, 'settings.manage');
  const qc = useQueryClient();
  const [type, setType] = useState<ReasonType>('NOT_INTERESTED');
  const [newLabel, setNewLabel] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newSort, setNewSort] = useState('100');
  const [editing, setEditing] = useState<ReasonMaster | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editSort, setEditSort] = useState('');
  const [error, setError] = useState<string | null>(null);

  const list = useQuery({
    queryKey: [...QUERY_KEY, 'admin'],
    queryFn: () =>
      apiFetch<{ data: ReasonMaster[] }>('/v1/reason-masters', { query: { includeRetired: 'true' } }),
  });
  const rows = useMemo(
    () =>
      (list.data?.data ?? [])
        .filter((r) => r.reasonType === type)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label)),
    [list.data, type],
  );

  const refresh = () => void qc.invalidateQueries({ queryKey: QUERY_KEY });

  const patch = useMutation({
    mutationFn: (v: { r: ReasonMaster; body: { label?: string; active?: boolean; sortOrder?: number } }) =>
      apiFetch<ReasonMaster>(`/v1/reason-masters/${encodeURIComponent(v.r.id)}`, {
        method: 'PATCH',
        body: v.body,
        version: v.r.lockVersion,
      }),
    onSuccess: () => {
      setError(null);
      setEditing(null);
      refresh();
    },
    onError: (err) => {
      setError(errorText(err));
      refresh();
    },
  });

  const create = useMutation({
    mutationFn: (body: { reasonType: ReasonType; code: string; label: string; sortOrder: number }) =>
      apiFetch<ReasonMaster>('/v1/reason-masters', { method: 'POST', body }),
    onSuccess: () => {
      setError(null);
      setNewLabel('');
      setNewCode('');
      setNewSort('100');
      refresh();
    },
    onError: (err) => setError(errorText(err)),
  });

  const add = () => {
    const label = newLabel.trim();
    const code = (newCode.trim() || codeFromLabel(label)).toUpperCase();
    const sortOrder = Number(newSort || '100');
    if (label.length < 2) return setError('A reason needs a label of at least 2 characters.');
    if (freeTextNoS3(label))
      return setError('A label must not contain identity, account or date-of-birth values.');
    if (!/^[A-Z0-9][A-Z0-9_]{1,39}$/.test(code)) {
      return setError('The code uses upper case letters, digits and _ (2 to 40 characters).');
    }
    if (rows.some((r) => r.code === code)) return setError('That code is already in this list.');
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 9999) {
      return setError('The order is a whole number from 0 to 9999.');
    }
    create.mutate({ reasonType: type, code, label, sortOrder });
  };

  const openEdit = (r: ReasonMaster) => {
    setEditing(r);
    setEditLabel(r.label);
    setEditSort(String(r.sortOrder));
  };
  const saveEdit = () => {
    if (!editing) return;
    const sortOrder = Number(editSort);
    if (editLabel.trim().length < 2 || freeTextNoS3(editLabel)) {
      return setError(
        'A label needs at least 2 characters and no identity, account or date-of-birth values.',
      );
    }
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 9999) {
      return setError('The order is a whole number from 0 to 9999.');
    }
    patch.mutate({ r: editing, body: { label: editLabel.trim(), sortOrder } });
  };

  const activeCount = rows.filter((r) => r.active).length;

  return (
    <Paper sx={{ p: 3 }} data-testid="reasons.panel">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6">Reason lists</Typography>
          <Typography variant="body2" color="text.secondary">
            The reasons your team picks when a lead is not interested, is disqualified, does not convert, or
            is rejected by a banking partner. Retired reasons stay on the leads that already use them but cannot be
            picked again.
          </Typography>
        </Box>
        <TextField
          select
          size="small"
          label="List"
          value={type}
          onChange={(e) => setType(e.target.value as ReasonType)}
          sx={{ minWidth: 220 }}
          inputProps={{ 'data-testid': 'reasons.type' }}
        >
          {REASON_TYPES.map((t) => (
            <MenuItem key={t} value={t}>
              {REASON_TYPE_LABELS[t]}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {list.isError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          The reason lists could not be loaded.
        </Alert>
      )}

      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Reason</TableCell>
            <TableCell>Code</TableCell>
            <TableCell>Order</TableCell>
            <TableCell>Status</TableCell>
            <TableCell align="right">Offered</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id} data-testid={`reasons.row.${r.code}`}>
              <TableCell>
                {canManage ? (
                  <Button
                    size="small"
                    onClick={() => openEdit(r)}
                    sx={{ textTransform: 'none', p: 0, minWidth: 0 }}
                    data-testid={`reasons.edit.${r.code}`}
                  >
                    {r.label}
                  </Button>
                ) : (
                  r.label
                )}
              </TableCell>
              <TableCell>
                <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
                  {r.code}
                </Typography>
              </TableCell>
              <TableCell>{r.sortOrder}</TableCell>
              <TableCell>
                {r.active ? (
                  <Chip size="small" color="success" variant="outlined" label="Active" />
                ) : (
                  <Chip size="small" variant="outlined" label="Retired" />
                )}
              </TableCell>
              <TableCell align="right">
                <Switch
                  checked={r.active}
                  disabled={!canManage || patch.isPending || (r.active && activeCount <= 1)}
                  onChange={() => patch.mutate({ r, body: { active: !r.active } })}
                  inputProps={
                    { 'aria-label': `Offer ${r.label}`, 'data-testid': `reasons.toggle.${r.code}` } as never
                  }
                />
              </TableCell>
            </TableRow>
          ))}
          {!rows.length && !list.isLoading && (
            <TableRow>
              <TableCell colSpan={5}>
                <Typography variant="body2" color="text.secondary">
                  This list is empty.
                </Typography>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>

      {canManage && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 3 }}>
          <TextField
            size="small"
            label="New reason"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            inputProps={{ maxLength: 120, 'data-testid': 'reasons.new-label' }}
            sx={{ flex: 2 }}
          />
          <TextField
            size="small"
            label="Code"
            placeholder={codeFromLabel(newLabel) || 'Made from the label'}
            value={newCode}
            onChange={(e) => setNewCode(e.target.value.toUpperCase())}
            inputProps={{ maxLength: 40, 'data-testid': 'reasons.new-code' }}
            sx={{ flex: 1 }}
          />
          <TextField
            size="small"
            label="Order"
            type="number"
            value={newSort}
            onChange={(e) => setNewSort(e.target.value)}
            inputProps={{ min: 0, max: 9999, 'data-testid': 'reasons.new-sort' }}
            sx={{ width: 100 }}
          />
          <Button variant="contained" onClick={add} disabled={create.isPending} data-testid="reasons.add">
            Add
          </Button>
        </Stack>
      )}

      <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Edit reason</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            <TextField
              label="Label"
              value={editLabel}
              onChange={(e) => setEditLabel(e.target.value)}
              inputProps={{ maxLength: 120, 'data-testid': 'reasons.edit-label' }}
            />
            <TextField
              label="Order"
              type="number"
              value={editSort}
              onChange={(e) => setEditSort(e.target.value)}
              inputProps={{ min: 0, max: 9999, 'data-testid': 'reasons.edit-sort' }}
            />
            <Typography variant="body2" color="text.secondary">
              The code ({editing?.code}) and list stay the same, so leads that already use this reason keep
              its meaning.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditing(null)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={saveEdit}
            disabled={patch.isPending}
            data-testid="reasons.edit-save"
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}
