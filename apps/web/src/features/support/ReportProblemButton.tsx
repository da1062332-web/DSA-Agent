// P4-12 "Report a problem" (owner: Dipanshu). Sits on a record page and reports a system problem against that record and its current
// stage, which are filled in for the user. Shown only with support_ticket.create.
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  SUPPORT_ISSUE_TYPES,
  SUPPORT_PRIORITIES,
  type SupportIssueType,
  type SupportPriority,
} from '@dsa/contracts';
import { useState } from 'react';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { useReportProblem } from './api';
import {
  EMPTY_REPORT,
  ISSUE_LABELS,
  PRIORITY_LABELS,
  REFERENCE_LABELS,
  reportBody,
  reportProblems,
  type ReportForm,
  type ReportTarget,
} from './support';

export function ReportProblemButton({
  size = 'small',
  variant = 'outlined',
  label = 'Report a problem',
  ...target
}: ReportTarget & {
  size?: 'small' | 'medium';
  variant?: 'text' | 'outlined' | 'contained';
  label?: string;
}) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  if (!hasPermission(me.data, 'support_ticket.create')) return null;
  return (
    <>
      <Button
        size={size}
        variant={variant}
        color="inherit"
        onClick={() => setOpen(true)}
        data-testid="support.report.open"
      >
        {label}
      </Button>
      {open && <ReportDialog target={target} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReportDialog({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const [form, setForm] = useState<ReportForm>(EMPTY_REPORT);
  const [tried, setTried] = useState(false);
  const report = useReportProblem();
  const problems = reportProblems(form, target);
  const show = (k: keyof ReportForm) => (tried ? problems[k] : undefined);
  const set = (k: keyof ReportForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });

  const submit = () => {
    setTried(true);
    if (Object.keys(problems).length) return;
    report.mutate(reportBody(form, target), { onSuccess: onClose });
  };

  const about =
    target.referenceType === 'GENERAL'
      ? 'Not about one record.'
      : `${REFERENCE_LABELS[target.referenceType]} ${target.referenceId ?? ''}${target.stage ? ` · stage ${target.stage}` : ''}`;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" data-testid="support.report.dialog">
      <DialogTitle>Report a problem</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary" data-testid="support.report.about">
            {about}
          </Typography>
          {report.isError && <Alert severity="error">{errorText(report.error)}</Alert>}
          <TextField
            select
            label="What kind of problem?"
            value={form.issueType}
            onChange={set('issueType')}
            error={!!show('issueType')}
            helperText={show('issueType')}
            inputProps={{ 'data-testid': 'support.report.issueType' }}
            required
          >
            {SUPPORT_ISSUE_TYPES.map((t: SupportIssueType) => (
              <MenuItem key={t} value={t}>
                {ISSUE_LABELS[t]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="How urgent?"
            value={form.priority}
            onChange={set('priority')}
            inputProps={{ 'data-testid': 'support.report.priority' }}
          >
            {SUPPORT_PRIORITIES.map((p: SupportPriority) => (
              <MenuItem key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Title"
            value={form.title}
            onChange={set('title')}
            error={!!show('title')}
            helperText={show('title')}
            inputProps={{ maxLength: 120, 'data-testid': 'support.report.title' }}
            required
          />
          <TextField
            label="What happened?"
            value={form.description}
            onChange={set('description')}
            error={!!show('description')}
            helperText={
              show('description') ??
              'What you did, what you expected, what you saw. No PAN, Aadhaar or account numbers.'
            }
            inputProps={{ maxLength: 2000, 'data-testid': 'support.report.description' }}
            multiline
            minRows={3}
            required
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="support.report.cancel">
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={report.isPending}
          data-testid="support.report.submit"
        >
          Send to support
        </Button>
      </DialogActions>
    </Dialog>
  );
}
