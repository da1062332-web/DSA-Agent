// "Convert to Loan Application" for an interested lead that is not qualified yet (owner: Bhushan; see convert-now.ts). Asks for the
// applicant type and the loan amount (filled in from what the customer entered), and an optional monthly income.
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
} from '@mui/material';
import { useState } from 'react';
import { ApiError } from './api';
import { plainErrorMessage } from '../../api/client';
import {
  APPLICANT_TYPE_OPTIONS,
  convertNowProblems,
  qualifyAndConvert,
  startingAmount,
  type ConvertNowForm,
} from './convert-now';
import type { ConversionResponse, LeadResource } from './types';

export function ConvertNowDialog({
  lead,
  etag,
  open,
  onClose,
  onStep,
  onConverted,
}: {
  lead: LeadResource;
  etag: string;
  open: boolean;
  onClose: () => void;
  /** The lead after each step, so the page follows it. */
  onStep: (step: { lead: LeadResource; etag: string }) => void;
  onConverted: (result: ConversionResponse) => void;
}) {
  const [form, setForm] = useState<ConvertNowForm>({
    applicantType: lead.qualApplicantType ?? 'SALARIED',
    amount: startingAmount(lead.qualRequestedAmount ?? lead.indicativeAmount),
    income: lead.qualMonthlyIncome ? lead.qualMonthlyIncome.replace(/\.0+$/, '') : '',
  });
  const [tried, setTried] = useState(false);
  const problems = convertNowProblems(form);
  const convert = useMutation({
    meta: { handled: true },
    mutationFn: () => qualifyAndConvert(lead, etag, form, onStep),
    onSuccess: onConverted,
  });

  const submit = () => {
    setTried(true);
    if (Object.keys(problems).length) return;
    convert.mutate();
  };
  const digits = (v: string) => v.replace(/[^0-9.]/g, '');

  return (
    <Dialog open={open} onClose={convert.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Convert to Loan Application</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          {lead.fullName} has already said yes, so there is no call step. Confirm the details below and the
          lead becomes a customer with a draft loan application.
        </DialogContentText>
        {convert.isError && (
          <Alert severity="error" sx={{ mb: 2 }} data-testid="lead.convert-now.error">
            {convert.error instanceof ApiError
              ? plainErrorMessage(convert.error.code, convert.error.message)
              : (convert.error as Error).message}
          </Alert>
        )}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FormControl fullWidth>
            <InputLabel id="convert-now-applicant-type-label">Applicant Type</InputLabel>
            <Select
              labelId="convert-now-applicant-type-label"
              value={form.applicantType}
              label="Applicant Type"
              onChange={(e) => setForm({ ...form, applicantType: e.target.value })}
              data-testid="lead.convert-now.applicantType"
            >
              {APPLICANT_TYPE_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {o.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <TextField
            fullWidth
            required
            label="Loan Amount (INR)"
            value={form.amount}
            error={tried && !!problems.amount}
            helperText={tried ? problems.amount : undefined}
            onChange={(e) => setForm({ ...form, amount: digits(e.target.value) })}
            inputProps={{ inputMode: 'decimal', 'data-testid': 'lead.convert-now.amount' }}
          />
          <TextField
            fullWidth
            label="Monthly Income (INR)"
            value={form.income}
            error={tried && !!problems.income}
            helperText={(tried && problems.income) || 'Optional. It can be added on the customer later.'}
            onChange={(e) => setForm({ ...form, income: digits(e.target.value) })}
            inputProps={{ inputMode: 'decimal', 'data-testid': 'lead.convert-now.income' }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={convert.isPending}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={convert.isPending}
          data-testid="lead.convert-now.submit"
        >
          {convert.isPending ? 'Converting…' : 'Convert to Loan Application'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
