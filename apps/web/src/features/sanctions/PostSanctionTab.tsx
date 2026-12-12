// apps/web/src/features/sanctions/PostSanctionTab.tsx — owner: Devyani (P4-10).
// What stands between a sanction letter and the money: conditions, the documents the bank wants, the mandate, the
// e-signed agreement. Overdue rows are marked here from the server's own judgement — the API decides it on calendar
// days, so the screen never recomputes it from a clock that may be in another zone.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import React, { useCallback, useEffect, useState } from 'react';
import {
  postSanctionApi,
  type OtcPddItem,
  type PostSanctionTabData,
  type SanctionCondition,
} from './post-sanction-api';
import { dueLabel, isActionable, overdueCount, statusColour } from './post-sanction-view';
import { NotSet } from '../../ui/NotSet';

interface Props {
  sanctionId: string;
  canEdit: boolean;
}

const MANDATE_STATUSES = ['NOT_STARTED', 'INITIATED', 'REGISTERED', 'FAILED', 'NOT_REQUIRED'] as const;
const ESIGN_STATUSES = ['NOT_STARTED', 'SENT', 'SIGNED', 'DECLINED', 'NOT_REQUIRED'] as const;

export const PostSanctionTab: React.FC<Props> = ({ sanctionId, canEdit }) => {
  const [data, setData] = useState<PostSanctionTabData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [conditionText, setConditionText] = useState('');
  const [conditionDue, setConditionDue] = useState('');
  const [itemKind, setItemKind] = useState<'OTC' | 'PDD'>('OTC');
  const [itemText, setItemText] = useState('');
  const [itemDue, setItemDue] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await postSanctionApi.get(sanctionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the after-approval items.');
    } finally {
      setLoading(false);
    }
  }, [sanctionId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Every write reloads the whole tab: a lender feed can move these rows under the person reading them. */
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not save.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <CircularProgress size={24} data-testid="sanctions.post-loading" />;
  if (!data) {
    return (
      <Alert severity="error" data-testid="sanctions.post-error">
        {error ?? 'Could not load the after-approval items.'}
      </Alert>
    );
  }

  const overdue = overdueCount(data);

  const row = (
    key: string,
    label: string,
    status: string,
    due: string | null,
    isOverdue: boolean,
    actions: React.ReactNode,
  ) => (
    <Stack
      key={key}
      direction="row"
      spacing={1}
      alignItems="center"
      justifyContent="space-between"
      sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" noWrap title={label}>
          {label}
        </Typography>
        <Typography variant="caption" color={isOverdue ? 'error' : 'text.secondary'}>
          {dueLabel({ dueDate: due, overdue: isOverdue })}
        </Typography>
      </Box>
      <Stack direction="row" spacing={1} alignItems="center">
        <Chip size="small" label={status} color={statusColour(status, isOverdue)} />
        {canEdit && actions}
      </Stack>
    </Stack>
  );

  return (
    <Card variant="outlined" sx={{ mt: 3 }} data-testid="sanctions.post-sanction">
      <CardContent>
        <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
          <Typography variant="h6" fontWeight="bold">
            After approval
          </Typography>
          {overdue > 0 && (
            <Chip
              size="small"
              color="error"
              label={`${overdue} overdue`}
              data-testid="sanctions.post-overdue-count"
            />
          )}
        </Box>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }} data-testid="sanctions.post-error">
            {error}
          </Alert>
        )}

        {/* Mandate and e-signature: one of each per sanction, so they are fields rather than a list. */}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
          <TextField
            select
            size="small"
            label="Auto-debit (e-NACH)"
            value={data.state.mandateStatus}
            disabled={!canEdit || busy}
            onChange={(e) =>
              run(() =>
                postSanctionApi.updateState(
                  sanctionId,
                  { mandateStatus: e.target.value as never },
                  data.state.lockVersion,
                ),
              )
            }
            sx={{ minWidth: 190 }}
            data-testid="sanctions.post-mandate-status"
          >
            {MANDATE_STATUSES.map((s) => (
              <MenuItem key={s} value={s}>
                {s.replace(/_/g, ' ').toLowerCase()}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Agreement signed online"
            value={data.state.esignStatus}
            disabled={!canEdit || busy}
            onChange={(e) =>
              run(() =>
                postSanctionApi.updateState(
                  sanctionId,
                  { esignStatus: e.target.value as never },
                  data.state.lockVersion,
                ),
              )
            }
            sx={{ minWidth: 190 }}
            data-testid="sanctions.post-esign-status"
          >
            {ESIGN_STATUSES.map((s) => (
              <MenuItem key={s} value={s}>
                {s.replace(/_/g, ' ').toLowerCase()}
              </MenuItem>
            ))}
          </TextField>
        </Stack>

        {/* Conditions */}
        <Typography variant="subtitle2" gutterBottom>
          Conditions ({data.conditions.length})
        </Typography>
        {data.conditions.length === 0 ? (
          <NotSet>Nothing tracked yet</NotSet>
        ) : (
          data.conditions.map((c: SanctionCondition) =>
            row(
              c.id,
              c.text,
              c.status,
              c.dueDate,
              c.overdue,
              isActionable(c.status) ? (
                <>
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      run(() => postSanctionApi.updateCondition(c.id, { status: 'MET' }, c.lockVersion))
                    }
                    data-testid="sanctions.post-condition-met"
                  >
                    Met
                  </Button>
                  <Button
                    size="small"
                    color="inherit"
                    disabled={busy}
                    onClick={() =>
                      run(() => postSanctionApi.updateCondition(c.id, { status: 'WAIVED' }, c.lockVersion))
                    }
                    data-testid="sanctions.post-condition-waive"
                  >
                    Mark not needed
                  </Button>
                </>
              ) : null,
            ),
          )
        )}

        {canEdit && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2, mb: 3 }}>
            <TextField
              size="small"
              label="Condition"
              value={conditionText}
              onChange={(e) => setConditionText(e.target.value)}
              sx={{ flex: 1 }}
              data-testid="sanctions.post-condition-text"
            />
            <TextField
              size="small"
              type="date"
              label="Due"
              InputLabelProps={{ shrink: true }}
              value={conditionDue}
              onChange={(e) => setConditionDue(e.target.value)}
              data-testid="sanctions.post-condition-due"
            />
            <Button
              variant="outlined"
              disabled={busy || conditionText.trim() === ''}
              onClick={() =>
                run(async () => {
                  await postSanctionApi.addCondition(sanctionId, {
                    text: conditionText.trim(),
                    dueDate: conditionDue === '' ? null : conditionDue,
                  });
                  setConditionText('');
                  setConditionDue('');
                })
              }
              data-testid="sanctions.post-condition-add"
            >
              Track
            </Button>
          </Stack>
        )}

        {/* OTC and PDD documents */}
        <Typography variant="subtitle2" gutterBottom>
          Documents due ({data.items.length})
        </Typography>
        {data.items.length === 0 ? (
          <NotSet>Nothing tracked yet</NotSet>
        ) : (
          data.items.map((i: OtcPddItem) =>
            row(
              i.id,
              `${i.kind} — ${i.description}`,
              i.status,
              i.dueDate,
              i.overdue,
              isActionable(i.status) ? (
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() =>
                    run(() => postSanctionApi.updateItem(i.id, { status: 'RECEIVED' }, i.lockVersion))
                  }
                  data-testid="sanctions.post-item-received"
                >
                  Received
                </Button>
              ) : null,
            ),
          )
        )}

        {canEdit && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }}>
            <TextField
              select
              size="small"
              label="Kind"
              value={itemKind}
              onChange={(e) => setItemKind(e.target.value as 'OTC' | 'PDD')}
              sx={{ minWidth: 110 }}
              data-testid="sanctions.post-item-kind"
            >
              <MenuItem value="OTC">Before payout (OTC)</MenuItem>
              <MenuItem value="PDD">After payout (PDD)</MenuItem>
            </TextField>
            <TextField
              size="small"
              label="Document"
              value={itemText}
              onChange={(e) => setItemText(e.target.value)}
              sx={{ flex: 1 }}
              data-testid="sanctions.post-item-text"
            />
            <TextField
              size="small"
              type="date"
              label="Due"
              InputLabelProps={{ shrink: true }}
              value={itemDue}
              onChange={(e) => setItemDue(e.target.value)}
              data-testid="sanctions.post-item-due"
            />
            <Button
              variant="outlined"
              disabled={busy || itemText.trim() === ''}
              onClick={() =>
                run(async () => {
                  await postSanctionApi.addItem(sanctionId, {
                    kind: itemKind,
                    description: itemText.trim(),
                    dueDate: itemDue === '' ? null : itemDue,
                  });
                  setItemText('');
                  setItemDue('');
                })
              }
              data-testid="sanctions.post-item-add"
            >
              Track
            </Button>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
};
