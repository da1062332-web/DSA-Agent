// /applications (owner: Dev 3; DSA Notion MODULE 16, API-APP-002; New application, API-APP-001). The applications the caller may see: RM sees own,
// branch roles see their branch, org owner sees the tenant. The server applies the scope; the screen only lists.
import type { BalanceTransfer, ProductVariant } from '@dsa/contracts';
import { Alert, Box, MenuItem, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { hasPermission, useMe } from '../../api/useMe';
import { useList } from '../admin/api';
import { LoadMore } from '../admin/components';
import { CustomerName } from '../../shell/display';
import { NewForYouBadge } from '../notifications/NewForYou';
import { useUnreadNoticesByRecord } from '../notifications/unread-notices';
import { APPLICATION_STATUSES, STATUS_LABELS, type ApplicationStatus } from './rules';
import { AppButton, PageHeader, FilterToolbar, DataTable, StatusBadge, type ColumnDef } from '../../ui';
import { ViewButton } from '../../ui/ViewButton';
import { moneyLabel } from '../leads/lead-labels';
import { PRODUCT_LABELS } from './loan-file';
import { NewApplicationDialog } from './NewApplicationDialog';

export interface Application {
  id: string;
  customerId: string;
  branchId: string;
  productCategory: string;
  productVersionId: string | null;
  requestedAmount: string;
  currency: string;
  tenureMonths: number | null;
  purposeCode: string | null;
  applicantType: 'SALARIED' | 'SELF_EMPLOYED_PROFESSIONAL' | 'SELF_EMPLOYED_BUSINESS' | 'NON_INDIVIDUAL';
  status: ApplicationStatus;
  onHold: boolean;
  holdReason: string | null;
  holdUntil: string | null;
  /** Why the file was sent back for rework (T-APP-03); cleared when it goes back to review. */
  reworkReason: string | null;
  salesOwnerId: string;
  /** P4-04: fresh loan, balance transfer or top-up; balanceTransfer is on the single-file read only. */
  productVariant?: ProductVariant;
  topUpOfApplicationId?: string | null;
  balanceTransfer?: BalanceTransfer | null;
  opsOwnerId: string | null;
  opsQueueId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export function ApplicationsPage() {
  const me = useMe();
  const canRead = hasPermission(me.data, 'application.read');
  const canCreate = hasPermission(me.data, 'application.create');
  const [creating, setCreating] = useState(false);
  return (
    <Box>
      <PageHeader
        title="Applications"
        subtitle="Loan files from conversion to closure. You see the applications in your scope."
        actions={
          canCreate ? (
            <AppButton variant="primary" onClick={() => setCreating(true)} dataTestId="applications.new">
              New application
            </AppButton>
          ) : undefined
        }
      />
      {canCreate && <NewApplicationDialog open={creating} onClose={() => setCreating(false)} />}
      {!canRead && (
        <Alert severity="warning" data-testid="applications.noAccess" sx={{ borderRadius: 2 }}>
          You don't have permission to view applications. Ask your administrator for the application read
          permission.
        </Alert>
      )}
      {canRead && <ApplicationsList />}
    </Box>
  );
}

/** Mounted only when the caller holds application.read, so the list is never requested without it. */
/** A faded note for a value that has not been entered yet. Muted and italic, so it is clearly a placeholder. */
function NotSet({ children }: { children: React.ReactNode }) {
  return (
    <Typography component="span" variant="body2" sx={{ color: 'text.disabled', fontStyle: 'italic' }}>
      {children}
    </Typography>
  );
}

function ApplicationsList() {
  const [status, setStatus] = useState('');
  const [onHold, setOnHold] = useState('');
  const list = useList<Application>(
    '/v1/applications',
    { status: status || undefined, onHold: onHold || undefined },
    50,
    true,
    15_000, // refresh every 15 seconds, so changes made elsewhere appear without a reload
  );
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  // The applications the person has been told about (assigned to them) and not yet opened.
  const unreadByApplication = useUnreadNoticesByRecord('/applications');

  const columns: ColumnDef<Application>[] = [
    {
      id: 'application',
      header: 'Application',
      accessor: (a) => (
        <Box>
          <Box component="span" sx={{ fontWeight: 600, color: 'text.primary' }}>
            <CustomerName id={a.customerId} fallback="Application" />
          </Box>
          <NewForYouBadge notice={unreadByApplication.get(a.id)} testId={`applications.new.${a.id}`} />
        </Box>
      ),
    },
    {
      id: 'productCategory',
      header: 'Product',
      accessor: (a) => PRODUCT_LABELS[a.productCategory] ?? a.productCategory,
    },
    {
      id: 'amount',
      header: 'Amount',
      accessor: (a) =>
        moneyLabel({ amount: a.requestedAmount, currency: a.currency }) ??
        `${a.currency} ${a.requestedAmount}`,
    },
    {
      id: 'tenureMonths',
      header: 'Tenure',
      accessor: (a) => (a.tenureMonths ? `${a.tenureMonths} months` : <NotSet>Not set</NotSet>),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (a) => <StatusBadge status={a.status} label={STATUS_LABELS[a.status]} />,
    },
    {
      id: 'onHold',
      header: 'Hold',
      accessor: (a) =>
        a.onHold ? <StatusBadge status="warning" label="On hold" /> : <NotSet>Not on hold</NotSet>,
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (a) => <ViewButton to={`/applications/${a.id}`} data-testid={`applications.view.${a.id}`} />,
    },
  ];

  return (
    <>
      <FilterToolbar
        filters={
          <>
            <TextField
              size="small"
              select
              label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              sx={{ minWidth: 200, '& .MuiOutlinedInput-root': { borderRadius: 2 } }}
            >
              <MenuItem value="">All</MenuItem>
              {APPLICATION_STATUSES.map((s) => (
                <MenuItem key={s} value={s}>
                  {STATUS_LABELS[s]}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              select
              label="Hold"
              value={onHold}
              onChange={(e) => setOnHold(e.target.value)}
              sx={{ minWidth: 160, '& .MuiOutlinedInput-root': { borderRadius: 2 } }}
            >
              <MenuItem value="">All</MenuItem>
              <MenuItem value="true">On hold</MenuItem>
              <MenuItem value="false">Not on hold</MenuItem>
            </TextField>
          </>
        }
      />

      <DataTable<Application>
        columns={columns}
        data={rows}
        keyExtractor={(a) => a.id}
        isLoading={list.isPending}
        isError={Boolean(list.error)}
        error={list.error}
        emptyTitle="No applications match."
        emptyDescription="Try adjusting your status or hold filter criteria."
      />

      <LoadMore
        hasNext={!!list.hasNextPage}
        loading={list.isFetchingNextPage}
        onClick={() => void list.fetchNextPage()}
      />
    </>
  );
}
