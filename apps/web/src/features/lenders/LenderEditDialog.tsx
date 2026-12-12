// Edit a lender's profile (name, type, regulator reference) from the Lender Directory (guest addition by Dipanshu). The standing status is
// not here: the row's Pause and Activate buttons change it, with their reason. PATCH /v1/lenders/{id} carries the version as If-Match.
import React, { useState } from 'react';
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
import { errorText } from '../../api/client';
import { updateLender } from './api';
import type { Lender, LenderType, UpdateLenderInput } from './types';

export interface LenderProfileForm {
  name: string;
  lenderType: LenderType;
  regulatorRef: string;
}

/** Only the fields that changed. An emptied regulator reference is sent as null, which clears it. */
export function lenderProfileChanges(
  lender: Pick<Lender, 'name' | 'lenderType' | 'regulatorRef'>,
  form: LenderProfileForm,
): UpdateLenderInput {
  const name = form.name.trim();
  const regulatorRef = form.regulatorRef.trim() || null;
  return {
    ...(name !== lender.name ? { name } : {}),
    ...(form.lenderType !== lender.lenderType ? { lenderType: form.lenderType } : {}),
    ...(regulatorRef !== (lender.regulatorRef || null) ? { regulatorRef } : {}),
  };
}

/** Mount it per lender (key or conditional render): the form starts from the lender it is given. */
export function LenderEditDialog({
  lender,
  onClose,
  onSaved,
}: {
  lender: Lender;
  onClose: () => void;
  onSaved: (updated: Lender) => void;
}) {
  const [form, setForm] = useState<LenderProfileForm>({
    name: lender.name,
    lenderType: lender.lenderType,
    regulatorRef: lender.regulatorRef ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes = lenderProfileChanges(lender, form);
  const unchanged = Object.keys(changes).length === 0;
  const refTooShort = form.regulatorRef.trim().length === 1;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unchanged || refTooShort || !form.name.trim()) return;
    try {
      setSaving(true);
      setError(null);
      onSaved(await updateLender(lender.id, lender.version, changes));
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => !saving && onClose()}
      maxWidth="sm"
      fullWidth
      data-testid="lenders.edit-dialog"
    >
      <form onSubmit={save}>
        <DialogTitle>Edit Banking Partner</DialogTitle>
        <DialogContent>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              required
              fullWidth
              label="Banking Partner Legal Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              inputProps={{ maxLength: 120, 'data-testid': 'lenders.edit.name' }}
            />
            <TextField
              select
              fullWidth
              label="Banking Partner Type"
              value={form.lenderType}
              onChange={(e) => setForm({ ...form, lenderType: e.target.value as LenderType })}
              inputProps={{ 'data-testid': 'lenders.edit.type' }}
            >
              <MenuItem value="BANK">Commercial Bank</MenuItem>
              <MenuItem value="NBFC">NBFC</MenuItem>
              <MenuItem value="HFC">Housing Finance Company (HFC)</MenuItem>
            </TextField>
            <TextField
              fullWidth
              label="RBI / Regulator Reference"
              placeholder="e.g. RBI/NBFC/ND-SI/0452"
              value={form.regulatorRef}
              onChange={(e) => setForm({ ...form, regulatorRef: e.target.value })}
              error={refTooShort}
              helperText={refTooShort ? 'Enter at least 2 characters, or leave it empty.' : undefined}
              inputProps={{ maxLength: 40, 'data-testid': 'lenders.edit.regulator' }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving} data-testid="lenders.edit.cancel">
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || unchanged || refTooShort || !form.name.trim()}
            data-testid="lenders.edit.save"
          >
            {saving ? <CircularProgress size={24} /> : 'Save Changes'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
