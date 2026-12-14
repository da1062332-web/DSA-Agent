// What happened on a call to a calling-list number (API-CALL-008; owner: Bhushan). The same shape as the lead's call outcome dialog,
// with the five outcomes of a calling list. "Interested" asks for what a lead needs, including the person's consent to be contacted;
// no other outcome creates a lead.
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
import {
  freeTextNoS3,
  istLocalToIso,
  PREFERRED_LANGUAGE_LABELS,
  PREFERRED_LANGUAGES,
  type CallingEntry,
  type CallingOutcome,
  type CallingOutcomeInput,
  type CallingOutcomeResult,
  type PreferredLanguage,
} from '@dsa/contracts';
import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { useMe } from '../../api/useMe';
import { BranchSelect } from '../admin/components';
import { recordCallingOutcome } from './calling-api';
import { callbackInPast, defaultCallback, istToday } from './TelecallerActions';
import { PRODUCT_CATEGORIES } from './validation';

export const ENTRY_OUTCOMES: { value: CallingOutcome; label: string }[] = [
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'CALLBACK', label: 'Call back later' },
  { value: 'NOT_INTERESTED', label: 'Not interested' },
  { value: 'WRONG_NUMBER', label: 'Wrong number' },
  { value: 'DO_NOT_CALL', label: 'Do not call' },
];

export interface EntryOutcomeForm {
  outcome: CallingOutcome | '';
  note: string;
  date: string;
  time: string;
  fullName: string;
  branchId: string;
  productCategory: string;
  pincode: string;
  preferredLanguage: string;
  consentGiven: boolean;
}

/** What is still missing or wrong before the outcome can be saved; null when it can. */
export function outcomeProblem(f: EntryOutcomeForm, now = new Date()): string | null {
  if (!f.outcome) return 'Choose an outcome';
  if (f.note.trim() && freeTextNoS3(f.note)) return 'The note holds an identity or account number';
  if (f.outcome === 'CALLBACK') {
    if (!f.date || !f.time) return 'Choose when to call back';
    if (callbackInPast(f.date, f.time, now)) return 'That time has already passed';
  }
  if (f.outcome === 'INTERESTED') {
    if (f.fullName.trim().length < 2) return 'Enter the name';
    if (!f.branchId) return 'Choose the branch';
    if (!f.productCategory) return 'Choose the loan type';
    if (f.pincode && !/^[1-9][0-9]{5}$/.test(f.pincode)) return 'The pincode has 6 digits';
    if (!f.consentGiven) return 'Confirm the person agreed to be contacted';
  }
  return null;
}

/** The request body: only what the chosen outcome takes. */
export function outcomeBody(f: EntryOutcomeForm): CallingOutcomeInput {
  return {
    outcome: f.outcome as CallingOutcome,
    ...(f.note.trim() ? { note: f.note.trim() } : {}),
    ...(f.outcome === 'CALLBACK' ? { callbackAt: istLocalToIso(f.date, f.time) } : {}),
    ...(f.outcome === 'INTERESTED'
      ? {
          lead: {
            fullName: f.fullName.trim(),
            branchId: f.branchId,
            productCategory: f.productCategory as NonNullable<CallingOutcomeInput['lead']>['productCategory'],
            ...(f.pincode ? { pincode: f.pincode } : {}),
            ...(f.preferredLanguage ? { preferredLanguage: f.preferredLanguage as PreferredLanguage } : {}),
            consentGiven: true as const,
          },
        }
      : {}),
  };
}

export function EntryOutcomeDialog({
  entry,
  onClose,
  onLogged,
}: {
  entry: CallingEntry;
  onClose: () => void;
  onLogged: (result: CallingOutcomeResult) => void;
}) {
  const me = useMe();
  const [form, setForm] = useState<EntryOutcomeForm>(() => ({
    outcome: '',
    note: '',
    ...defaultCallback(),
    fullName: entry.fullName,
    branchId: me.data?.primaryBranchId ?? '',
    productCategory: '',
    pincode: '',
    preferredLanguage: '',
    consentGiven: false,
  }));
  const set = <K extends keyof EntryOutcomeForm>(k: K, v: EntryOutcomeForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  // One key per entry version: a double click on Save replays instead of recording twice.
  const key = useMemo(() => newIdempotencyKey(), [entry.id, entry.lockVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => recordCallingOutcome(entry, outcomeBody(form), key),
    onSuccess: onLogged,
  });
  const problem = outcomeProblem(form);
  const noteHasId = !!form.note.trim() && freeTextNoS3(form.note);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" data-testid="leads.entry-outcome-dialog">
      <DialogTitle>Log call with {entry.fullName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={1}>
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
          <TextField
            select
            required
            label="Outcome"
            value={form.outcome}
            onChange={(e) => set('outcome', e.target.value as CallingOutcome)}
            inputProps={{ 'data-testid': 'leads.entry-outcome.outcome' }}
          >
            {ENTRY_OUTCOMES.map((o) => (
              <MenuItem key={o.value} value={o.value}>
                {o.label}
              </MenuItem>
            ))}
          </TextField>
          {form.outcome === 'CALLBACK' && (
            <Stack direction="row" spacing={2}>
              <TextField
                type="date"
                label="Callback date"
                value={form.date}
                onChange={(e) => set('date', e.target.value)}
                InputLabelProps={{ shrink: true }}
                inputProps={{ min: istToday(), 'data-testid': 'leads.entry-outcome.callback-date' }}
                fullWidth
              />
              <TextField
                type="time"
                label="Time (India)"
                value={form.time}
                onChange={(e) => set('time', e.target.value)}
                error={callbackInPast(form.date, form.time)}
                helperText={callbackInPast(form.date, form.time) ? 'That time has already passed' : undefined}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'data-testid': 'leads.entry-outcome.callback-time' }}
                fullWidth
              />
            </Stack>
          )}
          {form.outcome === 'DO_NOT_CALL' && (
            <Alert severity="warning">This number will be left out of every later upload.</Alert>
          )}
          {form.outcome === 'INTERESTED' && (
            <>
              <TextField
                required
                label="Name"
                value={form.fullName}
                onChange={(e) => set('fullName', e.target.value)}
                inputProps={{ maxLength: 200, 'data-testid': 'leads.entry-outcome.name' }}
              />
              <BranchSelect
                required
                value={form.branchId || null}
                onChange={(id) => set('branchId', id ?? '')}
                testId="leads.entry-outcome.branch"
              />
              <TextField
                select
                required
                label="Loan type"
                value={form.productCategory}
                onChange={(e) => set('productCategory', e.target.value)}
                inputProps={{ 'data-testid': 'leads.entry-outcome.product' }}
              >
                {PRODUCT_CATEGORIES.map((c) => (
                  <MenuItem key={c.value} value={c.value}>
                    {c.label}
                  </MenuItem>
                ))}
              </TextField>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  fullWidth
                  label="Pincode"
                  value={form.pincode}
                  onChange={(e) => set('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputProps={{ inputMode: 'numeric', 'data-testid': 'leads.entry-outcome.pincode' }}
                />
                <TextField
                  fullWidth
                  select
                  label="Language"
                  value={form.preferredLanguage}
                  onChange={(e) => set('preferredLanguage', e.target.value)}
                  inputProps={{ 'data-testid': 'leads.entry-outcome.language' }}
                >
                  <MenuItem value="">
                    <em>Not asked</em>
                  </MenuItem>
                  {PREFERRED_LANGUAGES.map((l) => (
                    <MenuItem key={l} value={l}>
                      {PREFERRED_LANGUAGE_LABELS[l]}
                    </MenuItem>
                  ))}
                </TextField>
              </Stack>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={form.consentGiven}
                    onChange={(e) => set('consentGiven', e.target.checked)}
                    inputProps={{ 'aria-label': 'Consent given' }}
                  />
                }
                label="The person agreed on this call to be contacted about a loan"
                data-testid="leads.entry-outcome.consent"
              />
            </>
          )}
          <TextField
            label="Note"
            value={form.note}
            onChange={(e) => set('note', e.target.value)}
            multiline
            minRows={2}
            error={noteHasId}
            helperText={
              noteHasId
                ? 'Remove the PAN, Aadhaar, account number or date of birth: they must not be stored in call notes.'
                : 'Never type PAN, Aadhaar or account numbers here.'
            }
            inputProps={{ maxLength: 500, 'data-testid': 'leads.entry-outcome.note' }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!!problem || save.isPending}
          onClick={() => save.mutate()}
          data-testid="leads.entry-outcome.save"
        >
          {form.outcome === 'INTERESTED' ? 'Save and create lead' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
