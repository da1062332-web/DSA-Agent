// F-03 (owner: Dipanshu): the owner's Home card of lender agreements ending in the next 60 days. Each row opens the lender, where the agreement
// is renewed. Reads GET /v1/empanelments/expiring; nothing is shown about agreements further off.
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Link,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { expiryBadge, indiaToday } from './agreement-expiry';

export interface ExpiringAgreement {
  id: string;
  lenderId: string;
  lenderName: string;
  dsaCode: string;
  validTo: string;
  daysLeft: number;
}

export const fetchExpiringAgreements = (withinDays = 60) =>
  apiFetch<{ data: ExpiringAgreement[] }>('/v1/empanelments/expiring', { query: { withinDays } });

export function ExpiringAgreementsCard() {
  const q = useQuery({
    queryKey: ['empanelments', 'expiring', 60],
    queryFn: () => fetchExpiringAgreements(60),
  });
  const rows = q.data?.data ?? [];
  const today = indiaToday();
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2.5 }} data-testid="home.expiringAgreements">
      <Typography variant="subtitle1" fontWeight={700}>
        Banking partner agreements ending in the next 60 days
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        New cases to a banking partner stop the day after its agreement ends. Renew on the banking partner page.
      </Typography>
      {q.isPending ? (
        <Box sx={{ py: 2, display: 'flex', justifyContent: 'center' }}>
          <CircularProgress size={24} />
        </Box>
      ) : q.isError ? (
        <Alert severity="error">The agreements could not be loaded.</Alert>
      ) : rows.length === 0 ? (
        <Typography variant="body2" data-testid="home.expiringAgreements.empty">
          No agreement ends in the next 60 days.
        </Typography>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Banking partner</TableCell>
                <TableCell>DSA code</TableCell>
                <TableCell>Ends on</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((a) => {
                const badge = expiryBadge({ validTo: a.validTo, status: 'ACTIVE' }, today);
                return (
                  <TableRow key={a.id} data-testid={`home.expiringAgreements.row.${a.id}`}>
                    <TableCell>
                      <Link
                        component={RouterLink}
                        to={`/lenders/${a.lenderId}`}
                        data-testid={`home.expiringAgreements.open.${a.id}`}
                      >
                        {a.lenderName}
                      </Link>
                    </TableCell>
                    <TableCell>{a.dsaCode}</TableCell>
                    <TableCell>{a.validTo}</TableCell>
                    <TableCell>
                      {badge && <Chip size="small" color={badge.color} label={badge.label} />}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      )}
    </Paper>
  );
}
