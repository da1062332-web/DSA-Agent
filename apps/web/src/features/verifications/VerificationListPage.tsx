// apps/web/src/features/verification/VerificationListPage.tsx — owner: Developer 2
import {
  Box,
  Button,
  Container,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
} from '@mui/material';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchVerifications } from './api';
import type { VerificationRequest } from './types';
import { VerificationCreateDialog } from './VerificationCreateDialog';
import { DocumentsSectionTabs } from '../documents/DocumentsSectionTabs';
import { FILTER_TYPE_OPTIONS } from './verification-types';
import { Can } from '../../shell/Can';
import { ApplicationName, BranchName, CustomerName, UserName } from '../../shell/display';
import {
  PageHeader,
  StatCard,
  StatCardGrid,
  FilterToolbar,
  DataTable,
  StatusBadge,
  type ColumnDef,
} from '../../ui';

export function VerificationListPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<VerificationRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');

  // Dialog
  const [createOpen, setCreateOpen] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const params: Record<string, string> = {};
      if (statusFilter !== 'ALL') params.status = statusFilter;
      if (typeFilter !== 'ALL') params.verificationType = typeFilter;
      if (priorityFilter !== 'ALL') params.priority = priorityFilter;

      const res = await fetchVerifications(params);
      setData(res.data);
    } catch (err) {
      setError((err as Error).message || 'Failed to load verification requests');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, typeFilter, priorityFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const verifiedCount = data.filter((v) => v.status === 'VERIFIED').length;
  const inProgressCount = data.filter((v) => v.status === 'IN_PROGRESS' || v.status === 'ASSIGNED').length;
  const pendingCount = data.filter((v) => v.status === 'INITIATED').length;

  // Related facts share a column (priority under the type, outcome under the status, branch under the assignee), so the table fits
  // its card without a sideways scroll.
  const columns: ColumnDef<VerificationRequest>[] = [
    {
      id: 'applicationId',
      header: 'Application',
      accessor: (row) => (
        <Box sx={{ '& .MuiTypography-root': { whiteSpace: 'nowrap' } }}>
          <ApplicationName id={row.applicationId} linkToApp />
        </Box>
      ),
    },
    {
      id: 'verificationType',
      header: 'Type',
      accessor: (row) => (
        <Stack spacing={0.5} alignItems="flex-start">
          <StatusBadge
            status="info"
            label={row.verificationType.replace(/_/g, ' ')}
            variant="outlined"
            dot={false}
          />
          <StatusBadge
            status={row.priority === 'HIGH' ? 'error' : row.priority === 'MEDIUM' ? 'warning' : 'info'}
            label={`${row.priority} priority`}
            variant="outlined"
          />
        </Stack>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (row) => (
        <Stack spacing={0.5} alignItems="flex-start">
          <StatusBadge status={row.status} />
          {row.outcome && (
            <StatusBadge
              status={
                row.outcome === 'POSITIVE' ? 'success' : row.outcome === 'NEGATIVE' ? 'error' : 'warning'
              }
              label={`Outcome: ${row.outcome}`}
            />
          )}
        </Stack>
      ),
    },
    {
      id: 'assignee',
      header: 'Assigned to',
      accessor: (row) => (
        <Box>
          <UserName
            id={row.assignedToUserId}
            fallback="Unassigned"
            typographyProps={{ fontWeight: 500, variant: 'body2' }}
          />
          <Typography variant="caption" color="text.secondary" display="block">
            <BranchName id={row.branchId} />
          </Typography>
        </Box>
      ),
    },
    {
      id: 'createdAt',
      header: 'Created',
      accessor: (row) => (
        <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>
          {new Date(row.createdAt).toLocaleDateString('en-IN')}
        </Typography>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (row) => (
        <Button
          variant="outlined"
          size="small"
          onClick={() => navigate(`/verifications/${row.id}`)}
          data-testid={`verification.row.view.${row.id}`}
          sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: 12 }}
        >
          View
        </Button>
      ),
    },
  ];

  return (
    <Container maxWidth={false} disableGutters>
      <DocumentsSectionTabs />
      {/* Header */}
      <PageHeader
        title="Verification Cases"
        subtitle="Check documents, identity (KYC) and bank statements"
        actions={
          <Stack direction="row" spacing={1.5}>
            <Button
              variant="outlined"
              onClick={() => navigate('/verifications/workbench')}
              data-testid="verification.open-workbench"
              sx={{ fontWeight: 600, borderRadius: 2, textTransform: 'none' }}
            >
              Workbench View
            </Button>
            <Can action="verification.perform">
              <Button
                variant="contained"
                color="primary"
                onClick={() => setCreateOpen(true)}
                data-testid="verification.btn.create"
                sx={{ fontWeight: 700, borderRadius: 2, textTransform: 'none' }}
              >
                + New Verification
              </Button>
            </Can>
          </Stack>
        }
      />

      {/* KPI Summary Cards */}
      <StatCardGrid columns={{ xs: 12, sm: 6, md: 3 }}>
        <StatCard
          title="Total Verifications"
          value={data.length}
          status="primary"
          subtitle="All investigation cases"
        />
        <StatCard
          title="Pending Initiation"
          value={pendingCount}
          status="info"
          subtitle="Queued for assignment"
        />
        <StatCard
          title="Under Review / Assigned"
          value={inProgressCount}
          status="warning"
          subtitle="Active investigations"
        />
        <StatCard
          title="Verified / Complete"
          value={verifiedCount}
          status="success"
          subtitle="Completed outcomes"
        />
      </StatCardGrid>

      {/* Filters Bar */}
      <FilterToolbar
        onReset={loadData}
        filters={
          <>
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel id="filter-status-label">Status</InputLabel>
              <Select
                labelId="filter-status-label"
                value={statusFilter}
                label="Status"
                onChange={(e) => setStatusFilter(e.target.value)}
                data-testid="verification.filter.status"
                sx={{ borderRadius: 2 }}
              >
                <MenuItem value="ALL">All Statuses</MenuItem>
                <MenuItem value="INITIATED">Initiated</MenuItem>
                <MenuItem value="ASSIGNED">Assigned</MenuItem>
                <MenuItem value="IN_PROGRESS">In Progress</MenuItem>
                <MenuItem value="VERIFIED">Verified</MenuItem>
                <MenuItem value="REJECTED">Rejected</MenuItem>
                <MenuItem value="WAIVED">Not needed</MenuItem>
              </Select>
            </FormControl>

            <FormControl size="small" sx={{ minWidth: 200 }}>
              <InputLabel id="filter-type-label">Verification Type</InputLabel>
              <Select
                labelId="filter-type-label"
                value={typeFilter}
                label="Verification Type"
                onChange={(e) => setTypeFilter(e.target.value)}
                data-testid="verification.filter.type"
                sx={{ borderRadius: 2 }}
              >
                <MenuItem value="ALL">All Types</MenuItem>
                {FILTER_TYPE_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <FormControl size="small" sx={{ minWidth: 150 }}>
              <InputLabel id="filter-prio-label">Priority</InputLabel>
              <Select
                labelId="filter-prio-label"
                value={priorityFilter}
                label="Priority"
                onChange={(e) => setPriorityFilter(e.target.value)}
                data-testid="verification.filter.priority"
                sx={{ borderRadius: 2 }}
              >
                <MenuItem value="ALL">All Priorities</MenuItem>
                <MenuItem value="HIGH">High</MenuItem>
                <MenuItem value="MEDIUM">Medium</MenuItem>
                <MenuItem value="LOW">Low</MenuItem>
              </Select>
            </FormControl>

            <Button
              variant="outlined"
              size="small"
              onClick={loadData}
              sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, height: 40 }}
            >
              Refresh
            </Button>
          </>
        }
      />

      {/* Main Table */}
      <DataTable<VerificationRequest>
        columns={columns}
        data={data}
        keyExtractor={(row) => row.id}
        isLoading={loading}
        isError={Boolean(error)}
        error={error}
        onRetry={loadData}
        emptyTitle="No verification records found."
        emptyDescription="There are currently no cases matching the active filters."
      />

      {/* Create Dialog */}
      <VerificationCreateDialog open={createOpen} onClose={() => setCreateOpen(false)} onSuccess={loadData} />
    </Container>
  );
}
