// Telecaller actions on a lead (owner: Bhushan; task P3-01). The call outcome dialog (API-LEAD-015) opens from "Log outcome" in the Call
// dialog (the lead page has no separate "Log call" button since 2026-12-15, at the project owner's request): outcome, note,
// reason (Not interested picks it from the tenant's list, P4-01; Wrong number and Other take short text), and for a callback the date
// and time in India time, which becomes a reminder task. "Hand over to RM" (API-LEAD-016) gives
// the lead to a relationship manager of its branch with one follow-up task due tomorrow; its Idempotency-Key is fixed per lead version,
// so a double click creates one task.
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { freeTextNoS3, istLocalToIso } from '@dsa/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { newIdempotencyKey, plainErrorMessage } from '../../api/client';
import {
  ApiError,
  handoverLead,
  logCallOutcome,
  revealLeadPhone,
  type CallOutcomeResponse,
  type HandoverResponse,
} from './api';
import { pickableReasons } from './enquiry';
import type { LeadResource } from './types';
import { useReasonMasters } from './useReasonMasters';

export const CALL_OUTCOMES: { value: string; label: string }[] = [
  { value: 'INTERESTED', label: 'Interested' },
  { value: 'CALLBACK_REQUESTED', label: 'Call back later' },
  { value: 'CONNECTED', label: 'Connected, undecided' },
  { value: 'NOT_INTERESTED', label: 'Not interested' },
  { value: 'NO_ANSWER', label: 'No answer' },
  { value: 'BUSY', label: 'Busy' },
  { value: 'SWITCHED_OFF', label: 'Switched off' },
  { value: 'WRONG_NUMBER', label: 'Wrong number' },
  { value: 'OTHER', label: 'Other' },
];
/** Outcomes that take a short typed reason. Not interested takes a reason from the list instead (P4-01). */
const NEEDS_REASON = ['WRONG_NUMBER', 'OTHER'];
const OPEN_STATES = ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'];

/** Today in India (YYYY-MM-DD), the earliest callback date the dialog offers. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * The callback the dialog proposes, in India time: the first whole hour at least 30 minutes from now, kept within calling hours
 * (10:00 to 19:00). Before 10:00 it is 10:00 the same day; after 19:00 it is 10:00 the next day.
 */
export function defaultCallback(now = new Date()): { date: string; time: string } {
  const local = new Date(now.getTime() + 330 * 60_000 + 30 * 60_000);
  let hour = local.getUTCHours() + (local.getUTCMinutes() > 0 || local.getUTCSeconds() > 0 ? 1 : 0);
  let day = local;
  if (hour < 10) hour = 10;
  if (hour > 19) {
    hour = 10;
    day = new Date(local.getTime() + 86_400_000);
  }
  return { date: day.toISOString().slice(0, 10), time: `${String(hour).padStart(2, '0')}:00` };
}

/** True when an India date and time is not after `now` (the API refuses it). */
export function callbackInPast(date: string, time: string, now = new Date()): boolean {
  return !!date && !!time && Date.parse(istLocalToIso(date, time)) <= now.getTime();
}

const ID_NUMBER_TEXT =
  'Remove the PAN, Aadhaar, account number or date of birth: they must not be stored in call notes.';

// A conflict or a step that no longer applies is put in plain words (re-test 2026-12-02, LEAD-11: this dialog showed
// 'Resource has been modified (ETag mismatch).').
const errorText = (err: unknown) =>
  err instanceof ApiError
    ? plainErrorMessage(err.code, err.message)
    : err instanceof Error
      ? err.message
      : 'Something went wrong. Try again.';

export function CallOutcomeDialog({
  lead,
  etag,
  open,
  onClose,
  onLogged,
}: {
  lead: LeadResource;
  etag: string;
  open: boolean;
  onClose: () => void;
  onLogged: (result: CallOutcomeResponse) => void;
}) {
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [reasonId, setReasonId] = useState('');
  const reasons = useReasonMasters();
  const notInterestedReasons = pickableReasons(reasons.data ?? [], ['NOT_INTERESTED']);
  const qc = useQueryClient();
  const [date, setDate] = useState(() => defaultCallback().date);
  const [time, setTime] = useState(() => defaultCallback().time);
  // Each opening proposes a fresh callback time, so a dialog left mounted never offers one that has passed.
  useEffect(() => {
    if (!open) return;
    const next = defaultCallback();
    setDate(next.date);
    setTime(next.time);
  }, [open]);
  // One key per opening of the dialog: a double click on Save replays instead of logging twice.
  const key = useMemo(() => newIdempotencyKey(), [open, etag]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    // The dialog shows its own error and the page its own confirmation, so no app-wide toast as well.
    meta: { silent: true },
    mutationFn: () =>
      logCallOutcome(
        lead.id,
        {
          outcomeCode: outcome,
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(NEEDS_REASON.includes(outcome) && reason.trim() ? { reason: reason.trim() } : {}),
          ...(outcome === 'NOT_INTERESTED' && reasonId ? { reasonId } : {}),
          ...(outcome === 'CALLBACK_REQUESTED' ? { callbackAt: istLocalToIso(date, time) } : {}),
        },
        etag,
        key,
      ),
    onSuccess: (result) => {
      setOutcome('');
      setNote('');
      setReason('');
      setReasonId('');
      void qc.invalidateQueries({ queryKey: ['lead-enquiry-history', lead.id] });
      onLogged(result);
    },
  });

  const callbackMissing = outcome === 'CALLBACK_REQUESTED' && (!date || !time);
  const reasonMissing = outcome === 'NOT_INTERESTED' && !reasonId;
  const callbackPast = outcome === 'CALLBACK_REQUESTED' && callbackInPast(date, time);
  // The same check the API runs (freeTextNoS3, the one definition in @dsa/contracts), shown while typing.
  const noteHasId = !!note.trim() && freeTextNoS3(note);
  const reasonHasId = NEEDS_REASON.includes(outcome) && !!reason.trim() && freeTextNoS3(reason);
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" data-testid="leads.call-outcome-dialog">
      <DialogTitle>Log call with {lead.fullName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} mt={1}>
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
          <TextField
            select
            label="Outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
            inputProps={{ 'data-testid': 'leads.call-outcome.outcome' }}
            required
          >
            {CALL_OUTCOMES.map((o) => (
              <MenuItem key={o.value} value={o.value}>
                {o.label}
              </MenuItem>
            ))}
          </TextField>
          {outcome === 'CALLBACK_REQUESTED' && (
            <Stack direction="row" spacing={2}>
              <TextField
                type="date"
                label="Callback date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                InputLabelProps={{ shrink: true }}
                inputProps={{ min: istToday(), 'data-testid': 'leads.call-outcome.callback-date' }}
                fullWidth
              />
              <TextField
                type="time"
                label="Time (India)"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                error={callbackPast}
                helperText={callbackPast ? 'That time has already passed' : undefined}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'data-testid': 'leads.call-outcome.callback-time' }}
                fullWidth
              />
            </Stack>
          )}
          {outcome === 'NOT_INTERESTED' && (
            <TextField
              select
              required
              label="Why not interested?"
              value={reasonId}
              onChange={(e) => setReasonId(e.target.value)}
              helperText={
                reasons.isError
                  ? 'The reason list could not be loaded.'
                  : !notInterestedReasons.length && !reasons.isLoading
                    ? 'No active reasons. An administrator can add them under Configuration > Reason lists.'
                    : undefined
              }
              inputProps={{ 'data-testid': 'leads.call-outcome.reason-id' }}
            >
              {notInterestedReasons.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.label}
                </MenuItem>
              ))}
            </TextField>
          )}
          {NEEDS_REASON.includes(outcome) && (
            <TextField
              label="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              error={reasonHasId}
              helperText={reasonHasId ? ID_NUMBER_TEXT : undefined}
              inputProps={{ maxLength: 200, 'data-testid': 'leads.call-outcome.reason' }}
            />
          )}
          <TextField
            label="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            multiline
            minRows={2}
            error={noteHasId}
            helperText={noteHasId ? ID_NUMBER_TEXT : 'Never type PAN, Aadhaar or account numbers here.'}
            inputProps={{ maxLength: 1000, 'data-testid': 'leads.call-outcome.note' }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={
            !outcome ||
            callbackMissing ||
            callbackPast ||
            reasonMissing ||
            noteHasId ||
            reasonHasId ||
            save.isPending
          }
          onClick={() => save.mutate()}
          data-testid="leads.call-outcome.save"
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** +919876530104 -> "+91 98765 30104"; other numbers are shown as stored. */
export function formatIndianMobile(e164: string): string {
  const m = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return m ? `+91 ${m[1]} ${m[2]}` : e164;
}

/**
 * There is no integrated dialler: "Call" shows the full number (audited) so the telecaller can dial it on their own phone, then
 * "Log outcome" opens the call outcome dialog. The number lives only in this dialog's state while it is open; it is never cached
 * or written to the page. Used for a lead's number (API-LEAD-017) and a calling-list entry's (API-CALL-007).
 */
export function RevealNumberDialog({
  id,
  name,
  open,
  reveal: revealNumber,
  hint,
  onClose,
  onLogOutcome,
}: {
  /** Of the lead or entry: opening another one asks for its number again. */
  id: string;
  name: string;
  open: boolean;
  reveal: () => Promise<{ mobile: string; telUri: string }>;
  hint: string;
  onClose: () => void;
  /** Leaves out the Log outcome button, for a place that shows the number but is not where the call is logged. */
  onLogOutcome?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const reveal = useMutation({ mutationFn: revealNumber, meta: { silent: true } });
  const { mutate, reset } = reveal;
  useEffect(() => {
    if (open) {
      setCopied(false);
      mutate();
    } else {
      reset(); // forget the number as soon as the dialog closes
    }
  }, [open, id, mutate, reset]);

  const phone = reveal.data;
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs" data-testid="leads.call-dialog">
      <DialogTitle>Call {name}</DialogTitle>
      <DialogContent>
        {reveal.isPending && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={28} />
          </Box>
        )}
        {reveal.isError && <Alert severity="error">{errorText(reveal.error)}</Alert>}
        {phone && (
          <Stack spacing={2} alignItems="center" sx={{ py: 1 }}>
            <Typography
              variant="h5"
              component="p"
              fontWeight={600}
              sx={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '0.02em' }}
              data-testid="leads.call-dialog.number"
            >
              {formatIndianMobile(phone.mobile)}
            </Typography>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="center">
              <Button variant="contained" href={phone.telUri} data-testid="leads.call-dialog.dial">
                Call on phone
              </Button>
              <Button
                variant="outlined"
                onClick={() => {
                  void navigator.clipboard?.writeText(phone.mobile).then(() => setCopied(true));
                }}
                data-testid="leads.call-dialog.copy"
              >
                {copied ? 'Copied' : 'Copy number'}
              </Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" textAlign="center">
              {hint}
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        {onLogOutcome && (
          <Button
            variant="contained"
            disabled={!phone}
            onClick={onLogOutcome}
            data-testid="leads.call-dialog.log-outcome"
          >
            Log outcome
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function CallLeadDialog({
  lead,
  open,
  onClose,
  onLogOutcome,
}: {
  lead: LeadResource;
  open: boolean;
  onClose: () => void;
  onLogOutcome?: () => void;
}) {
  return (
    <RevealNumberDialog
      id={lead.id}
      name={lead.fullName}
      open={open}
      reveal={() => revealLeadPhone(lead.id)}
      hint={
        onLogOutcome
          ? 'Dial from your phone. When the call ends, log the outcome so the lead moves on.'
          : 'Dial from your phone. Log the outcome with the Call button at the top of the page.'
      }
      onClose={onClose}
      onLogOutcome={onLogOutcome}
    />
  );
}

/** "Call" (which leads on to the outcome dialog) and "Hand over to RM" for an open lead. The caller wraps it in its lead.update check. */
export function TelecallerActions({
  lead,
  etag,
  onLogged,
  onHandedOver,
  onError,
  canHandOver = true,
  canLogCall = true,
  showCall = true,
}: {
  lead: LeadResource;
  etag: string;
  onLogged: (result: CallOutcomeResponse) => void;
  onHandedOver: (result: HandoverResponse) => void;
  onError: (message: string) => void;
  /** False when the lead is already with a relationship manager (TC-LEAD-WF2-010). */
  canHandOver?: boolean;
  /** False until the lead has an owner: a call cannot be logged on an unassigned lead (TC-LEAD-WF2-020). */
  canLogCall?: boolean;
  /** False for a lead that already said yes: the page offers Convert to Loan Application instead of Call. */
  showCall?: boolean;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  // TC-LEAD-WF2-015: handing over moves the lead out of the telecaller's view, so it is confirmed first.
  const [confirmHandover, setConfirmHandover] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  // Fixed per lead version: pressing Handover twice replays the first press (one task).
  const handoverKey = useMemo(() => newIdempotencyKey(), [lead.id, etag]); // eslint-disable-line react-hooks/exhaustive-deps
  const handover = useMutation({
    meta: { silent: true },
    mutationFn: () => handoverLead(lead.id, {}, etag, handoverKey),
    onSuccess: onHandedOver,
    onError: (err) => onError(errorText(err)),
  });
  if (!OPEN_STATES.includes(lead.state)) return null;
  return (
    <>
      {showCall && (
        <Button
          variant="contained"
          disabled={!canLogCall}
          onClick={() => setCallOpen(true)}
          data-testid="leads.action.call"
        >
          Call
        </Button>
      )}
      {showCall && !canLogCall && (
        <Typography variant="caption" color="text.secondary" data-testid="leads.call-needs-owner">
          Assign the lead before calling.
        </Typography>
      )}
      {canHandOver && (
        <Button
          variant="outlined"
          color="success"
          disabled={handover.isPending}
          onClick={() => setConfirmHandover(true)}
          data-testid="leads.action.handover"
        >
          Hand over to RM
        </Button>
      )}
      <Dialog open={confirmHandover} onClose={() => setConfirmHandover(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Hand over to the relationship manager?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            The lead moves to the next relationship manager of the branch, in turn, and leaves your list. You
            can no longer call or update it after this.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmHandover(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="success"
            disabled={handover.isPending}
            onClick={() => {
              setConfirmHandover(false);
              handover.mutate();
            }}
            data-testid="leads.handover.confirm"
          >
            Hand over
          </Button>
        </DialogActions>
      </Dialog>
      <CallLeadDialog
        lead={lead}
        open={callOpen}
        onClose={() => setCallOpen(false)}
        onLogOutcome={() => {
          setCallOpen(false);
          setDialogOpen(true);
        }}
      />
      <CallOutcomeDialog
        lead={lead}
        etag={etag}
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onLogged={(result) => {
          setDialogOpen(false);
          onLogged(result);
        }}
      />
    </>
  );
}
