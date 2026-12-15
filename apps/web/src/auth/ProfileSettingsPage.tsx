// /account/profile — "Profile settings" for every kind of login (owner request 2026-12-15): see who you are signed in as, change the
// sign-in e-mail and change the password. Both ask for the current password. The password is changed by the sign-in service from the
// browser; the e-mail goes through POST /v1/me/email, which changes the sign-in account and the user record together. A temporary
// password is not chosen here: the sign-in screen forces that before anything else.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Container,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, errorText } from '../api/client';
import { useMe } from '../api/useMe';
import { PageHeader } from '../ui';
import { MIN_NEW_PASSWORD, newPasswordProblem } from './ForcePasswordChange';
import { useAuth } from './AuthProvider';
import { getSupabase, isBypassActive } from './supabase';

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What is wrong with the e-mail form, or null when it can be sent. */
export function emailProblem(current: string, next: string, password: string): string | null {
  if (!EMAIL_SHAPE.test(next.trim())) return 'Enter a valid e-mail address.';
  if (next.trim().toLowerCase() === current.trim().toLowerCase())
    return 'That is already your e-mail address.';
  if (!password) return 'Enter your current password.';
  return null;
}

/** What is wrong with the password form, or null when it can be sent. */
export function passwordProblem(current: string, next: string, confirm: string): string | null {
  if (!current) return 'Enter your current password.';
  if (next === current) return 'Choose a password different from the current one.';
  return newPasswordProblem(next, confirm);
}

type Result = { ok: boolean; text: string } | null;

function EmailCard({ currentEmail, disabled }: { currentEmail: string; disabled: boolean }) {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = emailProblem(currentEmail, email, password);
    if (problem) return setResult({ ok: false, text: problem });
    setBusy(true);
    setResult(null);
    try {
      await apiFetch('/v1/me/email', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), currentPassword: password }),
      });
      // The sign-in service holds the new address now: refresh the session so it carries it, then the profile.
      await getSupabase().auth.refreshSession();
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      setEmail('');
      setPassword('');
      setResult({ ok: true, text: 'Your e-mail address is changed. Use it the next time you sign in.' });
    } catch (err) {
      setResult({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card variant="outlined" sx={{ borderRadius: 2 }}>
      <CardContent sx={{ p: 3 }}>
        <Typography variant="h6" fontWeight={700} gutterBottom>
          E-mail address
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          You sign in with <strong>{currentEmail || session?.user?.email || '—'}</strong>.
        </Typography>
        <Box component="form" onSubmit={submit} noValidate data-testid="profile.email.form">
          <Stack spacing={2}>
            {result && <Alert severity={result.ok ? 'success' : 'error'}>{result.text}</Alert>}
            <TextField
              label="New e-mail address"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy || disabled}
              inputProps={{ 'data-testid': 'profile.email.new' }}
            />
            <TextField
              label="Current password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy || disabled}
              helperText="To make sure it is you."
              inputProps={{ 'data-testid': 'profile.email.password' }}
            />
            <Box>
              <Button
                type="submit"
                variant="contained"
                disabled={busy || disabled}
                data-testid="profile.email.save"
              >
                {busy ? 'Saving…' : 'Change e-mail'}
              </Button>
            </Box>
          </Stack>
        </Box>
      </CardContent>
    </Card>
  );
}

function PasswordCard({ email, disabled }: { email: string; disabled: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(current, next, confirm);
    if (problem) return setResult({ ok: false, text: problem });
    setBusy(true);
    setResult(null);
    const supabase = getSupabase();
    // Check the current password with a real sign-in before the new one is saved.
    const check = await supabase.auth.signInWithPassword({ email, password: current });
    if (check.error) {
      setBusy(false);
      return setResult({ ok: false, text: 'The current password is not correct.' });
    }
    const { error } = await supabase.auth.updateUser({ password: next });
    setBusy(false);
    if (error) return setResult({ ok: false, text: error.message });
    setCurrent('');
    setNext('');
    setConfirm('');
    setResult({ ok: true, text: 'Your password is changed.' });
  };

  return (
    <Card variant="outlined" sx={{ borderRadius: 2 }}>
      <CardContent sx={{ p: 3 }}>
        <Typography variant="h6" fontWeight={700} gutterBottom>
          Password
        </Typography>
        <Box component="form" onSubmit={submit} noValidate data-testid="profile.password.form">
          <Stack spacing={2}>
            {result && <Alert severity={result.ok ? 'success' : 'error'}>{result.text}</Alert>}
            <TextField
              label="Current password"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              disabled={busy || disabled}
              inputProps={{ 'data-testid': 'profile.password.current' }}
            />
            <TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              disabled={busy || disabled}
              helperText={`At least ${MIN_NEW_PASSWORD} characters.`}
              inputProps={{ 'data-testid': 'profile.password.new' }}
            />
            <TextField
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              disabled={busy || disabled}
              inputProps={{ 'data-testid': 'profile.password.confirm' }}
            />
            <Box>
              <Button
                type="submit"
                variant="contained"
                disabled={busy || disabled}
                data-testid="profile.password.save"
              >
                {busy ? 'Saving…' : 'Change password'}
              </Button>
            </Box>
          </Stack>
        </Box>
      </CardContent>
    </Card>
  );
}

export function ProfileSettingsPage() {
  const me = useMe();
  const { session } = useAuth();
  // A development test sign-in has no real account behind it, so nothing here can be saved.
  const testSignIn = isBypassActive();
  const email = me.data?.email ?? session?.user?.email ?? '';
  return (
    <Container maxWidth="sm" disableGutters sx={{ mx: 0 }}>
      <PageHeader title="Profile settings" subtitle="Your name, sign-in e-mail and password." />
      <Stack spacing={3}>
        <Card variant="outlined" sx={{ borderRadius: 2 }}>
          <CardContent sx={{ p: 3 }}>
            <Typography variant="overline" color="text.secondary">
              Name
            </Typography>
            <Typography variant="h6" fontWeight={700} data-testid="profile.name">
              {me.data?.displayName ?? '—'}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Your name is set by your administrator.
            </Typography>
          </CardContent>
        </Card>
        {testSignIn && (
          <Alert severity="info">
            This is a test sign-in, so the e-mail and password cannot be changed here.
          </Alert>
        )}
        <EmailCard currentEmail={email} disabled={testSignIn} />
        <PasswordCard email={session?.user?.email ?? email} disabled={testSignIn} />
      </Stack>
    </Container>
  );
}
