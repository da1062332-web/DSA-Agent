// apps/web/src/features/tasks/TaskList.tsx — owner: Dev 6 — UI-TASK-001 Task Management (DSA Notion MODULE 9).
import React, { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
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
import { deleteTask, listTasks, taskErrorText } from './api';
import { useMe } from '../../api/useMe';
import { ConfirmDialog } from '../../ui';
import { useToast } from '../../shell/toast';
import { Can } from '../../shell/Can';
import { TaskCompleteDialog, TaskCreateDialog, linkedPath } from './TaskDialogs';
import { ApplicationName, CustomerName, LeadName } from '../../shell/display';
import {
  DataTable,
  FilterToolbar,
  PageHeader,
  StatCard,
  StatCardGrid,
  StatusBadge,
  type ColumnDef,
} from '../../ui';
import type { TaskResource } from './types';
import { RecordLink } from '../../ui/RecordLink';
import { RowAction } from '../../shell/RowAction';

/** The status filter's options. Values are the statuses the API accepts (TaskStatusEnum). */
export const TASK_STATUS_FILTERS = [
  { value: '', label: 'All Statuses' },
  { value: 'OPEN', label: 'Open' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'SNOOZED', label: 'Snoozed' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
] as const;

export function TaskList(): React.ReactElement {
  const [view, setView] = useState<'MINE' | 'QUEUES' | 'ALL'>('MINE');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [openCreateDialog, setOpenCreateDialog] = useState(false);
  const [selectedTask, setSelectedTask] = useState<TaskResource | null>(null);
  // Delete (M-188): offered only on tasks the signed-in person created; the API refuses anyone else too.
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [deleting, setDeleting] = useState<TaskResource | null>(null);
  const isCreator = (task: TaskResource) => !!me.data?.id && task.createdBy === me.data.id;
  const remove = useMutation({
    mutationFn: (task: TaskResource) => deleteTask(task.id, task.lockVersion),
    meta: { handled: true },
    onSuccess: () => {
      toast.success('Task deleted.');
      setDeleting(null);
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => {
      toast.error(taskErrorText(err));
      setDeleting(null);
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
  });

  // The list is paged by the server (20 at a time). Each page is added to the list when the user asks for more; without this the
  // tasks after the first page could never be seen.
  const query = useInfiniteQuery({
    queryKey: ['tasks', view, statusFilter],
    queryFn: ({ pageParam }) =>
      listTasks({ view, status: statusFilter || undefined, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const isLoading = query.isLoading;
  const error = query.error;
  const tasks: TaskResource[] = query.data?.pages.flatMap((page) => page.data) ?? [];
  const hasMore = query.hasNextPage;

  const taskColumns: ColumnDef<TaskResource>[] = [
    {
      id: 'title',
      header: 'Title',
      accessor: (task) => (
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {task.title}
        </Typography>
      ),
    },
    {
      id: 'type',
      header: 'Type',
      accessor: (task) => task.type,
    },
    {
      id: 'priority',
      header: 'Priority',
      accessor: (task) => (
        <Chip
          label={task.priority}
          size="small"
          color={task.priority === 'HIGH' ? 'error' : task.priority === 'MEDIUM' ? 'warning' : 'default'}
        />
      ),
    },
    {
      id: 'linkedSubject',
      header: 'Linked Subject',
      accessor: (task) =>
        task.linkedType === 'LEAD' ? (
          <LeadName id={task.linkedId} linkToLead />
        ) : task.linkedType === 'LOAN_APPLICATION' ? (
          <ApplicationName id={task.linkedId} linkToApp />
        ) : (
          <RecordLink to={linkedPath(task.linkedType, task.linkedId)}>
            Open {task.linkedType.replace(/_/g, ' ').toLowerCase()}
          </RecordLink>
        ),
    },
    {
      id: 'dueTime',
      header: 'Due Time',
      accessor: (task) => (
        <Typography variant="caption" color="text.secondary">
          {new Date(task.dueAt).toLocaleString()}
        </Typography>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (task) => <StatusBadge status={task.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      accessor: (task) => (
        <Box sx={{ display: 'inline-flex', gap: 1, justifyContent: 'flex-end' }}>
          <RowAction
            allowed={task.status !== 'COMPLETED' && task.status !== 'CANCELLED'}
            action="task.update"
          >
            <Button
              size="small"
              variant="outlined"
              onClick={() => setSelectedTask(task)}
              data-testid="tasks.complete"
              sx={{ textTransform: 'none', borderRadius: 1.5 }}
            >
              Complete
            </Button>
          </RowAction>
          {isCreator(task) && (
            <Button
              size="small"
              variant="outlined"
              color="error"
              onClick={() => setDeleting(task)}
              data-testid={`tasks.delete.${task.id}`}
              sx={{ textTransform: 'none', borderRadius: 1.5 }}
            >
              Delete
            </Button>
          )}
        </Box>
      ),
    },
  ];

  return (
    <Container maxWidth={false} disableGutters>
      {/* Header */}
      <PageHeader
        title="Tasks"
        subtitle="Operational action items, follow-ups, document requests, and queue management"
        actions={
          <Can action="task.create">
            <Button
              variant="contained"
              onClick={() => setOpenCreateDialog(true)}
              data-testid="tasks.create"
              sx={{ borderRadius: 2, fontWeight: 600 }}
            >
              + Create Task
            </Button>
          </Can>
        }
      />

      <StatCardGrid columns={{ xs: 12, sm: 4, md: 4 }} sx={{ mb: 3 }}>
        <StatCard
          title="Total Tasks"
          value={tasks.length}
          subtext={hasMore ? 'Loaded so far; load more below' : 'Current view work items'}
        />
        <StatCard
          title="High Priority"
          value={tasks.filter((t) => t.priority === 'HIGH').length}
          subtext="Urgent actions required"
          colorVariant="error"
        />
        <StatCard
          title="Completed"
          value={tasks.filter((t) => t.status === 'COMPLETED').length}
          subtext="Successfully resolved"
          colorVariant="success"
        />
      </StatCardGrid>

      {error && (
        <Alert severity="error" sx={{ mb: 3 }}>
          Failed to load tasks: {(error as Error).message}
        </Alert>
      )}

      {/* View Tabs */}
      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
        <Tabs value={view} onChange={(_, val) => setView(val)} indicatorColor="primary" textColor="primary">
          <Tab label="Mine" value="MINE" />
          <Tab label="Queues" value="QUEUES" />
          <Tab label="All Visible" value="ALL" />
        </Tabs>
      </Box>

      {/* Filter Toolbar */}
      <FilterToolbar
        filters={
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel id="task-status-label" shrink>
              Status
            </InputLabel>
            <Select
              labelId="task-status-label"
              value={statusFilter}
              label="Status"
              displayEmpty
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              {TASK_STATUS_FILTERS.map((f) => (
                <MenuItem key={f.value} value={f.value}>
                  {f.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        }
      />

      {isLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          <DataTable<TaskResource> columns={taskColumns} data={tasks} emptyTitle="No tasks found." />
          {hasMore && (
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
              <Button
                variant="outlined"
                onClick={() => void query.fetchNextPage()}
                disabled={query.isFetchingNextPage}
                data-testid="tasks.load-more"
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </Button>
            </Box>
          )}
        </>
      )}

      {openCreateDialog && <TaskCreateDialog open onClose={() => setOpenCreateDialog(false)} />}
      {selectedTask && <TaskCompleteDialog task={selectedTask} onClose={() => setSelectedTask(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Delete this task?"
        description={
          deleting
            ? `"${deleting.title}" will be removed from every task list. Only you, as its creator, can do this, and it cannot be undone.`
            : undefined
        }
        confirmLabel="Delete"
        severity="error"
        isLoading={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting);
        }}
        onClose={() => {
          if (!remove.isPending) setDeleting(null);
        }}
        dataTestId="tasks.delete-dialog"
        confirmTestId="tasks.delete-confirm"
      />
    </Container>
  );
}
