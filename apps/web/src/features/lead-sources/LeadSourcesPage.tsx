// Settings > Lead sources (task P4-02, owner: Bhushan). An integration manager connects an ad platform or marketplace: picks the
// provider, the branch and default product new leads go to, the privacy notice the platform's form shows, and which provider field
// fills which lead field. The webhook address and a generated secret are shown once, to copy into the platform. Each connector lists
// its latest events: the leads it made, and the events it could not use with the reason (field and issue, never the value).
import { useState } from 'react';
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
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import {
  DEFAULT_LEAD_FIELD_MAPPINGS,
  freeTextNoS3,
  LEAD_FIELD_TARGET_LABELS,
  LEAD_FIELD_TARGETS,
  LEAD_SOURCE_PROVIDER_LABELS,
  LEAD_SOURCE_PROVIDERS,
  LEAD_SOURCE_SIGNATURE_HELP,
  LeadFieldMappingSchema,
  type LeadFieldMappingEntry,
  type LeadFieldTarget,
  type LeadSourceConnector,
  type LeadSourceConnectorWithSecret,
  type LeadSourceProvider,
} from '@dsa/contracts';
import { ApiError } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { BranchSelect } from '../admin/components';
import { PRODUCT_CATEGORIES } from '../leads/validation';
import { PageHeader } from '../../ui';
import {
  createLeadSource,
  listLeadSourceEvents,
  listLeadSources,
  rotateLeadSourceSecret,
  updateLeadSource,
  webhookUrl,
  type ConnectorForm,
} from './api';

const QUERY_KEY = ['lead-sources'];

const errorText = (err: unknown) =>
  err instanceof ApiError && err.httpStatus === 409
    ? 'Someone else changed this lead source. The list has been reloaded; try again.'
    : err instanceof Error
      ? err.message
      : 'The change was not saved.';

const ist = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Never';

/** The form's problems, in plain words; empty when it can be saved. */
export function connectorFormProblems(f: ConnectorForm, creating: boolean): string[] {
  const out: string[] = [];
  const name = f.name.trim();
  if (name.length < 3 || name.length > 80) out.push('Give the lead source a name of 3 to 80 characters.');
  else if (freeTextNoS3(name)) out.push('The name must not contain identity or account numbers.');
  if (!f.branchId) out.push('Choose the branch new leads go to.');
  if (!/^[A-Za-z0-9._-]{2,40}$/.test(f.noticeVersion.trim()))
    out.push('Notice version: 2 to 40 letters, digits, dots, dashes or underscores.');
  if (f.campaign && f.campaign.trim() && freeTextNoS3(f.campaign))
    out.push('The campaign must not contain identity numbers.');
  const mapping = LeadFieldMappingSchema.safeParse(f.fieldMapping);
  if (!mapping.success) out.push(`Field mapping: ${mapping.error.issues[0]?.message ?? 'check the fields'}.`);
  if (creating && f.provider === 'FACEBOOK' && !/^[A-Za-z0-9_-]{16,128}$/.test((f.secret ?? '').trim()))
    out.push('Paste the Facebook app secret (16 to 128 letters and digits).');
  return out;
}

const emptyForm = (provider: LeadSourceProvider = 'FACEBOOK'): ConnectorForm => ({
  name: '',
  provider,
  branchId: '',
  productCategory: null,
  campaign: null,
  noticeVersion: '',
  fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS[provider].map((m) => ({ ...m })),
  secret: '',
});

function MappingEditor(props: {
  value: LeadFieldMappingEntry[];
  onChange: (v: LeadFieldMappingEntry[]) => void;
}) {
  const set = (i: number, patch: Partial<LeadFieldMappingEntry>) =>
    props.onChange(props.value.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        Field mapping: the provider&apos;s field name, and the lead field it fills
      </Typography>
      <Stack spacing={1}>
        {props.value.map((m, i) => (
          <Stack key={i} direction="row" spacing={1} alignItems="center">
            <TextField
              size="small"
              label="Provider field"
              value={m.sourceField}
              onChange={(e) => set(i, { sourceField: e.target.value })}
              inputProps={{ 'data-testid': `lead-sources.mapping.source.${i}` }}
              sx={{ flex: 1 }}
            />
            <TextField
              select
              size="small"
              label="Lead field"
              value={m.target}
              onChange={(e) => set(i, { target: e.target.value as LeadFieldTarget })}
              inputProps={{ 'data-testid': `lead-sources.mapping.target.${i}` }}
              sx={{ width: 200 }}
            >
              {LEAD_FIELD_TARGETS.map((t) => (
                <MenuItem key={t} value={t}>
                  {LEAD_FIELD_TARGET_LABELS[t]}
                </MenuItem>
              ))}
            </TextField>
            <Button
              size="small"
              color="error"
              onClick={() => props.onChange(props.value.filter((_, j) => j !== i))}
              data-testid={`lead-sources.mapping.remove.${i}`}
            >
              Remove
            </Button>
          </Stack>
        ))}
      </Stack>
      <Button
        size="small"
        sx={{ mt: 1 }}
        onClick={() => props.onChange([...props.value, { sourceField: '', target: 'campaign' }])}
        data-testid="lead-sources.mapping.add"
      >
        Add a field
      </Button>
    </Box>
  );
}

function ConnectorDialog(props: {
  editing: LeadSourceConnector | null;
  onClose: () => void;
  onSaved: (saved: LeadSourceConnectorWithSecret | LeadSourceConnector) => void;
}) {
  const creating = props.editing === null;
  const [form, setForm] = useState<ConnectorForm>(() =>
    props.editing
      ? {
          name: props.editing.name,
          provider: props.editing.provider,
          branchId: props.editing.branchId,
          productCategory: props.editing.productCategory,
          campaign: props.editing.campaign,
          noticeVersion: props.editing.noticeVersion,
          fieldMapping: props.editing.fieldMapping.map((m) => ({ ...m })),
        }
      : emptyForm(),
  );
  const [touched, setTouched] = useState(false);
  const problems = connectorFormProblems(form, creating);
  const save = useMutation({
    mutationFn: () =>
      creating
        ? createLeadSource(form)
        : updateLeadSource(props.editing!, {
            name: form.name.trim(),
            branchId: form.branchId,
            productCategory: form.productCategory,
            campaign: form.campaign?.trim() ? form.campaign.trim() : null,
            noticeVersion: form.noticeVersion.trim(),
            fieldMapping: form.fieldMapping,
          }),
    onSuccess: props.onSaved,
  });
  const set = (patch: Partial<ConnectorForm>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <Dialog open onClose={props.onClose} maxWidth="md" fullWidth>
      <DialogTitle>{creating ? 'Add a lead source' : `Edit ${props.editing!.name}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
          {touched && problems.length > 0 && (
            <Alert severity="warning">
              {problems.map((p) => (
                <div key={p}>{p}</div>
              ))}
            </Alert>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              select
              label="Provider"
              value={form.provider}
              disabled={!creating}
              onChange={(e) => {
                const provider = e.target.value as LeadSourceProvider;
                set({ provider, fieldMapping: DEFAULT_LEAD_FIELD_MAPPINGS[provider].map((m) => ({ ...m })) });
              }}
              inputProps={{ 'data-testid': 'lead-sources.form.provider' }}
              sx={{ minWidth: 240 }}
            >
              {LEAD_SOURCE_PROVIDERS.map((p) => (
                <MenuItem key={p} value={p}>
                  {LEAD_SOURCE_PROVIDER_LABELS[p]}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              fullWidth
              label="Name"
              placeholder="Facebook — Pune personal loan"
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              inputProps={{ 'data-testid': 'lead-sources.form.name', maxLength: 80 }}
            />
          </Stack>
          <Alert severity="info" variant="outlined">
            {LEAD_SOURCE_SIGNATURE_HELP[form.provider]}
          </Alert>
          {creating && form.provider === 'FACEBOOK' && (
            <TextField
              type="password"
              label="Facebook app secret"
              value={form.secret ?? ''}
              onChange={(e) => set({ secret: e.target.value })}
              autoComplete="off"
              helperText="Stored sealed. It is never shown again."
              inputProps={{ 'data-testid': 'lead-sources.form.secret' }}
            />
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <BranchSelect
              label="Branch for new leads"
              value={form.branchId || null}
              onChange={(id) => set({ branchId: id ?? '' })}
              required
              testId="lead-sources.form.branch"
            />
            <TextField
              select
              fullWidth
              label="Default loan type"
              value={form.productCategory ?? ''}
              onChange={(e) => set({ productCategory: e.target.value || null })}
              helperText="Used when the form does not say"
              inputProps={{ 'data-testid': 'lead-sources.form.product' }}
            >
              <MenuItem value="">
                <em>None (the form must say)</em>
              </MenuItem>
              {PRODUCT_CATEGORIES.map((p) => (
                <MenuItem key={p.value} value={p.value}>
                  {p.label}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              fullWidth
              label="Campaign"
              value={form.campaign ?? ''}
              onChange={(e) => set({ campaign: e.target.value })}
              inputProps={{ 'data-testid': 'lead-sources.form.campaign', maxLength: 100 }}
            />
            <TextField
              fullWidth
              label="Privacy notice version on the form"
              placeholder="FB-2026-10"
              value={form.noticeVersion}
              onChange={(e) => set({ noticeVersion: e.target.value })}
              helperText="Recorded on each lead's consent as declared by the source"
              inputProps={{ 'data-testid': 'lead-sources.form.notice' }}
            />
          </Stack>
          <MappingEditor value={form.fieldMapping} onChange={(fieldMapping) => set({ fieldMapping })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={save.isPending}
          data-testid="lead-sources.form.save"
          onClick={() => {
            setTouched(true);
            if (problems.length === 0) save.mutate();
          }}
        >
          {creating ? 'Add lead source' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function CopyField(props: { label: string; value: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <TextField
        fullWidth
        size="small"
        label={props.label}
        value={props.value}
        InputProps={{ readOnly: true }}
        inputProps={{ 'data-testid': props.testId }}
      />
      <Button
        size="small"
        variant="outlined"
        onClick={async () => {
          await navigator.clipboard?.writeText(props.value);
          setCopied(true);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </Stack>
  );
}

/** Shown once after create or a new secret: the webhook address and, when generated, the secret. */
function SecretDialog(props: { connector: LeadSourceConnectorWithSecret; onClose: () => void }) {
  const c = props.connector;
  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Connect {c.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">{LEAD_SOURCE_SIGNATURE_HELP[c.provider]}</Typography>
          <CopyField label="Webhook URL" value={webhookUrl(c)} testId="lead-sources.secret.url" />
          {c.provider === 'FACEBOOK' && (
            <CopyField label="Verify token" value={c.id} testId="lead-sources.secret.verify-token" />
          )}
          {c.signingSecret ? (
            <>
              <CopyField label="Secret" value={c.signingSecret} testId="lead-sources.secret.value" />
              <Alert severity="warning">
                Copy the secret now. It is shown only this once; if it is lost, create a new one.
              </Alert>
            </>
          ) : (
            <Alert severity="info">The secret you pasted is stored sealed (ends in {c.secretHint}).</Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={props.onClose} data-testid="lead-sources.secret.done">
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function EventsDialog(props: { connector: LeadSourceConnector; onClose: () => void }) {
  const events = useQuery({
    queryKey: [...QUERY_KEY, props.connector.id, 'events'],
    queryFn: () => listLeadSourceEvents(props.connector.id),
  });
  const rows = events.data?.data ?? [];
  return (
    <Dialog open onClose={props.onClose} maxWidth="md" fullWidth>
      <DialogTitle>Latest events — {props.connector.name}</DialogTitle>
      <DialogContent>
        {events.isError && <Alert severity="error">{errorText(events.error)}</Alert>}
        {!events.isPending && rows.length === 0 && (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            No events yet. Send a test lead from the provider.
          </Typography>
        )}
        {rows.length > 0 && (
          <Table size="small" data-testid="lead-sources.events.table">
            <TableHead>
              <TableRow>
                <TableCell>Received</TableCell>
                <TableCell>Event</TableCell>
                <TableCell>Result</TableCell>
                <TableCell>Notes</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{ist(e.receivedAt)}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>
                    {e.providerEventId.slice(0, 32)}
                  </TableCell>
                  <TableCell>
                    {e.status === 'CREATED' && e.leadId ? (
                      <Button size="small" component={RouterLink} to={`/leads/${e.leadId}`}>
                        Lead created
                      </Button>
                    ) : (
                      <Chip size="small" color="error" variant="outlined" label="Not used" />
                    )}
                  </TableCell>
                  <TableCell>
                    {e.errors.length === 0
                      ? '—'
                      : e.errors.map((x) => (
                          <div key={`${x.field}:${x.issue}`}>
                            {x.field}: {x.issue.toLowerCase().replace(/_/g, ' ')}
                          </div>
                        ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

export function LeadSourcesPage() {
  const { data: me } = useMe();
  const canManage = hasPermission(me, 'integration.manage');
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<{ editing: LeadSourceConnector | null } | null>(null);
  const [shown, setShown] = useState<LeadSourceConnectorWithSecret | null>(null);
  const [eventsOf, setEventsOf] = useState<LeadSourceConnector | null>(null);
  const [rotating, setRotating] = useState<LeadSourceConnector | null>(null);
  const [newFacebookSecret, setNewFacebookSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({ queryKey: QUERY_KEY, queryFn: listLeadSources });
  const refresh = () => qc.invalidateQueries({ queryKey: QUERY_KEY });

  const toggle = useMutation({
    mutationFn: (c: LeadSourceConnector) => updateLeadSource(c, { active: !c.active }),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err) => {
      setError(errorText(err));
      refresh();
    },
  });
  const rotate = useMutation({
    mutationFn: (c: LeadSourceConnector) =>
      rotateLeadSourceSecret(c, c.provider === 'FACEBOOK' ? newFacebookSecret : undefined),
    onSuccess: (c) => {
      setRotating(null);
      setNewFacebookSecret('');
      setShown(c);
      refresh();
    },
    onError: (err) => setError(errorText(err)),
  });

  const rows = list.data?.data ?? [];
  return (
    <Box>
      <PageHeader
        title="Lead sources"
        subtitle="Leads from Facebook, Google Ads and JustDial arrive here directly, scored, instead of being retyped from spreadsheets"
        actions={
          canManage && (
            <Button
              variant="contained"
              onClick={() => setDialog({ editing: null })}
              data-testid="lead-sources.add"
            >
              Add lead source
            </Button>
          )
        }
      />
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {list.isError && <Alert severity="error">{errorText(list.error)}</Alert>}
      <Paper variant="outlined">
        <Table data-testid="lead-sources.table">
          <TableHead>
            <TableRow>
              <TableCell>Name</TableCell>
              <TableCell>Provider</TableCell>
              <TableCell>Default loan type</TableCell>
              <TableCell>Last event</TableCell>
              <TableCell>Active</TableCell>
              <TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {!list.isPending && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6}>
                  <Typography color="text.secondary" sx={{ py: 2 }}>
                    No lead sources yet.{canManage ? ' Add one to receive leads from an ad platform.' : ''}
                  </Typography>
                </TableCell>
              </TableRow>
            )}
            {rows.map((c) => (
              <TableRow key={c.id} data-testid={`lead-sources.row.${c.id}`}>
                <TableCell sx={{ fontWeight: 600 }}>{c.name}</TableCell>
                <TableCell>{LEAD_SOURCE_PROVIDER_LABELS[c.provider]}</TableCell>
                <TableCell>
                  {PRODUCT_CATEGORIES.find((p) => p.value === c.productCategory)?.label ?? '—'}
                </TableCell>
                <TableCell>{ist(c.lastEventAt)}</TableCell>
                <TableCell>
                  <Tooltip title={c.active ? 'Receiving leads' : 'Switched off: calls are refused'}>
                    <span>
                      <Switch
                        checked={c.active}
                        disabled={!canManage || toggle.isPending}
                        onChange={() => toggle.mutate(c)}
                        inputProps={{ 'aria-label': `Active ${c.name}` }}
                        data-testid={`lead-sources.active.${c.id}`}
                      />
                    </span>
                  </Tooltip>
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  <Button
                    size="small"
                    onClick={() => setEventsOf(c)}
                    data-testid={`lead-sources.events.${c.id}`}
                  >
                    Events
                  </Button>
                  <Button
                    size="small"
                    onClick={() => setShown({ ...c, signingSecret: null })}
                    data-testid={`lead-sources.connect.${c.id}`}
                  >
                    Webhook URL
                  </Button>
                  {canManage && (
                    <>
                      <Button
                        size="small"
                        onClick={() => setDialog({ editing: c })}
                        data-testid={`lead-sources.edit.${c.id}`}
                      >
                        Edit
                      </Button>
                      <Button
                        size="small"
                        color="warning"
                        onClick={() => setRotating(c)}
                        data-testid={`lead-sources.rotate.${c.id}`}
                      >
                        New secret
                      </Button>
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>

      {dialog && (
        <ConnectorDialog
          editing={dialog.editing}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            refresh();
            if ('signingSecret' in saved) setShown(saved);
          }}
        />
      )}
      {shown && <SecretDialog connector={shown} onClose={() => setShown(null)} />}
      {eventsOf && <EventsDialog connector={eventsOf} onClose={() => setEventsOf(null)} />}
      {rotating && (
        <Dialog open onClose={() => setRotating(null)} maxWidth="xs" fullWidth>
          <DialogTitle>New secret for {rotating.name}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2">
                The current secret (ending {rotating.secretHint}) stops working at once. Calls signed with it
                are refused until the provider has the new one.
              </Typography>
              {rotating.provider === 'FACEBOOK' && (
                <TextField
                  type="password"
                  label="New Facebook app secret"
                  value={newFacebookSecret}
                  onChange={(e) => setNewFacebookSecret(e.target.value)}
                  autoComplete="off"
                  inputProps={{ 'data-testid': 'lead-sources.rotate.secret' }}
                />
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRotating(null)}>Cancel</Button>
            <Button
              variant="contained"
              color="warning"
              disabled={
                rotate.isPending || (rotating.provider === 'FACEBOOK' && newFacebookSecret.trim().length < 16)
              }
              onClick={() => rotate.mutate(rotating)}
              data-testid="lead-sources.rotate.confirm"
            >
              Replace secret
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}
