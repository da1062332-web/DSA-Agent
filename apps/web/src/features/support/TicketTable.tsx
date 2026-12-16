// P4-12 support ticket list (owner: Dipanshu). Used by My tickets (read-only) and the support desk queue (with the manager's actions:
// assign, reprioritise, move; resolving asks for the root cause). The ticket named in ?ticket= is highlighted.
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { SUPPORT_PRIORITIES, type SupportPriority, type SupportTicket } from '@dsa/contracts';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { errorText } from '../../api/client';
import { UserName } from '../../shell/display';
import { useMoveTicket, usePatchTicket } from './api';
import {
  ISSUE_LABELS,
  REFERENCE_LABELS,
  STATUS_LABELS,
  nextMoves,
  recordPath,
  rootCauseProblem,
  slaBadge,
} from './support';

export function TicketTable({
  tickets,
  manage,
  highlight,
  meId,
}: {
  tickets: SupportTicket[];
  manage: boolean;
  highlight?: string | null;
  meId?: string;
}) {
  const [resolving, setResolving] = useState<SupportTicket | null>(null);
  const move = useMoveTicket();
  const patch = usePatchTicket();
  if (!tickets.length) {
    return (
      <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }} data-testid="support.list.empty">
        No tickets here.
      </Typography>
    );
  }
  return (
    <Box sx={{ overflowX: 'auto', '& th': { whiteSpace: 'nowrap' }, '& th, & td': { px: 1.25 } }}>
      <Table size="small" data-testid="support.list">
        <TableHead>
          <TableRow>
            <TableCell>Ticket</TableCell>
            <TableCell>About</TableCell>
            <TableCell>Priority</TableCell>
            <TableCell>Status</TableCell>
            <TableCell>Time limit</TableCell>
            {manage && <TableCell>Reported by</TableCell>}
            <TableCell>Assignee</TableCell>
            {manage && <TableCell align="right">Actions</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {tickets.map((t) => {
            const sla = slaBadge(t);
            const link = recordPath(t.referenceType, t.referenceId);
            return (
              <TableRow
                key={t.id}
                selected={t.id === highlight}
                data-testid={`support.row.${t.id}`}
                sx={{ verticalAlign: 'top' }}
              >
                <TableCell sx={{ minWidth: 180, maxWidth: 300, overflowWrap: 'anywhere' }}>
                  <Typography variant="body2" fontWeight={600}>
                    {t.title}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" component="div">
                    {ISSUE_LABELS[t.issueType]} · {new Date(t.createdAt).toLocaleString()}
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>
                    {t.description}
                  </Typography>
                  {t.rootCause && (
                    <Typography
                      variant="body2"
                      sx={{ mt: 0.5 }}
                      data-testid={`support.row.${t.id}.rootCause`}
                    >
                      <strong>Root cause:</strong> {t.rootCause}
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ maxWidth: 165, overflowWrap: 'anywhere' }}>
                  {REFERENCE_LABELS[t.referenceType]}
                  {link && (
                    <Typography variant="caption" component="div" sx={{ wordBreak: 'break-all' }}>
                      <RouterLink to={link}>{t.referenceId}</RouterLink>
                    </Typography>
                  )}
                  {t.stageAtReport && (
                    <Typography variant="caption" color="text.secondary" component="div">
                      at {t.stageAtReport}
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {manage && t.status !== 'CLOSED' ? (
                    <TextField
                      select
                      size="small"
                      value={t.priority}
                      onChange={(e) =>
                        patch.mutate({ ticket: t, body: { priority: e.target.value as SupportPriority } })
                      }
                      inputProps={{
                        'aria-label': `Priority for ${t.title}`,
                        'data-testid': `support.row.${t.id}.priority`,
                      }}
                    >
                      {SUPPORT_PRIORITIES.map((p) => (
                        <MenuItem key={p} value={p}>
                          {p}
                        </MenuItem>
                      ))}
                    </TextField>
                  ) : (
                    t.priority
                  )}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{STATUS_LABELS[t.status]}</TableCell>
                <TableCell>
                  <Chip
                    size="small"
                    label={sla.label}
                    color={sla.color}
                    sx={{ whiteSpace: 'nowrap' }}
                    data-testid={`support.row.${t.id}.sla`}
                  />
                </TableCell>
                {manage && (
                  <TableCell>
                    <UserName id={t.reporterId} />
                  </TableCell>
                )}
                <TableCell>
                  <UserName id={t.assigneeId} />
                  {manage && meId && t.assigneeId !== meId && t.status !== 'CLOSED' && (
                    <Box>
                      <Button
                        size="small"
                        sx={{ px: 0.5, whiteSpace: 'nowrap' }}
                        onClick={() => patch.mutate({ ticket: t, body: { assigneeId: meId } })}
                        data-testid={`support.row.${t.id}.assignMe`}
                      >
                        Assign to me
                      </Button>
                    </Box>
                  )}
                </TableCell>
                {manage && (
                  <TableCell align="right">
                    <Stack
                      direction="row"
                      spacing={0.75}
                      justifyContent="flex-end"
                      flexWrap="wrap"
                      useFlexGap
                    >
                      {nextMoves(t.status).map((m) => (
                        <Button
                          key={m.to}
                          size="small"
                          variant={m.to === 'RESOLVED' ? 'contained' : 'outlined'}
                          disabled={move.isPending}
                          onClick={() =>
                            m.to === 'RESOLVED' ? setResolving(t) : move.mutate({ ticket: t, toStatus: m.to })
                          }
                          data-testid={`support.row.${t.id}.${m.to}`}
                        >
                          {m.label}
                        </Button>
                      ))}
                    </Stack>
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {resolving && <ResolveDialog ticket={resolving} onClose={() => setResolving(null)} />}
    </Box>
  );
}

/** Resolving needs the root cause: the API refuses a resolve without one (422), so the dialog asks first. */
function ResolveDialog({ ticket, onClose }: { ticket: SupportTicket; onClose: () => void }) {
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const move = useMoveTicket({ inDialog: true }); // the error shows in the dialog, not again as a toast
  const problem = rootCauseProblem(text);
  const submit = () => {
    setTried(true);
    if (problem) return;
    move.mutate({ ticket, toStatus: 'RESOLVED', rootCause: text }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" data-testid="support.resolve.dialog">
      <DialogTitle>Resolve: {ticket.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {move.isError && <Alert severity="error">{errorText(move.error)}</Alert>}
          <TextField
            label="Root cause"
            value={text}
            onChange={(e) => setText(e.target.value)}
            error={tried && !!problem}
            helperText={
              (tried && problem) || 'What caused it, so the next one is fixed faster. The reporter sees this.'
            }
            inputProps={{ maxLength: 1000, 'data-testid': 'support.resolve.rootCause' }}
            multiline
            minRows={3}
            required
            autoFocus
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={move.isPending}
          data-testid="support.resolve.submit"
        >
          Resolve
        </Button>
      </DialogActions>
    </Dialog>
  );
}
