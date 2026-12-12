// P4-12 support desk pages (owner: Dipanshu).
//   /support        My tickets: what I reported, its status, SLA and root cause; a general report from here.
//   /support-desk   The queue (support_ticket.manage): most urgent first, filters, assign, reprioritise, move, resolve with a root
//                   cause; the SLA hours per priority.
// ?ticket=<id> highlights one ticket (the link in the "resolved" and "SLA missed" notifications).
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import {
  SUPPORT_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  type SupportPriority,
  type SupportSlaSettings,
  type SupportTicketStatus,
} from '@dsa/contracts';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { PageContainer, PageHeader } from '../../ui';
import { useTypingGuard } from '../lenders/typing-guard';
import { useSaveSla, useSlaSettings, useTickets } from './api';
import { ReportProblemButton } from './ReportProblemButton';
import { STATUS_LABELS } from './support';
import { TicketTable } from './TicketTable';

export function MyTicketsPage() {
  const { ticketId } = useParams();
  const [params] = useSearchParams();
  const highlight = ticketId ?? params.get('ticket');
  const tickets = useTickets({ mine: true });
  return (
    <PageContainer>
      <PageHeader
        title="My support tickets"
        subtitle="Problems you reported to the support desk"
        actions={<ReportProblemButton referenceType="GENERAL" variant="contained" label="Report a problem" />}
        dataTestId="support.mine"
      />
      <Card variant="outlined">
        <CardContent>
          {tickets.isError && <Alert severity="error">{errorText(tickets.error)}</Alert>}
          {tickets.data && <TicketTable tickets={tickets.data.data} manage={false} highlight={highlight} />}
        </CardContent>
      </Card>
    </PageContainer>
  );
}

export function SupportDeskPage() {
  const me = useMe();
  const { ticketId } = useParams();
  const [params] = useSearchParams();
  const manage = hasPermission(me.data, 'support_ticket.manage');
  // A ticket opened from a notification may be in any status: start with all of them then.
  const highlight = ticketId ?? params.get('ticket');
  const [status, setStatus] = useState<SupportTicketStatus | ''>(highlight ? '' : 'OPEN');
  const [priority, setPriority] = useState<SupportPriority | ''>('');
  const [breached, setBreached] = useState(false);
  const tickets = useTickets({ status, priority, breached }, manage);
  return (
    <PageContainer>
      <PageHeader
        title="Support desk"
        subtitle="Problems staff reported, most urgent first"
        dataTestId="support.desk"
      />
      <Stack spacing={2}>
        <Card variant="outlined">
          <CardContent>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              sx={{ mb: 2 }}
              alignItems={{ sm: 'center' }}
            >
              <TextField
                select
                size="small"
                label="Status"
                value={status}
                onChange={(e) => setStatus(e.target.value as SupportTicketStatus | '')}
                sx={{ minWidth: 160 }}
                SelectProps={{ displayEmpty: true }}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'data-testid': 'support.filter.status' }}
              >
                <MenuItem value="">All</MenuItem>
                {SUPPORT_TICKET_STATUSES.map((s) => (
                  <MenuItem key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label="Priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as SupportPriority | '')}
                sx={{ minWidth: 140 }}
                SelectProps={{ displayEmpty: true }}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'data-testid': 'support.filter.priority' }}
              >
                <MenuItem value="">All</MenuItem>
                {SUPPORT_PRIORITIES.map((p) => (
                  <MenuItem key={p} value={p}>
                    {p}
                  </MenuItem>
                ))}
              </TextField>
              <FormControlLabel
                control={
                  <Switch
                    checked={breached}
                    onChange={(e) => setBreached(e.target.checked)}
                    inputProps={{ 'data-testid': 'support.filter.breached' } as never}
                  />
                }
                label="Overdue only"
              />
            </Stack>
            {tickets.isError && <Alert severity="error">{errorText(tickets.error)}</Alert>}
            {tickets.data && (
              <TicketTable tickets={tickets.data.data} manage highlight={highlight} meId={me.data?.id} />
            )}
          </CardContent>
        </Card>
        <SlaSettingsCard />
      </Stack>
    </PageContainer>
  );
}

function SlaSettingsCard() {
  const sla = useSlaSettings();
  const save = useSaveSla();
  // The boxes hold what was typed, so an emptied box stays empty (not 0) until a number is typed.
  const [text, setText] = useState<Record<SupportPriority, string> | null>(null);
  const tg = useTypingGuard();
  useEffect(() => {
    if (sla.data) {
      const h = sla.data.data.hours;
      setText({ P1: String(h.P1), P2: String(h.P2), P3: String(h.P3) });
    }
  }, [sla.data]);
  if (!text) return null;
  const hours = {
    P1: Number(text.P1),
    P2: Number(text.P2),
    P3: Number(text.P3),
  } as SupportSlaSettings['hours'];
  const invalid = SUPPORT_PRIORITIES.some(
    (p) => text[p] === '' || !Number.isInteger(hours[p]) || hours[p] < 1 || hours[p] > 720,
  );
  return (
    <Card variant="outlined" data-testid="support.sla">
      <CardContent>
        <Typography variant="subtitle1" fontWeight={600}>
          Time limit (hours)
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          How long a ticket of each priority has before it breaches. New tickets, and tickets you
          re-prioritise, use these.
        </Typography>
        {save.isError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorText(save.error)}
          </Alert>
        )}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
          {SUPPORT_PRIORITIES.map((p) => (
            <TextField
              key={p}
              size="small"
              label={`${p} (hours)`}
              required
              value={text[p]}
              onChange={tg.guard(`sla${p}`, 'integer', (v) => setText((t) => (t ? { ...t, [p]: v } : t)), {
                max: 720,
              })}
              {...tg.props(`sla${p}`, '1 to 720', text[p] === '' ? 'Required.' : undefined)}
              inputProps={{ inputMode: 'numeric', 'data-testid': `support.sla.${p}` }}
              sx={{ maxWidth: 140 }}
            />
          ))}
          <Box>
            <Button
              variant="contained"
              disabled={invalid || save.isPending}
              onClick={() => save.mutate({ etag: sla.data?.etag, hours })}
              data-testid="support.sla.save"
            >
              Save
            </Button>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}
