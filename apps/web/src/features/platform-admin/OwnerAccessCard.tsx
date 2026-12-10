// The super admin's way to get a tenant's first owner back in (API owner-invitation): sends a new invitation while the owner has not
// signed in. By e-mail it queues a new link; with temporary passwords on it returns a new one-time password, shown once.
import { Alert, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { TemporaryPasswordNotice } from '../../auth/TemporaryPasswordNotice';
import { resendOwnerInvitation } from './api';

export function OwnerAccessCard({ tenantId }: { tenantId: string }) {
  const mutation = useMutation({
    mutationFn: (method: 'EMAIL' | 'TEMP_PASSWORD') => resendOwnerInvitation(tenantId, method),
  });
  const result = mutation.data;
  return (
    <Card variant="outlined" sx={{ borderRadius: 2, mt: 3 }} data-testid="platform.tenant.ownerAccess">
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="subtitle1" fontWeight={700}>
            Owner access
          </Typography>
          <Typography variant="body2" color="text.secondary">
            If the tenant's first owner has not signed in yet, send them a new invitation. You will be asked
            for your authenticator code. It stops working once they have signed in.
          </Typography>
          {mutation.isError && (
            <Alert severity="error" data-testid="platform.tenant.ownerAccess.error">
              {mutation.error instanceof Error ? mutation.error.message : 'The invitation could not be sent.'}
            </Alert>
          )}
          {result?.delivery === 'EMAIL' && (
            <Alert severity="success" data-testid="platform.tenant.ownerAccess.sent">
              A new invitation e-mail is queued and goes out within a minute. Ask the owner to check spam as
              well.
            </Alert>
          )}
          {result?.delivery === 'TEMP_PASSWORD' && result.temporaryPassword && (
            <TemporaryPasswordNotice password={result.temporaryPassword} />
          )}
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            <Button
              variant="contained"
              onClick={() => mutation.mutate('TEMP_PASSWORD')}
              disabled={mutation.isPending}
              data-testid="platform.tenant.ownerAccess.tempPassword"
            >
              {mutation.isPending ? 'Working…' : 'Give temporary password'}
            </Button>
            <Button
              variant="outlined"
              onClick={() => mutation.mutate('EMAIL')}
              disabled={mutation.isPending}
              data-testid="platform.tenant.ownerAccess.resend"
            >
              Resend invitation e-mail
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}
