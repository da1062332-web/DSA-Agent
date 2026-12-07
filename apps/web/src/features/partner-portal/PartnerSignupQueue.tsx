// Connectors › Sign-ups (task F-09, owner Bhushan): the partners who filled in an invite link, waiting for the DSA owner. The owner calls the
// partner back on the number given (there is no one-time code), then approves, which creates the connector and its portal login, or rejects with
// a reason. The PAN and the bank account are always masked here.
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { PartnerSignup } from '@dsa/contracts';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { decidePartnerSignup, getPartnerSignup, listPartnerSignups } from './api';
import { decisionBlock, SIGNUP_STATUS_LABEL } from './signup-model';

export const SIGNUPS_KEY = ['partner-signups'];

/** The sign-ups waiting for a decision: the count on the tab. */
export function usePendingSignups(enabled: boolean) {
  return useQuery({
    queryKey: [...SIGNUPS_KEY, 'PENDING'],
    queryFn: () => listPartnerSignups('PENDING'),
    enabled,
  });
}

const STATUS_COLOR: Record<PartnerSignup['status'], 'warning' | 'success' | 'default'> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'default',
};

export function PartnerSignupQueue({ onOpenConnector }: { onOpenConnector?: (connectorId: string) => void }) {
  const qc = useQueryClient();
  const me = useMe();
  const canApprove = hasPermission(me.data, 'partner_signup.approve');
  const [status, setStatus] = useState<PartnerSignup['status']>('PENDING');
  const [openId, setOpenId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const list = useQuery({ queryKey: [...SIGNUPS_KEY, status], queryFn: () => listPartnerSignups(status) });
  const detail = useQuery({
    queryKey: [...SIGNUPS_KEY, 'one', openId],
    queryFn: () => getPartnerSignup(openId!),
    enabled: !!openId,
  });
  const decide = useMutation({
    mutationFn: (input: Parameters<typeof decidePartnerSignup>[2]) =>
      decidePartnerSignup(openId!, detail.data!.version, input),
    onSuccess: (next) => {
      qc.setQueryData([...SIGNUPS_KEY, 'one', next.id], next);
      void qc.invalidateQueries({ queryKey: SIGNUPS_KEY });
      // An approval adds a connector to the directory.
      void qc.invalidateQueries({ queryKey: ['connectors'] });
      setRejecting(false);
      setReason('');
    },
    onError: () => void qc.invalidateQueries({ queryKey: [...SIGNUPS_KEY, 'one', openId] }),
  });
  const close = () => {
    decide.reset();
    setOpenId(null);
    setRejecting(false);
    setReason('');
  };
  const s = detail.data;
  const block = s ? decisionBlock(s, canApprove) : null;
  const rows = list.data?.data ?? [];

  return (
    <Box data-testid="partner-signups.queue">
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        {(['PENDING', 'APPROVED', 'REJECTED'] as const).map((st) => (
          <Chip
            key={st}
            label={SIGNUP_STATUS_LABEL[st]}
            color={status === st ? 'primary' : 'default'}
            variant={status === st ? 'filled' : 'outlined'}
            onClick={() => setStatus(st)}
            data-testid={`partner-signups.filter-${st}`}
          />
        ))}
      </Stack>
      {list.isError && <Alert severity="error">{errorText(list.error)}</Alert>}
      {list.data && rows.length === 0 && (
        <Typography color="text.secondary" data-testid="partner-signups.empty">
          {status === 'PENDING'
            ? 'No one is waiting. Use “Invite a partner” to send someone a sign-up link.'
            : 'Nothing here yet.'}
        </Typography>
      )}
      {rows.length > 0 && (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Contact</TableCell>
                <TableCell>PAN</TableCell>
                <TableCell>Sent on</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow
                  key={r.id}
                  hover
                  sx={{ cursor: 'pointer' }}
                  onClick={() => setOpenId(r.id)}
                  data-testid={`partner-signups.row-${r.id}`}
                >
                  <TableCell>
                    {r.legalName}
                    <Typography variant="caption" display="block" color="text.secondary">
                      {r.contactPerson}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    {r.mobile}
                    <Typography variant="caption" display="block" color="text.secondary">
                      {r.email}
                    </Typography>
                  </TableCell>
                  <TableCell>{r.panMasked}</TableCell>
                  <TableCell>{new Date(r.createdAt).toLocaleDateString('en-IN')}</TableCell>
                  <TableCell>
                    <Chip size="small" color={STATUS_COLOR[r.status]} label={SIGNUP_STATUS_LABEL[r.status]} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Dialog open={!!openId} onClose={close} fullWidth maxWidth="sm" data-testid="partner-signups.dialog">
        <DialogTitle>{s ? s.legalName : 'Sign-up'}</DialogTitle>
        <DialogContent>
          {detail.isError && <Alert severity="error">{errorText(detail.error)}</Alert>}
          {s && (
            <Stack spacing={1.5} sx={{ mt: 0.5 }}>
              {s.status === 'PENDING' && (
                <Alert severity="info" data-testid="partner-signups.callback">
                  Call the partner on <strong>{s.mobile}</strong> before you approve. There is no one-time
                  code: the link they were sent is the only proof, so this call confirms it is really them.
                </Alert>
              )}
              <Detail label="Type" value={s.connectorType.replace(/_/g, ' ').toLowerCase()} />
              <Detail label="Contact person" value={s.contactPerson} />
              <Detail label="Mobile" value={s.mobile} />
              <Detail label="E-mail" value={s.email} />
              <Detail label="PAN" value={s.panMasked} />
              {s.gstin && <Detail label="GSTIN" value={s.gstin} />}
              <Detail label="Address" value={`${s.addressLine}, ${s.pincode}`} />
              <Detail label="Bank account (as given)" value={`${s.accountMasked} · ${s.ifsc}`} />
              <Detail label="Code of conduct" value={`Accepted (${s.agreementVersion})`} />
              {s.status === 'APPROVED' && (
                <Alert severity="success" data-testid="partner-signups.approved">
                  Approved. The partner was added as a draft connector with a portal login. Next: add and
                  verify their bank account, complete their KYC, then activate them.{' '}
                  {s.connectorId && onOpenConnector && (
                    <Button size="small" onClick={() => onOpenConnector(s.connectorId!)}>
                      Open the connector
                    </Button>
                  )}
                </Alert>
              )}
              {s.status === 'REJECTED' && (
                <Alert severity="warning">Rejected: {s.decisionReason ?? 'no reason recorded'}</Alert>
              )}
              {block && s.status === 'PENDING' && (
                <Typography variant="body2" color="text.secondary" data-testid="partner-signups.blocked">
                  {block}
                </Typography>
              )}
              {rejecting && (
                <TextField
                  size="small"
                  fullWidth
                  multiline
                  minRows={2}
                  label="Why is it rejected?"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  inputProps={{ 'data-testid': 'partner-signups.reason', maxLength: 500 }}
                />
              )}
              {decide.isError && (
                <Alert severity="error" data-testid="partner-signups.error">
                  {errorText(decide.error)}
                </Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} data-testid="partner-signups.close">
            Close
          </Button>
          {s && !block && !rejecting && (
            <>
              <Button color="error" onClick={() => setRejecting(true)} data-testid="partner-signups.reject">
                Reject
              </Button>
              <Button
                variant="contained"
                onClick={() => decide.mutate({ decision: 'APPROVE' })}
                disabled={decide.isPending}
                data-testid="partner-signups.approve"
              >
                Approve
              </Button>
            </>
          )}
          {s && !block && rejecting && (
            <Button
              variant="contained"
              color="error"
              onClick={() => decide.mutate({ decision: 'REJECT', reason: reason.trim() })}
              disabled={decide.isPending || reason.trim().length < 3}
              data-testid="partner-signups.confirm-reject"
            >
              Reject sign-up
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" spacing={2}>
      <Typography variant="body2" color="text.secondary" sx={{ width: 170, flexShrink: 0 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ textTransform: 'none', wordBreak: 'break-word' }}>
        {value}
      </Typography>
    </Stack>
  );
}
