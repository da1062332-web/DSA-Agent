// F-01 a partner's tax profile on its overview: GST registration, whether its PAN is operative, and a lower-deduction certificate.
// Read with connector.read; a manager changes it in a dialog. A change applies to the next payout only.
import React from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConnectorTaxProfile } from '@dsa/contracts';
import { apiFetch, errorText } from '../../api/client';
import { formError, taxSummary, toForm, toPayload, type TaxProfileForm } from './tax-profile-model';

export function ConnectorTaxSection({ connectorId, canManage }: { connectorId: string; canManage: boolean }) {
  const queryClient = useQueryClient();
  const profile = useQuery({
    queryKey: ['connector-tax-profile', connectorId],
    queryFn: () => apiFetch<ConnectorTaxProfile>(`/v1/connectors/${connectorId}/tax-profile`),
  });
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<TaxProfileForm | null>(null);
  const set = (patch: Partial<TaxProfileForm>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const save = useMutation({
    meta: { successMessage: 'Tax profile saved.' },
    mutationFn: () =>
      apiFetch<ConnectorTaxProfile>(`/v1/connectors/${connectorId}/tax-profile`, {
        method: 'PUT',
        headers: { 'If-Match': `"${profile.data?.lockVersion ?? 0}"` },
        body: JSON.stringify(toPayload(form!)),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(['connector-tax-profile', connectorId], saved);
      setOpen(false);
    },
  });

  const problem = form ? formError(form) : null;

  return (
    <Box data-testid="connector.tax">
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>
          Tax profile
        </Typography>
        {canManage && profile.data && (
          <Button
            size="small"
            onClick={() => {
              setForm(toForm(profile.data));
              save.reset();
              setOpen(true);
            }}
            data-testid="connector.tax.edit"
          >
            Edit tax profile
          </Button>
        )}
      </Stack>
      {profile.isError && <Typography color="error">{errorText(profile.error)}</Typography>}
      {profile.data && (
        <Typography variant="body2" data-testid="connector.tax.summary">
          {taxSummary(profile.data)}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary">
        TDS is deducted on this partner&apos;s commission once its payouts this financial year pass the
        threshold set in Settings. A change applies to the next payout.
      </Typography>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Tax profile</DialogTitle>
        <DialogContent>
          {form && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
              <FormControlLabel
                control={
                  <Checkbox
                    checked={form.gstRegistered}
                    onChange={(e) => set({ gstRegistered: e.target.checked })}
                    inputProps={
                      { 'data-testid': 'connector.tax.gst' } as React.InputHTMLAttributes<HTMLInputElement>
                    }
                  />
                }
                label="GST registered (GST is added once the partner sends its invoice)"
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={form.panOperative}
                    onChange={(e) => set({ panOperative: e.target.checked })}
                    inputProps={
                      {
                        'data-testid': 'connector.tax.pan-operative',
                      } as React.InputHTMLAttributes<HTMLInputElement>
                    }
                  />
                }
                label="PAN is operative (untick for an inoperative PAN: TDS at the no-PAN rate)"
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={form.hasCertificate}
                    onChange={(e) => set({ hasCertificate: e.target.checked })}
                    inputProps={
                      { 'data-testid': 'connector.tax.ldc' } as React.InputHTMLAttributes<HTMLInputElement>
                    }
                  />
                }
                label="Lower-deduction certificate"
              />
              {form.hasCertificate && (
                <>
                  <TextField
                    label="Certificate rate (%)"
                    value={form.ldcRatePercent}
                    onChange={(e) => set({ ldcRatePercent: e.target.value })}
                    inputProps={{ inputMode: 'decimal', 'data-testid': 'connector.tax.ldc-rate' }}
                  />
                  <TextField
                    label="Valid from"
                    type="date"
                    value={form.ldcValidFrom}
                    onChange={(e) => set({ ldcValidFrom: e.target.value })}
                    InputLabelProps={{ shrink: true }}
                    inputProps={{ 'data-testid': 'connector.tax.ldc-from' }}
                  />
                  <TextField
                    label="Valid to"
                    type="date"
                    value={form.ldcValidTo}
                    onChange={(e) => set({ ldcValidTo: e.target.value })}
                    InputLabelProps={{ shrink: true }}
                    inputProps={{ 'data-testid': 'connector.tax.ldc-to' }}
                  />
                </>
              )}
              {problem && (
                <Typography color="error" variant="body2">
                  {problem}
                </Typography>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={save.isPending || problem !== null}
            onClick={() => save.mutate()}
            data-testid="connector.tax.save"
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
