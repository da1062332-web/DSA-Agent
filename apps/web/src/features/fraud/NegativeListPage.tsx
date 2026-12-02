// The negative list (P4-16; API-FRD-005, 006 and 007): the mobile numbers, e-mail addresses, PANs and employers this organisation will not take on. Anyone
// with fraud.read sees the list; fraud.override adds and switches off. Only a masked form of a number, address or PAN is ever shown or kept (an employer is
// shown as typed), and what is typed in the form is sent once and cleared. A failed read is an error with a Retry button, never an empty table.
//   NegativeListView       what is drawn, from plain props (tested by rendering to a string)
//   EntryFormView          the form of the add dialog;  SwitchOffFormView  the form of the switch-off dialog
//   NegativeListPage       loads the list page by page, adds and switches off, and keeps the table in step
import type { NegativeListEntryResource, NegativeListKind } from '@dsa/contracts';
import {
  Alert,
  Box,
  Button,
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
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { PageHeader } from '../../ui';
import { addNegativeEntry, deactivateNegativeEntry, loadNegativeList } from './fraud-client';
import {
  KINDS,
  KIND_HINTS,
  KIND_LABELS,
  canManageNegativeList,
  canReadFraud,
  emptyDraft,
  entryLine,
  entryProblems,
  reasonProblem,
  type EntryDraft,
} from './fraud-view';

export type StatusFilter = 'ACTIVE' | 'OFF' | 'ALL';
export interface ListFilter {
  status: StatusFilter;
  kind: NegativeListKind | '';
}

export interface NegativeListViewProps {
  state: 'LOADING' | 'ERROR' | 'EMPTY' | 'LOADED';
  entries: NegativeListEntryResource[];
  error: string | null;
  mayManage: boolean;
  filter: ListFilter;
  hasMore: boolean;
  loadingMore: boolean;
  onFilter: (next: ListFilter) => void;
  onAdd: () => void;
  onSwitchOff: (entry: NegativeListEntryResource) => void;
  onMore: () => void;
  onRetry: () => void;
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });

export function NegativeListView(props: NegativeListViewProps) {
  const {
    state,
    entries,
    error,
    mayManage,
    filter,
    hasMore,
    loadingMore,
    onFilter,
    onAdd,
    onSwitchOff,
    onMore,
    onRetry,
  } = props;
  return (
    <Box data-testid="fraud.list-page">
      <PageHeader
        title="Negative list"
        subtitle="Applicants and employers this organisation will not take on. An application that matches one is held for review."
        actions={
          mayManage ? (
            <Button variant="contained" onClick={onAdd} data-testid="fraud.add">
              Add to the list
            </Button>
          ) : null
        }
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
        <TextField
          select
          size="small"
          label="Show"
          value={filter.status}
          onChange={(e) => onFilter({ ...filter, status: e.target.value as StatusFilter })}
          sx={{ minWidth: 180 }}
          inputProps={{ 'data-testid': 'fraud.filter-status' }}
        >
          <MenuItem value="ACTIVE">Active entries</MenuItem>
          <MenuItem value="OFF">Switched off</MenuItem>
          <MenuItem value="ALL">All entries</MenuItem>
        </TextField>
        <TextField
          select
          size="small"
          label="Kind"
          value={filter.kind}
          onChange={(e) => onFilter({ ...filter, kind: e.target.value as ListFilter['kind'] })}
          sx={{ minWidth: 180 }}
          inputProps={{ 'data-testid': 'fraud.filter-kind' }}
        >
          <MenuItem value="">Every kind</MenuItem>
          {KINDS.map((k) => (
            <MenuItem key={k} value={k}>
              {KIND_LABELS[k]}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {state === 'LOADING' && (
        <Typography color="text.secondary" data-testid="fraud.list-loading">
          Loading…
        </Typography>
      )}
      {state === 'ERROR' && (
        <Alert
          severity="error"
          data-testid="fraud.list-error"
          action={
            <Button color="inherit" size="small" onClick={onRetry} data-testid="fraud.list-retry">
              Retry
            </Button>
          }
        >
          {error ?? 'The negative list could not be read.'}
        </Alert>
      )}
      {state === 'EMPTY' && (
        <Typography color="text.secondary" data-testid="fraud.list-empty">
          Nothing is on the list{filter.status === 'ALL' && filter.kind === '' ? '' : ' for this filter'}.
        </Typography>
      )}
      {state === 'LOADED' && (
        <Stack spacing={1} data-testid="fraud.list">
          {entries.map((entry) => (
            <Stack
              key={entry.id}
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              alignItems={{ sm: 'center' }}
              sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}
              data-testid={`fraud.entry.${entry.id}`}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body1" data-testid="fraud.entry-line">
                  {entryLine(entry)}
                </Typography>
                <Typography variant="body2" color="text.secondary" data-testid="fraud.entry-reason">
                  {entry.reason} · added {dayOf(entry.createdAt)}
                  {entry.source === 'INDUSTRY_LIST' ? ' · industry list' : ''}
                </Typography>
                {!entry.active && (
                  <Typography variant="caption" color="text.secondary" data-testid="fraud.entry-off-reason">
                    Switched off{entry.deactivatedAt ? ` ${dayOf(entry.deactivatedAt)}` : ''}:{' '}
                    {entry.deactivatedReason}
                  </Typography>
                )}
              </Box>
              <Chip
                size="small"
                color={entry.active ? 'error' : 'default'}
                label={entry.active ? 'Active' : 'Switched off'}
                data-testid="fraud.entry-status"
              />
              {mayManage && entry.active && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => onSwitchOff(entry)}
                  data-testid="fraud.switch-off"
                >
                  Switch off
                </Button>
              )}
            </Stack>
          ))}
          {hasMore && (
            <Box>
              <Button size="small" onClick={onMore} disabled={loadingMore} data-testid="fraud.more">
                {loadingMore ? 'Loading…' : 'Show more'}
              </Button>
            </Box>
          )}
        </Stack>
      )}
    </Box>
  );
}

export interface EntryFormViewProps {
  draft: EntryDraft;
  onDraft: (next: EntryDraft) => void;
  pending: boolean;
  error: string | null;
  onSubmit: () => void;
  onCancel: () => void;
}

export function EntryFormView({ draft, onDraft, pending, error, onSubmit, onCancel }: EntryFormViewProps) {
  const problems = entryProblems(draft);
  const invalid = Object.keys(problems).length > 0;
  return (
    <>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            select
            label="Kind"
            value={draft.kind}
            onChange={(e) => onDraft({ ...draft, kind: e.target.value as NegativeListKind, value: '' })}
            inputProps={{ 'data-testid': 'fraud.entry-kind' }}
          >
            {KINDS.map((k) => (
              <MenuItem key={k} value={k}>
                {KIND_LABELS[k]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label={KIND_LABELS[draft.kind]}
            value={draft.value}
            onChange={(e) => onDraft({ ...draft, value: e.target.value })}
            autoComplete="off"
            error={draft.value.trim() !== '' && !!problems.value}
            helperText={draft.value.trim() !== '' && problems.value ? problems.value : KIND_HINTS[draft.kind]}
            inputProps={{ 'data-testid': 'fraud.entry-value' }}
          />
          <TextField
            label="Reason"
            value={draft.reason}
            onChange={(e) => onDraft({ ...draft, reason: e.target.value })}
            autoComplete="off"
            error={draft.reason.trim() !== '' && !!problems.reason}
            helperText={
              draft.reason.trim() !== '' && problems.reason
                ? problems.reason
                : '3 to 300 characters, in plain words.'
            }
            inputProps={{ 'data-testid': 'fraud.entry-why', maxLength: 400 }}
          />
          {error && (
            <Alert severity="error" data-testid="fraud.entry-error">
              {error}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={pending} data-testid="fraud.entry-cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={onSubmit}
          disabled={pending || invalid}
          data-testid="fraud.entry-submit"
        >
          {pending ? 'Adding…' : 'Add to the list'}
        </Button>
      </DialogActions>
    </>
  );
}

export interface SwitchOffFormViewProps {
  entry: NegativeListEntryResource;
  reason: string;
  onReason: (value: string) => void;
  pending: boolean;
  error: string | null;
  onSubmit: () => void;
  onCancel: () => void;
}

export function SwitchOffFormView({
  entry,
  reason,
  onReason,
  pending,
  error,
  onSubmit,
  onCancel,
}: SwitchOffFormViewProps) {
  const problem = reasonProblem(reason, 3);
  return (
    <>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" data-testid="fraud.off-help">
            {entryLine(entry)} will no longer hold applications for review. It stays on record, and adding it
            again switches it back on.
          </Typography>
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => onReason(e.target.value)}
            autoComplete="off"
            error={reason.trim() !== '' && problem !== null}
            helperText={reason.trim() !== '' && problem ? problem : '3 to 300 characters, in plain words.'}
            inputProps={{ 'data-testid': 'fraud.off-reason', maxLength: 400 }}
          />
          {error && (
            <Alert severity="error" data-testid="fraud.off-error">
              {error}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={pending} data-testid="fraud.off-cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={onSubmit}
          disabled={pending || problem !== null}
          data-testid="fraud.off-submit"
        >
          {pending ? 'Switching off…' : 'Switch off'}
        </Button>
      </DialogActions>
    </>
  );
}

const ACTIVE_OF: Record<StatusFilter, boolean | undefined> = { ACTIVE: true, OFF: false, ALL: undefined };

export function NegativeListPage() {
  const me = useMe();
  const qc = useQueryClient();
  const can = (code: string) => hasPermission(me.data, code);
  const [filter, setFilter] = useState<ListFilter>({ status: 'ACTIVE', kind: '' });
  const listKey = ['negative-list', filter.status, filter.kind];
  const query = useInfiniteQuery({
    queryKey: listKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      loadNegativeList({
        active: ACTIVE_OF[filter.status],
        kind: filter.kind || undefined,
        cursor: pageParam,
      }),
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
    enabled: canReadFraud(can),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['negative-list'] });

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<EntryDraft>(emptyDraft());
  const addKey = useRef(newIdempotencyKey());
  const add = useMutation({
    meta: { handled: true },
    mutationFn: (body: EntryDraft) =>
      addNegativeEntry(
        { kind: body.kind, value: body.value.trim(), reason: body.reason.trim() },
        addKey.current,
      ),
    onSuccess: () => {
      addKey.current = newIdempotencyKey();
      setAdding(false);
      setDraft(emptyDraft());
      // The value typed is not kept by the request state either.
      add.reset();
      refresh();
    },
  });

  const [off, setOff] = useState<NegativeListEntryResource | null>(null);
  const [offReason, setOffReason] = useState('');
  const offKey = useRef(newIdempotencyKey());
  const switchOff = useMutation({
    meta: { handled: true },
    mutationFn: () => deactivateNegativeEntry(off!.id, off!.version, offReason.trim(), offKey.current),
    onSuccess: () => {
      offKey.current = newIdempotencyKey();
      setOff(null);
      setOffReason('');
      refresh();
    },
  });

  if (!canReadFraud(can)) {
    return (
      <Alert severity="warning" data-testid="fraud.list-forbidden">
        You do not have access to the negative list.
      </Alert>
    );
  }
  const entries = query.data?.pages.flatMap((p) => p.data) ?? [];
  const closeAdd = () => {
    setAdding(false);
    setDraft(emptyDraft());
    add.reset();
  };
  const closeOff = () => {
    setOff(null);
    setOffReason('');
    switchOff.reset();
  };
  return (
    <>
      <NegativeListView
        state={
          query.isLoading ? 'LOADING' : query.isError ? 'ERROR' : entries.length === 0 ? 'EMPTY' : 'LOADED'
        }
        entries={entries}
        error={query.error ? errorText(query.error) : null}
        mayManage={canManageNegativeList(can)}
        filter={filter}
        hasMore={!!query.hasNextPage}
        loadingMore={query.isFetchingNextPage}
        onFilter={setFilter}
        onAdd={() => {
          add.reset();
          setAdding(true);
        }}
        onSwitchOff={(entry) => {
          switchOff.reset();
          setOff(entry);
        }}
        onMore={() => void query.fetchNextPage()}
        onRetry={() => void query.refetch()}
      />
      <Dialog open={adding} onClose={() => !add.isPending && closeAdd()} fullWidth maxWidth="sm">
        <DialogTitle>Add to the negative list</DialogTitle>
        <EntryFormView
          draft={draft}
          onDraft={setDraft}
          pending={add.isPending}
          error={add.isError ? errorText(add.error) : null}
          onSubmit={() => add.mutate(draft)}
          onCancel={closeAdd}
        />
      </Dialog>
      <Dialog open={off !== null} onClose={() => !switchOff.isPending && closeOff()} fullWidth maxWidth="sm">
        <DialogTitle>Switch off an entry</DialogTitle>
        {off && (
          <SwitchOffFormView
            entry={off}
            reason={offReason}
            onReason={setOffReason}
            pending={switchOff.isPending}
            error={switchOff.isError ? errorText(switchOff.error) : null}
            onSubmit={() => switchOff.mutate()}
            onCancel={closeOff}
          />
        )}
      </Dialog>
    </>
  );
}
