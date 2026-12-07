// P4-04 Insurance card on a loan file (owner: Dipanshu). Insurance sold with the loan (credit life, health, property): premium and
// insurer. Each line carries the commission category it is paid under. With application.update, lines are added and removed until
// the file is closed; a removed line is kept by the API for the audit trail.
import {
  Card,
  CardContent,
  IconButton,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import type { InsuranceLine, InsuranceType } from '@dsa/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiFetch, errorText } from '../../api/client';
import { useToast } from '../../shell/toast';
import { hasPermission, useMe } from '../../api/useMe';
import { AppButton } from '../../ui';
import { useCommand, useLookup } from '../admin/api';
import { useTypingGuard } from '../lenders/typing-guard';
import { ErrorAlert } from '../admin/components';
import type { Application } from './ApplicationsPage';
import {
  EMPTY_INSURANCE,
  INSURANCE_LABELS,
  INSURANCE_TYPES,
  inr,
  rupees,
  insuranceBody,
  insuranceProblem,
  type InsuranceForm,
} from './variants';

const CLOSED = ['CLOSED', 'REJECTED', 'WITHDRAWN', 'CANCELLED'];

export function InsuranceCard({ app }: { app: Application }) {
  const me = useMe();
  const canEdit = hasPermission(me.data, 'application.update') && !CLOSED.includes(app.status);
  const path = `/v1/applications/${app.id}/insurance-lines`;
  const lines = useLookup<InsuranceLine>(path);
  const [form, setForm] = useState<InsuranceForm>(EMPTY_INSURANCE);
  const [tried, setTried] = useState(false);
  const tg = useTypingGuard();
  const add = useCommand<ReturnType<typeof insuranceBody>, InsuranceLine>(
    () => ({ path, method: 'POST' }),
    [[path]],
    'Insurance added.',
  );
  const qc = useQueryClient();
  const toast = useToast();
  const remove = useMutation({
    meta: { handled: true },
    mutationFn: (lineId: string) => apiFetch(`${path}/${encodeURIComponent(lineId)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      toast.success('Insurance removed.');
      await qc.invalidateQueries({ queryKey: [path] });
    },
    onError: (err) => toast.error(errorText(err)),
  });
  const problem = insuranceProblem(form);
  // Each box says its own problem: the premium and the insurer are checked apart.
  const premiumProblem = tried && !rupees(form.premium) ? 'Enter the premium in rupees.' : undefined;
  const providerProblem = tried ? (insuranceProblem({ ...form, premium: '1' }) ?? undefined) : undefined;
  const rows = lines.data ?? [];
  const total = rows.reduce((s, l) => s + Number(l.premium.amount), 0);

  return (
    <Card sx={{ mb: 3 }} data-testid="applications.insurance">
      <CardContent>
        <Typography variant="h6" gutterBottom>
          Insurance
        </Typography>
        <ErrorAlert error={add.error ?? remove.error} />
        {rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary" data-testid="applications.insurance.empty">
            No insurance sold with this loan.
          </Typography>
        ) : (
          <Table size="small" sx={{ mb: 2 }}>
            <TableHead>
              <TableRow>
                <TableCell>Cover</TableCell>
                <TableCell>Insurer</TableCell>
                <TableCell align="right">Premium</TableCell>
                {canEdit && <TableCell />}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((l) => (
                <TableRow key={l.id} data-testid={`applications.insurance.line.${l.id}`}>
                  <TableCell>{INSURANCE_LABELS[l.insuranceType]}</TableCell>
                  <TableCell>{l.provider}</TableCell>
                  <TableCell align="right">{inr(l.premium.amount)}</TableCell>
                  {canEdit && (
                    <TableCell align="right" padding="checkbox">
                      <Tooltip title="Remove">
                        <span>
                          <IconButton
                            size="small"
                            aria-label="Remove insurance"
                            disabled={remove.isPending}
                            data-testid={`applications.insurance.remove.${l.id}`}
                            onClick={() => remove.mutate(l.id)}
                          >
                            ×
                          </IconButton>
                        </span>
                      </Tooltip>
                    </TableCell>
                  )}
                </TableRow>
              ))}
              <TableRow>
                <TableCell colSpan={2}>
                  <strong>Total premium</strong>
                </TableCell>
                <TableCell align="right" data-testid="applications.insurance.total">
                  <strong>{inr(total)}</strong>
                </TableCell>
                {canEdit && <TableCell />}
              </TableRow>
            </TableBody>
          </Table>
        )}
        {canEdit && (
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            alignItems={{ sm: 'flex-start' }}
            sx={{ mt: 2 }}
          >
            <TextField
              select
              size="small"
              label="Cover"
              required
              value={form.insuranceType}
              onChange={(e) => setForm({ ...form, insuranceType: e.target.value as InsuranceType })}
              sx={{ minWidth: 150 }}
              inputProps={{ 'data-testid': 'applications.insurance.type' }}
            >
              {INSURANCE_TYPES.map((t) => (
                <MenuItem key={t} value={t}>
                  {INSURANCE_LABELS[t]}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              label="Premium (₹)"
              required
              value={form.premium}
              onChange={tg.guard('premium', 'rupees', (v) => setForm((f) => ({ ...f, premium: v })))}
              {...tg.props('premium', undefined, premiumProblem)}
              inputProps={{ inputMode: 'decimal', 'data-testid': 'applications.insurance.premium' }}
            />
            <TextField
              size="small"
              label="Insurer"
              required
              value={form.provider}
              onChange={(e) => setForm({ ...form, provider: e.target.value })}
              error={!!providerProblem}
              helperText={providerProblem}
              inputProps={{ 'data-testid': 'applications.insurance.provider' }}
              sx={{ flexGrow: 1 }}
            />
            <AppButton
              variant="primary"
              loading={add.isPending}
              dataTestId="applications.insurance.add"
              onClick={() => {
                setTried(true);
                if (problem) return;
                add.mutate(insuranceBody(form), {
                  onSuccess: () => (setForm(EMPTY_INSURANCE), setTried(false)),
                });
              }}
            >
              Add
            </AppButton>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
