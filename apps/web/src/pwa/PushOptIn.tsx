// P3-02 push opt-in card (owner: Dipanshu). Offered only when the API sends push and the browser can receive it; on iPhone it says to
// add the app to the home screen first.
import { Alert, Button, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorText } from '../api/client';
import { disablePush, enablePush, fetchPushConfig, isPushOn, pushSupport } from './push';

export function PushOptIn() {
  const support = typeof window === 'undefined' ? 'UNSUPPORTED' : pushSupport();
  const config = useQuery({ queryKey: ['push-config'], queryFn: fetchPushConfig, retry: false, staleTime: 300_000 });
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (support === 'SUPPORTED') void isPushOn().then(setOn);
  }, [support]);

  if (!config.data?.enabled) return null;
  if (support === 'NEEDS_INSTALL')
    return (
      <Alert severity="info" data-testid="pwa.push.install">
        To get notifications on iPhone, tap Share → Add to Home Screen, then open DSA CRM from the home screen.
      </Alert>
    );
  if (support !== 'SUPPORTED') return null;

  const toggle = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (on) {
        await disablePush();
        setOn(false);
      } else {
        const ok = await enablePush(config.data!);
        setOn(ok);
        if (!ok) setProblem('Notifications are blocked for this site. Allow them in the browser settings to turn them on.');
      }
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={1} data-testid="pwa.push">
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
        <Typography variant="body2">
          {on ? 'Notifications are on for this device.' : 'Get a notification for new leads and lender case updates.'}
        </Typography>
        <Button size="small" variant={on ? 'text' : 'contained'} disabled={busy} onClick={() => void toggle()} data-testid="pwa.push.toggle">
          {on ? 'Turn off' : 'Turn on'}
        </Button>
      </Stack>
      {problem && <Alert severity="warning">{problem}</Alert>}
    </Stack>
  );
}
