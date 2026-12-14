// Enquiry outcome and follow-up thread on the lead page (owner: Bhushan; task P4-01). Shows the lead's current outcome (Interested,
// Not interested with its reason, Follow up with its time) and lets a lead.update holder record a new one (API-LEAD-004): Not
// interested needs a reason from the tenant's list, Follow up a date and time in India time. Below it, the follow-up thread
// (API-LEAD-018): every recorded outcome and disqualification, newest first, with the reason as it was picked (marked if retired since).
// Not shown on the lead page since 2026-12-14, at the project owner's request: outcomes are recorded with "Log call".
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import {
  ENQUIRY_OUTCOME_LABELS,
  ENQUIRY_OUTCOMES,
  freeTextNoS3,
  type EnquiryOutcome,
  type LeadEnquiryHistoryEntry,
} from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { hasPermission, useMe } from '../../api/useMe';
import { UserName } from '../../shell/display';
import { ApiError, fetchEnquiryHistory, updateLeadEnquiry } from './api';
import { followUpUtc, istDateTime, notInterestedReasonText, pickableReasons } from './enquiry';
import { callbackInPast, defaultCallback, istToday } from './TelecallerActions';
import type { LeadResource } from './types';
import { useReasonMasters } from './useReasonMasters';

const OPEN_STATES = ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'];
const THREAD_LABELS: Record<LeadEnquiryHistoryEntry['outcome'], string> = {
  ...ENQUIRY_OUTCOME_LABELS,
  DISQUALIFIED: 'Disqualified',
};
const SOURCE_LABELS: Record<LeadEnquiryHistoryEntry['source'], string> = {
  LEAD_UPDATE: 'Lead page',
  CALL_OUTCOME: 'Logged call',
  TRANSITION: 'Disqualify',
};
const ID_NUMBER_TEXT =
  'Remove the PAN, Aadhaar, account number or date of birth: they must not be stored here.';

export function EnquiryPanel({ lead, etag }: { lead: LeadResource; etag: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const canUpdate = hasPermission(me.data, 'lead.update') && OPEN_STATES.includes(lead.state);
  const reasons = useReasonMasters();
  const all = reasons.data ?? [];
  const thread = useQuery({
    queryKey: ['lead-enquiry-history', lead.id],
    queryFn: () => fetchEnquiryHistory(lead.id),
  });

  const [outcome, setOutcome] = useState<EnquiryOutcome | null>(null);
  const [reasonId, setReasonId] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(() => defaultCallback().date);
  const [time, setTime] = useState(() => defaultCallback().time);

  const save = useMutation({
    meta: { successMessage: 'Enquiry outcome saved.' },
    mutationFn: () =>
      updateLeadEnquiry(
        lead.id,
        {
          enquiryOutcome: outcome!,
          ...(outcome === 'NOT_INTERESTED' ? { reasonId } : {}),
          ...(outcome === 'FOLLOW_UP' ? { nextFollowUpAt: followUpUtc(date, time) } : {}),
          ...(note.trim() ? { enquiryNote: note.trim() } : {}),
        },
        etag,
      ),
    onSuccess: () => {
      setOutcome(null);
      setReasonId('');
      setNote('');
      void qc.invalidateQueries({ queryKey: ['lead', lead.id] });
      void qc.invalidateQueries({ queryKey: ['lead-enquiry-history', lead.id] });
      void qc.invalidateQueries({ queryKey: ['tasks', 'linked', 'LEAD', lead.id] });
    },
  });

  const choose = (next: EnquiryOutcome | null) => {
    setOutcome(next);
    setReasonId('');
    if (next === 'FOLLOW_UP') {
      const d = defaultCallback();
      setDate(d.date);
      setTime(d.time);
    }
  };

  const options = pickableReasons(all, ['NOT_INTERESTED']);
  const noteHasId = !!note.trim() && freeTextNoS3(note);
  const followUpPast = outcome === 'FOLLOW_UP' && callbackInPast(date, time);
  const missing =
    !outcome ||
    (outcome === 'NOT_INTERESTED' && !reasonId) ||
    (outcome === 'FOLLOW_UP' && (!date || !time || followUpPast));
  const current = lead.enquiryOutcome ?? null;
  const entries = thread.data ?? [];

  return (
    <Card data-testid="lead.enquiry">
      <CardContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} mb={1}>
          <Typography variant="h6" sx={{ flex: 1 }}>
            Enquiry
          </Typography>
          {current ? (
            <Stack direction="row" spacing={1} alignItems="center" data-testid="lead.enquiry.current">
              <Chip
                size="small"
                color={
                  current === 'INTERESTED' ? 'success' : current === 'NOT_INTERESTED' ? 'error' : 'warning'
                }
                label={ENQUIRY_OUTCOME_LABELS[current]}
              />
              {current === 'NOT_INTERESTED' && notInterestedReasonText(all, lead.reasonId) && (
                <Typography variant="body2">{notInterestedReasonText(all, lead.reasonId)}</Typography>
              )}
              {current === 'FOLLOW_UP' && lead.nextFollowUpAt && (
                <Typography variant="body2">{istDateTime(lead.nextFollowUpAt)}</Typography>
              )}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              No outcome recorded yet
            </Typography>
          )}
        </Stack>

        {canUpdate && (
          <Box mb={2}>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={outcome}
              onChange={(_, v: EnquiryOutcome | null) => choose(v)}
              aria-label="Enquiry outcome"
            >
              {ENQUIRY_OUTCOMES.map((o) => (
                <ToggleButton key={o} value={o} data-testid={`lead.enquiry.outcome.${o}`}>
                  {ENQUIRY_OUTCOME_LABELS[o]}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>

            {outcome && (
              <Stack spacing={2} mt={2}>
                {save.isError && (
                  <Alert severity="error">
                    {save.error instanceof ApiError && save.error.httpStatus === 409
                      ? 'Someone else changed this lead. Reload the page and try again.'
                      : (save.error as Error).message}
                  </Alert>
                )}
                {outcome === 'NOT_INTERESTED' && (
                  <TextField
                    select
                    required
                    label="Reason"
                    value={reasonId}
                    onChange={(e) => setReasonId(e.target.value)}
                    helperText={
                      reasons.isError
                        ? 'The reason list could not be loaded.'
                        : !options.length && !reasons.isLoading
                          ? 'No active reasons. An administrator can add them under Configuration > Reason lists.'
                          : undefined
                    }
                    inputProps={{ 'data-testid': 'lead.enquiry.reason' }}
                  >
                    {options.map((r) => (
                      <MenuItem key={r.id} value={r.id}>
                        {r.label}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                {outcome === 'FOLLOW_UP' && (
                  <Stack direction="row" spacing={2}>
                    <TextField
                      type="date"
                      label="Follow-up date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      InputLabelProps={{ shrink: true }}
                      inputProps={{ min: istToday(), 'data-testid': 'lead.enquiry.follow-up-date' }}
                      fullWidth
                    />
                    <TextField
                      type="time"
                      label="Time (India)"
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                      error={followUpPast}
                      helperText={followUpPast ? 'That time has already passed' : undefined}
                      InputLabelProps={{ shrink: true }}
                      inputProps={{ 'data-testid': 'lead.enquiry.follow-up-time' }}
                      fullWidth
                    />
                  </Stack>
                )}
                <TextField
                  label="Note (optional)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  error={noteHasId}
                  helperText={noteHasId ? ID_NUMBER_TEXT : undefined}
                  inputProps={{ maxLength: 500, 'data-testid': 'lead.enquiry.note' }}
                />
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                  <Button onClick={() => choose(null)}>Cancel</Button>
                  <Button
                    variant="contained"
                    disabled={missing || noteHasId || save.isPending}
                    onClick={() => save.mutate()}
                    data-testid="lead.enquiry.save"
                  >
                    Save outcome
                  </Button>
                </Stack>
              </Stack>
            )}
          </Box>
        )}

        <Divider sx={{ mb: 1 }} />
        <Typography variant="subtitle2" color="text.secondary">
          Follow-up thread
        </Typography>
        {thread.isError && <Alert severity="error">The follow-up thread could not be loaded.</Alert>}
        {!entries.length && !thread.isLoading && !thread.isError && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
            Nothing recorded yet.
          </Typography>
        )}
        <List dense data-testid="lead.enquiry.thread">
          {entries.map((e) => (
            <ListItem
              key={e.id}
              disableGutters
              alignItems="flex-start"
              data-testid={`lead.enquiry.entry.${e.id}`}
            >
              <ListItemText
                primary={
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                    <Typography variant="body2" fontWeight={600}>
                      {THREAD_LABELS[e.outcome]}
                    </Typography>
                    {e.reasonLabel && <Typography variant="body2">· {e.reasonLabel}</Typography>}
                    {e.reasonId && all.some((r) => r.id === e.reasonId && !r.active) && (
                      <Chip size="small" variant="outlined" label="retired" />
                    )}
                    {e.nextFollowUpAt && (
                      <Typography variant="body2">· follow up {istDateTime(e.nextFollowUpAt)}</Typography>
                    )}
                  </Stack>
                }
                secondary={
                  <>
                    {e.note && (
                      <Typography component="span" variant="body2" display="block" color="text.primary">
                        {e.note}
                      </Typography>
                    )}
                    <Typography component="span" variant="caption" color="text.secondary">
                      {istDateTime(e.occurredAt)} · {SOURCE_LABELS[e.source]} ·{' '}
                      <UserName id={e.actorId} fallback="System" />
                    </Typography>
                  </>
                }
              />
            </ListItem>
          ))}
        </List>
      </CardContent>
    </Card>
  );
}
