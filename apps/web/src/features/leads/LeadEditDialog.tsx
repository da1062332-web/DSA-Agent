// "Edit details" on the lead page (owner: Bhushan; API-LEAD-004). Corrects a saved lead. The save carries the version the dialog
// was opened on as If-Match; when someone else changed the lead meanwhile (409), the latest values are loaded under the user's
// own changes and they save again.
import { PREFERRED_LANGUAGE_LABELS, PREFERRED_LANGUAGES } from '@dsa/contracts';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorText } from '../../api/client';
import { displayEmail } from '../../shell/display';
import { PincodeField, pincodeProblem, usePincodeStatus } from '../../shell/MasterPicker';
import { ApiError, updateLeadDetails } from './api';
import { leadActions } from './lead-actions';
import {
  editFieldFor,
  leadEditChanges,
  rebaseEditForm,
  toEditForm,
  validateLeadEdit,
  type LeadEditErrors,
  type LeadEditForm,
} from './lead-edit';
import { sentenceCase } from './lead-labels';
import type { LeadResource } from './types';

export interface LeadVersion {
  lead: LeadResource;
  etag: string;
}

export interface LeadEditProps extends LeadVersion {
  onClose: () => void;
  onSaved: (saved: LeadVersion) => void;
  /** Reads the lead again; undefined when it could not be read. */
  onReload: () => Promise<LeadVersion | undefined>;
}

const CONFLICT_TEXT =
  'Someone else changed this lead while you had it open. Load the latest details, check your changes and save again.';

export function LeadEditDialog(props: LeadEditProps) {
  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth data-testid="lead.edit.dialog">
      <LeadEditPanel {...props} />
    </Dialog>
  );
}

export function LeadEditPanel({ lead, etag, onClose, onSaved, onReload }: LeadEditProps) {
  // The version the user is editing. A background refresh of the page does not move it, so a change made by someone else is
  // reported as a conflict instead of being written over.
  const [base, setBase] = useState<LeadVersion>({ lead, etag });
  const [form, setForm] = useState<LeadEditForm>(() => toEditForm(lead));
  const [errors, setErrors] = useState<LeadEditErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);

  const save = useMutation({
    meta: { silent: true }, // a refusal is shown here once; the page confirms a save
    mutationFn: () => updateLeadDetails(base.lead.id, leadEditChanges(form, base.lead), base.etag),
    onSuccess: onSaved,
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
        setConflict(true);
        return;
      }
      const fromApi: LeadEditErrors = {};
      for (const d of (err instanceof ApiError ? err.details : []) as Array<{
        field?: string;
        issue?: string;
      }>) {
        const field = editFieldFor(d.field);
        if (field)
          fromApi[field] =
            d.issue === 'UNKNOWN_PINCODE'
              ? 'Not a valid Indian pincode'
              : sentenceCase(d.issue ?? 'INVALID_VALUE');
      }
      setErrors(fromApi);
      setFormError(errorText(err));
    },
  });

  const set = (field: keyof LeadEditForm) => (value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const reload = async () => {
    setReloading(true);
    const latest = await onReload();
    setReloading(false);
    if (!latest) {
      setFormError('The latest details could not be loaded. Try again.');
      return;
    }
    setForm((f) => rebaseEditForm(f, base.lead, latest.lead));
    setBase(latest);
    setConflict(false);
    setFormError(null);
  };

  // A reload can show that the lead has since been converted, merged or archived.
  const closed = !leadActions(base.lead.state, () => true).edit;
  const unchanged = Object.keys(leadEditChanges(form, base.lead)).length === 0;

  const pinCheck = usePincodeStatus(form.pincode);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (unchanged || conflict || closed || save.isPending) return;
    setFormError(null);
    const found = validateLeadEdit(form, base.lead);
    // A changed pincode the India Post list does not have is refused here too, not only by the API.
    const pinProblem =
      form.pincode.trim() !== (base.lead.pincode ?? '') ? pincodeProblem(pinCheck.status) : null;
    if (pinProblem && !found.pincode) found.pincode = pinProblem;
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate();
  };

  const savedEmail = displayEmail(base.lead.emailMasked);

  return (
    <form onSubmit={submit} noValidate>
      <DialogTitle>Edit lead details</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {conflict && (
            <Alert
              severity="warning"
              data-testid="lead.edit.conflict"
              action={
                <Button
                  color="inherit"
                  size="small"
                  disabled={reloading}
                  onClick={reload}
                  data-testid="lead.edit.reload"
                >
                  Load latest
                </Button>
              }
            >
              {CONFLICT_TEXT}
            </Alert>
          )}
          {closed && (
            <Alert severity="warning">
              This lead is now {base.lead.state.toLowerCase()}, so its details can no longer be edited here.
            </Alert>
          )}
          {formError && (
            <Alert severity="error" data-testid="lead.edit.error">
              {formError}
            </Alert>
          )}
          <TextField
            required
            label="Full name"
            value={form.fullName}
            onChange={(e) => set('fullName')(e.target.value)}
            error={!!errors.fullName}
            helperText={errors.fullName}
            inputProps={{ maxLength: 200, 'data-testid': 'lead.edit.fullName' }}
          />
          <TextField
            type="email"
            label={savedEmail ? 'New email' : 'Email'}
            value={form.email}
            onChange={(e) => set('email')(e.target.value)}
            error={!!errors.email}
            helperText={
              errors.email ?? (savedEmail ? `Saved: ${savedEmail}. Leave blank to keep it.` : 'Optional')
            }
            inputProps={{ 'data-testid': 'lead.edit.email' }}
          />
          {/* Suggests pincodes from the India Post list and refuses six digits that are not on it. */}
          <PincodeField
            value={form.pincode}
            onChange={(pin) => set('pincode')(pin)}
            error={!!errors.pincode}
            helperText={errors.pincode}
            data-testid="lead.edit.pincode"
          />
          <TextField
            label={`Indicative amount (${base.lead.indicativeAmount?.currency ?? 'INR'})`}
            value={form.amount}
            onChange={(e) => set('amount')(e.target.value.replace(/[^0-9.]/g, ''))}
            error={!!errors.amount}
            helperText={errors.amount ?? 'Optional'}
            inputProps={{ inputMode: 'decimal', 'data-testid': 'lead.edit.amount' }}
          />
          <TextField
            select
            label="Priority"
            value={form.priority}
            onChange={(e) => set('priority')(e.target.value)}
            error={!!errors.priority}
            helperText={errors.priority}
            inputProps={{ 'data-testid': 'lead.edit.priority' }}
          >
            {(['HIGH', 'MEDIUM', 'LOW'] as const).map((p) => (
              <MenuItem key={p} value={p} data-testid={`lead.edit.priority.${p}`}>
                {sentenceCase(p)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Preferred language"
            value={form.preferredLanguage}
            onChange={(e) => set('preferredLanguage')(e.target.value)}
            error={!!errors.preferredLanguage}
            helperText={errors.preferredLanguage}
            SelectProps={{ displayEmpty: true }}
            InputLabelProps={{ shrink: true }}
            inputProps={{ 'data-testid': 'lead.edit.preferredLanguage' }}
          >
            <MenuItem value="" data-testid="lead.edit.preferredLanguage.none">
              Not asked
            </MenuItem>
            {PREFERRED_LANGUAGES.map((code) => (
              <MenuItem key={code} value={code} data-testid={`lead.edit.preferredLanguage.${code}`}>
                {PREFERRED_LANGUAGE_LABELS[code]}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="lead.edit.cancel">
          Cancel
        </Button>
        <Button
          type="submit"
          variant="contained"
          disabled={unchanged || conflict || closed || save.isPending}
          data-testid="lead.edit.save"
        >
          Save changes
        </Button>
      </DialogActions>
    </form>
  );
}
