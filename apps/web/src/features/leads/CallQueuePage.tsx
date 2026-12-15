// /leads/calls — the telecaller's call queue (owner: Bhushan; task P3-01). Lists the open leads the telecaller owns and those waiting in
// their telecaller queues (GET /v1/leads, API-LEAD-002, already limited to the caller's scope), in calling order: callbacks that are
// due, then new leads by priority and age, then the rest by their next follow-up. "Next lead" opens the first one; "Call" shows the number to dial (no integrated dialler) and "Log call" opens
// the call outcome dialog (API-LEAD-015) in place.
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  Stack,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { PREFERRED_LANGUAGE_LABELS, type PreferredLanguage } from '@dsa/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { hasPermission, useMe } from '../../api/useMe';
import { displayMobile } from '../../shell/display';
import { PageHeader } from '../../ui';
import { fetchLeads } from './api';
import { fetchMyEntries } from './calling-api';
import { CallLeadDialog, CallOutcomeDialog } from './TelecallerActions';
import { ToCallPanel } from './ToCallPanel';
import type { LeadResource } from './types';

const OPEN_STATES = ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'];
const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const HIDE_SMALL = { display: { xs: 'none', md: 'table-cell' } } as const;
/** The action column stays pinned at the right edge while the other columns scroll under it on narrow screens. */
const PINNED_RIGHT = {
  position: 'sticky',
  right: 0,
  zIndex: 1,
  backgroundColor: 'background.paper',
  boxShadow: 'inset 1px 0 0 rgba(15, 23, 42, 0.08)',
} as const;
/** CONTACT_ATTEMPTED -> "Contact attempted". */
const stateLabel = (state: string) => {
  const words = state.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Calling order. Bucket 0: a callback that is due now or overdue (earliest first). Bucket 1: a NEW lead never called (HIGH priority
 * first, then the best score (P4-02), then oldest). Bucket 2: everything else (earliest follow-up first; no follow-up last, then oldest).
 */
export function orderCallQueue(leads: LeadResource[], now: Date): LeadResource[] {
  const t = (s: string | null) => (s ? Date.parse(s) : Number.POSITIVE_INFINITY);
  const bucket = (l: LeadResource) =>
    l.nextFollowUpAt && t(l.nextFollowUpAt) <= now.getTime()
      ? 0
      : l.state === 'NEW' && l.contactAttempts === 0
        ? 1
        : 2;
  return [...leads].sort((a, b) => {
    const ba = bucket(a);
    const bb = bucket(b);
    if (ba !== bb) return ba - bb;
    if (ba === 1) {
      const p = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
      if (p !== 0) return p;
      // P4-02: among new leads of the same priority, the best score first (unscored last).
      const s = (b.score ?? -1) - (a.score ?? -1);
      if (s !== 0) return s;
    } else {
      const f = t(a.nextFollowUpAt) - t(b.nextFollowUpAt);
      if (f !== 0 && !Number.isNaN(f)) return f;
    }
    return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });
}

/** Own leads and leads waiting in one of the caller's queues, open ones only. One marked not interested is not called again. */
export function myCallLeads(leads: LeadResource[], me: { id: string; queueIds: string[] }): LeadResource[] {
  return leads.filter(
    (l) =>
      OPEN_STATES.includes(l.state) &&
      l.enquiryOutcome !== 'NOT_INTERESTED' &&
      (l.ownerUserId === me.id || (l.ownerQueueId !== null && me.queueIds.includes(l.ownerQueueId))),
  );
}

const ist = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

export function CallQueuePage() {
  const me = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [calling, setCalling] = useState<LeadResource | null>(null);
  // The lead whose number is on screen (Call); "Log outcome" there moves it to `calling`.
  const [dialling, setDialling] = useState<LeadResource | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const leads = useQuery({
    queryKey: ['leads', 'call-queue'],
    queryFn: () => fetchLeads({ limit: 200 }),
    enabled: !!me.data,
  });

  // Calling lists: the numbers the owner gave this person. The tab opens first while there is something on it to call.
  const worksLists = hasPermission(me.data, 'calling_list.work');
  const numbers = useQuery({
    queryKey: ['calling-entries', 'OPEN'],
    queryFn: () => fetchMyEntries('OPEN'),
    enabled: worksLists,
  });
  const [chosenTab, setTab] = useState<'numbers' | 'leads' | null>(null);
  const tab = !worksLists ? 'leads' : (chosenTab ?? (numbers.data?.data.length ? 'numbers' : 'leads'));

  const now = new Date();
  const rows = me.data ? orderCallQueue(myCallLeads(leads.data?.data ?? [], me.data), now) : [];
  const next = rows[0];

  return (
    <Box>
      <PageHeader
        title="Call queue"
        subtitle="Your leads and the leads waiting in your telecaller queues, in calling order"
        actions={
          tab === 'leads' ? (
            <Button
              variant="contained"
              disabled={!next}
              onClick={() => next && navigate(`/leads/${next.id}`)}
              data-testid="leads.call-queue.next"
            >
              Next lead
            </Button>
          ) : undefined
        }
      />
      {worksLists && (
        <Tabs value={tab} onChange={(_e, v: 'numbers' | 'leads') => setTab(v)} sx={{ mb: 2 }}>
          <Tab value="numbers" label="Numbers to call" data-testid="leads.call-queue.tab-numbers" />
          <Tab value="leads" label="My leads" data-testid="leads.call-queue.tab-leads" />
        </Tabs>
      )}
      {tab === 'numbers' && <ToCallPanel />}
      {notice && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {tab === 'leads' && leads.isError && (
        <Alert severity="error">The call queue could not be loaded. Try again.</Alert>
      )}
      {/* TC-LEAD-WF2-016: the spinner shows only until the queue has its first data; once loaded and empty, the message shows. */}
      {tab === 'leads' && (me.isPending || (!!me.data && leads.isPending)) && <CircularProgress />}
      {tab === 'leads' && me.data && leads.data && rows.length === 0 && (
        <Alert severity="info" data-testid="leads.call-queue.empty">
          Nothing to call right now.
        </Alert>
      )}
      {tab === 'leads' && rows.length > 0 && (
        <Card>
          {/* Scrolls inside the card on narrow screens instead of cutting off the last column; pincode and attempts are hidden
              below 900px so the columns a telecaller needs (who, number, language, callback, action) keep their room. */}
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table
              size="small"
              data-testid="leads.call-queue.table"
              sx={{ '& td, & th': { whiteSpace: 'nowrap', px: { xs: 1.25, md: 2 } } }}
            >
              <TableHead>
                <TableRow>
                  <TableCell>Lead</TableCell>
                  <TableCell>Mobile</TableCell>
                  <TableCell>Language</TableCell>
                  <TableCell sx={HIDE_SMALL}>Pincode</TableCell>
                  <TableCell>State</TableCell>
                  <TableCell align="right" sx={HIDE_SMALL}>
                    Attempts
                  </TableCell>
                  <TableCell>Callback</TableCell>
                  <TableCell align="right" sx={{ ...PINNED_RIGHT, backgroundColor: '#F8FAFC' }}>
                    Action
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((l) => {
                  const due = l.nextFollowUpAt && Date.parse(l.nextFollowUpAt) <= now.getTime();
                  return (
                    <TableRow key={l.id} hover data-testid={`leads.call-queue.row.${l.id}`}>
                      <TableCell>
                        <Stack direction="row" spacing={1} useFlexGap alignItems="center">
                          <Typography
                            component={RouterLink}
                            to={`/leads/${l.id}`}
                            variant="body2"
                            fontWeight={600}
                            sx={{
                              color: 'primary.main',
                              textDecoration: 'none',
                              '&:hover': { textDecoration: 'underline' },
                            }}
                          >
                            {l.fullName}
                          </Typography>
                          {l.priority === 'HIGH' && <Chip size="small" color="warning" label="High" />}
                          {l.ownerQueueId && !l.ownerUserId && (
                            <Chip size="small" variant="outlined" label="In queue" />
                          )}
                        </Stack>
                      </TableCell>
                      <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {displayMobile(l.mobileMasked)}
                      </TableCell>
                      <TableCell>
                        {l.preferredLanguage
                          ? (PREFERRED_LANGUAGE_LABELS[l.preferredLanguage as PreferredLanguage] ??
                            l.preferredLanguage)
                          : '—'}
                      </TableCell>
                      <TableCell sx={HIDE_SMALL}>{l.pincode ?? '—'}</TableCell>
                      <TableCell>
                        <Chip size="small" variant="outlined" label={stateLabel(l.state)} />
                      </TableCell>
                      <TableCell align="right" sx={HIDE_SMALL}>
                        {l.contactAttempts}
                      </TableCell>
                      <TableCell>
                        {l.nextFollowUpAt ? (
                          <Typography variant="body2" color={due ? 'error.main' : 'text.primary'}>
                            {ist(l.nextFollowUpAt)}
                          </Typography>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell align="right" sx={PINNED_RIGHT}>
                        <Stack direction="row" spacing={1} useFlexGap justifyContent="flex-end">
                          <Button
                            size="small"
                            variant="contained"
                            onClick={() => setDialling(l)}
                            data-testid={`leads.call-queue.call.${l.id}`}
                          >
                            Call
                          </Button>
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => setCalling(l)}
                            data-testid={`leads.call-queue.log.${l.id}`}
                          >
                            Log call
                          </Button>
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
      {dialling && (
        <CallLeadDialog
          lead={dialling}
          open
          onClose={() => setDialling(null)}
          onLogOutcome={() => {
            setCalling(dialling);
            setDialling(null);
          }}
        />
      )}
      {calling && (
        <CallOutcomeDialog
          lead={calling}
          etag={`"${calling.lockVersion}"`}
          open
          onClose={() => setCalling(null)}
          onLogged={(result) => {
            setCalling(null);
            setNotice(
              result.callOutcome.callbackDueAt
                ? `Call logged for ${result.fullName}. Callback at ${ist(result.callOutcome.callbackDueAt)}.`
                : result.enquiryOutcome === 'NOT_INTERESTED'
                  ? `Call logged for ${result.fullName}. Not interested, so the lead is off your call queue.`
                  : `Call logged for ${result.fullName}.`,
            );
            // Show the lead as the server now has it straight away, then refresh the rest in the background.
            const { callOutcome: _logged, ...updated } = result;
            qc.setQueryData<{ data: LeadResource[]; meta: { nextCursor: string | null; limit: number } }>(
              ['leads', 'call-queue'],
              (old) =>
                old && {
                  ...old,
                  data: old.data.map((l) => (l.id === updated.id ? { ...l, ...updated } : l)),
                },
            );
            void qc.invalidateQueries({ queryKey: ['leads'] });
          }}
        />
      )}
    </Box>
  );
}
