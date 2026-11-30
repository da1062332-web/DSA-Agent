// apps/web/src/features/platform-admin/JobsTab.tsx — owner: Prathamesh (MOD-ADM web). The "Background Jobs" tab of the Platform Console (SUB-ADM.04).
// P0-05: the figures here are the REAL queues (the outbox relay and the job queue, read from the database through M-069) and the items parked
// after their last attempt; there is no sample data. When a list is empty the screen says so, and a failed read is said as a failed read and is
// never drawn as an empty list. Dead letters carry no event payload, only which tenant, which item type, the error and the timing.
import React from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, Grid, SvgIcon, Typography } from '@mui/material';
import { DataTable } from '../../ui';
import { RowAction } from '../../shell/RowAction';
import type { JobsAndQueues } from './api';

function PauseCircleFilledIcon(props: React.ComponentProps<typeof SvgIcon>) {
  return (
    <SvgIcon {...props}>
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14H9V8h2v8zm4 0h-2V8h2v8z" />
    </SvgIcon>
  );
}

function PlayCircleFilledIcon(props: React.ComponentProps<typeof SvgIcon>) {
  return (
    <SvgIcon {...props}>
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
    </SvgIcon>
  );
}

export const NO_QUEUES_TEXT = 'No queues are reported.';
export const NO_DEAD_LETTERS_TEXT = 'No dead letters';
export const NO_DEAD_LETTERS_DESCRIPTION = 'Nothing is parked: no item has failed all its attempts.';
export const JOBS_READ_FAILED_TEXT = 'The queues could not be read. Try again in a moment.';

export interface JobsTabProps {
  /** The answer of GET /platform/v1/jobs, or undefined while it is loading or after it failed. */
  jobs: JobsAndQueues | undefined;
  loading: boolean;
  /** The read failed (no answer to show). */
  failed: boolean;
  onRetry?: () => void;
  onPause: (queue: string) => void;
  onResume: (queue: string) => void;
  onReplay: (deadLetterId: string) => void;
  onDiscard: (deadLetterId: string) => void;
}

export function JobsTab({
  jobs,
  loading,
  failed,
  onRetry,
  onPause,
  onResume,
  onReplay,
  onDiscard,
}: JobsTabProps) {
  const queues = jobs?.queues ?? [];
  return (
    <Box>
      <Typography variant="h6" fontWeight={600} gutterBottom>
        Job Console & Queue State
      </Typography>

      {failed && !jobs && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          data-testid="platform.jobs.error"
          action={
            onRetry ? (
              <Button color="inherit" size="small" onClick={onRetry}>
                Retry
              </Button>
            ) : undefined
          }
        >
          {JOBS_READ_FAILED_TEXT}
        </Alert>
      )}
      {jobs && queues.length === 0 && (
        <Alert severity="info" sx={{ mb: 2 }} data-testid="platform.jobs.no-queues">
          {NO_QUEUES_TEXT}
        </Alert>
      )}

      <Grid container spacing={2} sx={{ mb: 3 }}>
        {queues.map((q) => (
          <Grid item xs={12} md={4} key={q.queue}>
            <Card variant="outlined" sx={{ borderRadius: 2 }}>
              <CardContent>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="subtitle1" fontWeight={700}>
                    {q.queue}
                  </Typography>
                  <Chip
                    label={q.paused ? 'PAUSED' : 'ACTIVE'}
                    color={q.paused ? 'warning' : 'success'}
                    size="small"
                  />
                </Box>
                <Box sx={{ display: 'flex', gap: 2, my: 1.5 }}>
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Active
                    </Typography>
                    <Typography variant="h6">{q.activeJobs}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Completed
                    </Typography>
                    <Typography variant="h6">{q.completedJobs}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">
                      Failed
                    </Typography>
                    <Typography variant="h6" color={q.failedJobs > 0 ? 'error' : 'inherit'}>
                      {q.failedJobs}
                    </Typography>
                  </Box>
                </Box>

                {q.paused ? (
                  <Button
                    size="small"
                    color="success"
                    variant="outlined"
                    startIcon={<PlayCircleFilledIcon />}
                    onClick={() => onResume(q.queue)}
                  >
                    Resume Queue
                  </Button>
                ) : (
                  <Button
                    size="small"
                    color="warning"
                    variant="outlined"
                    startIcon={<PauseCircleFilledIcon />}
                    onClick={() => onPause(q.queue)}
                  >
                    Pause Queue
                  </Button>
                )}
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Typography variant="subtitle1" fontWeight={700} gutterBottom>
        Dead Letter Store (ENT-070)
      </Typography>
      <DataTable<JobsAndQueues['deadLetters'][number]>
        dataTestId="platform.table.dead-letters"
        data={jobs?.deadLetters ?? []}
        keyExtractor={(dl) => dl.id}
        isLoading={loading}
        isError={failed && !jobs}
        error={failed && !jobs ? JOBS_READ_FAILED_TEXT : undefined}
        onRetry={onRetry}
        emptyTitle={NO_DEAD_LETTERS_TEXT}
        emptyDescription={NO_DEAD_LETTERS_DESCRIPTION}
        columns={[
          {
            id: 'id',
            header: 'Queue',
            render: (dl) => (
              <Typography variant="caption" color="text.secondary">
                {dl.queue}
              </Typography>
            ),
          },
          {
            id: 'reason',
            header: 'Failure Reason',
            render: (dl) => <Box sx={{ color: 'error.main', fontSize: '0.85rem' }}>{dl.errorReason}</Box>,
          },
          { id: 'retries', header: 'Retries', render: (dl) => dl.retryCount },
          {
            id: 'status',
            header: 'Status',
            render: (dl) => (
              <Chip
                label={dl.status}
                size="small"
                color={dl.status === 'REPLAYED' ? 'success' : dl.status === 'DISCARDED' ? 'default' : 'error'}
              />
            ),
          },
          {
            id: 'actions',
            header: 'Actions',
            align: 'right',
            render: (dl) => (
              <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                <RowAction allowed={dl.status === 'UNRESOLVED'}>
                  <Button size="small" variant="contained" onClick={() => onReplay(dl.id)}>
                    Replay
                  </Button>
                </RowAction>
                <RowAction allowed={dl.status === 'UNRESOLVED'}>
                  <Button size="small" variant="outlined" color="error" onClick={() => onDiscard(dl.id)}>
                    Discard
                  </Button>
                </RowAction>
              </Box>
            ),
          },
        ]}
      />
    </Box>
  );
}
