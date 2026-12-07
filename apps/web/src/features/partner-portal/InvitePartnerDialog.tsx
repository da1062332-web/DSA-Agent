// "Invite a partner" (task F-09, owner Bhushan): a staff member with connector.manage makes a single-use, expiring sign-up link and sends it
// to a prospective partner themselves (WhatsApp, e-mail or SMS from their own phone). The link is shown once: only its hash is stored.
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { errorText } from '../../api/client';
import { createPartnerInvite, getPartnerPortalSettings } from './api';
import { absoluteInviteUrl, inviteMessage } from './signup-model';

const EXPIRY_CHOICES = [3, 7, 14, 30];

export function InvitePartnerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [hint, setHint] = useState('');
  const [days, setDays] = useState(7);
  const [copied, setCopied] = useState(false);
  const settings = useQuery({
    queryKey: ['partner-portal', 'settings'],
    queryFn: getPartnerPortalSettings,
    enabled: open,
  });
  const create = useMutation({
    mutationFn: () => createPartnerInvite({ inviteeHint: hint.trim() || undefined, expiresInDays: days }),
  });
  const closed = settings.data ? !settings.data.enabled || !settings.data.sections.selfSignUp : false;
  const url = create.data ? absoluteInviteUrl(create.data.url, window.location.origin) : null;
  const message = url && create.data ? inviteMessage(url, create.data.expiresAt) : null;

  const close = () => {
    create.reset();
    setHint('');
    setCopied(false);
    onClose();
  };

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" data-testid="partner-invite.dialog">
      <DialogTitle>Invite a partner</DialogTitle>
      <DialogContent>
        {closed && (
          <Alert severity="info" sx={{ mb: 2 }} data-testid="partner-invite.closed">
            Self sign-up is switched off.{' '}
            {settings.data?.platformEnabled !== false && (
              <RouterLink to="/settings/partner-portal">Turn it on in Settings › Partner portal</RouterLink>
            )}{' '}
            (only the DSA owner can).
          </Alert>
        )}
        {!create.data ? (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              This makes a link you send to the person yourself. It works once, and they fill in their own
              details. Nothing is created until the DSA owner approves.
            </Typography>
            <TextField
              size="small"
              label="Who is it for? (only you see this)"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              inputProps={{ 'data-testid': 'partner-invite.hint', maxLength: 100 }}
            />
            <TextField
              select
              size="small"
              label="Link works for"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              inputProps={{ 'data-testid': 'partner-invite.days' }}
            >
              {EXPIRY_CHOICES.map((d) => (
                <MenuItem key={d} value={d}>
                  {d} days
                </MenuItem>
              ))}
            </TextField>
            {create.isError && (
              <Alert severity="error" data-testid="partner-invite.error">
                {errorText(create.error)}
              </Alert>
            )}
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }} data-testid="partner-invite.result">
            <Alert severity="success">The link is ready. Copy it now: it is shown only once.</Alert>
            <TextField
              size="small"
              fullWidth
              label="Sign-up link"
              value={url ?? ''}
              InputProps={{ readOnly: true }}
              inputProps={{ 'data-testid': 'partner-invite.url' }}
            />
            <Stack direction="row" spacing={1}>
              <Button
                variant="outlined"
                onClick={() => {
                  void navigator.clipboard?.writeText(message ?? '');
                  setCopied(true);
                }}
                data-testid="partner-invite.copy"
              >
                {copied ? 'Copied' : 'Copy message'}
              </Button>
              <Button
                variant="outlined"
                component="a"
                href={`https://wa.me/?text=${encodeURIComponent(message ?? '')}`}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="partner-invite.whatsapp"
              >
                Send on WhatsApp
              </Button>
            </Stack>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close} data-testid="partner-invite.close">
          {create.data ? 'Done' : 'Cancel'}
        </Button>
        {!create.data && (
          <Button
            variant="contained"
            onClick={() => create.mutate()}
            disabled={create.isPending || closed}
            data-testid="partner-invite.create"
          >
            Make the link
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
