// apps/web/src/features/messaging/EnrolmentList.tsx — P4-08. Who is in a drip campaign and, for a run that has ended, why. A failed read is an error
// with a Retry button, never an empty list. The list shows the lead's name through the same lookup as the rest of the app; it never shows a number
// or an address.
import { Box, Button, Chip } from '@mui/material';
import type { DripEnrolment } from '@dsa/contracts';
import { AsyncContainer, DataTable } from '../../ui';
import type { ColumnDef } from '../../ui';
import { LeadName } from '../../shell/display';
import { ENROLMENT_STATUS_LABELS, enrolmentSummary } from './campaigns';

export interface EnrolmentListProps {
  enrolments: DripEnrolment[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** There are more to load. */
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
}

const statusColor = (s: DripEnrolment['status']): 'success' | 'default' | 'warning' =>
  s === 'ACTIVE' ? 'success' : s === 'COMPLETED' ? 'default' : 'warning';

export function EnrolmentList(p: EnrolmentListProps) {
  const columns: ColumnDef<DripEnrolment>[] = [
    { id: 'lead', header: 'Lead', render: (e) => <LeadName id={e.subjectId} linkToLead /> },
    {
      id: 'status',
      header: 'Status',
      render: (e) => (
        <Chip
          size="small"
          label={ENROLMENT_STATUS_LABELS[e.status]}
          color={statusColor(e.status)}
          data-testid={`messaging.enrolment.status.${e.id}`}
        />
      ),
    },
    {
      id: 'summary',
      header: 'Where it is',
      render: (e) => (
        <Box sx={{ fontSize: '0.85rem' }} data-testid={`messaging.enrolment.summary.${e.id}`}>
          {enrolmentSummary(e)}
        </Box>
      ),
    },
    {
      id: 'next',
      header: 'Next step at',
      render: (e) => (
        <Box sx={{ fontSize: '0.85rem', color: 'text.secondary' }}>
          {e.nextRunAt ? new Date(e.nextRunAt).toLocaleString() : ''}
        </Box>
      ),
    },
    {
      id: 'started',
      header: 'Started',
      render: (e) => (
        <Box sx={{ fontSize: '0.85rem', color: 'text.secondary' }}>
          {new Date(e.createdAt).toLocaleString()}
        </Box>
      ),
    },
  ];
  return (
    <AsyncContainer
      isLoading={p.loading}
      isError={p.error !== null}
      error={p.error}
      onRetry={p.onRetry}
      isEmpty={p.enrolments.length === 0}
      emptyTitle="Nobody is in this campaign yet"
      emptyDescription="A lead is added when it is created, while the campaign is running."
      dataTestId="messaging.enrolments"
    >
      <DataTable<DripEnrolment>
        dataTestId="messaging.enrolments.table"
        data={p.enrolments}
        columns={columns}
        keyExtractor={(e) => e.id}
        emptyMessage="Nobody is in this campaign yet."
      />
      {p.hasMore && (
        <Box sx={{ mt: 1.5, textAlign: 'center' }}>
          <Button
            size="small"
            onClick={p.onMore}
            disabled={p.loadingMore}
            data-testid="messaging.enrolments.more"
          >
            {p.loadingMore ? 'Loading...' : 'Load more'}
          </Button>
        </Box>
      )}
    </AsyncContainer>
  );
}
