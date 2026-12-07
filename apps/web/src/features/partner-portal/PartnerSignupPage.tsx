// The partner sign-up at /partner-signup/:token (task F-09, owner Bhushan). No sign-in and no sidebar. A DSA sends the link; the partner fills in
// their details and accepts the code of conduct. Nothing here is a login: the DSA owner approves the sign-up, which creates the partner.
// There is no one-time code by SMS; the link itself is the proof, and the DSA calls the partner back before approving.
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { CONNECTOR_TYPES } from '@dsa/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError, errorText } from '../../api/client';
import { getInviteInfo, submitPartnerSignup } from './api';
import {
  CODE_OF_CONDUCT,
  EMPTY_SIGNUP,
  signupBody,
  signupErrors,
  type SignupErrors,
  type SignupForm,
} from './signup-model';

const BORDER = '#E2E8F0';
const TYPE_LABEL: Record<string, string> = {
  INDIVIDUAL: 'Individual',
  PROPRIETORSHIP: 'Proprietorship',
  PARTNERSHIP: 'Partnership firm',
  PVT_LTD: 'Private limited company',
  PUBLIC_LTD: 'Public limited company',
  LLP: 'LLP',
};

const cardSx = {
  border: '1px solid',
  borderColor: BORDER,
  borderRadius: '12px',
  bgcolor: '#FFFFFF',
  boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
  p: { xs: 2, sm: 3 },
  mb: 2,
};

/** The words for a link that cannot be used. A link that is not valid, used or expired all read the same: the API says nothing more. */
function closedCopy(err: unknown): { title: string; body: string } {
  if (err instanceof ApiError && err.code === 'MODULE_NOT_ENABLED') {
    return {
      title: 'Sign-up is closed',
      body: 'This DSA is not taking new partners through this form right now. Please contact them.',
    };
  }
  if (err instanceof ApiError && err.httpStatus === 404) {
    return {
      title: 'This link cannot be used',
      body: 'It has expired or was already used. Ask your DSA to send you a new one.',
    };
  }
  return { title: 'We could not open this page', body: errorText(err) };
}

export function PartnerSignupPage() {
  const { token = '' } = useParams();
  const [form, setForm] = useState<SignupForm>(EMPTY_SIGNUP);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [honeypot, setHoneypot] = useState('');
  const info = useQuery({
    queryKey: ['public-partner-invite', token],
    queryFn: () => getInviteInfo(token),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const send = useMutation({
    mutationFn: () =>
      submitPartnerSignup({
        ...signupBody(token, info.data!.agreementVersion, form),
        website: honeypot || undefined,
      }),
  });

  useEffect(() => {
    const previous = document.title;
    document.title = 'Partner sign-up · DSA CRM';
    return () => {
      document.title = previous;
    };
  }, []);

  const set =
    <K extends keyof SignupForm>(key: K) =>
    (value: SignupForm[K]) =>
      setForm((f) => ({ ...f, [key]: value }));
  const field = (key: keyof SignupForm, label: string, extra: Record<string, unknown> = {}) => (
    <TextField
      fullWidth
      size="small"
      label={label}
      value={form[key] as string}
      onChange={(e) => set(key)(e.target.value as never)}
      error={!!errors[key]}
      helperText={errors[key]}
      inputProps={{ 'data-testid': `partner-signup.${key}` }}
      {...extra}
    />
  );

  const shell = (children: React.ReactNode) => (
    <Box
      sx={{ minHeight: '100vh', bgcolor: '#F8FAFC', py: { xs: 2, sm: 5 }, px: 2 }}
      data-testid="partner-signup.page"
    >
      <Box sx={{ maxWidth: 640, mx: 'auto' }}>{children}</Box>
    </Box>
  );

  if (info.isLoading) return shell(<Skeleton variant="rounded" height={320} />);
  if (info.isError || !info.data) {
    const c = closedCopy(info.error);
    return shell(
      <Box sx={cardSx} data-testid="partner-signup.closed">
        <Typography variant="h6" fontWeight={700}>
          {c.title}
        </Typography>
        <Typography color="text.secondary">{c.body}</Typography>
      </Box>,
    );
  }

  if (send.isSuccess) {
    return shell(
      <Box sx={cardSx} data-testid="partner-signup.done">
        <Typography variant="h6" fontWeight={700}>
          Thank you. Your details have reached {info.data.organisationName}.
        </Typography>
        <Typography sx={{ mt: 1 }}>
          They will call you on the number you gave to confirm, and then set you up. Your reference is{' '}
          <strong data-testid="partner-signup.reference">{send.data.reference}</strong>.
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>
          You can close this page. The link cannot be used again.
        </Typography>
      </Box>,
    );
  }

  const onSubmit = () => {
    const found = signupErrors(form);
    setErrors(found);
    if (Object.keys(found).length === 0) send.mutate();
  };
  const submitError = send.isError ? closedCopy(send.error) : null;

  return shell(
    <>
      <Typography variant="h5" fontWeight={700} sx={{ mb: 0.5 }}>
        Join {info.data.organisationName} as a partner
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        It takes about five minutes. You will need your PAN and your bank account details.
      </Typography>

      {submitError && (
        <Alert severity="error" sx={{ mb: 2 }} data-testid="partner-signup.error">
          {send.error instanceof ApiError && send.error.httpStatus === 422
            ? errorText(send.error)
            : submitError.body}
        </Alert>
      )}

      <Box sx={cardSx}>
        <Typography fontWeight={700} sx={{ mb: 1.5 }}>
          About you or your firm
        </Typography>
        <Stack spacing={2}>
          <TextField
            select
            fullWidth
            size="small"
            label="You are a"
            value={form.connectorType}
            onChange={(e) => set('connectorType')(e.target.value)}
            inputProps={{ 'data-testid': 'partner-signup.connectorType' }}
          >
            {CONNECTOR_TYPES.map((t) => (
              <MenuItem key={t} value={t}>
                {TYPE_LABEL[t] ?? t}
              </MenuItem>
            ))}
          </TextField>
          {field('legalName', 'Name as on your PAN or firm registration')}
          {field('contactPerson', 'Person we should speak to')}
          {field('mobile', 'Mobile number', { type: 'tel', autoComplete: 'tel' })}
          {field('email', 'E-mail address', { type: 'email', autoComplete: 'email' })}
        </Stack>
      </Box>

      <Box sx={cardSx}>
        <Typography fontWeight={700} sx={{ mb: 1.5 }}>
          Tax and address
        </Typography>
        <Stack spacing={2}>
          {field('pan', 'PAN', {
            inputProps: {
              'data-testid': 'partner-signup.pan',
              style: { textTransform: 'uppercase' },
              maxLength: 10,
            },
          })}
          {field('gstin', 'GSTIN (if you have one)', {
            inputProps: {
              'data-testid': 'partner-signup.gstin',
              style: { textTransform: 'uppercase' },
              maxLength: 15,
            },
          })}
          {field('addressLine', 'Address', { multiline: true, minRows: 2 })}
          {field('pincode', 'Pincode', {
            inputProps: { 'data-testid': 'partner-signup.pincode', inputMode: 'numeric', maxLength: 6 },
          })}
        </Stack>
      </Box>

      <Box sx={cardSx}>
        <Typography fontWeight={700} sx={{ mb: 0.5 }}>
          Bank account for your payouts
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Only the last four digits are kept with this form. Your DSA will check the account with you before
          any payment.
        </Typography>
        <Stack spacing={2}>
          {field('accountNumber', 'Account number', {
            type: 'password',
            autoComplete: 'off',
            inputProps: {
              'data-testid': 'partner-signup.accountNumber',
              inputMode: 'numeric',
              maxLength: 18,
            },
          })}
          {field('accountNumberAgain', 'Account number again', {
            autoComplete: 'off',
            inputProps: {
              'data-testid': 'partner-signup.accountNumberAgain',
              inputMode: 'numeric',
              maxLength: 18,
            },
          })}
          {field('ifsc', 'IFSC', {
            inputProps: {
              'data-testid': 'partner-signup.ifsc',
              style: { textTransform: 'uppercase' },
              maxLength: 11,
            },
          })}
        </Stack>
      </Box>

      <Box sx={cardSx}>
        <Typography fontWeight={700} sx={{ mb: 1 }}>
          Code of conduct
        </Typography>
        <Box component="ul" sx={{ m: 0, pl: 2.5, mb: 1.5 }}>
          {CODE_OF_CONDUCT.map((line) => (
            <li key={line}>
              <Typography variant="body2">{line}</Typography>
            </li>
          ))}
        </Box>
        <FormControlLabel
          control={
            <Checkbox
              checked={form.agreementAccepted}
              onChange={(e) => set('agreementAccepted')(e.target.checked)}
              inputProps={
                {
                  'data-testid': 'partner-signup.agreementAccepted',
                } as React.InputHTMLAttributes<HTMLInputElement>
              }
            />
          }
          label="I have read and accept this"
        />
        {errors.agreementAccepted && (
          <Typography variant="caption" color="error" display="block">
            {errors.agreementAccepted}
          </Typography>
        )}
      </Box>

      {/* A honeypot: people never see it; a bot that fills every field is answered like anyone else and stored nowhere. */}
      <Box aria-hidden sx={{ position: 'absolute', left: '-10000px', height: 0, overflow: 'hidden' }}>
        <label>
          Website
          <input
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </label>
      </Box>

      <Button
        fullWidth
        variant="contained"
        size="large"
        onClick={onSubmit}
        disabled={send.isPending}
        data-testid="partner-signup.submit"
      >
        {send.isPending ? 'Sending…' : 'Send my details'}
      </Button>
    </>,
  );
}
