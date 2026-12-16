// Settings > Telephony (task P4-14, owner: Bhushan): which phone rings when a user presses Call. An administrator (settings.manage or
// config.manage) picks a user and types the number; it is saved with If-Match (0 for a new mapping) and read back masked only. Two active
// users cannot share a phone. The provider itself (Exotel or the sandbox mock) is set up in Integrations as TELEPHONY.CALL.
import {
  Alert,
  Box,
  Button,
  Chip,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import type { AgentNumberDto } from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { ApiError, plainErrorMessage } from '../../api/client';
import { UserName } from '../../shell/display';
import { UserSelect } from '../../shell/selectors';
import { DetailCard, PageHeader } from '../../ui';
import { listAgentNumbers, putAgentNumber, toE164 } from './api';

const QUERY_KEY = ['telephony', 'agent-numbers'];

/** Every problem with the form, so the administrator sees them all at once. */
export function agentFormProblems(userId: string | null, phone: string): string[] {
  const problems: string[] = [];
  if (!userId) problems.push('Pick the user whose phone this is.');
  if (!toE164(phone)) problems.push('Enter a mobile number such as 98765 43210 or +91 98765 43210.');
  return problems;
}

/** What the administrator is told after saving: an inactive phone does not ring, so it must not be described as ringing. */
export const savedMessage = (dto: Pick<AgentNumberDto, 'numberMasked' | 'status'>): string =>
  dto.status === 'ACTIVE'
    ? `Saved: calls for this user now ring ${dto.numberMasked}.`
    : `Saved: ${dto.numberMasked} is inactive, so this user cannot place calls.`;

export function TelephonySettingsPage() {
  const qc = useQueryClient();
  const numbers = useQuery({ queryKey: QUERY_KEY, queryFn: listAgentNumbers });
  const [userId, setUserId] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [shown, setShown] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const existing = (id: string | null): AgentNumberDto | undefined =>
    numbers.data?.data.find((n) => n.userId === id);
  const problems = agentFormProblems(userId, phone);

  const save = useMutation({
    mutationFn: () => putAgentNumber(userId!, toE164(phone)!, status, existing(userId)?.lockVersion ?? 0),
    onSuccess: (dto) => {
      setSaved(savedMessage(dto));
      setPhone('');
      setShown(false);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      void qc.invalidateQueries({ queryKey: ['telephony', 'me'] });
    },
  });

  const edit = (n: AgentNumberDto) => {
    setUserId(n.userId);
    setStatus(n.status);
    setPhone('');
    setSaved(null);
  };

  return (
    <Box sx={{ p: { xs: 0, md: 3 } }}>
      <PageHeader
        title="Telephony"
        subtitle="The phone each user takes calls on. Pressing Call on a lead or customer rings this phone first, then connects the customer."
      />
      <Alert severity="info" sx={{ mb: 2 }}>
        The calling provider is set up in <RouterLink to="/integrations">Integrations</RouterLink> as
        Telephony (TELEPHONY.CALL).
      </Alert>

      <DetailCard title="Set a user's phone" dataTestId="telephony.settings.form">
        <Stack spacing={2} sx={{ maxWidth: 520 }}>
          <UserSelect
            value={userId}
            onChange={(v) => {
              setUserId(v);
              setStatus(existing(v)?.status ?? 'ACTIVE');
              setSaved(null);
            }}
            label="User"
            data-testid="telephony.settings.user"
          />
          {userId && existing(userId) && (
            <Typography variant="body2" color="text.secondary">
              Currently {existing(userId)!.numberMasked}. Type the new number to change it.
            </Typography>
          )}
          <TextField
            label="Mobile number"
            size="small"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputProps={{ 'data-testid': 'telephony.settings.phone', inputMode: 'tel', autoComplete: 'off' }}
          />
          <TextField
            select
            size="small"
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}
            inputProps={{ 'data-testid': 'telephony.settings.status' }}
          >
            <MenuItem value="ACTIVE">Active: rings for this user's calls</MenuItem>
            <MenuItem value="INACTIVE">Inactive: the user cannot place calls</MenuItem>
          </TextField>
          {shown && problems.length > 0 && (
            <Alert severity="warning" data-testid="telephony.settings.problems">
              {problems.map((p) => (
                <div key={p}>{p}</div>
              ))}
            </Alert>
          )}
          {save.isError && (
            <Alert severity="error" data-testid="telephony.settings.error">
              {save.error instanceof ApiError
                ? save.error.details.some((d) => (d as { issue?: string }).issue === 'NUMBER_IN_USE')
                  ? 'Another active user already has this number.'
                  : plainErrorMessage(save.error.code, save.error.message)
                : 'The number could not be saved.'}
            </Alert>
          )}
          {saved && (
            <Alert severity="success" data-testid="telephony.settings.saved">
              {saved}
            </Alert>
          )}
          <Box>
            <Button
              variant="contained"
              data-testid="telephony.settings.save"
              disabled={save.isPending}
              onClick={() => {
                setShown(true);
                setSaved(null);
                if (problems.length === 0) save.mutate();
              }}
            >
              Save
            </Button>
          </Box>
        </Stack>
      </DetailCard>

      <DetailCard title="Phones on file" dataTestId="telephony.settings.list">
        {numbers.isError ? (
          <Alert severity="warning">The phones could not be loaded.</Alert>
        ) : (numbers.data?.data.length ?? 0) === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {numbers.isLoading ? 'Loading…' : 'No phones set yet.'}
          </Typography>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>User</TableCell>
                <TableCell>Phone</TableCell>
                <TableCell>Status</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {numbers.data!.data.map((n) => (
                <TableRow key={n.id} data-testid={`telephony.settings.row.${n.userId}`}>
                  <TableCell>
                    <UserName id={n.userId} />
                  </TableCell>
                  <TableCell>{n.numberMasked}</TableCell>
                  <TableCell>
                    <Chip size="small" label={n.status === 'ACTIVE' ? 'Active' : 'Inactive'} />
                  </TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      data-testid={`telephony.settings.edit.${n.userId}`}
                      onClick={() => edit(n)}
                    >
                      Change
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DetailCard>
    </Box>
  );
}
