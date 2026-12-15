// "Accept staff uploads automatically" on Document types (owner: Bhushan; project owner's request 2026-12-15). Anyone signed in sees
// the current setting; changing it needs config.manage (PUT /v1/settings/TENANT/document.autoAcceptStaffUploads, API-CFG-002).
// On: a file that staff upload is accepted as soon as it scans clean. Off: it waits for a second person with document.review.
import { Alert, Box, Card, CardContent, Stack, Switch, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiError, plainErrorMessage } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { useToast } from '../../shell/toast';
import { AUTO_ACCEPT_SETTING, autoAcceptState, type EffectiveSetting } from './model';

export function AutoAcceptCard() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const canEdit = hasPermission(me.data, 'config.manage');
  const settings = useQuery({
    queryKey: ['settings', 'effective'],
    queryFn: () => apiFetch<{ data: EffectiveSetting[] }>('/v1/settings/effective').then((r) => r.data),
    staleTime: 30_000,
  });
  const { on, version } = autoAcceptState(settings.data);
  const save = useMutation({
    meta: { handled: true },
    mutationFn: (value: boolean) =>
      apiFetch(`/v1/settings/TENANT/${AUTO_ACCEPT_SETTING}`, {
        method: 'PUT',
        body: { value, locked: false },
        version,
      }),
    onSuccess: (_r, value) => {
      toast.success(
        value
          ? 'Staff uploads are accepted automatically.'
          : 'Staff uploads now wait for a second person to accept them.',
      );
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
    // A stale version or any refusal: read the setting again so the next try starts from what is saved.
    onError: () => void qc.invalidateQueries({ queryKey: ['settings'] }),
  });

  return (
    <Card variant="outlined" sx={{ mb: 3 }} data-testid="documents.auto-accept">
      <CardContent>
        <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
          <Box>
            <Typography variant="subtitle1" fontWeight={600}>
              Accept staff uploads automatically
            </Typography>
            <Typography variant="body2" color="text.secondary" data-testid="documents.auto-accept.text">
              {on
                ? 'A file that Sales, Loan Ops or other staff upload is accepted as soon as it scans clean. Files from customers, partners and DigiLocker still wait for review.'
                : 'Every upload waits for a second person with review access to accept it. Files already accepted stay accepted.'}
            </Typography>
            {!canEdit && (
              <Typography variant="caption" color="text.secondary">
                Only an administrator can change this.
              </Typography>
            )}
          </Box>
          <Switch
            checked={on}
            disabled={!canEdit || settings.isPending || save.isPending}
            onChange={(_e, checked) => save.mutate(checked)}
            inputProps={
              {
                'aria-label': 'Accept staff uploads automatically',
                'data-testid': 'documents.auto-accept.switch',
              } as never
            }
          />
        </Stack>
        {save.isError && (
          <Alert severity="error" sx={{ mt: 2 }} data-testid="documents.auto-accept.error">
            {save.error instanceof ApiError
              ? plainErrorMessage(save.error.code, save.error.message)
              : 'The setting could not be saved. Try again.'}
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
