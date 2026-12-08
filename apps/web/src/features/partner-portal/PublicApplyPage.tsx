// The customer's enquiry form at /apply/:token (task F-09, owner Bhushan). No sign-in and no sidebar. It is the page behind a partner's referral
// link and QR; it posts to the public Apply Link API, which creates a lead with the customer's consent in the link's branch and credits the
// partner. The customer is told only that the enquiry was received, and is given a reference.
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ApiError, errorText } from '../../api/client';
import { submitEnquiry } from './api';
import {
  EMPTY_ENQUIRY,
  ENQUIRY_CATEGORIES,
  enquiryBody,
  enquiryErrors,
  type EnquiryErrors,
  type EnquiryForm,
} from './referral-model';

const cardSx = {
  border: '1px solid #E2E8F0',
  borderRadius: '12px',
  bgcolor: '#FFFFFF',
  boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
  p: { xs: 2, sm: 3 },
  mb: 2,
};

export function PublicApplyPage() {
  const { token = '' } = useParams();
  const [form, setForm] = useState<EnquiryForm>(EMPTY_ENQUIRY);
  const [errors, setErrors] = useState<EnquiryErrors>({});
  const [honeypot, setHoneypot] = useState('');
  const send = useMutation({ mutationFn: () => submitEnquiry(token, enquiryBody(form, honeypot)) });

  useEffect(() => {
    const previous = document.title;
    document.title = 'Loan enquiry · DSA CRM';
    return () => {
      document.title = previous;
    };
  }, []);

  const set =
    <K extends keyof EnquiryForm>(key: K) =>
    (value: EnquiryForm[K]) =>
      setForm((f) => ({ ...f, [key]: value }));
  const text = (key: keyof EnquiryForm, label: string, extra: Record<string, unknown> = {}) => (
    <TextField
      fullWidth
      size="small"
      label={label}
      value={form[key] as string}
      onChange={(e) => set(key)(e.target.value as never)}
      error={!!errors[key]}
      helperText={errors[key]}
      inputProps={{ 'data-testid': `apply.${key}` }}
      {...extra}
    />
  );
  const shell = (children: React.ReactNode) => (
    <Box
      sx={{ minHeight: '100vh', bgcolor: '#F8FAFC', py: { xs: 2, sm: 5 }, px: 2 }}
      data-testid="apply.page"
    >
      <Box sx={{ maxWidth: 560, mx: 'auto' }}>{children}</Box>
    </Box>
  );

  if (send.isSuccess) {
    return shell(
      <Box sx={cardSx} data-testid="apply.done">
        <Typography variant="h6" fontWeight={700}>
          Thank you. We have your enquiry.
        </Typography>
        <Typography sx={{ mt: 1 }}>
          Someone will call you on the number you gave.
          {send.data.reference && (
            <>
              {' '}
              Your reference is <strong data-testid="apply.reference">{send.data.reference}</strong>.
            </>
          )}
        </Typography>
      </Box>,
    );
  }

  const linkClosed = send.error instanceof ApiError && send.error.httpStatus === 404;
  return shell(
    <>
      <Typography variant="h5" fontWeight={700} sx={{ mb: 0.5 }}>
        Tell us about the loan you need
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        It takes a minute. We will call you back to talk it through.
      </Typography>
      {send.isError && (
        <Alert severity="error" sx={{ mb: 2 }} data-testid="apply.error">
          {linkClosed
            ? 'This link is not valid or has expired. Please ask the person who sent it for a new one.'
            : errorText(send.error)}
        </Alert>
      )}
      <Box sx={cardSx}>
        <Stack spacing={2}>
          {text('fullName', 'Your name', { autoComplete: 'name' })}
          {text('mobile', 'Mobile number', { type: 'tel', autoComplete: 'tel' })}
          <TextField
            select
            fullWidth
            size="small"
            label="Kind of loan"
            value={form.productCategory}
            onChange={(e) => set('productCategory')(e.target.value)}
            error={!!errors.productCategory}
            helperText={errors.productCategory}
            inputProps={{ 'data-testid': 'apply.productCategory' }}
          >
            {ENQUIRY_CATEGORIES.map((c) => (
              <MenuItem key={c.code} value={c.code}>
                {c.label}
              </MenuItem>
            ))}
          </TextField>
          {text('amount', 'How much do you need, in rupees? (optional)', {
            inputProps: { 'data-testid': 'apply.amount', inputMode: 'numeric', maxLength: 12 },
          })}
          {text('email', 'E-mail (optional)', { type: 'email', autoComplete: 'email' })}
          {text('pincode', 'Pincode (optional)', {
            inputProps: { 'data-testid': 'apply.pincode', inputMode: 'numeric', maxLength: 6 },
          })}
          <Box>
            <FormControlLabel
              control={
                <Checkbox
                  checked={form.consentGiven}
                  onChange={(e) => set('consentGiven')(e.target.checked)}
                  inputProps={
                    { 'data-testid': 'apply.consentGiven' } as React.InputHTMLAttributes<HTMLInputElement>
                  }
                />
              }
              label="I agree to be contacted about this enquiry by phone, WhatsApp or e-mail. My details are used only for this."
            />
            {errors.consentGiven && (
              <Typography variant="caption" color="error" display="block">
                {errors.consentGiven}
              </Typography>
            )}
          </Box>
        </Stack>
      </Box>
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
        disabled={send.isPending}
        onClick={() => {
          const found = enquiryErrors(form);
          setErrors(found);
          if (Object.keys(found).length === 0) send.mutate();
        }}
        data-testid="apply.submit"
      >
        {send.isPending ? 'Sending…' : 'Send my enquiry'}
      </Button>
    </>,
  );
}
