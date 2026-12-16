import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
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
import { DataTable, PageHeader } from '../../ui';
import { Link as RouterLink } from 'react-router-dom';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { LenderEditDialog } from './LenderEditDialog';
import { createLender, fetchLenders, updateLender } from './api';
import type { CreateLenderInput, Lender, LenderStatus, LenderType } from './types';
import { NotSet } from '../../ui/NotSet';
import { RowAction } from '../../shell/RowAction';

const NO_PERMISSION = "You don't have permission for this action";

export function LenderListPage() {
  const me = useMe();
  const canManage = hasPermission(me.data, 'lender.manage') || hasPermission(me.data, 'config.manage');

  const [lenders, setLenders] = useState<Lender[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');

  // Add Lender Dialog
  const [createDialogOpen, setCreateDialogOpen] = useState<boolean>(false);
  const [formName, setFormName] = useState<string>('');
  const [formType, setFormType] = useState<LenderType>('BANK');
  const [formRegulatorRef, setFormRegulatorRef] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit Lender Dialog
  const [editing, setEditing] = useState<Lender | null>(null);

  // Status Change Dialog
  const [statusDialogOpen, setStatusDialogOpen] = useState<boolean>(false);
  const [selectedLender, setSelectedLender] = useState<Lender | null>(null);
  const [targetStatus, setTargetStatus] = useState<LenderStatus>('ACTIVE');
  const [statusUpdating, setStatusUpdating] = useState<boolean>(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  // DEF-09 (manual test report 2026-12-02): the API requires a reason to pause or terminate, and the dialog had no field for it.
  const [statusReason, setStatusReason] = useState<string>('');

  const loadLenders = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetchLenders({
        status: statusFilter || undefined,
        type: typeFilter || undefined,
        limit: 50,
      });
      setLenders(res.data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLenders();
  }, [statusFilter, typeFilter]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      setCreateError('Banking partner name is required.');
      return;
    }

    try {
      setCreating(true);
      setCreateError(null);
      const input: CreateLenderInput = {
        name: formName.trim(),
        lenderType: formType,
        regulatorRef: formRegulatorRef.trim() || undefined,
      };
      await createLender(input);
      setSuccessMsg(`Banking partner "${formName.trim()}" created successfully.`);
      setCreateDialogOpen(false);
      setFormName('');
      setFormRegulatorRef('');
      await loadLenders();
    } catch (err) {
      setCreateError(errorText(err));
    } finally {
      setCreating(false);
    }
  };

  const handleOpenStatusDialog = (lender: Lender, nextStatus: LenderStatus) => {
    setSelectedLender(lender);
    setTargetStatus(nextStatus);
    setStatusReason('');
    setStatusError(null);
    setStatusDialogOpen(true);
  };

  const handleStatusSubmit = async () => {
    if (!selectedLender) return;
    const needsReason = targetStatus !== 'ACTIVE';
    if (needsReason && statusReason.trim().length < 3) {
      setStatusError('Give a reason of at least 3 characters to pause or end a banking partner.');
      return;
    }
    try {
      setStatusUpdating(true);
      setStatusError(null);
      await updateLender(selectedLender.id, selectedLender.version, {
        status: targetStatus,
        ...(needsReason ? { statusReason: statusReason.trim() } : {}),
      });
      setSuccessMsg(`Banking partner "${selectedLender.name}" status updated to ${targetStatus}.`);
      setStatusDialogOpen(false);
      await loadLenders();
    } catch (err) {
      setStatusError(errorText(err));
    } finally {
      setStatusUpdating(false);
    }
  };

  const filteredLenders = lenders.filter((l) => {
    if (!search.trim()) return true;
    const term = search.toLowerCase();
    return (
      l.name.toLowerCase().includes(term) || (l.regulatorRef && l.regulatorRef.toLowerCase().includes(term))
    );
  });

  const getStatusChipColor = (status: LenderStatus) => {
    switch (status) {
      case 'ACTIVE':
        return 'success';
      case 'PAUSED':
        return 'warning';
      case 'TERMINATED':
        return 'error';
      default:
        return 'default';
    }
  };

  return (
    <Container maxWidth={false} disableGutters>
      <PageHeader
        title="Banking Partner Directory"
        subtitle="Banking partner standing, DSA codes, and escalation contacts"
        actions={
          canManage && (
            <Button
              variant="contained"
              color="primary"
              onClick={() => {
                setCreateError(null);
                setCreateDialogOpen(true);
              }}
            >
              Add Banking partner
            </Button>
          )
        }
      />

      {successMsg && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSuccessMsg(null)}>
          {successMsg}
        </Alert>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} sm={4}>
              <TextField
                fullWidth
                size="small"
                label="Search Banking partners"
                placeholder="Name or RBI regulator ref..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel id="lender-list-status">Status</InputLabel>
                <Select
                  labelId="lender-list-status"
                  value={statusFilter}
                  label="Status"
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <MenuItem value="">All Statuses</MenuItem>
                  <MenuItem value="ACTIVE">Active</MenuItem>
                  <MenuItem value="PAUSED">Paused</MenuItem>
                  <MenuItem value="TERMINATED">Ended</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel id="lender-list-type">Type</InputLabel>
                <Select
                  labelId="lender-list-type"
                  value={typeFilter}
                  label="Type"
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <MenuItem value="">All Types</MenuItem>
                  <MenuItem value="BANK">Bank</MenuItem>
                  <MenuItem value="NBFC">NBFC</MenuItem>
                  <MenuItem value="HFC">HFC</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={2}>
              <Button fullWidth variant="outlined" onClick={loadLenders} disabled={loading}>
                Refresh
              </Button>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      <DataTable<(typeof filteredLenders)[number]>
        dataTestId="lenders.table"
        loading={loading}
        data={filteredLenders}
        keyExtractor={(lender) => lender.id}
        emptyMessage="No banking partners found matching the criteria."
        columns={[
          {
            id: 'name',
            header: 'Banking Partner Name',
            render: (lender) => <Typography sx={{ fontWeight: 600 }}>{lender.name}</Typography>,
          },
          {
            id: 'type',
            header: 'Type',
            render: (lender) => <Chip label={lender.lenderType} size="small" variant="outlined" />,
          },
          { id: 'regulator', header: 'Regulator Ref', render: (lender) => lender.regulatorRef || <NotSet /> },
          {
            id: 'status',
            header: 'Status',
            render: (lender) => (
              <Chip label={lender.status} size="small" color={getStatusChipColor(lender.status)} />
            ),
          },
          {
            id: 'empanelments',
            header: 'DSA codes',
            render: (lender) => lender.activeEmpanelments ?? lender.empanelments?.length ?? 0,
          },
          {
            id: 'actions',
            header: 'Actions',
            align: 'right',
            render: (lender) => (
              <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ whiteSpace: 'nowrap' }}>
                <Button
                  size="small"
                  component={RouterLink}
                  to={`/lenders/${lender.id}`}
                  variant="outlined"
                  data-testid={`lenders.view.${lender.id}`}
                >
                  View
                </Button>
                <RowAction allowed={canManage} reason={NO_PERMISSION}>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => setEditing(lender)}
                    data-testid={`lenders.edit.${lender.id}`}
                  >
                    Edit
                  </Button>
                </RowAction>
                <RowAction
                  allowed={canManage && lender.status === 'ACTIVE'}
                  reason={canManage ? 'Only an active banking partner can be paused' : NO_PERMISSION}
                >
                  <Button
                    size="small"
                    variant="outlined"
                    color="warning"
                    onClick={() => handleOpenStatusDialog(lender, 'PAUSED')}
                    data-testid={`lenders.pause.${lender.id}`}
                  >
                    Pause
                  </Button>
                </RowAction>
                <RowAction
                  allowed={canManage && lender.status === 'PAUSED'}
                  reason={canManage ? 'Only a paused banking partner can be activated' : NO_PERMISSION}
                >
                  <Button
                    size="small"
                    variant="outlined"
                    color="success"
                    onClick={() => handleOpenStatusDialog(lender, 'ACTIVE')}
                    data-testid={`lenders.activate.${lender.id}`}
                  >
                    Activate
                  </Button>
                </RowAction>
              </Stack>
            ),
          },
        ]}
      />

      {/* Create Lender Modal */}
      <Dialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleCreateSubmit}>
          <DialogTitle>Add New Banking partner</DialogTitle>
          <DialogContent>
            {createError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {createError}
              </Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                required
                fullWidth
                label="Banking Partner Legal Name"
                placeholder="e.g. HDFC Bank, ICICI Bank, Bajaj Housing Finance"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
              />
              <FormControl fullWidth>
                <InputLabel id="lender-list-banking-partner-type">Banking Partner Type</InputLabel>
                <Select
                  labelId="lender-list-banking-partner-type"
                  value={formType}
                  label="Banking Partner Type"
                  onChange={(e) => setFormType(e.target.value as LenderType)}
                >
                  <MenuItem value="BANK">Commercial Bank</MenuItem>
                  <MenuItem value="NBFC">NBFC</MenuItem>
                  <MenuItem value="HFC">Housing Finance Company (HFC)</MenuItem>
                </Select>
              </FormControl>
              <TextField
                fullWidth
                label="RBI / Regulator Reference"
                placeholder="e.g. RBI/NBFC/ND-SI/0452"
                value={formRegulatorRef}
                onChange={(e) => setFormRegulatorRef(e.target.value)}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateDialogOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={creating}>
              {creating ? <CircularProgress size={24} /> : 'Create Banking partner'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {editing && (
        <LenderEditDialog
          key={editing.id}
          lender={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setEditing(null);
            setSuccessMsg(`Banking partner "${updated.name}" updated.`);
            void loadLenders();
          }}
        />
      )}

      {/* Change Status Modal */}
      <Dialog open={statusDialogOpen} onClose={() => setStatusDialogOpen(false)}>
        <DialogTitle>Confirm Status Change</DialogTitle>
        <DialogContent>
          {statusError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {statusError}
            </Alert>
          )}
          <DialogContentText>
            Are you sure you want to transition banking partner <strong>{selectedLender?.name}</strong> to{' '}
            <strong>{targetStatus}</strong>?
            {targetStatus === 'PAUSED' && (
              <Typography variant="body2" color="warning.main" sx={{ mt: 1 }}>
                Warning: when a banking partner is paused, no new cases can be sent to it.
              </Typography>
            )}
          </DialogContentText>
          {targetStatus !== 'ACTIVE' && (
            <TextField
              autoFocus
              fullWidth
              required
              multiline
              minRows={2}
              label="Reason"
              placeholder="Why is this banking partner being paused or ended?"
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              inputProps={{ maxLength: 200, 'data-testid': 'lenders.status.reason' }}
              sx={{ mt: 2 }}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStatusDialogOpen(false)}>Cancel</Button>
          <Button
            onClick={handleStatusSubmit}
            variant="contained"
            color={targetStatus === 'PAUSED' ? 'warning' : 'primary'}
            disabled={statusUpdating}
          >
            {statusUpdating ? <CircularProgress size={24} /> : 'Confirm'}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
