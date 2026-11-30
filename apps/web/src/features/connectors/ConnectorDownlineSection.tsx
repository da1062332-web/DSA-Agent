// The connector's place in the sub-agent chain (P2-03): its parent and split rates, the sub-agents below it, and, for a manager, a dialog to
// change the parent and the rates. The API refuses a cycle, a chain over five levels and shares over 100%; its message is shown as it is.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConnectorDownlineItem, ConnectorResource } from '@dsa/contracts';
import { apiFetch, errorText } from '../../api/client';
import { ConnectorSplitFields } from './ConnectorSplitFields';
import {
  downlineLevelLabel,
  excludedParentIds,
  fractionToPercent,
  splitFormErrors,
  splitPayload,
  type SplitFormValue,
} from './connector-split-model';

const pct = (rate: number | null): string => (rate === null ? 'standard' : `${fractionToPercent(rate)}%`);

export function ConnectorDownlineSection({
  connector,
  canManage,
  onSaved,
}: {
  connector: ConnectorResource;
  canManage: boolean;
  /** Called with the connector the API returned, so the page holds the new lock version for the next change. */
  onSaved?: (updated: ConnectorResource) => void;
}) {
  const queryClient = useQueryClient();
  const downline = useQuery<{ data: ConnectorDownlineItem[] }>({
    queryKey: ['connector-downline', connector.id],
    queryFn: () => apiFetch<{ data: ConnectorDownlineItem[] }>(`/v1/connectors/${connector.id}/downline`),
  });
  const parent = useQuery<{ items: { id: string; legalName: string }[] }>({
    queryKey: ['connectors', 'lookup', 'parent-name', connector.parentConnectorId],
    queryFn: () => apiFetch(`/v1/connectors/lookup`),
    enabled: !!connector.parentConnectorId,
    retry: false,
    staleTime: 60_000,
  });

  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<SplitFormValue>({
    parentConnectorId: connector.parentConnectorId,
    shareText: fractionToPercent(connector.splitShareRate),
    overrideText: fractionToPercent(connector.parentOverrideRate),
  });
  const openEdit = () => {
    setForm({
      parentConnectorId: connector.parentConnectorId,
      shareText: fractionToPercent(connector.splitShareRate),
      overrideText: fractionToPercent(connector.parentOverrideRate),
    });
    setOpen(true);
  };

  const save = useMutation({
    meta: { successMessage: 'Parent and split saved.' },
    mutationFn: () =>
      apiFetch<ConnectorResource>(`/v1/connectors/${connector.id}`, {
        method: 'PATCH',
        headers: { 'If-Match': `"${connector.lockVersion}"` },
        body: JSON.stringify(splitPayload(form)),
      }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['connectors'] });
      queryClient.invalidateQueries({ queryKey: ['connector-downline'] });
      queryClient.invalidateQueries({ queryKey: ['connector-activity'] });
      setOpen(false);
      onSaved?.(updated);
    },
  });

  const items = downline.data?.data ?? [];
  const parentName = connector.parentConnectorId
    ? (parent.data?.items.find((c) => c.id === connector.parentConnectorId)?.legalName ??
      connector.parentConnectorId)
    : null;

  return (
    <Box data-testid="connector.downline">
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>
          Sub-agent chain
        </Typography>
        {canManage && (
          <Button size="small" onClick={openEdit} data-testid="connector.downline.edit">
            Edit parent and split
          </Button>
        )}
      </Stack>
      <Typography variant="body2" sx={{ mb: 1 }} data-testid="connector.downline.parent">
        {parentName
          ? `Reports to ${parentName}. Direct share ${pct(connector.splitShareRate)}; parent override ${pct(connector.parentOverrideRate)}.`
          : `Top-level connector. Direct share ${pct(connector.splitShareRate)}.`}
      </Typography>

      <Typography variant="caption" color="text.secondary">
        Downline
      </Typography>
      {downline.isError && <Typography color="error">{errorText(downline.error)}</Typography>}
      {!downline.isLoading && !downline.isError && items.length === 0 && (
        <Typography variant="body2" color="text.secondary" data-testid="connector.downline.empty">
          No sub-agents below this connector.
        </Typography>
      )}
      {items.map((d) => (
        <Typography
          key={d.id}
          variant="body2"
          sx={{ mb: 0.5 }}
          data-testid={`connector.downline.row.${d.id}`}
        >
          {d.legalName} · {downlineLevelLabel(d.level)} · {d.status} · share {pct(d.splitShareRate)} ·
          override {pct(d.parentOverrideRate)}
        </Typography>
      ))}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Parent and split</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
            <ConnectorSplitFields
              value={form}
              onChange={setForm}
              excludeIds={excludedParentIds(connector.id, items)}
              idPrefix="connector-split"
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={save.isPending || Object.keys(splitFormErrors(form)).length > 0}
            onClick={() => save.mutate()}
            data-testid="connector.downline.save"
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
