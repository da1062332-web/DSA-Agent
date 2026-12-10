// A person who signed in with a temporary password must choose their own before anything else (owner decision 2026-12-10). The
// account is made with user_metadata.must_change_password = true; saving a new password clears it. This is the screen the app shows
// instead of its pages while the flag is up. It is a screen gate: the sign-in service has no forced-change setting of its own.
import type { Session } from '@supabase/supabase-js';
import { Alert, Box, Button, CircularProgress, Stack, TextField } from '@mui/material';
import { useState, type FormEvent } from 'react';
import { useAuth } from './AuthProvider';
import { AuthCard } from './AuthCard';
import { getSupabase } from './supabase';

export const MIN_NEW_PASSWORD = 12;

/** True while the signed-in account still carries the temporary-password flag. */
export function mustChangePassword(session: Session | null | undefined): boolean {
  return session?.user?.user_metadata?.must_change_password === true;
}

/** What is wrong with the two fields, or null when the new password can be saved. */
export function newPasswordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN_NEW_PASSWORD) return `Use at least ${MIN_NEW_PASSWORD} characters.`;
  if (password !== confirm) return 'The passwords do not match.';
  return null;
}

export function ForcePasswordChange() {
  const { signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = newPasswordProblem(password, confirm);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const supabase = getSupabase();
    const { error: err } = await supabase.auth.updateUser({
      password,
      data: { must_change_password: false },
    });
    if (err) {
      setBusy(false);
      setError(err.message);
      return;
    }
    // Pick up the cleared flag in the session the app is holding; the gate then opens by itself.
    await supabase.auth.refreshSession();
    setBusy(false);
  };

  return (
    <AuthCard
      title="Choose your own password"
      subtitle="You signed in with a temporary password. Set a new one to continue."
    >
      <Box component="form" onSubmit={submit} noValidate data-testid="auth.forceChange.form">
        <Stack spacing={2}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
            helperText={`At least ${MIN_NEW_PASSWORD} characters.`}
            inputProps={{ 'data-testid': 'auth.forceChange.password' }}
          />
          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            disabled={busy}
            inputProps={{ 'data-testid': 'auth.forceChange.confirm' }}
          />
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={busy}
            data-testid="auth.forceChange.submit"
          >
            {busy ? <CircularProgress size={22} color="inherit" /> : 'Save password'}
          </Button>
          <Button onClick={() => void signOut()} disabled={busy}>
            Sign out
          </Button>
        </Stack>
      </Box>
    </AuthCard>
  );
}
