// /lenders (owner: Dev 3; DSA Notion MODULE 14, SUB-LND.01 and .05). List and create lenders. Writes need
// config.manage; the list is visible to any signed-in staff, as the API allows.
import {
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
} from '@mui/material';
import { useState } from 'react';
import { hasPermission, useMe } from '../../api/useMe';
import { DataTable } from '../../ui';
import { useCommand, useList } from './api';
import { ErrorAlert, LoadMore, Loading, PageHeader, StatusChip } from './components';
import { NotSet } from '../../ui/NotSet';
import { ViewButton } from '../../ui/ViewButton';

export interface Lender {
  id: string;
  name: string;
  lenderType: 'BANK' | 'NBFC' | 'HFC' | 'SFB' | 'OTHER';
  regulatorRef: string | null;
  globalLenderRef: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'TERMINATED';
  statusReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const LENDER_TYPES = ['BANK', 'NBFC', 'HFC', 'SFB', 'OTHER'] as const;

export function LendersPage() {
  const me = useMe();
  const canEdit = hasPermission(me.data, 'config.manage');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const list = useList<Lender>('/v1/lenders', { q: search || undefined, status: status || undefined });
  const [creating, setCreating] = useState(false);
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <>
      <PageHeader
        title="Banking partners"
        subtitle="Banking partner directory, status and DSA codes. A paused banking partner takes no new cases."
        action={
          canEdit && (
            <Button variant="contained" onClick={() => setCreating(true)} data-testid="admin.lenders.new">
              New banking partner
            </Button>
          )
        }
      />
      <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
        <TextField
          size="small"
          label="Search name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <TextField
          size="small"
          select
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          sx={{ minWidth: 150 }}
        >
          <MenuItem value="">All</MenuItem>
          <MenuItem value="ACTIVE">Active</MenuItem>
          <MenuItem value="PAUSED">Paused</MenuItem>
          <MenuItem value="TERMINATED">Terminated</MenuItem>
        </TextField>
      </Stack>
      <ErrorAlert error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : (
        <DataTable<(typeof rows)[number]>
          dataTestId="admin.table.lenders"
          data={rows}
          keyExtractor={(l) => l.id}
          emptyMessage="No banking partners match."
          columns={[
            {
              id: 'name',
              header: 'Name',
              render: (l) => (
                <Box component="span" sx={{ fontWeight: 600 }}>
                  {l.name}
                </Box>
              ),
            },
            { id: 'type', header: 'Type', render: (l) => l.lenderType },
            { id: 'regulator', header: 'Regulator ref', render: (l) => l.regulatorRef ?? <NotSet /> },
            {
              id: 'status',
              header: 'Status',
              render: (l) => <StatusChip active={l.status === 'ACTIVE'} label={l.status} />,
            },
            { id: 'reason', header: 'Reason', render: (l) => l.statusReason ?? <NotSet /> },
            {
              id: 'actions',
              header: 'Actions',
              align: 'right',
              render: (l) => <ViewButton to={`/lenders/${l.id}`} data-testid={`admin.lender.view.${l.id}`} />,
            },
          ]}
        />
      )}
      <LoadMore
        hasNext={!!list.hasNextPage}
        loading={list.isFetchingNextPage}
        onClick={() => void list.fetchNextPage()}
      />
      {creating && <CreateLenderDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function CreateLenderDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [lenderType, setLenderType] = useState<(typeof LENDER_TYPES)[number]>('NBFC');
  const [regulatorRef, setRegulatorRef] = useState('');
  const [globalLenderRef, setGlobalLenderRef] = useState('');
  const create = useCommand<object, Lender>(
    () => ({ path: '/v1/lenders', method: 'POST' }),
    [['/v1/lenders']],
  );

  const submit = () =>
    create.mutate(
      {
        name: name.trim(),
        lenderType,
        regulatorRef: regulatorRef.trim() || null,
        globalLenderRef: globalLenderRef.trim() || null,
      },
      { onSuccess: onClose },
    );

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New banking partner</DialogTitle>
      <DialogContent>
        <ErrorAlert error={create.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            inputProps={{ 'data-testid': 'admin.lender.name' }}
          />
          <TextField
            select
            label="Type"
            value={lenderType}
            onChange={(e) => setLenderType(e.target.value as (typeof LENDER_TYPES)[number])}
          >
            {LENDER_TYPES.map((t) => (
              <MenuItem key={t} value={t}>
                {t}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Regulator reference"
            value={regulatorRef}
            onChange={(e) => setRegulatorRef(e.target.value)}
            helperText="For example the RBI registration number. Optional."
          />
          <TextField
            label="Global banking partner reference"
            value={globalLenderRef}
            onChange={(e) => setGlobalLenderRef(e.target.value)}
            helperText="Optional."
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={create.isPending || name.trim().length < 2}
          data-testid="admin.lender.save"
        >
          Create
        </Button>
      </DialogActions>
    </Dialog>
  );
}
