// F-01 tax on partner payouts, on the payouts screen: each line's gross, GST, TDS and net in the review dialog, and the quarter's
// TDS register download for the accountant (invoice.view and export.run).
import React from 'react';
import {
  Alert,
  Box,
  Button,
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
import { apiDownload, errorText } from '../../api/client';
import type { PayoutRequest } from './types';

const rupees = (v: string | undefined) =>
  `₹${Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

const BASIS: Record<string, string> = {
  STANDARD: 'Standard rate',
  NO_PAN: 'No operative PAN',
  LOWER_DEDUCTION: 'Lower-deduction certificate',
  BELOW_THRESHOLD: 'Below yearly threshold',
};

export function PayoutTaxLines({ payout }: { payout: PayoutRequest }) {
  const lines = payout.lines ?? [];
  if (lines.length === 0) return null;
  return (
    <Box data-testid="payouts.tax-lines" sx={{ mb: 2 }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Payable</TableCell>
            <TableCell align="right">Gross</TableCell>
            <TableCell align="right">GST</TableCell>
            <TableCell align="right">TDS</TableCell>
            <TableCell align="right">Net</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell>{l.payableId}</TableCell>
              <TableCell align="right">{rupees(l.tax?.gross ?? l.amount)}</TableCell>
              <TableCell align="right">{rupees(l.tax?.gstAmount)}</TableCell>
              <TableCell align="right" title={l.tax ? BASIS[l.tax.tdsBasis] : 'No tax line (before F-01)'}>
                {rupees(l.tax?.tdsAmount)}
                {l.tax && (
                  <Typography variant="caption" display="block" color="text.secondary">
                    {(l.tax.tdsRateBps / 100).toFixed(2)}% · {BASIS[l.tax.tdsBasis]}
                  </Typography>
                )}
              </TableCell>
              <TableCell align="right">
                <strong>{rupees(l.tax?.net ?? l.amount)}</strong>
              </TableCell>
            </TableRow>
          ))}
          <TableRow>
            <TableCell>
              <strong>Total</strong>
            </TableCell>
            <TableCell align="right">{rupees(payout.grossTotal ?? payout.total)}</TableCell>
            <TableCell align="right">{rupees(payout.gstTotal)}</TableCell>
            <TableCell align="right">{rupees(payout.tdsTotal)}</TableCell>
            <TableCell align="right" data-testid="payouts.tax-lines.net">
              <strong>{rupees(payout.total)}</strong>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Typography variant="caption" color="text.secondary">
        The bank file pays the net: gross plus GST less TDS.
      </Typography>
    </Box>
  );
}

/** The Indian financial-year quarters to offer: this one and the seven before it. `2026-Q3` is October to December 2026. */
export function recentQuarters(now: Date, count = 8): string[] {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const month = ist.getUTCMonth() + 1;
  let fyStart = month >= 4 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  let q = month >= 4 ? Math.floor((month - 4) / 3) + 1 : 4;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${fyStart}-Q${q}`);
    q -= 1;
    if (q === 0) {
      q = 4;
      fyStart -= 1;
    }
  }
  return out;
}

export function quarterLabel(value: string): string {
  const start = Number(value.slice(0, 4));
  const q = Number(value.slice(6));
  const months = ['April to June', 'July to September', 'October to December', 'January to March'][q - 1];
  const year = q === 4 ? start + 1 : start;
  return `FY ${start}-${String((start + 1) % 100).padStart(2, '0')} Q${q} (${months} ${year})`;
}

export function TdsRegisterDownload() {
  const quarters = React.useMemo(() => recentQuarters(new Date()), []);
  const [quarter, setQuarter] = React.useState(quarters[0]!);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiDownload(`/v1/finance/tds-register?quarter=${quarter}`, `tds-register-${quarter}.csv`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box data-testid="payouts.tds-register">
      <Typography variant="subtitle2" fontWeight={700} gutterBottom>
        TDS register
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        TDS deducted from partner payouts paid in a quarter: partner, masked PAN, payment date, gross, rate
        and TDS, for the quarterly return.
      </Typography>
      {error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      <Stack direction="row" spacing={1} alignItems="center">
        <TextField
          select
          size="small"
          label="Quarter"
          value={quarter}
          onChange={(e) => setQuarter(e.target.value)}
          inputProps={{ 'data-testid': 'payouts.tds-register.quarter' }}
          sx={{ minWidth: { xs: 0, sm: 320 }, width: { xs: '100%', sm: 'auto' } }}
        >
          {quarters.map((q) => (
            <MenuItem key={q} value={q}>
              {quarterLabel(q)}
            </MenuItem>
          ))}
        </TextField>
        <Button
          variant="outlined"
          onClick={download}
          disabled={busy}
          data-testid="payouts.tds-register.download"
        >
          Download CSV
        </Button>
      </Stack>
    </Box>
  );
}
