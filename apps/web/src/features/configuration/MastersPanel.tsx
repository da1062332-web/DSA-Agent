// Business masters for this tenant (owner: Vaibhav; task P4-06, checklist 8.4.2). Configuration > Business masters.
// Shows a master list as this tenant sees it and lets a config.manage holder hide a platform value it does not use, rename it, show it
// again, or add its own value (PUT /v1/masters/{dataset}/overrides/{code}, If-Match). Pincodes, IFSC and states are official lists
// and are shown read only. Nothing is deleted: a hidden value still shows on records that already use it.
import React, { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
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
  CLOSED_MASTER_DATASETS,
  OVERRIDABLE_MASTER_DATASETS,
  type MasterDataset,
  type MasterOverride,
  type MasterValue,
} from '@dsa/contracts';
import { ApiError, apiFetch } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';

const NAMES: Record<(typeof OVERRIDABLE_MASTER_DATASETS)[number], string> = {
  industries: 'Industries',
  constitutions: 'Business types',
  end_uses: 'End uses',
  property_types: 'Property types',
  occupations: 'Occupations',
  loan_categories: 'Loan categories',
};

interface Row {
  code: string;
  label: string;
  active: boolean;
  source: MasterValue['source'];
  override: MasterOverride | null;
}

/** The full list (hidden values included) with each value's override, if the tenant has one, for its If-Match version. */
export function mergeRows(values: MasterValue[], overrides: MasterOverride[]): Row[] {
  const byCode = new Map(overrides.map((o) => [o.code, o]));
  return values
    .map((v) => ({
      code: v.code,
      label: v.label,
      active: v.active,
      source: v.source,
      override: byCode.get(v.code) ?? null,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const putOverride = (
  dataset: MasterDataset,
  code: string,
  version: number,
  body: { label: string | null; active: boolean },
) =>
  apiFetch<MasterOverride>(`/v1/masters/${dataset}/overrides/${encodeURIComponent(code)}`, {
    method: 'PUT',
    body,
    version,
  });

export function MastersPanel() {
  const { data: me } = useMe();
  const canManage = hasPermission(me, 'config.manage') || hasPermission(me, 'settings.manage');
  const qc = useQueryClient();
  const [dataset, setDataset] = useState<(typeof OVERRIDABLE_MASTER_DATASETS)[number]>('industries');
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  const values = useQuery({
    queryKey: ['masters', dataset, 'admin-list'],
    queryFn: () =>
      apiFetch<{ data: MasterValue[] }>(`/v1/masters/${dataset}`, {
        query: { limit: 200, includeInactive: 'true' },
      }),
  });
  const overrides = useQuery({
    queryKey: ['masters', dataset, 'overrides'],
    queryFn: () => apiFetch<{ data: MasterOverride[] }>(`/v1/masters/${dataset}/overrides`),
  });
  const rows = useMemo(
    () => mergeRows(values.data?.data ?? [], overrides.data?.data ?? []),
    [values.data, overrides.data],
  );

  const save = useMutation({
    mutationFn: (v: { code: string; version: number; label: string | null; active: boolean }) =>
      putOverride(dataset, v.code, v.version, { label: v.label, active: v.active }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['masters', dataset] });
    },
    onError: (err) =>
      setError(
        err instanceof ApiError && err.httpStatus === 409
          ? 'Someone else changed this value. The list has been reloaded; try again.'
          : err instanceof Error
            ? err.message
            : 'The change was not saved.',
      ),
  });

  const toggle = (r: Row) =>
    save.mutate({
      code: r.code,
      version: r.override?.version ?? 0,
      label: r.override?.label ?? null,
      active: !r.active,
    });

  const add = () => {
    const code = newCode.trim().toUpperCase().replace(/\s+/g, '_');
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code) || !newLabel.trim()) {
      setError('A new value needs a code (letters, digits, _ or -) and a label.');
      return;
    }
    if (rows.some((r) => r.code === code)) {
      setError('That code is already in the list.');
      return;
    }
    save.mutate(
      { code, version: 0, label: newLabel.trim(), active: true },
      {
        onSuccess: () => {
          setNewCode('');
          setNewLabel('');
        },
      },
    );
  };

  return (
    <Paper sx={{ p: 3 }} data-testid="masters.panel">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6">Business masters</Typography>
          <Typography variant="body2" color="text.secondary">
            Hide values your team does not use, or add your own. Hidden values still show on records that
            already use them. Pincodes, IFSC codes and states follow the official lists and cannot be changed
            here.
          </Typography>
        </Box>
        <TextField
          select
          size="small"
          label="List"
          value={dataset}
          onChange={(e) => setDataset(e.target.value as typeof dataset)}
          sx={{ minWidth: 200 }}
          inputProps={{ 'data-testid': 'masters.dataset' }}
        >
          {OVERRIDABLE_MASTER_DATASETS.map((d) => (
            <MenuItem key={d} value={d}>
              {NAMES[d]}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {(values.isError || overrides.isError) && (
        <Alert severity="error" sx={{ mb: 2 }}>
          The list could not be loaded.
        </Alert>
      )}

      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Value</TableCell>
            <TableCell>Code</TableCell>
            <TableCell>Source</TableCell>
            <TableCell align="right">Offered</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.code} data-testid={`masters.row.${r.code}`}>
              <TableCell>{r.label}</TableCell>
              <TableCell>
                <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
                  {r.code}
                </Typography>
              </TableCell>
              <TableCell>
                {r.source === 'TENANT' ? (
                  <Chip size="small" label="Added by you" />
                ) : r.source === 'OVERRIDDEN' ? (
                  <Chip size="small" variant="outlined" label="Changed by you" />
                ) : (
                  <Chip size="small" variant="outlined" label="Standard" />
                )}
              </TableCell>
              <TableCell align="right">
                <Switch
                  checked={r.active}
                  disabled={!canManage || save.isPending}
                  onChange={() => toggle(r)}
                  inputProps={
                    { 'aria-label': `Offer ${r.label}`, 'data-testid': `masters.toggle.${r.code}` } as never
                  }
                />
              </TableCell>
            </TableRow>
          ))}
          {!rows.length && !values.isLoading && (
            <TableRow>
              <TableCell colSpan={4}>
                <Typography variant="body2" color="text.secondary">
                  This list is empty.
                </Typography>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>

      {canManage && (CLOSED_MASTER_DATASETS as readonly string[]).includes(dataset) && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          This list follows fixed codes used by the customer and pledged asset screens: values can be hidden, not
          added.
        </Typography>
      )}
      {canManage && !(CLOSED_MASTER_DATASETS as readonly string[]).includes(dataset) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 3 }}>
          <TextField
            size="small"
            label="New value"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            inputProps={{ maxLength: 160, 'data-testid': 'masters.new-label' }}
            sx={{ flex: 2 }}
          />
          <TextField
            size="small"
            label="Code"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            inputProps={{ maxLength: 40, 'data-testid': 'masters.new-code' }}
            sx={{ flex: 1 }}
          />
          <Button variant="contained" onClick={add} disabled={save.isPending} data-testid="masters.add">
            Add
          </Button>
        </Stack>
      )}
    </Paper>
  );
}
