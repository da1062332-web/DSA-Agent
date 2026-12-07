// apps/web/src/features/workforce/WorkforcePage.tsx — Module 26: Workforce UI (attendance and check-in).
// Capacity, availability and leave delegations were removed with task P0-02.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  FormControlLabel,
  Grid,
  Link,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { DataTable, PageHeader, type ColumnDef } from '../../ui';
import { checkIn, checkOut, getAttendance, getMyTodayAttendance } from './api';
import { NotSet } from '../../ui/NotSet';
import {
  accuracyLabel,
  attemptMessage,
  fixQuality,
  locationLabel,
  mapHref,
  requestLocation,
} from './workforce-view';
import type { AttendanceRecord, CheckInRequest } from './types';

export function WorkforcePage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const canManageAttendance =
    hasPermission(me, 'attendance.manage') ||
    hasPermission(me, 'user.manage') ||
    hasPermission(me, 'config.manage');

  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [attendanceNote, setAttendanceNote] = useState<string>('');
  // P3-04. Off by default and asked for explicitly: location is shared because someone chose to, not because a
  // screen defaulted it on.
  const [shareLocation, setShareLocation] = useState<boolean>(false);
  const [tab, setTab] = useState<'mine' | 'team'>('mine');

  const myAttendanceQuery = useQuery({
    queryKey: ['workforce-my-attendance-today'],
    queryFn: () => getMyTodayAttendance(),
  });

  const attendanceLogQuery = useQuery({
    queryKey: ['workforce-attendance-log', tab, me?.id ?? ''],
    // My own id on the "mine" tab, so a manager's own tab is their own rows and not the whole team's. The API scopes
    // the team tab by the grant's scope — TENANT sees everyone, TEAM sees the people they manage.
    queryFn: () => (tab === 'mine' && me?.id ? getAttendance({ userId: me.id }) : getAttendance()),
    enabled: tab === 'team' || Boolean(me?.id),
  });

  const checkInMutation = useMutation({
    // Returns the message as well as the record: a check-in that was meant to carry a location and could not has to
    // say so, or someone believes their visit was proved when it was not.
    mutationFn: async (notes?: string) => {
      const payload: CheckInRequest = { notes };
      let text = 'Checked in successfully.';
      if (shareLocation) {
        payload.locationConsent = true;
        const attempt = await requestLocation();
        if (attempt.ok) {
          payload.location = attempt.location;
          const label = accuracyLabel(attempt.location.accuracyM);
          text = label
            ? `Checked in. Location recorded to within ${label}.`
            : 'Checked in. Location recorded.';
        } else {
          text = attemptMessage(attempt.reason);
        }
      }
      await checkIn(payload);
      return text;
    },
    onSuccess: (text) => {
      queryClient.invalidateQueries({ queryKey: ['workforce-my-attendance-today'] });
      queryClient.invalidateQueries({ queryKey: ['workforce-attendance-log'] });
      setAttendanceNote('');
      setToastMessage({ type: 'success', text });
    },
    // errorText rather than a bare err.message: it sanitises internal exception text before it reaches the screen.
    // It does not spell out field details here, because this feature's client re-wraps errors in its own ApiError
    // class rather than the shared one — worth collapsing one day, but not in this task.
    onError: (err: unknown) => {
      setToastMessage({ type: 'error', text: errorText(err) });
    },
  });

  const checkOutMutation = useMutation({
    mutationFn: (notes?: string) => checkOut(notes),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workforce-my-attendance-today'] });
      queryClient.invalidateQueries({ queryKey: ['workforce-attendance-log'] });
      setAttendanceNote('');
      setToastMessage({ type: 'success', text: 'Checked out successfully. Have a great evening!' });
    },
    onError: (err: unknown) => {
      setToastMessage({ type: 'error', text: errorText(err) });
    },
  });

  const todayRecord = myAttendanceQuery.data;

  // The annotation has to sit on the array literal, not on the result of .filter(): a literal that feeds a method
  // call is inferred bottom-up, so every `row` below would be implicitly any. Hence two declarations.
  const allAttendanceColumns: ColumnDef<AttendanceRecord>[] = [
    {
      id: 'employee',
      header: 'Employee',
      render: (row) => <Box sx={{ fontWeight: 500 }}>{row.userName || row.userId}</Box>,
    },
    { id: 'date', header: 'Date', render: (row) => row.date },
    {
      id: 'in',
      header: 'In',
      render: (row) =>
        row.checkIn ? (
          new Date(row.checkIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        ) : (
          <NotSet />
        ),
    },
    {
      id: 'out',
      header: 'Out',
      render: (row) =>
        row.checkOut ? (
          new Date(row.checkOut).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        ) : (
          <NotSet />
        ),
    },
    {
      id: 'location',
      header: 'Location',
      render: (row) => {
        const href = mapHref(row);
        const label = locationLabel(row);
        return (
          <Box
            data-testid="workforce.row-location"
            sx={{ fontSize: '0.8rem', color: row.latitude === null ? '#94a3b8' : '#0f172a' }}
          >
            {href ? (
              <Link href={href} target="_blank" rel="noopener noreferrer" underline="hover">
                {label}
              </Link>
            ) : (
              label
            )}
          </Box>
        );
      },
    },
    {
      id: 'status',
      header: 'Status',
      render: (row) => <Chip label={row.status} size="small" color="success" sx={{ fontSize: '0.7rem' }} />,
    },
  ];

  // Employee says nothing on a tab that shows only your own rows.
  const attendanceColumns = allAttendanceColumns.filter((c) => tab === 'team' || c.id !== 'employee');

  return (
    <Box>
      <PageHeader title="Workforce Management" subtitle="Daily attendance and check-in." />

      <Tabs
        value={tab}
        onChange={(_e, next) => setTab(next as 'mine' | 'team')}
        sx={{ mb: 3, borderBottom: '1px solid #e2e8f0' }}
      >
        <Tab
          value="mine"
          label="My attendance"
          data-testid="workforce.tab-mine"
          sx={{ textTransform: 'none', fontWeight: 600 }}
        />
        {canManageAttendance && (
          <Tab
            value="team"
            label="Team"
            data-testid="workforce.tab-team"
            sx={{ textTransform: 'none', fontWeight: 600 }}
          />
        )}
      </Tabs>

      {/* Toast Alert */}
      {toastMessage && (
        <Alert
          severity={toastMessage.type}
          onClose={() => setToastMessage(null)}
          sx={{ mb: 3, borderRadius: 2 }}
        >
          {toastMessage.text}
        </Alert>
      )}

      <Box>
        <Grid container spacing={3} sx={{ mb: 4 }}>
          {/* Action Card: Check In / Out. Only on the own-attendance tab: a manager reading the team's log is not
              checking themselves in. */}
          {tab === 'mine' && (
            <Grid item xs={12} md={5}>
              <Card
                sx={{
                  borderRadius: 3,
                  border: '1px solid #e2e8f0',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.03)',
                }}
              >
                <CardContent sx={{ p: 3 }}>
                  <Typography
                    variant="subtitle2"
                    sx={{ color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}
                  >
                    Today's Attendance
                  </Typography>
                  <Typography variant="h5" fontWeight={700} sx={{ color: '#0f172a', mt: 0.5, mb: 2 }}>
                    {new Date().toLocaleDateString(undefined, {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </Typography>

                  {/* Status Banner */}
                  <Box
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      bgcolor: todayRecord?.checkOut
                        ? '#f1f5f9'
                        : todayRecord?.checkIn
                          ? '#ecfdf5'
                          : '#fffbeb',
                      border: '1px solid',
                      borderColor: todayRecord?.checkOut
                        ? '#e2e8f0'
                        : todayRecord?.checkIn
                          ? '#a7f3d0'
                          : '#fde68a',
                      mb: 2.5,
                    }}
                  >
                    <Typography
                      variant="caption"
                      fontWeight={600}
                      sx={{ color: '#475569', textTransform: 'uppercase' }}
                    >
                      Status:
                    </Typography>
                    <Typography variant="h6" fontWeight={700} sx={{ color: '#0f172a' }}>
                      {todayRecord?.checkOut
                        ? 'Completed for today'
                        : todayRecord?.checkIn
                          ? 'Clocked In'
                          : 'Not Checked In'}
                    </Typography>
                    {todayRecord?.checkIn && (
                      <Typography variant="caption" sx={{ color: '#059669', display: 'block', mt: 0.5 }}>
                        Check In: {new Date(todayRecord.checkIn).toLocaleTimeString()}
                      </Typography>
                    )}
                    {todayRecord?.checkOut && (
                      <Typography variant="caption" sx={{ color: '#64748b', display: 'block' }}>
                        Check Out: {new Date(todayRecord.checkOut).toLocaleTimeString()}
                      </Typography>
                    )}
                    {todayRecord?.checkIn && (
                      <Typography
                        variant="caption"
                        data-testid="workforce.today-location"
                        sx={{
                          color: fixQuality(todayRecord.accuracyM) === 'rough' ? '#b45309' : '#64748b',
                          display: 'block',
                          mt: 0.5,
                        }}
                      >
                        Location: {locationLabel(todayRecord)}
                      </Typography>
                    )}
                  </Box>

                  {/* Notes input */}
                  <TextField
                    fullWidth
                    size="small"
                    label="Attendance Notes (Optional)"
                    placeholder="e.g. Work from home, client visits..."
                    value={attendanceNote}
                    onChange={(e) => setAttendanceNote(e.target.value)}
                    inputProps={{ 'data-testid': 'workforce.note' }}
                    sx={{ mb: 2 }}
                  />

                  {/* P3-04 consent. Plain words, no default, and the check-in works either way. */}
                  <FormControlLabel
                    control={
                      <Checkbox
                        size="small"
                        checked={shareLocation}
                        onChange={(e) => setShareLocation(e.target.checked)}
                        disabled={Boolean(todayRecord?.checkIn)}
                        data-testid="workforce.share-location"
                      />
                    }
                    label={
                      <Typography variant="caption" sx={{ color: '#475569' }}>
                        Share my location with this check-in, so the visit can be verified. Your browser will
                        ask for permission. You can check in without it.
                      </Typography>
                    }
                    sx={{ mb: 1.5, alignItems: 'flex-start' }}
                  />

                  {/* Buttons */}
                  <Stack direction="row" spacing={2}>
                    <Button
                      fullWidth
                      variant="contained"
                      color="success"
                      disabled={Boolean(todayRecord?.checkIn) || checkInMutation.isPending}
                      onClick={() => checkInMutation.mutate(attendanceNote || undefined)}
                      data-testid="workforce.check-in"
                      sx={{ py: 1.2, fontWeight: 600, textTransform: 'none', borderRadius: 2 }}
                    >
                      {checkInMutation.isPending ? (
                        <CircularProgress size={20} color="inherit" />
                      ) : (
                        'Check In'
                      )}
                    </Button>
                    <Button
                      fullWidth
                      variant="contained"
                      color="warning"
                      disabled={
                        !todayRecord?.checkIn || Boolean(todayRecord?.checkOut) || checkOutMutation.isPending
                      }
                      onClick={() => checkOutMutation.mutate(attendanceNote || undefined)}
                      data-testid="workforce.check-out"
                      sx={{ py: 1.2, fontWeight: 600, textTransform: 'none', borderRadius: 2 }}
                    >
                      {checkOutMutation.isPending ? (
                        <CircularProgress size={20} color="inherit" />
                      ) : (
                        'Check Out'
                      )}
                    </Button>
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          )}

          {/* Attendance log */}
          <Grid item xs={12} md={tab === 'mine' ? 7 : 12}>
            <Card sx={{ borderRadius: 3, border: '1px solid #e2e8f0', boxShadow: 'none', height: '100%' }}>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" fontWeight={600} sx={{ color: '#0f172a', mb: 2 }}>
                  {tab === 'mine' ? 'My attendance' : 'Team attendance'}
                </Typography>
                <DataTable<AttendanceRecord>
                  dataTestId={tab === 'mine' ? 'workforce.table-mine' : 'workforce.table-team'}
                  loading={attendanceLogQuery.isLoading}
                  data={attendanceLogQuery.data || []}
                  keyExtractor={(row) => row.id}
                  emptyMessage="No attendance records logged yet."
                  columns={attendanceColumns}
                />
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      </Box>
    </Box>
  );
}
