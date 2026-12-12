// apps/web/src/features/lender-cases/LenderFeesCard.tsx — owner: Devyani (P4-09).
//
// The fees a lender charges the borrower before it will look at the file — an IMD, a login fee, a processing fee.
// The case sits frozen at the bank until one is paid, and until now nothing here could show whether it had been.
//
// The card records and never collects. A DSA must not hold or route borrower loan money (RBI Digital Lending
// Directions), so there is no "pay now" control and no amount field that moves anything: every write states what
// the LENDER took and quotes the lender's own receipt reference.
//
// Overdue is the server's judgement, shown as it arrives. The API decides it on calendar days; recomputing it here
// from the browser's clock is how the same row ends up amber for one user and not for another.
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import React, { useCallback, useEffect, useState } from 'react';
import { AppCard } from '../../ui';
import { NotSet } from '../../ui/NotSet';
import {
  feesApi,
  type LenderFee,
  type LenderFeeMode,
  type LenderFeeStatus,
  type LenderFeeType,
} from './fees-api';
import { feeNeedsDate, feeStatusColour, feeWhenLabel, formatFeeAmount, overdueFeeCount } from './fees-view';

interface Props {
  caseId: string;
  canEdit: boolean;
}

const FEE_TYPES: LenderFeeType[] = ['IMD', 'PROCESSING', 'LOGIN', 'OTHER'];
const FEE_MODES: LenderFeeMode[] = ['CHEQUE', 'ONLINE', 'DD', 'CASH_AT_BANK', 'OTHER'];

const readable = (value: string): string =>
  value
    .split('_')
    .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
    .join(' ');

/** What a row is being moved to, while its date is still being typed. */
interface Settling {
  feeId: string;
  status: LenderFeeStatus;
  paidOn: string;
}

export const LenderFeesCard: React.FC<Props> = ({ caseId, canEdit }) => {
  const [fees, setFees] = useState<LenderFee[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [feeType, setFeeType] = useState<LenderFeeType>('IMD');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<LenderFeeMode | ''>('');
  const [receiptRef, setReceiptRef] = useState('');
  const [settling, setSettling] = useState<Settling | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setFees((await feesApi.list(caseId)).data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the banking partner fees.');
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Every write reloads the card: a lender feed can move these rows under the person reading them. */
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not save.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addFee = async () => {
    // A new fee is always EXPECTED: the lender has asked for it, and whether the borrower has paid is a second,
    // separate fact recorded when it is known. Entering both at once would invite a guessed payment date.
    const ok = await run(() =>
      feesApi.add(caseId, {
        feeType,
        amount: { amount: amount.trim(), currency: 'INR' },
        mode: mode === '' ? null : mode,
        receiptRef: receiptRef.trim() === '' ? null : receiptRef.trim(),
        status: 'EXPECTED',
      }),
    );
    if (ok) {
      setAmount('');
      setMode('');
      setReceiptRef('');
    }
  };

  const settle = async () => {
    if (!settling) return;
    const ok = await run(() => {
      const fee = (fees ?? []).find((f) => f.id === settling.feeId);
      if (!fee) throw new Error('That fee is no longer on this case.');
      return feesApi.update(
        caseId,
        settling.feeId,
        {
          status: settling.status,
          // A dated status must carry its day, and one that is not dated must clear it. The API refuses the other
          // combinations with a 422 rather than inventing a date.
          paidOn: feeNeedsDate(settling.status) ? settling.paidOn : null,
        },
        fee.lockVersion,
      );
    });
    if (ok) setSettling(null);
  };

  const overdue = overdueFeeCount(fees ?? []);

  return (
    <AppCard
      title="Banking partner fees"
      subtitle="What the banking partner charged the borrower. Recorded here; the banking partner collects it, never us."
      badge={
        overdue > 0 ? (
          <Chip
            size="small"
            color="error"
            label={`${overdue} to chase`}
            data-testid="lenderCaseFees.overdue-badge"
          />
        ) : undefined
      }
      dataTestId="lenderCaseFees.card"
      divider
      sx={{ mb: 3 }}
    >
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} data-testid="lenderCaseFees.error">
          {error}
        </Alert>
      )}

      {loading ? (
        <CircularProgress size={24} data-testid="lenderCaseFees.loading" />
      ) : (fees ?? []).length === 0 ? (
        <Typography variant="body2" color="text.secondary" data-testid="lenderCaseFees.empty">
          No fees recorded on this attempt.
        </Typography>
      ) : (
        <Stack data-testid="lenderCaseFees.list">
          {(fees ?? []).map((fee) => (
            <Stack
              key={fee.id}
              direction="row"
              spacing={1}
              alignItems="center"
              justifyContent="space-between"
              sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}
              data-testid={`lenderCaseFees.row.${fee.id}`}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={500}>
                  {readable(fee.feeType)} · {formatFeeAmount(fee.amount)}
                </Typography>
                <Typography variant="caption" color={fee.overdue ? 'error' : 'text.secondary'}>
                  {feeWhenLabel(fee)}
                  {fee.mode ? ` · ${readable(fee.mode)}` : ''}
                  {fee.receiptRef ? ` · receipt ${fee.receiptRef}` : ''}
                </Typography>
              </Box>

              <Stack direction="row" spacing={1} alignItems="center">
                <Chip
                  size="small"
                  label={readable(fee.status)}
                  color={feeStatusColour(fee.status, fee.overdue)}
                  data-testid={`lenderCaseFees.status.${fee.id}`}
                />
                {canEdit && fee.status === 'EXPECTED' && (
                  <>
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => setSettling({ feeId: fee.id, status: 'PAID', paidOn: '' })}
                      data-testid={`lenderCaseFees.mark-paid.${fee.id}`}
                    >
                      Mark paid
                    </Button>
                    <Button
                      size="small"
                      color="inherit"
                      disabled={busy}
                      onClick={() =>
                        void run(() => feesApi.update(caseId, fee.id, { status: 'WAIVED' }, fee.lockVersion))
                      }
                      data-testid={`lenderCaseFees.waive.${fee.id}`}
                    >
                      Mark not needed
                    </Button>
                  </>
                )}
                {canEdit && fee.status === 'PAID' && (
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      setSettling({ feeId: fee.id, status: 'REFUNDED', paidOn: fee.paidOn ?? '' })
                    }
                    data-testid={`lenderCaseFees.refund.${fee.id}`}
                  >
                    Refund
                  </Button>
                )}
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}

      {/* The date a fee moved is typed, never assumed: a fee is often recorded days after the borrower paid it. */}
      {canEdit && settling && (
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          sx={{ mt: 2 }}
          data-testid="lenderCaseFees.settle"
        >
          <Typography variant="body2">{readable(settling.status)} on</Typography>
          <TextField
            type="date"
            size="small"
            value={settling.paidOn}
            onChange={(e) => setSettling({ ...settling, paidOn: e.target.value })}
            inputProps={{ 'data-testid': 'lenderCaseFees.settle-date' }}
          />
          <Button
            size="small"
            variant="contained"
            disabled={busy || settling.paidOn === ''}
            onClick={() => void settle()}
            data-testid="lenderCaseFees.settle-save"
          >
            Save
          </Button>
          <Button size="small" color="inherit" disabled={busy} onClick={() => setSettling(null)}>
            Cancel
          </Button>
        </Stack>
      )}

      {canEdit && (
        <Stack
          direction="row"
          spacing={1}
          alignItems="flex-start"
          sx={{ mt: 2, flexWrap: 'wrap', rowGap: 1 }}
        >
          <TextField
            select
            size="small"
            label="Fee"
            value={feeType}
            onChange={(e) => setFeeType(e.target.value as LenderFeeType)}
            sx={{ minWidth: 140 }}
            inputProps={{ 'data-testid': 'lenderCaseFees.new-type' }}
          >
            {FEE_TYPES.map((t) => (
              <MenuItem key={t} value={t}>
                {readable(t)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            label="Amount (INR)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            sx={{ minWidth: 130 }}
            inputProps={{ 'data-testid': 'lenderCaseFees.new-amount' }}
          />
          <TextField
            select
            size="small"
            label="Mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as LenderFeeMode | '')}
            sx={{ minWidth: 150 }}
            inputProps={{ 'data-testid': 'lenderCaseFees.new-mode' }}
          >
            <MenuItem value="">
              <NotSet />
            </MenuItem>
            {FEE_MODES.map((m) => (
              <MenuItem key={m} value={m}>
                {readable(m)}
              </MenuItem>
            ))}
          </TextField>
          {/* The lender's reference, which carries letters. A bare account- or UTR-shaped number is refused: those
              are not stored in this product at all. */}
          <TextField
            size="small"
            label="Banking partner receipt ref"
            value={receiptRef}
            onChange={(e) => setReceiptRef(e.target.value)}
            sx={{ minWidth: 190 }}
            inputProps={{ 'data-testid': 'lenderCaseFees.new-receipt' }}
          />
          <Button
            size="small"
            variant="contained"
            disabled={busy || amount.trim() === ''}
            onClick={() => void addFee()}
            data-testid="lenderCaseFees.add"
          >
            Add fee
          </Button>
        </Stack>
      )}
    </AppCard>
  );
};
