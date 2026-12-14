// The telecaller's own calling-list numbers (API-CALL-006..008; owner: Bhushan), a tab of the Call queue. "Call" shows the number
// (audited) and "Log call" records what happened. Numbers are masked in the table.
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import type { CallingEntry, CallingEntryStatus, CallingOutcomeResult } from '@dsa/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { errorText } from '../../api/client';
import { displayMobile } from '../../shell/display';
import { fetchMyEntries, revealEntryPhone } from './calling-api';
import { EntryOutcomeDialog } from './EntryOutcomeDialog';
import { RevealNumberDialog } from './TelecallerActions';

export const ENTRY_STATUS_LABELS: Record<CallingEntryStatus, string> = {
  PENDING: 'To call',
  CALLBACK: 'Call back',
  INTERESTED: 'Interested',
  NOT_INTERESTED: 'Not interested',
  WRONG_NUMBER: 'Wrong number',
  DO_NOT_CALL: 'Do not call',
};

const ist = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

/** What the telecaller is told after saving. */
export function outcomeNotice(result: CallingOutcomeResult): string {
  if (result.status === 'INTERESTED') {
    return result.leadDuplicateFlag && result.leadDuplicateFlag !== 'NONE'
      ? `Lead created for ${result.fullName}. It looks like a duplicate of an existing record and is marked for review.`
      : `Lead created for ${result.fullName}. It is now in My leads, ready to hand over.`;
  }
  if (result.status === 'CALLBACK' && result.callbackAt) {
    return `${result.fullName}: call back at ${ist(result.callbackAt)}.`;
  }
  return `${result.fullName}: ${ENTRY_STATUS_LABELS[result.status].toLowerCase()}.`;
}

export function ToCallPanel() {
  const qc = useQueryClient();
  const [view, setView] = useState<'OPEN' | 'DONE'>('OPEN');
  const [dialling, setDialling] = useState<CallingEntry | null>(null);
  const [logging, setLogging] = useState<CallingEntry | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const entries = useQuery({
    queryKey: ['calling-entries', view],
    queryFn: () => fetchMyEntries(view),
  });
  const rows = entries.data?.data ?? [];
  const now = Date.now();

  return (
    <Box>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={view}
        onChange={(_e, v: 'OPEN' | 'DONE' | null) => v && setView(v)}
        sx={{ mb: 2 }}
        aria-label="Numbers to show"
      >
        <ToggleButton value="OPEN" data-testid="leads.to-call.open">
          To call
        </ToggleButton>
        <ToggleButton value="DONE" data-testid="leads.to-call.done">
          Done
        </ToggleButton>
      </ToggleButtonGroup>
      {notice && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {entries.isError && <Alert severity="error">{errorText(entries.error)}</Alert>}
      {entries.isPending && <CircularProgress />}
      {entries.data && rows.length === 0 && (
        <Alert severity="info" data-testid="leads.to-call.empty">
          {view === 'OPEN' ? 'No numbers to call right now.' : 'No outcomes recorded yet.'}
        </Alert>
      )}
      {rows.length > 0 && (
        <Card>
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table
              size="small"
              data-testid="leads.to-call.table"
              sx={{ '& td, & th': { whiteSpace: 'nowrap', px: { xs: 1.25, md: 2 } } }}
            >
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Mobile</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Callback</TableCell>
                  <TableCell align="right">{view === 'OPEN' ? 'Action' : 'Lead'}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((e) => (
                  <TableRow key={e.id} hover data-testid={`leads.to-call.row.${e.id}`}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {e.fullName}
                      </Typography>
                      {e.note && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {e.note}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {displayMobile(e.mobileMasked)}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" variant="outlined" label={ENTRY_STATUS_LABELS[e.status]} />
                    </TableCell>
                    <TableCell>
                      {e.callbackAt ? (
                        <Typography
                          variant="body2"
                          color={Date.parse(e.callbackAt) <= now ? 'error.main' : 'text.primary'}
                        >
                          {ist(e.callbackAt)}
                        </Typography>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {view === 'OPEN' ? (
                        <Stack direction="row" spacing={1} useFlexGap justifyContent="flex-end">
                          <Button
                            size="small"
                            variant="contained"
                            onClick={() => setDialling(e)}
                            data-testid={`leads.to-call.call.${e.id}`}
                          >
                            Call
                          </Button>
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => setLogging(e)}
                            data-testid={`leads.to-call.log.${e.id}`}
                          >
                            Log call
                          </Button>
                        </Stack>
                      ) : e.leadId ? (
                        <Button size="small" component={RouterLink} to={`/leads/${e.leadId}`}>
                          Open lead
                        </Button>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      {dialling && (
        <RevealNumberDialog
          id={dialling.id}
          name={dialling.fullName}
          open
          reveal={() => revealEntryPhone(dialling.id)}
          hint="Dial from your phone. When the call ends, log what happened."
          onClose={() => setDialling(null)}
          onLogOutcome={() => {
            setLogging(dialling);
            setDialling(null);
          }}
        />
      )}
      {logging && (
        <EntryOutcomeDialog
          entry={logging}
          onClose={() => setLogging(null)}
          onLogged={(result) => {
            setLogging(null);
            setNotice(outcomeNotice(result));
            void qc.invalidateQueries({ queryKey: ['calling-entries'] });
            void qc.invalidateQueries({ queryKey: ['leads'] });
          }}
        />
      )}
    </Box>
  );
}
