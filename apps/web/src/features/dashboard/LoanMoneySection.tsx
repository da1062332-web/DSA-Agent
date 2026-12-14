// The loan side of the finance dashboard: what banking partners approved, what was paid to borrowers, and which payouts
// have earned no commission yet.
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Grid,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { apiFetch } from '../../api/client';
import { LenderName } from '../../shell/display';
import { GuardedRouterLink as RouterLink } from '../../shell/GuardedRouterLink';
import { fetchCalculations, fetchCommissionPlans } from '../commission/api';
import type { CommissionCalculation } from '../commission/types';
import type { DisbursementTranche, Sanction } from '../sanctions/types';
import { KpiMetricCard } from './components/KpiMetricCard';
import { summariseLoanMoney, type MissingReason } from './loan-money';

/** The most the approval and payout lists return in one call. */
const LIST_LIMIT = 200;

/** The list shows the amount in full: it is typed into the commission form. */
const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

const NEXT_STEP: Record<MissingReason, string> = {
  WAITING_FOR_CHECK: 'Waiting for the payout to be checked',
  NO_ACTIVE_PLAN: 'This banking partner has no active commission plan',
  NOT_CALCULATED: 'Commission not calculated yet',
};

async function allCalculations(): Promise<CommissionCalculation[]> {
  const all: CommissionCalculation[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetchCalculations({ limit: LIST_LIMIT, cursor });
    all.push(...page.data);
    cursor = page.meta?.nextCursor ?? undefined;
  } while (cursor);
  return all;
}

async function fetchLoanMoney() {
  const [sanctions, tranches, calculations, plans] = await Promise.all([
    apiFetch<{ data: Sanction[] }>('/v1/sanctions', { query: { limit: LIST_LIMIT } }),
    apiFetch<{ data: DisbursementTranche[] }>('/v1/disbursements', { query: { limit: LIST_LIMIT } }),
    allCalculations(),
    fetchCommissionPlans({ limit: LIST_LIMIT }),
  ]);
  return {
    summary: summariseLoanMoney({
      sanctions: sanctions.data,
      tranches: tranches.data,
      calculations,
      plans: plans.data,
    }),
    cutOff: sanctions.data.length >= LIST_LIMIT || tranches.data.length >= LIST_LIMIT,
  };
}

export function LoanMoneySection() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['finance-dashboard-loans'],
    queryFn: fetchLoanMoney,
  });
  const summary = data?.summary;
  const rows = summary?.withoutCommission ?? [];
  const card = { isLoading, isError };

  return (
    <Box sx={{ mb: 2.5 }} data-testid="finance.loans">
      <Stack direction="row" spacing={1.5} alignItems="baseline" sx={{ mb: 1.5 }}>
        <Typography variant="h6" fontWeight={700}>
          Loans and commission
        </Typography>
        <Typography variant="caption" color="text.secondary">
          All dates
        </Typography>
      </Stack>

      {data?.cutOff && (
        <Alert severity="info" sx={{ mb: 1.5 }}>
          These figures cover the latest {LIST_LIMIT} approvals and payouts only.
        </Alert>
      )}

      <Grid container spacing={2.5} sx={{ mb: 2.5 }}>
        <Grid item xs={12} sm={6} md={3}>
          <KpiMetricCard
            {...card}
            title="Approved Loan Amount"
            value={summary?.approved}
            format="currency"
            subtitle="Current loan approvals"
            status="primary"
            to="/sanctions"
            dataTestId="finance.loans-approved"
          />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <KpiMetricCard
            {...card}
            title="Paid Out to Borrowers"
            value={summary?.paidOut}
            format="currency"
            subtitle="Loan payouts recorded"
            status="success"
            to="/sanctions"
            dataTestId="finance.loans-paid"
          />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <KpiMetricCard
            {...card}
            title="Still to be Paid Out"
            value={summary?.toBePaidOut}
            format="currency"
            subtitle="Approved but not yet paid"
            status="info"
            to="/sanctions"
            dataTestId="finance.loans-to-pay"
          />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <KpiMetricCard
            {...card}
            title="Payouts Without Commission"
            value={summary ? rows.length : undefined}
            format="number"
            subtitle="Listed below"
            status={rows.length ? 'warning' : 'success'}
            to="/commission"
            dataTestId="finance.loans-no-commission"
          />
        </Grid>
      </Grid>

      {isError && <Alert severity="error">Unable to load loan approvals and payouts.</Alert>}

      {rows.length > 0 && (
        <Paper
          elevation={0}
          sx={{ p: 2.5, borderRadius: 2.5, border: '1px solid', borderColor: 'divider' }}
          data-testid="finance.no-commission-list"
        >
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 1,
              mb: 1.5,
            }}
          >
            <Typography variant="subtitle1" fontWeight={700}>
              Loan payouts with no commission yet
            </Typography>
            <Button size="small" component={RouterLink} to="/commission" sx={{ fontWeight: 600 }}>
              Open Commission &rarr;
            </Button>
          </Box>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  {['Paid on', 'Banking partner', 'Amount', 'Loan payout ID', 'What is needed'].map((h) => (
                    <TableCell key={h} sx={{ fontWeight: 700, fontSize: 11, textTransform: 'uppercase' }}>
                      {h}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.trancheId} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{row.disbursedOn}</TableCell>
                    <TableCell>
                      <LenderName id={row.lenderId} />
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                      {rupees.format(row.amount)}
                    </TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{row.trancheId}</TableCell>
                    <TableCell>{NEXT_STEP[row.reason]}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
    </Box>
  );
}
