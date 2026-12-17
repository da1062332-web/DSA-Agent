// /leads/calling-list — the owner uploads names and mobile numbers and gives them to telecallers (API-CALL-001..005; owner: Bhushan).
// No lead is made here: a telecaller makes one by recording "Interested". Numbers are masked.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import type { CallingList, CallingSkipReason, CreatedCallingList } from '@dsa/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { errorText, newIdempotencyKey } from '../../api/client';
import { displayMobile } from '../../shell/display';
import { PageHeader } from '../../ui';
import {
  assignCallingEntries,
  fetchAssignees,
  fetchCallingLists,
  fetchListEntries,
  uploadCallingList,
} from './calling-api';
import { ENTRY_STATUS_LABELS } from './ToCallPanel';

const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** A file in the right shape to fill in or try out. Made-up people: the numbers are not to be dialled. */
export const SAMPLE_CSV = [
  'name,mobile',
  'Test Asha,9000000001',
  'Test Bharat,9000000002',
  'Test Chitra,9000000003',
  'Test Deepak,9000000004',
  '',
].join('\r\n');

export const SKIP_LABELS: Record<CallingSkipReason, string> = {
  INVALID_NAME: 'no usable name',
  INVALID_MOBILE: 'not a mobile number',
  DUPLICATE_IN_FILE: 'repeated in the file',
  ALREADY_ON_A_LIST: 'already on a calling list',
  DO_NOT_CALL: 'marked do not call',
};

/** "12 numbers added. Left out: 1 not a mobile number, 2 marked do not call." */
export function uploadSummary(list: CreatedCallingList): string {
  const { skipped } = list;
  const parts = [
    [skipped.invalid, 'with a bad name or number'],
    [skipped.duplicateInFile, SKIP_LABELS.DUPLICATE_IN_FILE],
    [skipped.alreadyListed, SKIP_LABELS.ALREADY_ON_A_LIST],
    [skipped.doNotCall, SKIP_LABELS.DO_NOT_CALL],
  ]
    .filter(([n]) => Number(n) > 0)
    .map(([n, label]) => `${n} ${label}`);
  const added = `${list.addedCount} ${list.addedCount === 1 ? 'number' : 'numbers'} added.`;
  return parts.length ? `${added} Left out: ${parts.join(', ')}.` : added;
}

const readBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });

function UploadCard({ onUploaded }: { onUploaded: (list: CreatedCallingList) => void }) {
  const [name, setName] = useState('');
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [result, setResult] = useState<CreatedCallingList | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // One key per chosen file and name: pressing Upload twice makes one list.
  const key = useMemo(() => newIdempotencyKey(), [file, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const upload = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      uploadCallingList({ name: name.trim(), fileName: file!.name, contentBase64: file!.base64 }, key),
    onSuccess: (list) => {
      setResult(list);
      setName('');
      setFile(null);
      if (input.current) input.current.value = '';
      onUploaded(list);
    },
  });

  const choose = async (chosen: File | undefined) => {
    setFile(null);
    setFileProblem(null);
    setResult(null);
    upload.reset();
    if (!chosen) return;
    if (chosen.size > MAX_FILE_BYTES) {
      setFileProblem('The file is larger than 2 MB. Split it and upload the parts.');
      return;
    }
    setFile({ name: chosen.name, base64: await readBase64(chosen) });
    setName((current) => current || chosen.name.replace(/\.csv$/i, ''));
  };

  return (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="subtitle1" fontWeight={600}>
            Upload numbers
          </Typography>
          <Typography variant="body2" color="text.secondary">
            A CSV file with a header row and two columns: name and mobile. No lead is created until a
            telecaller records that the person is interested.
          </Typography>
          <Button
            variant="text"
            component="a"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`}
            download="calling-list-sample.csv"
            sx={{ alignSelf: 'flex-start' }}
            data-testid="leads.calling-list.sample"
          >
            Download sample file
          </Button>
          {upload.isError && <Alert severity="error">{errorText(upload.error)}</Alert>}
          {fileProblem && <Alert severity="error">{fileProblem}</Alert>}
          {result && (
            <Alert
              severity={result.addedCount ? 'success' : 'warning'}
              data-testid="leads.calling-list.result"
            >
              {uploadSummary(result)}
              {result.skippedRows.length > 0 && (
                <Box component="span" display="block">
                  Rows:{' '}
                  {result.skippedRows
                    .slice(0, 10)
                    .map((r) => `${r.rowNumber} (${SKIP_LABELS[r.reason]})`)
                    .join(', ')}
                  {result.skippedRows.length > 10 ? ', …' : ''}
                </Box>
              )}
            </Alert>
          )}
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
            <Button variant="outlined" component="label">
              Choose CSV file
              <input
                ref={input}
                hidden
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void choose(e.target.files?.[0])}
                data-testid="leads.calling-list.file"
              />
            </Button>
            <Typography variant="body2" color="text.secondary">
              {file?.name ?? 'No file chosen'}
            </Typography>
            <TextField
              size="small"
              label="List name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              inputProps={{ maxLength: 120, 'data-testid': 'leads.calling-list.name' }}
              sx={{ flexGrow: 1 }}
            />
            <Button
              variant="contained"
              disabled={!file || name.trim().length < 2 || upload.isPending}
              onClick={() => upload.mutate()}
              data-testid="leads.calling-list.upload"
            >
              Upload
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}

function GiveOutDialog({
  listId,
  entryIds,
  unassigned,
  onClose,
  onDone,
}: {
  listId: string;
  /** The chosen numbers; empty means every number nobody has yet. */
  entryIds: string[];
  unassigned: number;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const people = useQuery({ queryKey: ['calling-assignees'], queryFn: fetchAssignees });
  const [chosen, setChosen] = useState<string[]>([]);
  const key = useMemo(() => newIdempotencyKey(), [chosen]); // eslint-disable-line react-hooks/exhaustive-deps
  const give = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      assignCallingEntries(listId, { userIds: chosen, ...(entryIds.length ? { entryIds } : {}) }, key),
    onSuccess: (r) =>
      onDone(
        `${r.assigned} ${r.assigned === 1 ? 'number' : 'numbers'} given to ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'}.`,
      ),
  });
  const all = people.data?.data ?? [];
  const what = entryIds.length
    ? `the ${entryIds.length} chosen ${entryIds.length === 1 ? 'number' : 'numbers'}`
    : `the ${unassigned} ${unassigned === 1 ? 'number' : 'numbers'} nobody has yet`;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Give to telecallers</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            Pick one person to give them {what}, or several to share {entryIds.length ? 'them' : 'those'}{' '}
            equally.
          </Typography>
          {give.isError && <Alert severity="error">{errorText(give.error)}</Alert>}
          {people.isError && <Alert severity="error">{errorText(people.error)}</Alert>}
          {people.isPending && <CircularProgress size={24} />}
          {people.data && all.length === 0 && (
            <Alert severity="info">No telecaller yet. Add a user with the Telecaller role first.</Alert>
          )}
          {all.length > 1 && (
            <Button
              size="small"
              sx={{ alignSelf: 'flex-start' }}
              onClick={() => setChosen(all.map((p) => p.userId))}
            >
              Select everyone
            </Button>
          )}
          <FormGroup>
            {all.map((p) => (
              <FormControlLabel
                key={p.userId}
                label={p.displayName}
                control={
                  <Checkbox
                    checked={chosen.includes(p.userId)}
                    onChange={(e) =>
                      setChosen((c) =>
                        e.target.checked ? [...c, p.userId] : c.filter((id) => id !== p.userId),
                      )
                    }
                  />
                }
                data-testid={`leads.calling-list.person.${p.userId}`}
              />
            ))}
          </FormGroup>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!chosen.length || give.isPending}
          onClick={() => give.mutate()}
          data-testid="leads.calling-list.give"
        >
          Give out
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ListEntries({ list }: { list: CallingList }) {
  const qc = useQueryClient();
  const [chosen, setChosen] = useState<string[]>([]);
  const [giving, setGiving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const entries = useInfiniteQuery({
    queryKey: ['calling-list-entries', list.id],
    queryFn: ({ pageParam }) => fetchListEntries(list.id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const rows = entries.data?.pages.flatMap((p) => p.data) ?? [];
  const isOpen = (status: string) => status === 'PENDING' || status === 'CALLBACK';
  const { unassigned } = list.progress;

  return (
    <Card>
      <CardContent>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between">
            <Typography variant="subtitle1" fontWeight={600}>
              {list.name}
            </Typography>
            <Button
              variant="contained"
              disabled={!chosen.length && !unassigned}
              onClick={() => setGiving(true)}
              data-testid="leads.calling-list.assign"
            >
              {chosen.length
                ? `Give ${chosen.length} chosen`
                : unassigned
                  ? `Give out ${unassigned} not yet given`
                  : 'All given out'}
            </Button>
          </Stack>
          {notice && (
            <Alert severity="success" onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          )}
          {entries.isError && <Alert severity="error">{errorText(entries.error)}</Alert>}
          {entries.isPending && <CircularProgress />}
          {rows.length > 0 && (
            <TableContainer sx={{ overflowX: 'auto' }}>
              <Table
                size="small"
                data-testid="leads.calling-list.entries"
                sx={{ '& td, & th': { whiteSpace: 'nowrap' } }}
              >
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox" />
                    <TableCell>Name</TableCell>
                    <TableCell>Mobile</TableCell>
                    <TableCell>Given to</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Calls</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((e) => (
                    <TableRow key={e.id} hover>
                      <TableCell padding="checkbox">
                        <Checkbox
                          size="small"
                          disabled={!isOpen(e.status)}
                          checked={chosen.includes(e.id)}
                          onChange={(ev) =>
                            setChosen((c) =>
                              ev.target.checked ? [...c, e.id] : c.filter((id) => id !== e.id),
                            )
                          }
                          inputProps={{ 'aria-label': `Choose ${e.fullName}` }}
                        />
                      </TableCell>
                      <TableCell>{e.fullName}</TableCell>
                      <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {displayMobile(e.mobileMasked)}
                      </TableCell>
                      <TableCell>
                        {e.assignedUserId ? (e.assignedUserName ?? 'No longer a telecaller') : '—'}
                      </TableCell>
                      <TableCell>{ENTRY_STATUS_LABELS[e.status]}</TableCell>
                      <TableCell align="right">{e.attempts}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {entries.hasNextPage && (
            <Button onClick={() => void entries.fetchNextPage()} disabled={entries.isFetchingNextPage}>
              Show more
            </Button>
          )}
        </Stack>
      </CardContent>
      {giving && (
        <GiveOutDialog
          listId={list.id}
          entryIds={chosen}
          unassigned={unassigned}
          onClose={() => setGiving(false)}
          onDone={(message) => {
            setGiving(false);
            setChosen([]);
            setNotice(message);
            void qc.invalidateQueries({ queryKey: ['calling-lists'] });
            void qc.invalidateQueries({ queryKey: ['calling-list-entries', list.id] });
          }}
        />
      )}
    </Card>
  );
}

export function CallingListPage() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const lists = useInfiniteQuery({
    queryKey: ['calling-lists'],
    queryFn: ({ pageParam }) => fetchCallingLists(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const rows = lists.data?.pages.flatMap((p) => p.data) ?? [];
  const current = rows.find((l) => l.id === selected) ?? null;

  return (
    <Box>
      <PageHeader
        title="Calling list"
        subtitle="Upload names and numbers, and give them to your telecallers"
      />
      <UploadCard
        onUploaded={(list) => {
          setSelected(list.id);
          void qc.invalidateQueries({ queryKey: ['calling-lists'] });
        }}
      />
      {lists.isError && <Alert severity="error">{errorText(lists.error)}</Alert>}
      {lists.isPending && <CircularProgress />}
      {lists.data && rows.length === 0 && (
        <Alert severity="info" data-testid="leads.calling-list.empty">
          No calling list yet. Upload a CSV file to start.
        </Alert>
      )}
      {rows.length > 0 && (
        <Card sx={{ mb: 3 }}>
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table
              size="small"
              data-testid="leads.calling-list.lists"
              // Fits its card without a sideways scroll: headers ("Not yet given", "Closed, no lead") may take two lines and a long
              // list name wraps; numbers, dates and the button stay on one line.
              sx={{
                '& td': { whiteSpace: 'nowrap' },
                '& th': { whiteSpace: 'normal', verticalAlign: 'bottom', lineHeight: 1.3 },
                '& td.calling-list-name': { whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 140 },
              }}
            >
              <TableHead>
                <TableRow>
                  <TableCell>List</TableCell>
                  <TableCell>Uploaded</TableCell>
                  <TableCell align="right">Numbers</TableCell>
                  <TableCell align="right">Not yet given</TableCell>
                  <TableCell align="right">To call</TableCell>
                  <TableCell align="right">Call back</TableCell>
                  <TableCell align="right">Interested</TableCell>
                  <TableCell align="right">Closed, no lead</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((l) => (
                  <TableRow key={l.id} hover selected={l.id === selected}>
                    <TableCell className="calling-list-name">{l.name}</TableCell>
                    <TableCell>
                      {new Date(l.createdAt).toLocaleDateString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        dateStyle: 'medium',
                      })}
                    </TableCell>
                    <TableCell align="right">{l.addedCount}</TableCell>
                    <TableCell align="right">{l.progress.unassigned}</TableCell>
                    <TableCell align="right">{l.progress.pending}</TableCell>
                    <TableCell align="right">{l.progress.callback}</TableCell>
                    <TableCell align="right">{l.progress.interested}</TableCell>
                    <TableCell align="right">
                      {l.progress.notInterested + l.progress.wrongNumber + l.progress.doNotCall}
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => setSelected(l.id)}
                        data-testid={`leads.calling-list.open.${l.id}`}
                        sx={{ py: 0.25, px: 1.5, fontSize: 12, borderRadius: 1.5 }}
                      >
                        Open
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {lists.hasNextPage && (
            <Button onClick={() => void lists.fetchNextPage()} disabled={lists.isFetchingNextPage}>
              Show older lists
            </Button>
          )}
        </Card>
      )}
      {current && <ListEntries key={current.id} list={current} />}
    </Box>
  );
}
