// P4-03 (Bhushan): the Dedupe tab of a lender case. Every match for the deal in one list (API-DDP-002): the lender's own dedupe answers
// on this case and the CRM's matches for the application's customer and its lead, with why they matched. A user with
// lender_case.update_status records the lender's answer (API-DDP-001): the outcome, and the lender's reference, which is masked before
// it is stored (only its last four characters are kept). The lender is always the case's own.
import {
  DEDUPE_MATCH_REASON_LABELS,
  LENDER_DEDUPE_OUTCOMES,
  LENDER_DEDUPE_OUTCOME_LABELS,
  maskLenderReference,
  type DedupeResult,
  type LenderDedupeOutcome,
} from '@dsa/contracts';
import { Alert, Button, Chip, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useRef, useState } from 'react';
import { apiRequest, errorText, newIdempotencyKey } from '../../api/client';
import { Can } from '../../shell/Can';
import { LenderName } from '../../shell/display';
import { AppCard, DataTable } from '../../ui';
import { NotSet } from '../../ui/NotSet';
import { RecordLink } from '../../ui/RecordLink';

const REFERENCE = /^[A-Za-z0-9/_.-]{3,64}$/;

export const dedupeQueryKey = (caseId: string) => ['lender-case-dedupe', caseId];

/** API-DDP-002 */
export async function fetchCaseDedupeResults(caseId: string): Promise<DedupeResult[]> {
  const res = await apiRequest<{ data: DedupeResult[] }>(
    `/v1/lender-cases/${encodeURIComponent(caseId)}/dedupe-results`,
  );
  return res.data.data;
}

/** API-DDP-001 */
export async function recordLenderDedupe(
  caseId: string,
  body: { outcome: LenderDedupeOutcome; lenderReference?: string; note?: string },
  idempotencyKey: string,
): Promise<DedupeResult> {
  const res = await apiRequest<DedupeResult>(
    `/v1/lender-cases/${encodeURIComponent(caseId)}/dedupe-results`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      idempotencyKey,
    },
  );
  return res.data;
}

const OUTCOME_COLOR: Record<LenderDedupeOutcome, 'success' | 'warning' | 'error'> = {
  CLEAR: 'success',
  MATCH: 'warning',
  NEGATIVE: 'error',
};

const SUBJECT_LABEL: Record<DedupeResult['subjectType'], string> = {
  LENDER_CASE: 'This case',
  CUSTOMER: 'Customer',
  LEAD: 'Lead',
};

function MatchedRecord({ id }: { id: string }) {
  if (id.startsWith('lead_')) return <RecordLink to={`/leads/${id}`}>Lead</RecordLink>;
  if (id.startsWith('cust_')) return <RecordLink to={`/customers/${id}`}>Customer</RecordLink>;
  return <Typography variant="body2">{id}</Typography>;
}

const columns = [
  {
    id: 'source',
    header: 'Checked by',
    render: (r: DedupeResult) =>
      r.source === 'LENDER' && r.lenderId ? (
        <LenderName id={r.lenderId} />
      ) : (
        <Typography variant="body2">CRM</Typography>
      ),
  },
  { id: 'subject', header: 'About', render: (r: DedupeResult) => SUBJECT_LABEL[r.subjectType] },
  {
    id: 'outcome',
    header: 'Outcome',
    render: (r: DedupeResult) => (
      <Chip size="small" color={OUTCOME_COLOR[r.outcome]} label={LENDER_DEDUPE_OUTCOME_LABELS[r.outcome]} />
    ),
  },
  {
    id: 'reasons',
    header: 'Matched on',
    render: (r: DedupeResult) =>
      r.matchReasons.length ? (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
          {r.matchReasons.map((m) => (
            <Chip key={m} size="small" variant="outlined" label={DEDUPE_MATCH_REASON_LABELS[m]} />
          ))}
        </Stack>
      ) : (
        <NotSet />
      ),
  },
  {
    id: 'matched',
    header: 'Matched records',
    render: (r: DedupeResult) =>
      r.matchedIds.length ? (
        <Stack spacing={0.25}>
          {r.matchedIds.map((m) => (
            <MatchedRecord key={m} id={m} />
          ))}
        </Stack>
      ) : (
        <NotSet />
      ),
  },
  {
    id: 'reference',
    header: 'Banking partner reference',
    render: (r: DedupeResult) => r.referenceMasked ?? <NotSet />,
  },
  { id: 'note', header: 'Note', render: (r: DedupeResult) => r.note ?? <NotSet /> },
  { id: 'checked', header: 'Checked', render: (r: DedupeResult) => new Date(r.checkedAt).toLocaleString() },
];

function RecordLenderDedupeForm({ caseId, lenderId }: { caseId: string; lenderId: string }) {
  const qc = useQueryClient();
  const [outcome, setOutcome] = useState<LenderDedupeOutcome>('CLEAR');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const key = useRef(newIdempotencyKey());
  const ref = reference.trim();
  const text = note.trim();
  const referenceError = ref && !REFERENCE.test(ref) ? '3 to 64 letters, digits, / _ . or -' : undefined;
  const noteError = text && (text.length < 3 || text.length > 300) ? '3 to 300 characters' : undefined;
  const record = useMutation({
    meta: { successMessage: 'Banking partner duplicate check answer recorded.' },
    mutationFn: () =>
      recordLenderDedupe(
        caseId,
        { outcome, ...(ref ? { lenderReference: ref } : {}), ...(text ? { note: text } : {}) },
        key.current,
      ),
    onSuccess: async () => {
      key.current = newIdempotencyKey();
      setReference('');
      setNote('');
      await qc.invalidateQueries({ queryKey: dedupeQueryKey(caseId) });
    },
  });
  return (
    <AppCard title="Record the banking partner's duplicate check answer" divider sx={{ mb: 3 }}>
      <Grid container spacing={2}>
        <Grid item xs={12}>
          <Typography variant="body2" color="text.secondary" component="div">
            Banking partner: <LenderName id={lenderId} /> (the banking partner of this case)
          </Typography>
        </Grid>
        <Grid item xs={12} md={4}>
          <TextField
            select
            fullWidth
            label="Outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as LenderDedupeOutcome)}
            inputProps={{ 'data-testid': 'lender-case.dedupe.outcome' }}
          >
            {LENDER_DEDUPE_OUTCOMES.map((o) => (
              <MenuItem key={o} value={o}>
                {LENDER_DEDUPE_OUTCOME_LABELS[o]}
              </MenuItem>
            ))}
          </TextField>
        </Grid>
        <Grid item xs={12} md={4}>
          <TextField
            fullWidth
            label="Banking partner reference"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            error={!!referenceError}
            helperText={
              referenceError ?? (ref ? `Stored as ${maskLenderReference(ref)}` : 'Optional. Stored masked.')
            }
            inputProps={{ maxLength: 64, autoComplete: 'off', 'data-testid': 'lender-case.dedupe.reference' }}
          />
        </Grid>
        <Grid item xs={12} md={4}>
          <TextField
            fullWidth
            label="Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            error={!!noteError}
            helperText={noteError ?? 'Optional. No identity or account numbers.'}
            inputProps={{ maxLength: 300, 'data-testid': 'lender-case.dedupe.note' }}
          />
        </Grid>
        {record.isError && (
          <Grid item xs={12}>
            <Alert severity="error">{errorText(record.error)}</Alert>
          </Grid>
        )}
        <Grid item xs={12}>
          <Button
            variant="contained"
            disabled={!!referenceError || !!noteError || record.isPending}
            onClick={() => record.mutate()}
            data-testid="lender-case.dedupe.submit"
          >
            Record answer
          </Button>
        </Grid>
      </Grid>
    </AppCard>
  );
}

export function DedupePanel({
  caseId,
  lenderId,
  status,
}: {
  caseId: string;
  lenderId: string;
  status: string;
}): React.ReactElement {
  const results = useQuery({
    queryKey: dedupeQueryKey(caseId),
    queryFn: () => fetchCaseDedupeResults(caseId),
  });
  return (
    <>
      <Can action="lender_case.update_status" when={status !== 'WITHDRAWN'}>
        <RecordLenderDedupeForm caseId={caseId} lenderId={lenderId} />
      </Can>
      <DataTable<DedupeResult>
        dataTestId="lender-case.dedupe.results"
        data={results.data ?? []}
        keyExtractor={(r) => r.id}
        isLoading={results.isLoading}
        isError={!!results.error}
        error={results.error}
        onRetry={() => results.refetch()}
        emptyTitle="No duplicates found"
        emptyDescription="The CRM's own matches for this customer and lead, and each banking partner's duplicate check answer on this case, appear here."
        columns={columns}
      />
    </>
  );
}
