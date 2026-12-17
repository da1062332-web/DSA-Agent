// apps/web/src/auth/LoginPage.tsx — Sign-in screen: brand backdrop, the brand on the left and a white sign-in panel on the right
// (work email and password, then the password reset as the alternative).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Collapse,
  Divider,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { SxProps, Theme } from '@mui/material';
import { Link as RouterLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { AuthBackdrop, AuthPanel, EXIT_MS, Reveal, motionAllowed } from './AuthBackdrop';
import { GROW_MS, coverScreen, revealScreen } from './HandoverCurtain';
import { getSupabase } from './supabase';
import { readConfig } from '../config';
import { TimeoutError, withTimeout } from './timeout';
import { resolveSafeRedirect } from './redirect';
import { HOME_PATH } from './session-prefs';
import { mfaSkipRequested, testAuthEnabled, testOtp } from './test-auth';
import { secondFactorPlan } from './secondFactor';
import { isMfaDisabledError, setMfaProjectState } from './mfa-project';
import { enrolmentErrorMessage, startTotpEnrolment } from './totp';
import { authenticatorLabel } from './authenticator-label';
import { apiFetch } from '../api/client';
import type { Me } from '../api/useMe';
import { SecondFactorDialog, signInWithTestCode, type SecondFactorState } from './SecondFactorDialog';
import { loadAuthConfig, useAuthConfig, type AuthConfig } from './auth-config';
import { loginRedirect, secondFactorDialogAllowed, signInFinishesWithoutCode } from './mfa-flow';

// Shown when the API asks for a second factor but the sign-in service has authenticator sign-in switched off.
const SETTING_MISMATCH =
  'This app asks for a second factor, but the sign-in service has authenticator sign-in switched off. Ask an administrator to make the two match.';
const SETTINGS_UNAVAILABLE = 'Sign-in settings could not be loaded. Refresh the page and try again.';

export const HARDCODED_TEST_OTP = testOtp();

// Show / hide toggle for the password field.
function EyeIcon({ off }: { off?: boolean }) {
  return (
    <Box
      component="svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      sx={{ width: 18, height: 18 }}
    >
      {off ? (
        <>
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
          <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
          <line x1="2" x2="22" y1="2" y2="22" />
        </>
      ) : (
        <>
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
    </Box>
  );
}

// Key, for the password reset button.
function KeyIcon() {
  return (
    <Box
      component="svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      sx={{ width: 18, height: 18, color: 'primary.main' }}
    >
      <circle cx="7.5" cy="15.5" r="4.5" />
      <path d="m10.7 12.3 9.8-9.8" />
      <path d="m16 7 3 3" />
      <path d="m19 4 2 2" />
    </Box>
  );
}

// Tick, for the button once the sign-in has worked.
function CheckIcon() {
  return (
    <Box
      component="svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      sx={{ width: 16, height: 16 }}
    >
      <path d="M20 6 9 17l-5-5" />
    </Box>
  );
}

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <Typography
      component="label"
      htmlFor={htmlFor}
      sx={{ fontSize: '0.75rem', fontWeight: 600, color: 'grey.600' }}
    >
      {children}
    </Typography>
  );
}

// Border, radius and the focus ring come from the theme; the sign-in fields are a little taller than the in-app default.
const fieldSx: SxProps<Theme> = {
  '& .MuiOutlinedInput-root': { fontSize: '0.9375rem', transition: 'box-shadow 150ms ease' },
  '& .MuiOutlinedInput-input': { py: 1.25 },
};

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { session, aal, refreshAal, signOut } = useAuth();
  const requested = (location.state as { from?: string } | null)?.from ?? '/';
  const from = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/';
  const addAuthenticator = Boolean(
    (location.state as { addAuthenticator?: boolean } | null)?.addAuthenticator,
  );
  // The API's setting for second factors (GET /public/v1/auth/config). Null until it is known.
  const authConfig = useAuthConfig();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(() => {
    try {
      if (sessionStorage.getItem('dsa_session_expired')) {
        sessionStorage.removeItem('dsa_session_expired');
        return 'Your session has ended. Sign in again to continue.';
      }
    } catch {
      // Storage can be blocked; no notice.
    }
    return null;
  });

  // Second factor modal state
  const [secondFactor, setSecondFactor] = useState<SecondFactorState | null>(null);
  const opening = useRef(false);
  const [pendingEmail, setPendingEmail] = useState('');

  // Shakes the panel once each time a new error appears. The notice that was already there when the page opened (session ended) does not.
  const [shake, setShake] = useState(0);
  const firstError = useRef(true);
  useEffect(() => {
    if (firstError.current) {
      firstError.current = false;
      return;
    }
    if (errorMessage) setShake((n) => n + 1);
  }, [errorMessage]);
  // The text stays while the alert slides shut, so it does not go blank halfway.
  const shownError = useRef('');
  if (errorMessage) shownError.current = errorMessage;

  // After a sign-in on this page the screen plays its exit (the card turns to white and grows into the dashboard). A
  // session that was already signed in when the page opened is sent on at once, and so is anyone who asked for reduced motion.
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);
  const signedInHere = useRef(false);
  const exitTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(exitTimer.current), []);
  // Arriving here with the curtain still up (sent back to sign in from the dashboard) lifts it.
  useEffect(() => {
    revealScreen();
  }, []);
  const leave = useCallback(
    (to: string) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      if (!motionAllowed()) {
        navigate(to, { replace: true });
        return;
      }
      setLeaving(true);
      // The card has turned to its blank white back. The white sheet starts exactly on it and grows to fill the screen; the page
      // changes once it has, and the sheet stays up until the dashboard has drawn.
      exitTimer.current = window.setTimeout(() => {
        coverScreen(document.querySelector('[data-auth-panel]')?.getBoundingClientRect());
        exitTimer.current = window.setTimeout(() => navigate(to, { replace: true }), GROW_MS);
      }, EXIT_MS);
    },
    [navigate],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (leavingRef.current) return;
    setErrorMessage(null);

    const email = identifier.trim();
    if (!email) {
      setErrorMessage('Please enter your work email address.');
      return;
    }
    if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }

    signedInHere.current = true;
    setIsLoading(true);
    try {
      // The API's setting decides whether a second step follows. It is read before the password is sent, so nothing is signed in on a
      // setting the page does not know.
      let config: AuthConfig;
      try {
        config = authConfig ?? (await loadAuthConfig());
      } catch {
        setErrorMessage(SETTINGS_UNAVAILABLE);
        return;
      }

      // 1. Standard Supabase authentication
      const { data, error } = await withTimeout(
        getSupabase().auth.signInWithPassword({ email, password }),
        15_000,
      );

      if (!error && data?.session) {
        if (signInFinishesWithoutCode(config.mfaEnabled)) {
          // Second factors are off for this project: the sign-in is complete. No factor is listed or enrolled, and no dialog opens.
          finishSignIn();
          return;
        }
        try {
          sessionStorage.setItem('dsa_pending_email', email);
          localStorage.setItem('dsa_pending_email', email);
        } catch {
          // storage unavailable (private mode or blocked); safe to ignore
        }
        setPendingEmail(email);
        await openSecondFactor(false);
        return;
      }

      // 2. Test builds only: direct database test login, then the MFA step with the fixed code
      if (testAuthEnabled()) {
        try {
          const webConfig = readConfig();
          const baseUrl = webConfig.success ? webConfig.data.VITE_API_BASE_URL : '';
          const endpoint = baseUrl ? `${baseUrl}/public/v1/auth/test-login` : '/public/v1/auth/test-login';

          const checkRes = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, otp: testOtp() }),
          });

          if (checkRes.ok) {
            if (signInFinishesWithoutCode(config.mfaEnabled)) {
              // Second factors are off for this project: the test sign-in completes without the code step.
              await signInWithTestCode(email, testOtp(), from);
              return;
            }
            try {
              sessionStorage.setItem('dsa_pending_email', email);
              localStorage.setItem('dsa_pending_email', email);
            } catch {
              // storage unavailable (private mode or blocked); safe to ignore
            }
            setPendingEmail(email);
            setSecondFactor({ mode: 'test' });
            return;
          }
        } catch {
          // Fall through
        }
      }

      setErrorMessage(
        error?.status === 400 ? 'Invalid email or password.' : 'Sign-in failed. Please try again.',
      );
    } catch (err) {
      if (err instanceof TimeoutError) {
        setErrorMessage('Sign-in is taking too long. Close any other open tabs of this app, then try again.');
        return;
      }
      setErrorMessage('Cannot reach the sign-in service. Please check your network and Supabase connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const clearPendingEmail = () => {
    try {
      sessionStorage.removeItem('dsa_pending_email');
      localStorage.removeItem('dsa_pending_email');
    } catch {
      // storage unavailable (private mode or blocked); safe to ignore
    }
  };

  // The API asks for a second factor, but the sign-in service has none switched on. Neither side can finish the sign-in, so it is ended and
  // the reason is shown.
  const failOnSettingMismatch = () => {
    setSecondFactor(null);
    clearPendingEmail();
    setErrorMessage(SETTING_MISMATCH);
    void signOut();
  };

  // A normal sign-in always starts on the person's own home, whatever page sent them to the login. Only adding an authenticator from the
  // security page returns to where it was asked.
  const finishSignIn = () => {
    if (addAuthenticator) {
      navigate(resolveSafeRedirect(from, session), { replace: true });
      return;
    }
    leave(HOME_PATH);
  };

  const openSecondFactor = async (resetExisting: boolean) => {
    if (opening.current) return;
    opening.current = true;
    try {
      const { data: factorList, error: factorError } = await getSupabase().auth.mfa.listFactors();
      if (factorError) {
        setErrorMessage('Could not check your authenticator app. Try again.');
        return;
      }
      const plan = secondFactorPlan(factorList?.totp, resetExisting);
      if (plan.mode === 'challenge') {
        const { error: challengeError } = await getSupabase().auth.mfa.challenge({ factorId: plan.factorId });
        if (challengeError && isMfaDisabledError(challengeError)) {
          failOnSettingMismatch();
          return;
        }
        if (challengeError) {
          setErrorMessage('Could not start the code check. Try again.');
          return;
        }
        setMfaProjectState('enabled');
        setSecondFactor({ mode: 'challenge', factorId: plan.factorId });
        return;
      }
      try {
        // The phone lists this account as "DSA-name-role". /v1/me is the one call the API answers before the second factor; if it
        // cannot be read, the label is built from the sign-in email and set-up goes on.
        let me: Me | null = null;
        try {
          me = await apiFetch<Me>('/v1/me');
        } catch {
          me = null;
        }
        // The page's own session value can still be empty right after sign-in, so the email comes from the auth client.
        const signedIn = (await getSupabase().auth.getSession()).data.session;
        const enrolment = await startTotpEnrolment(authenticatorLabel(me, signedIn?.user.email), false);
        setMfaProjectState('enabled');
        setSecondFactor({ mode: 'enrol', resetExisting, enrolment });
      } catch (err) {
        if (isMfaDisabledError(err)) {
          failOnSettingMismatch();
          return;
        }
        setErrorMessage(enrolmentErrorMessage(err));
      }
    } finally {
      opening.current = false;
    }
  };

  const onSecondFactorVerified = async () => {
    signedInHere.current = true;
    clearPendingEmail();
    await refreshAal();
    // The code dialog closes before the exit starts, so it does not sit on top of it.
    if (!addAuthenticator) setSecondFactor(null);
    finishSignIn();
  };

  const cancelSecondFactor = () => {
    setSecondFactor(null);
    clearPendingEmail();
    if (addAuthenticator) {
      navigate(resolveSafeRedirect(from, session), { replace: true });
      return;
    }
    if (session) void signOut();
  };

  const aalLevel = aal?.current;
  const developerSkip = mfaSkipRequested();
  const mfaEnabled = authConfig?.mfaEnabled ?? null;
  useEffect(() => {
    if (secondFactor || leaving) return;
    if (
      !secondFactorDialogAllowed({
        session: !!session,
        mfaEnabled,
        aal: aalLevel,
        developerSkip,
        addAuthenticator,
      })
    )
      return;
    void openSecondFactor(addAuthenticator);
  }, [session, aalLevel, addAuthenticator, secondFactor, mfaEnabled, developerSkip, leaving]);

  const redirect = loginRedirect({
    session: !!session,
    mfaEnabled,
    aal: aalLevel,
    developerSkip,
    addAuthenticator,
  });
  const redirectTo =
    redirect === 'home' ? HOME_PATH : redirect === 'from' ? resolveSafeRedirect(from, session) : null;
  // Only a sign-in made on this page plays the exit; adding an authenticator goes straight back to the security page.
  const exitPlays = signedInHere.current && !addAuthenticator && motionAllowed();
  useEffect(() => {
    if (redirectTo && exitPlays) leave(redirectTo);
  }, [redirectTo, exitPlays, leave]);
  if (redirectTo && !exitPlays) return <Navigate to={redirectTo} replace />;

  return (
    <AuthBackdrop leaving={leaving}>
      <AuthPanel
        tall
        busy={isLoading}
        shake={shake}
        footer={
          <Reveal delay={720}>
            <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary' }}>
              Need access? Contact your administrator.
            </Typography>
          </Reveal>
        }
      >
        <Reveal delay={320}>
          <Typography
            component="h1"
            sx={{
              color: 'text.primary',
              fontSize: { xs: '1.75rem', sm: '2rem' },
              fontWeight: 700,
              letterSpacing: '-0.02em',
              lineHeight: 1.2,
            }}
          >
            Sign in
          </Typography>
          <Typography sx={{ color: 'text.secondary', fontSize: '0.875rem', mt: 0.75, mb: 3.5 }}>
            Use your work email and password to continue.
          </Typography>
        </Reveal>

        <Collapse in={!!errorMessage} unmountOnExit>
          <Box sx={{ pb: 2.5 }}>
            <Alert severity="error" onClose={() => setErrorMessage(null)}>
              {shownError.current}
            </Alert>
          </Box>
        </Collapse>

        <Reveal delay={440}>
          <Box component="form" onSubmit={handleSubmit} noValidate>
            <Stack spacing={2.25}>
              <Stack spacing={0.5}>
                <FieldLabel htmlFor="auth-email-input">Work email address</FieldLabel>
                <TextField
                  id="auth-email-input"
                  name="email"
                  type="email"
                  fullWidth
                  required
                  autoFocus
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  disabled={isLoading || leaving}
                  placeholder="name@company.com"
                  autoComplete="username"
                  inputProps={{ 'data-testid': 'auth.email' }}
                  sx={fieldSx}
                />
              </Stack>

              <Stack spacing={0.5}>
                <FieldLabel htmlFor="auth-password-input">Password</FieldLabel>
                <TextField
                  id="auth-password-input"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  fullWidth
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isLoading || leaving}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  inputProps={{ 'data-testid': 'auth.password' }}
                  InputProps={{
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          onClick={() => setShowPassword((prev) => !prev)}
                          edge="end"
                          size="small"
                          sx={{ color: 'grey.500' }}
                        >
                          <EyeIcon off={showPassword} />
                        </IconButton>
                      </InputAdornment>
                    ),
                  }}
                  sx={fieldSx}
                />
              </Stack>

              <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
                <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary' }}>
                  {authConfig?.mfaEnabled ? 'Next, you confirm with your authenticator app.' : ''}
                </Typography>
                <Button
                  type="submit"
                  data-testid="auth.submit"
                  variant="contained"
                  disabled={isLoading}
                  sx={{
                    borderRadius: 999,
                    px: 3,
                    minWidth: 104,
                    height: 38,
                    flexShrink: 0,
                    transition: 'transform 150ms ease, box-shadow 150ms ease, background-color 150ms ease',
                    '&:hover:not(:disabled)': {
                      transform: 'translateY(-1px)',
                      boxShadow: '0 6px 14px rgba(33, 89, 136, 0.3)',
                    },
                    '&:active:not(:disabled)': { transform: 'translateY(0) scale(0.98)', boxShadow: 'none' },
                    '@media (prefers-reduced-motion: reduce)': {
                      transition: 'none',
                      '&:hover:not(:disabled), &:active:not(:disabled)': { transform: 'none' },
                    },
                  }}
                >
                  {leaving ? (
                    <Stack direction="row" alignItems="center" spacing={0.75}>
                      <CheckIcon />
                      <span>Signed in</span>
                    </Stack>
                  ) : isLoading ? (
                    <Stack direction="row" alignItems="center" spacing={1}>
                      <CircularProgress size={16} color="inherit" />
                      <span>Signing in…</span>
                    </Stack>
                  ) : (
                    'Sign in'
                  )}
                </Button>
              </Stack>
            </Stack>
          </Box>
        </Reveal>

        <Reveal delay={560}>
          <Divider
            sx={{
              my: 3.5,
              color: 'text.secondary',
              fontSize: '0.8125rem',
              '&::before, &::after': { borderColor: 'grey.200' },
            }}
          >
            Or
          </Divider>

          <Button
            component={RouterLink}
            to="/forgot-password"
            data-testid="auth.forgot"
            variant="outlined"
            fullWidth
            startIcon={<KeyIcon />}
            sx={{
              borderRadius: 999,
              height: 44,
              color: 'text.primary',
              borderColor: 'grey.300',
              transition: 'background-color 150ms ease, border-color 150ms ease',
              '&:hover': { borderColor: 'grey.400', bgcolor: 'grey.50' },
            }}
          >
            Forgot password? Reset it by email
          </Button>
        </Reveal>
      </AuthPanel>

      {/* Second factor (authenticator code) dialog */}
      <SecondFactorDialog
        state={secondFactor}
        email={pendingEmail || identifier.trim() || session?.user?.email || ''}
        from={from}
        onVerified={onSecondFactorVerified}
        onCancel={cancelSecondFactor}
      />
    </AuthBackdrop>
  );
}

export function MfaRedirect() {
  const location = useLocation();
  return <Navigate to="/login" replace state={location.state} />;
}

export default LoginPage;
