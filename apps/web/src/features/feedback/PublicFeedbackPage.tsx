// The customer's feedback page at /feedback/:token (task F-07; owner Prathamesh, built by Bhushan). No sign-in and no sidebar; phone first.
// One question, a score from 0 to 10 and an optional comment. The link works once: a second visit says thank you.
import { Alert, Box, Button, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError, errorText } from '../../api/client';
import { getPublicFeedback, submitPublicFeedback } from './api';
import { SCORE_ENDS, SCORES, answerBody, answerProblem } from './feedback-model';

const cardSx = {
  border: '1px solid #E2E8F0',
  borderRadius: '12px',
  bgcolor: '#FFFFFF',
  boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
  p: { xs: 2, sm: 3 },
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#F8FAFC', py: { xs: 2, sm: 6 }, px: 2 }}>
      <Box sx={{ maxWidth: 560, mx: 'auto' }}>{children}</Box>
    </Box>
  );
}

function Done({ title, body }: { title: string; body: string }) {
  return (
    <Shell>
      <Box sx={cardSx} data-testid="feedback-public.done">
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
          {title}
        </Typography>
        <Typography color="text.secondary">{body}</Typography>
      </Box>
    </Shell>
  );
}

export function PublicFeedbackPage() {
  const { token = '' } = useParams();
  const [score, setScore] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const view = useQuery({
    queryKey: ['public-feedback', token],
    queryFn: () => getPublicFeedback(token),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const send = useMutation({
    mutationFn: () => submitPublicFeedback(token, answerBody(score!, comment, honeypot)),
  });

  if (view.isLoading) {
    return (
      <Shell>
        <Skeleton variant="rounded" height={240} />
      </Shell>
    );
  }
  if (view.isError || !view.data) {
    const gone = view.error instanceof ApiError && view.error.httpStatus === 410;
    return gone ? (
      <Done
        title="This link cannot be used"
        body="It has expired or is not valid. Thank you for your time."
      />
    ) : (
      <Done title="We could not open this page" body={errorText(view.error)} />
    );
  }
  if (view.data.answered || send.isSuccess) {
    return <Done title="Thank you" body="Your answer has been recorded. It helps us serve you better." />;
  }

  const submit = () => {
    const p = answerProblem(score, comment);
    setProblem(p);
    if (!p) send.mutate();
  };

  return (
    <Shell>
      <Box sx={cardSx} data-testid="feedback-public.page">
        {view.data.businessName && (
          <Typography variant="overline" color="text.secondary" data-testid="feedback-public.business">
            {view.data.businessName}
          </Typography>
        )}
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
          {view.data.question}
        </Typography>
        <Box
          role="radiogroup"
          aria-label="Score from 0 to 10"
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: 'repeat(6, 1fr)', sm: 'repeat(11, 1fr)' },
            gap: 1,
          }}
        >
          {SCORES.map((s) => (
            <Button
              key={s}
              role="radio"
              aria-checked={score === s}
              variant={score === s ? 'contained' : 'outlined'}
              onClick={() => setScore(s)}
              sx={{ minWidth: 0, py: 1.25, fontWeight: 700 }}
              data-testid={`feedback-public.score-${s}`}
            >
              {s}
            </Button>
          ))}
        </Box>
        <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5, mb: 2 }}>
          <Typography variant="caption" color="text.secondary">
            0 · {SCORE_ENDS.low}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            10 · {SCORE_ENDS.high}
          </Typography>
        </Stack>
        <TextField
          label="Anything you would like to tell us? (optional)"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          multiline
          minRows={3}
          fullWidth
          inputProps={{ maxLength: 500, 'data-testid': 'feedback-public.comment' }}
          helperText="Please do not include PAN, Aadhaar or account numbers."
        />
        {/* A field a person never sees; a bot fills it. */}
        <Box sx={{ position: 'absolute', left: '-10000px' }} aria-hidden="true">
          <input
            tabIndex={-1}
            autoComplete="off"
            name="website"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </Box>
        {(problem || send.isError) && (
          <Alert severity="error" sx={{ mt: 2 }} data-testid="feedback-public.error">
            {problem ?? errorText(send.error)}
          </Alert>
        )}
        <Button
          variant="contained"
          size="large"
          fullWidth
          sx={{ mt: 2 }}
          onClick={submit}
          disabled={send.isPending}
          data-testid="feedback-public.submit"
        >
          {send.isPending ? 'Sending…' : 'Send'}
        </Button>
      </Box>
    </Shell>
  );
}
