// The connector's commission share (P2-03) on its overview: what it earns of the lender's commission and what the DSA keeps, and, for a
// manager, a dialog to change it. The API's message is shown as it is.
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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ConnectorResource } from '@dsa/contracts';
import { apiFetch, errorText } from '../../api/client';
import { ConnectorShareField } from './ConnectorShareField';
import { fractionToPercent, shareError, sharePayload, shareSummary } from './connector-share-model';

export function ConnectorShareSection({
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
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState(fractionToPercent(connector.splitShareRate));
  const openEdit = () => {
    setText(fractionToPercent(connector.splitShareRate));
    setOpen(true);
  };

  const save = useMutation({
    meta: { successMessage: 'Commission share saved.' },
    mutationFn: () =>
      apiFetch<ConnectorResource>(`/v1/connectors/${connector.id}`, {
        method: 'PATCH',
        headers: { 'If-Match': `"${connector.lockVersion}"` },
        body: JSON.stringify(sharePayload(text)),
      }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['connectors'] });
      queryClient.invalidateQueries({ queryKey: ['connector-activity'] });
      setOpen(false);
      onSaved?.(updated);
    },
  });

  return (
    <Box data-testid="connector.share">
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>
          Commission share
        </Typography>
        {canManage && (
          <Button size="small" onClick={openEdit} data-testid="connector.share.edit">
            Edit share
          </Button>
        )}
      </Stack>
      <Typography variant="body2" data-testid="connector.share.summary">
        {shareSummary(connector.splitShareRate)}
      </Typography>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Commission share</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
            <ConnectorShareField value={text} onChange={setText} idPrefix="connector-share" />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={save.isPending || shareError(text) !== null}
            onClick={() => save.mutate()}
            data-testid="connector.share.save"
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
