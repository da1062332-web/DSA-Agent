// F-05 lender status from email (Prathamesh's lane, built by Dipanshu): how this lender's status emails are read. The sender domain, an optional
// subject phrase, the pattern of the lender's reference, and the words that mean each status. Automatic: a confident match moves the case at
// once; otherwise every email of this lender waits in the Lender emails queue. Read: integration.read; change: integration.manage.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import {
  LENDER_EMAIL_STATUSES,
  PutLenderEmailRuleSchema,
  type LenderEmailRule,
  type LenderEmailStatus,
} from '@dsa/contracts';
import { errorText } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { STATUS_TEXT, fetchEmailRule, putEmailRule } from '../lender-emails/api';

interface WordRow {
  word: string;
  status: LenderEmailStatus;
}

const EXAMPLE_WORDS: WordRow[] = [
  { word: 'logged in', status: 'UNDER_PROCESSING' },
  { word: 'query', status: 'QUERY_RAISED' },
  { word: 'sanctioned', status: 'SANCTIONED' },
  { word: 'declined', status: 'REJECTED' },
];

function toForm(rule: LenderEmailRule | null) {
  return {
    senderDomain: rule?.senderDomain ?? '',
    subjectContains: rule?.subjectContains ?? '',
    referencePattern: rule?.referencePattern ?? '',
    words: rule
      ? Object.entries(rule.statusWords).map(([word, status]) => ({ word, status }))
      : EXAMPLE_WORDS,
    automatic: rule?.automatic ?? false,
    active: rule?.active ?? true,
  };
}

export function LenderEmailRuleCard({ lenderId }: { lenderId: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const canRead = hasPermission(me.data, 'integration.read') || hasPermission(me.data, 'integration.manage');
  const canManage = hasPermission(me.data, 'integration.manage');
  const rule = useQuery({
    queryKey: ['lender-email-rule', lenderId],
    queryFn: () => fetchEmailRule(lenderId),
    enabled: canRead,
  });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(toForm(null));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (rule.data !== undefined) setForm(toForm(rule.data));
  }, [rule.data]);

  const save = useMutation({
    mutationFn: () => {
      const input = PutLenderEmailRuleSchema.parse({
        senderDomain: form.senderDomain,
        subjectContains: form.subjectContains.trim() || null,
        referencePattern: form.referencePattern,
        statusWords: Object.fromEntries(
          form.words.filter((w) => w.word.trim()).map((w) => [w.word.trim(), w.status]),
        ),
        automatic: form.automatic,
        active: form.active,
      });
      return putEmailRule(lenderId, input, rule.data?.version);
    },
    onSuccess: () => {
      setEditing(false);
      setProblem(null);
      void qc.invalidateQueries({ queryKey: ['lender-email-rule', lenderId] });
    },
    onError: (e) => {
      const issues = (e as { issues?: { message: string }[] }).issues;
      setProblem(issues ? issues.map((i) => i.message).join('; ') : errorText(e));
    },
  });

  if (!canRead) return null;
  const r = rule.data;

  return (
    <Card sx={{ mb: 4 }} data-testid="lender.emailRule">
      <CardHeader
        title={
          <Typography variant="h6" fontWeight={700}>
            Status from email
          </Typography>
        }
        subheader="How this banking partner's status emails are read. Emails that are not applied automatically wait in Banking partner emails."
        action={
          canManage &&
          !editing && (
            <Button
              size="small"
              variant="outlined"
              onClick={() => setEditing(true)}
              data-testid="lender.emailRule.edit"
            >
              {r ? 'Edit rule' : 'Set up'}
            </Button>
          )
        }
      />
      <Divider />
      <CardContent>
        {rule.isPending ? null : rule.isError ? (
          <Alert severity="error">{errorText(rule.error)}</Alert>
        ) : !editing ? (
          r ? (
            <Stack spacing={1}>
              <Typography variant="body2">
                From <code>{r.senderDomain}</code>
                {r.subjectContains ? <> with &quot;{r.subjectContains}&quot; in the subject</> : null};
                reference <code>{r.referencePattern}</code>
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {Object.entries(r.statusWords).map(([word, status]) => (
                  <Chip key={word} size="small" label={`"${word}" → ${STATUS_TEXT[status]}`} />
                ))}
              </Stack>
              <Stack direction="row" spacing={1}>
                <Chip size="small" color={r.active ? 'success' : 'default'} label={r.active ? 'On' : 'Off'} />
                <Chip
                  size="small"
                  color={r.automatic ? 'primary' : 'default'}
                  label={r.automatic ? 'Applied automatically when confident' : 'Every email is reviewed'}
                />
              </Stack>
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              No rule yet: this banking partner's emails are not read.
            </Typography>
          )
        ) : (
          <Stack spacing={2}>
            {problem && <Alert severity="error">{problem}</Alert>}
            <TextField
              label="Sender domain"
              placeholder="lender.example.com"
              value={form.senderDomain}
              onChange={(e) => setForm({ ...form, senderDomain: e.target.value })}
              helperText="Emails from this domain, or a sub-domain of it"
              inputProps={{ 'data-testid': 'lender.emailRule.senderDomain' }}
            />
            <TextField
              label="Subject contains (optional)"
              value={form.subjectContains}
              onChange={(e) => setForm({ ...form, subjectContains: e.target.value })}
              helperText="Only emails whose subject contains this phrase, to skip the banking partner's newsletters"
              inputProps={{ 'data-testid': 'lender.emailRule.subjectContains' }}
            />
            <TextField
              label="Reference pattern"
              placeholder="\b(LX-\d{3,8})\b"
              value={form.referencePattern}
              onChange={(e) => setForm({ ...form, referencePattern: e.target.value })}
              helperText="A regular expression for the banking partner's application number; the first group in brackets is the reference"
              inputProps={{ 'data-testid': 'lender.emailRule.referencePattern' }}
            />
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Words and the status each means
              </Typography>
              <Stack spacing={1}>
                {form.words.map((w, i) => (
                  <Stack key={i} direction="row" spacing={1} alignItems="center">
                    <TextField
                      size="small"
                      label="Word or phrase"
                      value={w.word}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          words: form.words.map((x, j) => (j === i ? { ...x, word: e.target.value } : x)),
                        })
                      }
                      inputProps={{ 'data-testid': `lender.emailRule.word.${i}` }}
                    />
                    <TextField
                      size="small"
                      select
                      label="Status"
                      value={w.status}
                      sx={{ minWidth: 220 }}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          words: form.words.map((x, j) =>
                            j === i ? { ...x, status: e.target.value as LenderEmailStatus } : x,
                          ),
                        })
                      }
                      inputProps={{ 'data-testid': `lender.emailRule.status.${i}` }}
                    >
                      {LENDER_EMAIL_STATUSES.map((s) => (
                        <MenuItem key={s} value={s}>
                          {STATUS_TEXT[s]}
                        </MenuItem>
                      ))}
                    </TextField>
                    <IconButton
                      aria-label="Remove word"
                      size="small"
                      onClick={() => setForm({ ...form, words: form.words.filter((_x, j) => j !== i) })}
                      data-testid={`lender.emailRule.removeWord.${i}`}
                    >
                      ✕
                    </IconButton>
                  </Stack>
                ))}
                <Box>
                  <Button
                    size="small"
                    onClick={() =>
                      setForm({ ...form, words: [...form.words, { word: '', status: 'UNDER_PROCESSING' }] })
                    }
                    data-testid="lender.emailRule.addWord"
                  >
                    Add a word
                  </Button>
                </Box>
              </Stack>
            </Box>
            <FormControlLabel
              control={
                <Switch
                  checked={form.automatic}
                  onChange={(e) => setForm({ ...form, automatic: e.target.checked })}
                  inputProps={{ 'aria-label': 'Apply automatically' }}
                  data-testid="lender.emailRule.automatic"
                />
              }
              label="Apply automatically when the banking partner, reference, status and case all match"
            />
            <FormControlLabel
              control={
                <Switch
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  inputProps={{ 'aria-label': 'Rule on' }}
                  data-testid="lender.emailRule.active"
                />
              }
              label="Rule on"
            />
            <Stack direction="row" spacing={1}>
              <Button
                variant="contained"
                disabled={save.isPending}
                onClick={() => save.mutate()}
                data-testid="lender.emailRule.save"
              >
                Save rule
              </Button>
              <Button
                onClick={() => {
                  setEditing(false);
                  setProblem(null);
                  setForm(toForm(r ?? null));
                }}
              >
                Cancel
              </Button>
            </Stack>
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
