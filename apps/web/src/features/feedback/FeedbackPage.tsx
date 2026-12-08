// Customer feedback at /feedback (task F-07; owner Prathamesh, built by Bhushan). Three tabs:
//   Report       score distribution and NPS by branch, RM, lender or month, within the reader's reach (report.read)
//   Low scores   a score of 6 or less with a comment: raise it as a complaint or dismiss it with a reason (deciding needs complaint.create)
//   Settings     the switch, the days after disbursement, and the address the link opens (config.manage)
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import {
  FEEDBACK_GROUP_BY,
  FEEDBACK_TEMPLATE_CODE,
  FEEDBACK_LINK_VARIABLE,
  type FeedbackReportQuery,
  type FeedbackReviewItem,
} from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { DetailCard, PageHeader } from '../../ui';
import {
  getFeedbackReport,
  getFeedbackSettings,
  listFeedbackReviews,
  raiseComplaintFrom,
  reviewFeedback,
  saveFeedbackSettings,
} from './api';
import { GROUP_LABEL, groupLabel, linkOrigin, npsText, responseRate } from './feedback-model';

type GroupBy = FeedbackReportQuery['groupBy'];

function ReportTab() {
  const [groupBy, setGroupBy] = useState<GroupBy>('BRANCH');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const report = useQuery({
    queryKey: ['feedback', 'report', groupBy, from, to],
    queryFn: () => getFeedbackReport({ groupBy, from: from || undefined, to: to || undefined }),
  });
  const total = report.data?.total;
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField
          select
          size="small"
          label="Group by"
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value as GroupBy)}
          sx={{ minWidth: 220 }}
          inputProps={{ 'data-testid': 'feedback.group-by' }}
        >
          {FEEDBACK_GROUP_BY.map((g) => (
            <MenuItem key={g} value={g}>
              {GROUP_LABEL[g]}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          type="date"
          label="From"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          InputLabelProps={{ shrink: true }}
        />
        <TextField
          size="small"
          type="date"
          label="To"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          InputLabelProps={{ shrink: true }}
        />
      </Stack>
      {report.isError && <Alert severity="error">{errorText(report.error)}</Alert>}
      {total && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} data-testid="feedback.totals">
          {[
            ['Answers', String(total.responses)],
            ['Answer rate', responseRate(total)],
            ['Average score', total.average ?? '—'],
            ['NPS', npsText(total.nps)],
          ].map(([label, value]) => (
            <Box
              key={label}
              sx={{ flex: 1, border: '1px solid #E2E8F0', borderRadius: '12px', p: 2, bgcolor: '#FFFFFF' }}
            >
              <Typography variant="caption" color="text.secondary">
                {label}
              </Typography>
              <Typography variant="h5" sx={{ fontWeight: 700 }}>
                {value}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}
      <DetailCard title={`By ${GROUP_LABEL[groupBy].toLowerCase()}`}>
        {report.data && report.data.rows.length === 0 ? (
          <Typography color="text.secondary">No feedback in this period yet.</Typography>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" data-testid="feedback.report-table">
              <TableHead>
                <TableRow>
                  <TableCell>{GROUP_LABEL[groupBy]}</TableCell>
                  <TableCell align="right">Sent</TableCell>
                  <TableCell align="right">Answers</TableCell>
                  <TableCell align="right">Rate</TableCell>
                  <TableCell align="right">Average</TableCell>
                  <TableCell align="right">Promoters</TableCell>
                  <TableCell align="right">Passives</TableCell>
                  <TableCell align="right">Detractors</TableCell>
                  <TableCell align="right">NPS</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {report.data?.rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell>{groupLabel(groupBy, row)}</TableCell>
                    <TableCell align="right">{row.sent}</TableCell>
                    <TableCell align="right">{row.responses}</TableCell>
                    <TableCell align="right">{responseRate(row)}</TableCell>
                    <TableCell align="right">{row.average ?? '—'}</TableCell>
                    <TableCell align="right">{row.promoters}</TableCell>
                    <TableCell align="right">{row.passives}</TableCell>
                    <TableCell align="right">{row.detractors}</TableCell>
                    <TableCell align="right">{npsText(row.nps)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </DetailCard>
      <Typography variant="caption" color="text.secondary">
        Promoters answered 9 or 10, passives 7 or 8, detractors 0 to 6. NPS is the share of promoters less the
        share of detractors.
      </Typography>
    </Stack>
  );
}

function DismissDialog({ item, onClose }: { item: FeedbackReviewItem; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => reviewFeedback(item, { outcome: 'DISMISSED', reason: reason.trim() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['feedback', 'reviews'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Not a complaint</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Say why this answer needs no complaint, for example that the customer was called back and is
          satisfied.
        </Typography>
        <TextField
          label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          fullWidth
          multiline
          minRows={2}
          inputProps={{ maxLength: 300, 'data-testid': 'feedback.dismiss-reason' }}
        />
        {save.isError && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {errorText(save.error)}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={reason.trim().length < 3 || save.isPending}
          onClick={() => save.mutate()}
          data-testid="feedback.dismiss-confirm"
        >
          Dismiss
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ReviewRow({ item, canDecide }: { item: FeedbackReviewItem; canDecide: boolean }) {
  const qc = useQueryClient();
  const [dismissing, setDismissing] = useState(false);
  const [key] = useState(newIdempotencyKey);
  const raise = useMutation({
    // The same key on a retry, so a complaint is opened once even if the review step has to be tried again.
    mutationFn: async () => {
      const complaint = await raiseComplaintFrom(item, key);
      return reviewFeedback(item, { outcome: 'RAISED', complaintId: complaint.id });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feedback', 'reviews'] }),
  });
  return (
    <Box
      sx={{ border: '1px solid #E2E8F0', borderRadius: '12px', p: 2, bgcolor: '#FFFFFF' }}
      data-testid="feedback.review-row"
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <Chip size="small" color={item.score <= 3 ? 'error' : 'warning'} label={`${item.score} / 10`} />
        <Typography variant="caption" color="text.secondary">
          {new Date(item.respondedAt).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })}
        </Typography>
        <Button size="small" component={RouterLink} to={`/applications/${item.applicationId}`}>
          View application
        </Button>
      </Stack>
      <Typography sx={{ whiteSpace: 'pre-wrap', mb: 1 }}>{item.comment}</Typography>
      {item.reviewState === 'RAISED' && item.complaintId && (
        <Button size="small" component={RouterLink} to={`/complaints/${item.complaintId}`}>
          Open the complaint
        </Button>
      )}
      {item.reviewState === 'DISMISSED' && (
        <Typography variant="body2" color="text.secondary">
          Dismissed: {item.reviewReason}
        </Typography>
      )}
      {item.reviewState === 'TO_REVIEW' && canDecide && (
        <Stack direction="row" spacing={1}>
          <Button
            size="small"
            variant="contained"
            disabled={raise.isPending}
            onClick={() => raise.mutate()}
            data-testid="feedback.raise"
          >
            Raise as complaint
          </Button>
          <Button size="small" onClick={() => setDismissing(true)} data-testid="feedback.dismiss">
            Not a complaint
          </Button>
        </Stack>
      )}
      {raise.isError && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {errorText(raise.error)}
        </Alert>
      )}
      {dismissing && <DismissDialog item={item} onClose={() => setDismissing(false)} />}
    </Box>
  );
}

function ReviewsTab({ canDecide }: { canDecide: boolean }) {
  const [state, setState] = useState<FeedbackReviewItem['reviewState']>('TO_REVIEW');
  const list = useQuery({
    queryKey: ['feedback', 'reviews', state],
    queryFn: () => listFeedbackReviews(state),
  });
  return (
    <Stack spacing={2}>
      <TextField
        select
        size="small"
        label="Show"
        value={state}
        onChange={(e) => setState(e.target.value as FeedbackReviewItem['reviewState'])}
        sx={{ maxWidth: 260 }}
      >
        <MenuItem value="TO_REVIEW">To review</MenuItem>
        <MenuItem value="RAISED">Raised as complaints</MenuItem>
        <MenuItem value="DISMISSED">Dismissed</MenuItem>
      </TextField>
      {list.isError && <Alert severity="error">{errorText(list.error)}</Alert>}
      {list.data?.data.length === 0 && <Typography color="text.secondary">Nothing here.</Typography>}
      {list.data?.data.map((item) => (
        <ReviewRow key={item.id} item={item} canDecide={canDecide} />
      ))}
    </Stack>
  );
}

function SettingsTab() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['feedback', 'settings'], queryFn: getFeedbackSettings });
  const [enabled, setEnabled] = useState(false);
  const [delayDays, setDelayDays] = useState(3);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (settings.data) {
      setEnabled(settings.data.enabled);
      setDelayDays(settings.data.delayDays);
    }
  }, [settings.data]);
  const origin = linkOrigin(window.location);
  const save = useMutation({
    // The link opens this web app: its address is the browser's own, never typed.
    mutationFn: () =>
      saveFeedbackSettings(settings.data!.version, { enabled, delayDays, linkBaseUrl: origin }),
    onSuccess: (next) => {
      qc.setQueryData(['feedback', 'settings'], next);
      setSaved(true);
    },
    onError: () => void qc.invalidateQueries({ queryKey: ['feedback', 'settings'] }),
  });
  if (settings.isError) return <Alert severity="error">{errorText(settings.error)}</Alert>;
  if (!settings.data) return <Typography>Loading…</Typography>;
  return (
    <DetailCard title="Sending">
      <Stack spacing={2} sx={{ maxWidth: 560 }}>
        <FormControlLabel
          control={
            <Switch
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              inputProps={{ 'data-testid': 'feedback.enabled' } as object}
            />
          }
          label="Ask every customer one question after the loan is disbursed"
        />
        <TextField
          type="number"
          label="Days after disbursement"
          value={delayDays}
          onChange={(e) => setDelayDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
          inputProps={{ min: 1, max: 30, 'data-testid': 'feedback.delay-days' }}
          sx={{ maxWidth: 220 }}
        />
        <Typography variant="body2" color="text.secondary">
          The link opens {origin}/feedback/… and stays open for 14 days. It is sent only with the customer’s
          messaging consent, on the first channel (WhatsApp, SMS, then email) with an approved template coded{' '}
          <b>{FEEDBACK_TEMPLATE_CODE}</b> whose text includes <b>{`{{${FEEDBACK_LINK_VARIABLE}}}`}</b>.
          Without such a template nothing is sent.
        </Typography>
        {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
        {saved && !save.isPending && <Alert severity="success">Saved.</Alert>}
        <Box>
          <Button
            variant="contained"
            onClick={() => save.mutate()}
            disabled={save.isPending}
            data-testid="feedback.save"
          >
            Save
          </Button>
        </Box>
      </Stack>
    </DetailCard>
  );
}

export function FeedbackPage() {
  const { data: me } = useMe();
  const canRead =
    hasPermission(me, 'report.read') ||
    hasPermission(me, 'report.manage') ||
    hasPermission(me, 'config.manage');
  const canSettings = hasPermission(me, 'config.manage');
  const canDecide = hasPermission(me, 'complaint.create');
  const [tab, setTab] = useState(canRead ? 0 : 2);
  return (
    <Box data-testid="feedback.page">
      <PageHeader
        title="Customer feedback"
        subtitle="One question after disbursement: how likely the customer is to recommend you."
      />
      <Tabs value={tab} onChange={(_e, v: number) => setTab(v)} sx={{ mb: 2 }}>
        {canRead && <Tab value={0} label="Report" data-testid="feedback.tab-report" />}
        {canRead && <Tab value={1} label="Low scores" data-testid="feedback.tab-reviews" />}
        {canSettings && <Tab value={2} label="Settings" data-testid="feedback.tab-settings" />}
      </Tabs>
      {tab === 0 && canRead && <ReportTab />}
      {tab === 1 && canRead && <ReviewsTab canDecide={canDecide} />}
      {tab === 2 && canSettings && <SettingsTab />}
    </Box>
  );
}
