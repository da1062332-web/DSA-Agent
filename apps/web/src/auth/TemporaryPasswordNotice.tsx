// Shows a temporary password once, to the administrator who just created the account (owner decision 2026-12-10). The server returns it
// in the creation response only: it is not stored anywhere, so closing this panel loses it, and the way back is a new temporary password.
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useState } from 'react';

export interface TemporaryPasswordNoticeProps {
  /** Who it is for: shown beside the password so the right person gets the right one. Omitted when the page does not know it. */
  email?: string;
  password: string;
}

export function TemporaryPasswordNotice({ email, password }: TemporaryPasswordNoticeProps) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      // Clipboard blocked (insecure origin or permissions): the password is still on screen to read out.
    }
  };
  return (
    <Alert severity="warning" data-testid="auth.tempPassword.notice">
      <Stack spacing={1.5}>
        <Typography variant="body2">
          Give this temporary password to <strong>{email ?? 'the new user'}</strong>. It is shown only now.
          They sign in with their e-mail and this password, and are asked to choose their own password
          straight away.
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Typography
            component="code"
            data-testid="auth.tempPassword.value"
            sx={{
              fontFamily: 'monospace',
              fontSize: '1.2rem',
              fontWeight: 700,
              letterSpacing: 1,
              userSelect: 'all',
            }}
          >
            {password}
          </Typography>
          <Button
            size="small"
            variant="outlined"
            onClick={() => void copy()}
            data-testid="auth.tempPassword.copy"
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </Box>
        <Typography variant="caption" color="text.secondary">
          Share it privately, not in a group chat. If it is lost, issue a new one from the user's page.
        </Typography>
      </Stack>
    </Alert>
  );
}
