// The customer's receipt of the lender's Key Facts Statement, on the sanction (migration 0174). The lender issues the KFS; the DSA
// records that the customer received it (day, how, the lender's KFS reference, where the proof is kept), which protects the DSA if the
// terms are disputed later. Shown as missing until recorded; it blocks nothing. Records are append-only.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  RecordKfsReceiptSchema,
  todayDateOnly,
  type KfsReceipt,
  type KfsReceiptChannel,
} from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiFetch, errorText, newIdempotencyKey } from '../../api/client';
import { UserName } from '../../shell/display';

export const KFS_CHANNEL_OPTIONS: readonly { value: KfsReceiptChannel; label: string }[] = [
  { value: 'IN_PERSON', label: 'Handed over in person' },
  { value: 'EMAIL', label: 'E-mail' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'SMS', label: 'SMS link' },
  { value: 'LENDER_PORTAL', label: "Banking partner's portal" },
  { value: 'COURIER', label: 'Courier' },
];

export interface KfsForm {
  receivedOn: string;
  channel: KfsReceiptChannel;
  kfsReference: string;
  evidenceRef: string;
}

export const emptyKfsForm = (today: string): KfsForm => ({
  receivedOn: today,
  channel: 'EMAIL',
  kfsReference: '',
  evidenceRef: '',
});

export function kfsBody(f: KfsForm): Record<string, string> {
  const body: Record<string, string> = {
    receivedOn: f.receivedOn,
    channel: f.channel,
    evidenceRef: f.evidenceRef.trim(),
  };
  if (f.kfsReference.trim()) body.kfsReference = f.kfsReference.trim();
  return body;
}

export function kfsFormErrors(f: KfsForm, today: string): Partial<Record<keyof KfsForm, string>> {
  const errors: Partial<Record<keyof KfsForm, string>> = {};
  const parsed = RecordKfsReceiptSchema.safeParse(kfsBody(f));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? '') as keyof KfsForm;
      if (field === 'receivedOn') errors.receivedOn = 'Choose the day the customer received it.';
      if (field === 'kfsReference') errors.kfsReference = '2-120 characters, no identity or account numbers.';
      if (field === 'evidenceRef')
        errors.evidenceRef = 'Say where the proof is kept (3-512 characters, no identity numbers).';
    }
  }
  if (!errors.receivedOn && f.receivedOn > today) errors.receivedOn = 'This day cannot be in the future.';
  return errors;
}

const dayText = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y!, m! - 1, day!).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
};

export function KfsReceiptCard({ sanctionId, canEdit }: { sanctionId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const base = `/v1/sanctions/${sanctionId}/kfs-receipts`;
  const today = todayDateOnly();
  const list = useQuery({ queryKey: [base], queryFn: () => apiFetch<{ data: KfsReceipt[] }>(base) });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<KfsForm>(() => emptyKfsForm(today));
  const [key, setKey] = useState('');
  const [touched, setTouched] = useState(false);
  const record = useMutation({
    meta: { successMessage: 'Key facts sheet recorded.' },
    mutationFn: () =>
      apiFetch<KfsReceipt>(base, { method: 'POST', idempotencyKey: key, body: kfsBody(form) }),
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: [base] });
    },
  });
  const errors = kfsFormErrors(form, today);
  const edit = (patch: Partial<KfsForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setKey(newIdempotencyKey());
  };
  const latest = list.data?.data[0] ?? null;

  return (
    <Card variant="outlined" sx={{ mb: 3 }} data-testid="sanction.kfs-card">
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Box>
            <Typography variant="h6" fontWeight="bold">
              Key Facts Statement
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Record that the customer received the banking partner's key facts sheet before signing.
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <Chip
              size="small"
              color={latest ? 'success' : 'warning'}
              label={latest ? 'Received' : 'Not recorded'}
              data-testid="sanction.kfs-status"
            />
            {canEdit && (
              <Button
                size="small"
                variant="contained"
                data-testid="sanction.kfs-add"
                onClick={() => {
                  setForm(emptyKfsForm(today));
                  setKey(newIdempotencyKey());
                  setTouched(false);
                  record.reset();
                  setOpen(true);
                }}
              >
                Record receipt
              </Button>
            )}
          </Stack>
        </Stack>
        {list.isError && <Alert severity="error">{errorText(list.error)}</Alert>}
        {(list.data?.data ?? []).map((r) => (
          <Typography key={r.id} variant="body2" sx={{ mt: 0.5 }}>
            Received {dayText(r.receivedOn)} by{' '}
            {KFS_CHANNEL_OPTIONS.find((o) => o.value === r.channel)?.label ?? r.channel}
            {r.kfsReference ? ` · key facts sheet ${r.kfsReference}` : ''} · proof: {r.evidenceRef} · recorded by{' '}
            <UserName id={r.recordedBy} fallback="Name not available" />
          </Typography>
        ))}
      </CardContent>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Record key facts sheet given</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              type="date"
              label="Received on"
              value={form.receivedOn}
              onChange={(e) => edit({ receivedOn: e.target.value })}
              error={touched && !!errors.receivedOn}
              helperText={touched && errors.receivedOn}
              InputLabelProps={{ shrink: true }}
              inputProps={{ 'data-testid': 'sanction.kfs-received-on', max: today }}
            />
            <TextField
              select
              label="How"
              value={form.channel}
              onChange={(e) => edit({ channel: e.target.value as KfsReceiptChannel })}
              inputProps={{ 'data-testid': 'sanction.kfs-channel' }}
            >
              {KFS_CHANNEL_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {o.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Key facts sheet number (optional)"
              value={form.kfsReference}
              onChange={(e) => edit({ kfsReference: e.target.value })}
              error={touched && !!errors.kfsReference}
              helperText={(touched && errors.kfsReference) || 'The number or version printed on the sheet.'}
              inputProps={{ 'data-testid': 'sanction.kfs-reference' }}
            />
            <TextField
              label="Proof"
              value={form.evidenceRef}
              onChange={(e) => edit({ evidenceRef: e.target.value })}
              error={touched && !!errors.evidenceRef}
              helperText={
                (touched && errors.evidenceRef) ||
                'Where the proof is kept: the signed copy, the e-mail. No identity numbers.'
              }
              inputProps={{ 'data-testid': 'sanction.kfs-evidence' }}
            />
            {record.isError && <Alert severity="error">{errorText(record.error)}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={record.isPending}
            data-testid="sanction.kfs-submit"
            onClick={() => {
              setTouched(true);
              if (Object.keys(errors).length === 0) record.mutate();
            }}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
