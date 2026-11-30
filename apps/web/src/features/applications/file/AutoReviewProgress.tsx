// The automatic credit review as it runs (owner: Bhushan, 2026-11-28; migration 0155). Each check the server runs is listed and ticks as
// its result is recorded; the outcome says what happened: marked ready by the system, or held for a reviewer with the checks that failed.
import { Alert, Box, CircularProgress, LinearProgress, Stack, Typography } from '@mui/material';

export interface AutoReviewCheck {
  code: string;
  label: string;
  result: 'PASS' | 'FAIL';
  detail: string | null;
}

export interface AutoReviewRun {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'APPROVED' | 'HELD' | 'FAILED';
  checks: AutoReviewCheck[];
  planned: { code: string; label: string }[];
  failureReason: string | null;
  requestedAt: string;
  finishedAt: string | null;
}

export interface AutoReviewState {
  enabled: boolean;
  latest: AutoReviewRun | null;
}

export const reviewInProgress = (run: AutoReviewRun | null | undefined) =>
  run?.status === 'QUEUED' || run?.status === 'RUNNING';

const HEADLINE: Record<
  AutoReviewRun['status'],
  { text: string; severity: 'info' | 'success' | 'warning' | 'error' }
> = {
  QUEUED: { text: 'Automatic review queued: the checks start in a moment.', severity: 'info' },
  RUNNING: { text: 'Verifying the file…', severity: 'info' },
  APPROVED: {
    text: 'Every check passed: the system marked the file ready for submission.',
    severity: 'success',
  },
  HELD: {
    text: 'Held for a reviewer: a check did not pass. Fix it and run the review again, or a Loan operations or Branch manager user can decide.',
    severity: 'warning',
  },
  FAILED: { text: 'The automatic review could not finish. Try again in a moment.', severity: 'error' },
};

export function AutoReviewProgress({ run }: { run: AutoReviewRun }) {
  const done = run.checks.length;
  const total = run.planned.length || 1;
  const running = reviewInProgress(run);
  const head = HEADLINE[run.status];
  return (
    <Box
      data-testid="application.auto-review"
      data-status={run.status}
      sx={{
        border: 1,
        borderColor: 'divider',
        borderRadius: '12px',
        bgcolor: 'background.paper',
        p: 2.5,
        mb: 3,
      }}
    >
      <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
        Automatic credit review
      </Typography>
      <Alert severity={head.severity} sx={{ mb: 2 }}>
        {head.text}
        {run.failureReason ? ` ${run.failureReason}` : ''}
      </Alert>
      {running && (
        <LinearProgress
          variant={run.status === 'QUEUED' ? 'indeterminate' : 'determinate'}
          value={(done / total) * 100}
          sx={{ mb: 2, height: 6, borderRadius: 3 }}
        />
      )}
      <Stack spacing={1}>
        {run.planned.map((p) => {
          const c = run.checks.find((x) => x.code === p.code);
          const pending = !c;
          const pass = c?.result === 'PASS';
          return (
            <Stack
              key={p.code}
              direction="row"
              spacing={1.5}
              alignItems="flex-start"
              data-testid={`application.auto-review.${p.code}`}
              data-result={c?.result ?? 'PENDING'}
            >
              <Box
                sx={{
                  width: 22,
                  height: 22,
                  flexShrink: 0,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 13,
                  fontWeight: 700,
                  color: pending ? 'text.disabled' : '#fff',
                  bgcolor: pending ? 'transparent' : pass ? 'success.main' : 'error.main',
                  border: pending ? '2px solid' : 'none',
                  borderColor: 'grey.300',
                }}
              >
                {pending ? running ? <CircularProgress size={12} thickness={6} /> : '' : pass ? '✓' : '✕'}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography
                  variant="body2"
                  sx={{ fontWeight: pending ? 500 : 600, color: pending ? 'text.secondary' : 'text.primary' }}
                >
                  {p.label}
                </Typography>
                {c?.detail && (
                  <Typography variant="caption" color={pass ? 'text.secondary' : 'error.main'}>
                    {c.detail}
                  </Typography>
                )}
              </Box>
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
}
