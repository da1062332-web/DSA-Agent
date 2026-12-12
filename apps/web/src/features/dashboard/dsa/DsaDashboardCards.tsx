// P2-05 DSA dashboards (owner: Dipanshu). The three morning cards for the owner and the branch manager — funnel and conversion by
// lender, commission earned against received, turnaround in working days — with a month picker and a drill-down from the
// organisation to a branch to an RM. The API decides the scope: a branch manager only ever sees their own branches.
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  Chip,
  CircularProgress,
  Grid,
  Link,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState, type ReactNode } from 'react';
import type { CommissionGapDto, LenderFunnelDto, TurnaroundDto } from '@dsa/contracts';
import { hasPermission, useMe } from '../../../api/useMe';
import { formatInr } from '../../applications/loan-file';
import { fetchCommissionGap, fetchDrilldown, fetchLenderFunnel, fetchTurnaround, type DsaDrill } from './api';
import { STAGE_LABELS, daysText, delta, isZero, monthLabel, pctText, thisMonth } from './dsa-format';

const money = (amount: string) => formatInr(amount) || '₹0';

interface Crumb {
  branchId?: string;
  branchName?: string;
  userId?: string;
  userName?: string;
}

function CardShell(props: {
  title: string;
  testId: string;
  loading: boolean;
  error: boolean;
  children: ReactNode;
}) {
  return (
    <Paper variant="outlined" sx={{ p: 2, height: '100%', minWidth: 0 }} data-testid={props.testId}>
      <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>
        {props.title}
      </Typography>
      {props.loading ? (
        <Box sx={{ py: 3, display: 'flex', justifyContent: 'center' }}>
          <CircularProgress size={24} />
        </Box>
      ) : props.error ? (
        <Alert severity="error">This figure could not be loaded.</Alert>
      ) : (
        // A wide table scrolls inside its card on a narrow screen instead of spilling over the page.
        <Box sx={{ overflowX: 'auto', '& th': { whiteSpace: 'nowrap' } }}>{props.children}</Box>
      )}
    </Paper>
  );
}

function FunnelCard({ data }: { data: LenderFunnelDto }) {
  const c = data.totals.current;
  const p = data.totals.previous;
  const stages = [
    ['Leads', c.leads, p.leads],
    ['Logins', c.logins, p.logins],
    ['Sanctioned', c.sanctioned, p.sanctioned],
    ['Disbursed', c.disbursed, p.disbursed],
  ] as const;
  return (
    <>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        {stages.map(([label, cur, prev]) => (
          <Box key={label} data-testid={`dsaDash.funnel.${label.toLowerCase()}`}>
            <Typography variant="caption" color="text.secondary">
              {label}
            </Typography>
            <Typography variant="h6" fontWeight={700}>
              {cur}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {`${delta(cur, prev)} vs ${monthLabel(data.previousPeriod)}`}
            </Typography>
          </Box>
        ))}
      </Stack>
      {data.lenders.length === 0 ? (
        <Typography variant="body2" color="text.secondary" data-testid="dsaDash.funnel.empty">
          No banking partner cases were logged in, sanctioned or disbursed in {monthLabel(data.period)}.
        </Typography>
      ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Banking partner</TableCell>
              <TableCell align="right">Logins</TableCell>
              <TableCell align="right">Sanctioned</TableCell>
              <TableCell align="right">Disbursed</TableCell>
              <TableCell align="right">Login → sanction</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.lenders.map((l) => (
              <TableRow key={l.lenderId} data-testid={`dsaDash.funnel.lender.${l.lenderId}`}>
                <TableCell>{l.lenderName}</TableCell>
                <TableCell align="right">
                  {l.current.logins} <Prev v={l.previous.logins} />
                </TableCell>
                <TableCell align="right">
                  {l.current.sanctioned} <Prev v={l.previous.sanctioned} />
                </TableCell>
                <TableCell align="right">
                  {l.current.disbursed} <Prev v={l.previous.disbursed} />
                </TableCell>
                <TableCell align="right">{pctText(l.loginToSanctionPct)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}

const Prev = ({ v }: { v: number }) => (
  <Typography component="span" variant="caption" color="text.secondary">
    ({v})
  </Typography>
);

function CommissionCard({ data }: { data: CommissionGapDto }) {
  const t = data.totals;
  return (
    <>
      <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <Figure label="Earned" value={money(t.earned.amount)} testId="dsaDash.commission.earned" />
        <Figure label="Received" value={money(t.received.amount)} testId="dsaDash.commission.received" />
        {!isZero(t.excess.amount) ? (
          <Figure
            label="Received over earned"
            value={money(t.excess.amount)}
            testId="dsaDash.commission.excess"
          />
        ) : (
          <Figure label="Short" value={money(t.shortfall.amount)} testId="dsaDash.commission.short" />
        )}
      </Stack>
      {data.unmatchedReceived && !isZero(data.unmatchedReceived.amount) && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          {money(data.unmatchedReceived.amount)} of the money received is not yet matched to a file, so it is
          not shown under a branch or RM.
        </Typography>
      )}
      {data.lenders.length === 0 ? (
        <Typography variant="body2" color="text.secondary" data-testid="dsaDash.commission.empty">
          No commission was earned or received in {monthLabel(data.period)}.
        </Typography>
      ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Banking partner</TableCell>
              <TableCell align="right">Earned</TableCell>
              <TableCell align="right">Received</TableCell>
              <TableCell align="right">Short</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.lenders.map((l) => (
              <TableRow key={l.lenderId} data-testid={`dsaDash.commission.lender.${l.lenderId}`}>
                <TableCell>{l.lenderName}</TableCell>
                <TableCell align="right">{money(l.earned.amount)}</TableCell>
                <TableCell align="right">{money(l.received.amount)}</TableCell>
                <TableCell align="right">{money(l.shortfall.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
        {data.months.map((m) => (
          <Chip
            key={m.period}
            size="small"
            variant={m.period === data.period ? 'filled' : 'outlined'}
            label={`${monthLabel(m.period)}: ${money(m.earned.amount)} / ${money(m.received.amount)}`}
          />
        ))}
      </Stack>
    </>
  );
}

function TurnaroundCard({ data }: { data: TurnaroundDto }) {
  return (
    <>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Stage</TableCell>
            <TableCell align="right">Files</TableCell>
            <TableCell align="right">Average</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.stages.map((s) => (
            <TableRow key={s.stage} data-testid={`dsaDash.tat.${s.stage}`}>
              <TableCell>
                {STAGE_LABELS[s.stage]}
                {s.lenders.length > 0 && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {s.lenders.map((l) => `${l.lenderName} ${daysText(l.averageWorkingDays)}`).join(' · ')}
                  </Typography>
                )}
              </TableCell>
              <TableCell align="right">{s.count}</TableCell>
              <TableCell align="right">{daysText(s.averageWorkingDays)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        {data.calendar.source === 'DEFAULT'
          ? 'Working days from the default bank calendar: Sundays, the 2nd and 4th Saturdays and national holidays are not counted.'
          : `Working days from the calendar “${data.calendar.name}”: closed days and its holidays are not counted.`}
      </Typography>
    </>
  );
}

const Figure = (p: { label: string; value: string; testId: string }) => (
  <Box data-testid={p.testId}>
    <Typography variant="caption" color="text.secondary">
      {p.label}
    </Typography>
    <Typography variant="h6" fontWeight={700}>
      {p.value}
    </Typography>
  </Box>
);

function Drilldown(props: {
  drill: DsaDrill;
  onPick: (id: string, name: string, level: 'BRANCH' | 'USER') => void;
}) {
  const q = useInfiniteQuery({
    queryKey: ['dsa-dashboard', 'drilldown', props.drill],
    queryFn: ({ pageParam }) => fetchDrilldown(props.drill, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.data) ?? [];
  if (props.drill.userId) return null;
  return (
    <CardShell title="Drill down" testId="dsaDash.drilldown" loading={q.isLoading} error={q.isError}>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Nothing to show below this level.
        </Typography>
      ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>
                {rows.some((r) => r.level === 'USER')
                  ? 'RM'
                  : rows.some((r) => r.level === 'BRANCH') || !props.drill.branchId
                    ? 'Branch'
                    : 'RM'}
              </TableCell>
              <TableCell align="right">Leads</TableCell>
              <TableCell align="right">Logins</TableCell>
              <TableCell align="right">Sanctioned</TableCell>
              <TableCell align="right">Disbursed</TableCell>
              <TableCell align="right">Earned</TableCell>
              <TableCell align="right">Received</TableCell>
              <TableCell align="right">Login → sanction</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id} hover>
                <TableCell>
                  {r.level === 'UNASSIGNED' ? (
                    // What no listed branch or RM holds; nothing below it to open.
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      fontStyle="italic"
                      data-testid="dsaDash.drill.unassigned"
                    >
                      {r.name}
                    </Typography>
                  ) : (
                    <Link
                      component="button"
                      onClick={() => props.onPick(r.id, r.name, r.level === 'BRANCH' ? 'BRANCH' : 'USER')}
                      data-testid={`dsaDash.drill.${r.id}`}
                    >
                      {r.name}
                    </Link>
                  )}
                </TableCell>
                <TableCell align="right">{r.leads}</TableCell>
                <TableCell align="right">{r.logins}</TableCell>
                <TableCell align="right">{r.sanctioned}</TableCell>
                <TableCell align="right">{r.disbursed}</TableCell>
                <TableCell align="right">{money(r.earned.amount)}</TableCell>
                <TableCell align="right">{money(r.received.amount)}</TableCell>
                <TableCell align="right">{daysText(r.loginToSanctionAverageWorkingDays)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {q.hasNextPage && (
        <Button
          size="small"
          sx={{ mt: 1 }}
          onClick={() => void q.fetchNextPage()}
          data-testid="dsaDash.drill.more"
        >
          Show more
        </Button>
      )}
    </CardShell>
  );
}

/** The cards, or nothing for a user who cannot read reports. */
export function DsaDashboardCards() {
  const me = useMe();
  const [period, setPeriod] = useState(() => thisMonth());
  const [crumb, setCrumb] = useState<Crumb>({});
  const allowed = ['report.read', 'report.manage', 'config.manage'].some((c) => hasPermission(me.data, c));
  const drill: DsaDrill = { period, branchId: crumb.branchId, userId: crumb.userId };
  const funnel = useQuery({
    queryKey: ['dsa-dashboard', 'funnel', drill],
    queryFn: () => fetchLenderFunnel(drill),
    enabled: allowed,
  });
  const commission = useQuery({
    queryKey: ['dsa-dashboard', 'commission', drill],
    queryFn: () => fetchCommissionGap(drill),
    enabled: allowed,
  });
  const tat = useQuery({
    queryKey: ['dsa-dashboard', 'tat', drill],
    queryFn: () => fetchTurnaround(drill),
    enabled: allowed,
  });
  if (!allowed) return null;

  const pick = (id: string, name: string, level: 'BRANCH' | 'USER') =>
    setCrumb((c) =>
      level === 'BRANCH' ? { branchId: id, branchName: name } : { ...c, userId: id, userName: name },
    );

  return (
    <Box sx={{ mb: 2.5 }} data-testid="dsaDash">
      <Stack
        direction="row"
        spacing={2}
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        useFlexGap
        sx={{ mb: 1.5 }}
      >
        <Breadcrumbs>
          <Link component="button" onClick={() => setCrumb({})} data-testid="dsaDash.crumb.org">
            {funnel.data?.scope.level === 'BRANCH' && !crumb.branchId ? 'My branches' : 'Organisation'}
          </Link>
          {crumb.branchId && (
            <Link
              component="button"
              onClick={() => setCrumb({ branchId: crumb.branchId, branchName: crumb.branchName })}
              data-testid="dsaDash.crumb.branch"
            >
              {crumb.branchName}
            </Link>
          )}
          {crumb.userId && <Typography color="text.primary">{crumb.userName}</Typography>}
        </Breadcrumbs>
        <TextField
          type="month"
          size="small"
          label="Month"
          value={period}
          onChange={(e) => e.target.value && setPeriod(e.target.value)}
          inputProps={{ 'data-testid': 'dsaDash.month', max: thisMonth() }}
          InputLabelProps={{ shrink: true }}
        />
      </Stack>
      <Grid container spacing={2}>
        <Grid item xs={12} lg={6}>
          <CardShell
            title="Funnel by banking partner"
            testId="dsaDash.funnel"
            loading={funnel.isLoading}
            error={funnel.isError}
          >
            {funnel.data && <FunnelCard data={funnel.data} />}
          </CardShell>
        </Grid>
        <Grid item xs={12} lg={6}>
          <CardShell
            title="Commission earned vs received"
            testId="dsaDash.commission"
            loading={commission.isLoading}
            error={commission.isError}
          >
            {commission.data && <CommissionCard data={commission.data} />}
          </CardShell>
        </Grid>
        <Grid item xs={12} lg={6}>
          <CardShell title="Turnaround time" testId="dsaDash.tat" loading={tat.isLoading} error={tat.isError}>
            {tat.data && <TurnaroundCard data={tat.data} />}
          </CardShell>
        </Grid>
        {/* Eight columns: the drill-down takes the full row. */}
        <Grid item xs={12}>
          <Drilldown drill={drill} onPick={pick} />
        </Grid>
      </Grid>
    </Box>
  );
}
