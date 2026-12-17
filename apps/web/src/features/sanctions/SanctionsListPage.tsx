// apps/web/src/features/sanctions/SanctionsListPage.tsx — owner: Dev 3 (MOD-SND Sanctions Overview)
import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Container,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import {
  DataTable,
  FilterToolbar,
  PageHeader,
  StatCard,
  StatCardGrid,
  StatusBadge,
  type ColumnDef,
} from '../../ui';
import { sanctionsApi } from './api';
import { fetchLenders } from '../lenders/api';
import { ApplicationName, LenderName } from '../../shell/display';
import { applicationNumber } from '../applications/loan-file';
import type { DisbursementTranche, Sanction } from './types';
import { NotSet } from '../../ui/NotSet';

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export function SanctionsListPage(): React.ReactElement {
  const navigate = useNavigate();
  const [currentTab, setCurrentTab] = useState<'sanctions' | 'tranches'>('sanctions');
  const [sanctionStatusFilter, setSanctionStatusFilter] = useState<string>('');
  const [trancheStatusFilter, setTrancheStatusFilter] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const {
    data: sanctionsData,
    isLoading: isSanctionsLoading,
    error: sanctionsError,
  } = useQuery({
    queryKey: ['all-sanctions', sanctionStatusFilter],
    queryFn: () =>
      sanctionsApi.listAllSanctions(sanctionStatusFilter ? { status: sanctionStatusFilter } : undefined),
  });

  const {
    data: tranchesData,
    isLoading: isTranchesLoading,
    error: tranchesError,
  } = useQuery({
    queryKey: ['all-tranches', trancheStatusFilter],
    queryFn: () =>
      sanctionsApi.listAllTranches(trancheStatusFilter ? { status: trancheStatusFilter } : undefined),
  });

  const sanctions: Sanction[] = sanctionsData?.data || [];
  const tranches: DisbursementTranche[] = tranchesData?.data || [];

  // Metrics
  const totalSanctions = sanctions.length;
  const activeSanctions = sanctions.filter((s) => s.status === 'ACTIVE').length;
  const totalSanctionedAmount = sanctions
    .filter((s) => s.status === 'ACTIVE')
    .reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
  const totalDisbursedAmount = tranches
    .filter((t) => t.status === 'RECORDED' || t.status === 'VERIFIED')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  // Names for searching by banking partner; the column itself looks its own name up.
  const { data: lendersData } = useQuery({
    queryKey: ['sanctions-lender-names'],
    queryFn: () => fetchLenders({ limit: 100 }),
  });

  const filteredSanctions = useMemo(() => {
    return sanctions.filter((s) => {
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const applicationId = s.applicationId ?? '';
        const lenderName = lendersData?.data.find((l) => l.id === s.lenderId)?.name ?? '';
        const shown = [applicationId, applicationId && applicationNumber(applicationId), lenderName];
        if (!shown.some((value) => value.toLowerCase().includes(term))) return false;
      }
      return true;
    });
  }, [sanctions, searchTerm, lendersData]);

  const filteredTranches = useMemo(() => {
    return tranches.filter((t) => {
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const matchesId = t.id.toLowerCase().includes(term);
        const matchesSanction = t.sanctionId.toLowerCase().includes(term);
        const matchesUtr = t.utrMasked?.toLowerCase().includes(term);
        if (!matchesId && !matchesSanction && !matchesUtr) return false;
      }
      return true;
    });
  }, [tranches, searchTerm]);

  const isLoading = isSanctionsLoading || isTranchesLoading;

  const sanctionColumns: ColumnDef<Sanction>[] = [
    {
      id: 'applicationId',
      header: 'Application',
      // Number on one line, product and amount under it (as on the banking partner cases list), so the table fits its card.
      accessor: (s) => (
        <Box sx={{ '& .MuiTypography-root': { whiteSpace: 'nowrap' } }}>
          <ApplicationName id={s.applicationId} linkToApp />
        </Box>
      ),
    },
    {
      id: 'lenderId',
      header: 'Banking Partner',
      accessor: (s) => <LenderName id={s.lenderId} />,
    },
    {
      id: 'amount',
      header: 'Approved',
      accessor: (s) => (
        <Typography variant="body2" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>
          {formatCurrency(Number(s.amount))}
        </Typography>
      ),
    },
    {
      // Tenure and rate in one column: "48 months" over "12% floating".
      id: 'terms',
      header: 'Terms',
      accessor: (s) => (
        <Box sx={{ whiteSpace: 'nowrap' }}>
          <Typography variant="body2">{s.tenureMonths} months</Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            {s.rateValue}% {String(s.rateType).toLowerCase()}
          </Typography>
        </Box>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (s) => <StatusBadge status={s.status} />,
    },
    {
      id: 'sanctionDate',
      header: 'Approved on',
      accessor: (s) => (
        <Box sx={{ whiteSpace: 'nowrap' }}>
          <Typography variant="body2" color="text.secondary">
            {s.sanctionDate || <NotSet />}
          </Typography>
          {s.validUntil && (
            <Typography variant="caption" color="text.secondary" display="block">
              Valid: {s.validUntil}
            </Typography>
          )}
        </Box>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (s) => (
        <Button
          size="small"
          variant="contained"
          color="primary"
          onClick={() => navigate(`/sanctions/${s.lenderCaseId}`)}
          sx={{ textTransform: 'none', borderRadius: 1.5, whiteSpace: 'nowrap' }}
          data-testid={`sanctions.manage.${s.id}`}
        >
          Manage
        </Button>
      ),
    },
  ];

  const trancheColumns: ColumnDef<DisbursementTranche>[] = [
    {
      id: 'trancheNo',
      header: 'Payout',
      accessor: (t) => (
        <Box>
          <Typography variant="body2" fontWeight={600}>
            Payout #{t.trancheNo}
          </Typography>
        </Box>
      ),
    },
    {
      id: 'amount',
      header: 'Amount',
      accessor: (t) => (
        <Typography variant="body2" fontWeight={700}>
          {formatCurrency(Number(t.amount))}
        </Typography>
      ),
    },
    {
      id: 'disbursedOn',
      header: 'Paid out on',
      accessor: (t) => t.disbursedOn || <NotSet />,
    },
    {
      id: 'utrMasked',
      header: 'UTR (Masked)',
      accessor: (t) => (
        <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
          {t.utrMasked || <NotSet />}
        </Typography>
      ),
    },
    {
      id: 'loanAccountMasked',
      header: 'Loan Account',
      accessor: (t) => (
        <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
          {t.loanAccountMasked || <NotSet />}
        </Typography>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (t) => (
        <Box>
          <StatusBadge status={t.status} />
          {t.exceptionApprovalId && (
            <Typography variant="caption" color="warning.main" display="block">
              Exception approved
            </Typography>
          )}
          {t.voidReason && (
            <Typography variant="caption" color="text.secondary" display="block">
              Cancelled: {t.voidReason}
            </Typography>
          )}
        </Box>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (t) => {
        const parentSanction = sanctions.find((s) => s.id === t.sanctionId);
        return parentSanction ? (
          <Button
            size="small"
            variant="outlined"
            onClick={() => navigate(`/sanctions/${parentSanction.lenderCaseId}`)}
            sx={{ textTransform: 'none', borderRadius: 1.5 }}
          >
            Manage
          </Button>
        ) : (
          <Button
            size="small"
            variant="outlined"
            onClick={() => setCurrentTab('sanctions')}
            sx={{ textTransform: 'none', borderRadius: 1.5 }}
          >
            View Approval
          </Button>
        );
      },
    },
  ];

  return (
    <Container maxWidth={false} disableGutters>
      <PageHeader
        title="Loan approvals and payouts"
        subtitle="Loan approvals, approval letters and loan payouts"
      />

      {/* Metrics Row */}
      <StatCardGrid columns={{ xs: 12, sm: 6, md: 3 }} sx={{ mb: 3 }}>
        <StatCard title="Total Loan approvals" value={totalSanctions} subtext="Recorded credit facilities" />
        <StatCard
          title="Active Loan approvals"
          value={activeSanctions}
          subtext="Currently serviceable"
          colorVariant="success"
        />
        <StatCard
          title="Active Limit"
          value={formatCurrency(totalSanctionedAmount)}
          subtext="Total approved amount"
          colorVariant="info"
        />
        <StatCard
          title="Total paid out"
          value={formatCurrency(totalDisbursedAmount)}
          subtext="Net paid out to borrowers"
          colorVariant="warning"
        />
      </StatCardGrid>

      {/* Navigation Tabs */}
      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
        <Tabs
          value={currentTab}
          onChange={(_, val) => setCurrentTab(val)}
          indicatorColor="primary"
          textColor="primary"
        >
          <Tab
            value="sanctions"
            label={`Loan approvals (${sanctions.length})`}
            sx={{ fontWeight: 600, textTransform: 'none' }}
          />
          <Tab
            value="tranches"
            label={`Loan Payouts (${tranches.length})`}
            sx={{ fontWeight: 600, textTransform: 'none' }}
          />
        </Tabs>
      </Box>

      {/* Filter and Search Bar */}
      <FilterToolbar
        searchPlaceholder={
          currentTab === 'sanctions'
            ? 'Search by application ID or banking partner...'
            : 'Search by payout ID, approval ID, or UTR...'
        }
        searchValue={searchTerm}
        onSearchChange={setSearchTerm}
        onReset={() => {
          setSearchTerm('');
          setSanctionStatusFilter('');
          setTrancheStatusFilter('');
        }}
        filters={
          currentTab === 'sanctions' ? (
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel id="sanctions-list-status">Status</InputLabel>
              <Select
                labelId="sanctions-list-status"
                value={sanctionStatusFilter}
                label="Status"
                onChange={(e) => setSanctionStatusFilter(e.target.value)}
              >
                <MenuItem value="">All Statuses</MenuItem>
                <MenuItem value="ACTIVE">Active</MenuItem>
                <MenuItem value="REVISED">Revised</MenuItem>
                <MenuItem value="EXPIRED">Expired</MenuItem>
                <MenuItem value="CANCELLED">Cancelled</MenuItem>
              </Select>
            </FormControl>
          ) : (
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel id="sanctions-list-status-2">Status</InputLabel>
              <Select
                labelId="sanctions-list-status-2"
                value={trancheStatusFilter}
                label="Status"
                onChange={(e) => setTrancheStatusFilter(e.target.value)}
              >
                <MenuItem value="">All Statuses</MenuItem>
                <MenuItem value="RECORDED">Recorded</MenuItem>
                <MenuItem value="VERIFIED">Verified</MenuItem>
                <MenuItem value="RETURNED">Returned</MenuItem>
                <MenuItem value="VOIDED">Cancelled</MenuItem>
              </Select>
            </FormControl>
          )
        }
      />

      {(sanctionsError || tranchesError) && (
        <Alert severity="error" sx={{ mb: 3 }}>
          Could not load approvals and payouts. Please verify your permissions.
        </Alert>
      )}

      {/* Tab Content */}
      {currentTab === 'sanctions' ? (
        <DataTable<Sanction>
          columns={sanctionColumns}
          data={filteredSanctions}
          loading={isLoading}
          emptyTitle="No approval records found."
        />
      ) : (
        <DataTable<DisbursementTranche>
          columns={trancheColumns}
          data={filteredTranches}
          loading={isLoading}
          emptyTitle="No loan payouts found."
        />
      )}
    </Container>
  );
}
