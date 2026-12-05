// /leads/duplicates (owner: Dev 5; DSA Notion MODULE 7, SUB-LEAD.04: CMP-LEAD.04.2 duplicate review UI, API-LEAD-008 and 009).
// The pairs the duplicate check flagged at capture. A reviewer with lead.merge compares the two leads and either merges them (the
// survivor stays, the other becomes MERGED) or dismisses the pair. Both need a reason, which goes to the lead history and audit.
// P4-03 (Bhushan): every pair shows why it was flagged (mobile, e-mail, name + birth year + pincode, PAN), and a Customers view lists
// the customer pairs a shared PAN flagged. A customer pair is confirmed (the same person: both kept and linked) or dismissed, never
// merged.
import {
  Alert,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { DEDUPE_MATCH_REASON_LABELS, type DuplicateReviewSubject } from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { useList } from '../admin/api';
import { ErrorAlert, LoadMore, Loading, PageHeader, formatDate } from '../admin/components';
import { DataTable } from '../../ui';
import { fetchLeadById, resolveDuplicateReview, type DuplicateReview } from './api';
import { sentenceCase } from './lead-labels';
import { RecordLink } from '../../ui/RecordLink';
import { displayMobile } from '../../shell/display';
import { getCustomer } from '../customers/api';

type Status = DuplicateReview['status'];

/** Lead states a merge can move to MERGED (T-LEAD-08); the API refuses any other with "A <STATE> lead cannot be merged away." */
const MERGEABLE_STATES = ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'];

/**
 * Which lead of a pair may be kept: keeping one merges the other away, so it is allowed only when the other lead is still open.
 * Undefined states (not loaded yet) allow nothing.
 */
export function mergeOptions(
  left: { id: string; state?: string },
  right: { id: string; state?: string },
): { keepable: string[]; blocked: Record<string, string> } {
  const blocked: Record<string, string> = {};
  const keepable: string[] = [];
  for (const [keep, other] of [
    [left, right],
    [right, left],
  ] as const) {
    if (other.state && MERGEABLE_STATES.includes(other.state)) keepable.push(keep.id);
    else if (other.state)
      blocked[keep.id] =
        `The other lead is ${sentenceCase(other.state).toLowerCase()} and cannot be merged away.`;
  }
  return { keepable, blocked };
}

function LeadCell({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['lead', id], queryFn: () => fetchLeadById(id), staleTime: 60_000 });
  const lead = q.data?.lead;
  return (
    <Stack spacing={0.25}>
      <RecordLink to={`/leads/${id}`}>{lead?.fullName ?? 'Lead'}</RecordLink>
      {lead && (
        <Typography variant="caption" color="text.secondary">
          {displayMobile(lead.mobileMasked)} · {sentenceCase(lead.state)} · {formatDate(lead.createdAt)}
        </Typography>
      )}
      {q.isError && (
        <Typography variant="caption" color="text.secondary">
          Not visible to you
        </Typography>
      )}
    </Stack>
  );
}

function CustomerCell({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['customer', id], queryFn: () => getCustomer(id), staleTime: 60_000 });
  const customer = q.data?.customer;
  return (
    <Stack spacing={0.25}>
      <RecordLink to={`/customers/${id}`}>{customer?.fullName ?? 'Customer'}</RecordLink>
      {customer && (
        <Typography variant="caption" color="text.secondary">
          {sentenceCase(customer.status)} · since {formatDate(customer.createdAt)}
        </Typography>
      )}
      {q.isError && (
        <Typography variant="caption" color="text.secondary">
          Not visible to you
        </Typography>
      )}
    </Stack>
  );
}

const PartyCell = ({ subject, id }: { subject: DuplicateReviewSubject; id: string }) =>
  subject === 'CUSTOMER' ? <CustomerCell id={id} /> : <LeadCell id={id} />;

/** Why the pair was flagged, one chip per reason. */
export function MatchReasons({ reasons }: { reasons: DuplicateReview['matchReasons'] }) {
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap data-testid="duplicates.reasons">
      {(reasons?.length ? reasons : ['MOBILE' as const]).map((r) => (
        <Chip key={r} size="small" variant="outlined" label={DEDUPE_MATCH_REASON_LABELS[r]} />
      ))}
    </Stack>
  );
}

const STATUS_TABS: Record<DuplicateReviewSubject, { value: Status; label: string }[]> = {
  LEAD: [
    { value: 'OPEN', label: 'Open' },
    { value: 'MERGED', label: 'Merged' },
    { value: 'DISMISSED', label: 'Dismissed' },
  ],
  CUSTOMER: [
    { value: 'OPEN', label: 'Open' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'DISMISSED', label: 'Dismissed' },
  ],
};

export function DuplicateReviewsPage() {
  const [subject, setSubject] = useState<DuplicateReviewSubject>('LEAD');
  const [status, setStatus] = useState<Status>('OPEN');
  const [resolving, setResolving] = useState<DuplicateReview | null>(null);
  const list = useList<DuplicateReview>('/v1/duplicate-reviews', { status, subject });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  const noun = subject === 'CUSTOMER' ? 'customer' : 'lead';

  return (
    <>
      <PageHeader
        title="Duplicate reviews"
        subtitle="Pairs the duplicate check flagged, with why. Merge a lead pair to keep one lead; confirm a customer pair when it is the same person (both are kept, never merged); dismiss a pair when they are different people."
      />
      <Tabs
        value={subject}
        onChange={(_e, v: DuplicateReviewSubject) => {
          setSubject(v);
          setStatus('OPEN');
        }}
        sx={{ mb: 1 }}
      >
        <Tab value="LEAD" label="Leads" data-testid="duplicates.subject.lead" />
        <Tab value="CUSTOMER" label="Customers" data-testid="duplicates.subject.customer" />
      </Tabs>
      <Tabs value={status} onChange={(_e, v: Status) => setStatus(v)} sx={{ mb: 2 }}>
        {STATUS_TABS[subject].map((t) => (
          <Tab
            key={t.value}
            value={t.value}
            label={t.label}
            data-testid={`duplicates.tab.${t.value.toLowerCase()}`}
          />
        ))}
      </Tabs>
      <ErrorAlert error={list.error} />
      {list.isLoading ? (
        <Loading />
      ) : rows.length === 0 && !list.error ? (
        <Card sx={{ p: 3 }} data-testid="duplicates.empty">
          <Typography color="text.secondary">
            {status === 'OPEN' ? `No duplicate ${noun} pairs are waiting for review.` : 'Nothing here yet.'}
          </Typography>
        </Card>
      ) : (
        <DataTable<DuplicateReview>
          dataTestId="duplicates.table"
          data={rows}
          keyExtractor={(r) => r.id}
          columns={[
            {
              id: 'classification',
              header: 'Classification',
              render: (r) => (
                <Chip
                  size="small"
                  color={r.classification === 'EXACT' ? 'error' : 'warning'}
                  label={r.classification.toLowerCase().replace(/_/g, ' ')}
                />
              ),
            },
            { id: 'reasons', header: 'Matched on', render: (r) => <MatchReasons reasons={r.matchReasons} /> },
            {
              id: 'existing',
              header: subject === 'CUSTOMER' ? 'Customer' : 'Existing lead',
              render: (r) => <PartyCell subject={subject} id={r.leftId} />,
            },
            {
              id: 'new',
              header: subject === 'CUSTOMER' ? 'Other customer' : 'New lead',
              render: (r) => <PartyCell subject={subject} id={r.rightId} />,
            },
            { id: 'flagged', header: 'Flagged', render: (r) => formatDate(r.createdAt) },
            {
              id: 'action',
              header: status === 'OPEN' ? 'Action' : 'Outcome',
              align: 'right',
              render: (r) =>
                r.status === 'OPEN' ? (
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => setResolving(r)}
                    data-testid="duplicates.resolve"
                  >
                    Resolve
                  </Button>
                ) : (
                  <Typography variant="body2">
                    {sentenceCase(r.status)}
                    {r.resolvedAt ? ` · ${new Date(r.resolvedAt).toLocaleDateString()}` : ''}
                  </Typography>
                ),
            },
          ]}
        />
      )}
      <LoadMore
        hasNext={!!list.hasNextPage}
        loading={list.isFetchingNextPage}
        onClick={() => list.fetchNextPage()}
      />
      {resolving &&
        (resolving.subjectType === 'CUSTOMER' ? (
          <ResolveCustomerDialog review={resolving} onClose={() => setResolving(null)} />
        ) : (
          <ResolveDialog review={resolving} onClose={() => setResolving(null)} />
        ))}
    </>
  );
}

function ResolveDialog({ review, onClose }: { review: DuplicateReview; onClose: () => void }) {
  const qc = useQueryClient();
  const leftQ = useQuery({
    queryKey: ['lead', review.leftId],
    queryFn: () => fetchLeadById(review.leftId),
    staleTime: 60_000,
  });
  const rightQ = useQuery({
    queryKey: ['lead', review.rightId],
    queryFn: () => fetchLeadById(review.rightId),
    staleTime: 60_000,
  });
  const leftLead = leftQ.data?.lead;
  const rightLead = rightQ.data?.lead;
  const loaded = !!leftLead && !!rightLead;
  const { keepable, blocked } = mergeOptions(
    { id: review.leftId, state: leftLead?.state },
    { id: review.rightId, state: rightLead?.state },
  );
  const cannotMerge = loaded && keepable.length === 0;
  const [chosenAction, setAction] = useState<'MERGE' | 'DISMISS'>('MERGE');
  const action = cannotMerge ? 'DISMISS' : chosenAction;
  const [chosenSurvivor, setSurvivorId] = useState<string | null>(null);
  // The lead to keep: the user's pick while it is allowed, else the first allowed one (the earlier lead when both are).
  const survivorId =
    chosenSurvivor && keepable.includes(chosenSurvivor) ? chosenSurvivor : (keepable[0] ?? review.leftId);
  const [reason, setReason] = useState('');
  const key = useRef(newIdempotencyKey());
  const resolve = useMutation({
    meta: { successMessage: action === 'MERGE' ? 'Leads merged.' : 'Pair dismissed.' },
    mutationFn: () =>
      resolveDuplicateReview(
        review.id,
        { action, reason: reason.trim(), ...(action === 'MERGE' ? { survivorId } : {}) },
        key.current,
      ),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['/v1/duplicate-reviews'] }),
        qc.invalidateQueries({ queryKey: ['lead', review.leftId] }),
        qc.invalidateQueries({ queryKey: ['lead', review.rightId] }),
      ]);
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Resolve duplicate pair</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <MatchReasons reasons={review.matchReasons} />
          <RadioGroup row value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
            <FormControlLabel value="MERGE" control={<Radio />} label="Merge" disabled={cannotMerge} />
            <FormControlLabel value="DISMISS" control={<Radio />} label="Not a duplicate" />
          </RadioGroup>
          {cannotMerge && (
            <Alert severity="info" data-testid="duplicates.cannot-merge">
              These leads cannot be merged: {leftLead!.fullName} is{' '}
              {sentenceCase(leftLead!.state).toLowerCase()} and {rightLead!.fullName} is{' '}
              {sentenceCase(rightLead!.state).toLowerCase()}. Only a new, contact attempted, in progress or
              qualified lead can be merged away. Close the pair as not a duplicate, with a reason, or leave it
              open.
            </Alert>
          )}
          {action === 'MERGE' && (
            <>
              <DialogContentText>
                Which lead stays? The other one becomes MERGED and points to it.
              </DialogContentText>
              <RadioGroup value={survivorId} onChange={(e) => setSurvivorId(e.target.value)}>
                {[review.leftId, review.rightId].map((id) => (
                  <FormControlLabel
                    key={id}
                    value={id}
                    control={<Radio />}
                    disabled={!!blocked[id]}
                    data-testid={`duplicates.keep.${id === review.leftId ? 'left' : 'right'}`}
                    label={
                      <Stack spacing={0.25}>
                        <LeadCell id={id} />
                        {blocked[id] && (
                          <Typography variant="caption" color="text.secondary">
                            {blocked[id]}
                          </Typography>
                        )}
                      </Stack>
                    }
                  />
                ))}
              </RadioGroup>
            </>
          )}
          <TextField
            label="Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            helperText="3 to 200 characters. No identity or account numbers."
            inputProps={{ maxLength: 200, 'data-testid': 'duplicates.reason' }}
          />
          {resolve.isError && <Alert severity="error">{errorText(resolve.error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={
            reason.trim().length < 3 ||
            resolve.isPending ||
            (action === 'MERGE' && !keepable.includes(survivorId))
          }
          onClick={() => resolve.mutate()}
          data-testid="duplicates.submit"
        >
          {action === 'MERGE' ? 'Merge leads' : 'Dismiss pair'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** A customer pair: the same person (confirm: both customers are kept and linked, nothing is merged) or not (dismiss). */
function ResolveCustomerDialog({ review, onClose }: { review: DuplicateReview; onClose: () => void }) {
  const qc = useQueryClient();
  const [action, setAction] = useState<'CONFIRM' | 'DISMISS'>('CONFIRM');
  const [reason, setReason] = useState('');
  const key = useRef(newIdempotencyKey());
  const resolve = useMutation({
    meta: { successMessage: action === 'CONFIRM' ? 'Marked as the same person.' : 'Pair dismissed.' },
    mutationFn: () => resolveDuplicateReview(review.id, { action, reason: reason.trim() }, key.current),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['/v1/duplicate-reviews'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Resolve duplicate customers</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <MatchReasons reasons={review.matchReasons} />
          <Stack direction="row" spacing={3}>
            <CustomerCell id={review.leftId} />
            <CustomerCell id={review.rightId} />
          </Stack>
          <RadioGroup row value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
            <FormControlLabel
              value="CONFIRM"
              control={<Radio inputProps={{ 'data-testid': 'duplicates.confirm' } as object} />}
              label="Same person"
            />
            <FormControlLabel value="DISMISS" control={<Radio />} label="Different people" />
          </RadioGroup>
          <DialogContentText>
            {action === 'CONFIRM'
              ? 'Both customers stay as they are and are recorded as the same person. Nothing is merged.'
              : 'The pair is closed and will not be flagged again.'}
          </DialogContentText>
          <TextField
            label="Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            helperText="3 to 200 characters. No identity or account numbers."
            inputProps={{ maxLength: 200, 'data-testid': 'duplicates.reason' }}
          />
          {resolve.isError && <Alert severity="error">{errorText(resolve.error)}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={reason.trim().length < 3 || resolve.isPending}
          onClick={() => resolve.mutate()}
          data-testid="duplicates.submit"
        >
          {action === 'CONFIRM' ? 'Confirm same person' : 'Dismiss pair'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
