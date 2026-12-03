// P3-02 field mode (owner: Dipanshu). /field, outside the main shell so it opens with no signal: it needs only the stored sign-in,
// not /v1/me. New lead and Log activity save to the offline queue and send as soon as there is a connection; the sync bar shows what
// waits and what the API refused. Permissions are the API's: a queued item the user may not create comes back FAILED.
import {
  Alert,
  AppBar,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  FormControlLabel,
  FormHelperText,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Toolbar,
  Typography,
} from '@mui/material';
import {
  ACTIVITY_KINDS,
  ACTIVITY_OUTCOME_CODES,
  PREFERRED_LANGUAGES,
  PREFERRED_LANGUAGE_LABELS,
} from '@dsa/contracts';
import { useEffect, useState } from 'react';
import { Link as RouterLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { PRODUCT_CATEGORIES } from '../features/leads/validation';
import { useConnection, type Connection } from './connectivity';
import { fieldReturnPath } from './field-redirect';
import { clearLeadDraft, draftFromFieldLead, fieldLeadFromDraft, holdLeadDraft } from './lead-draft';
import { enqueue } from './offline-queue';
import { PushOptIn } from './PushOptIn';
import { browserSyncDeps, ownerOf, syncNow } from './runtime';
import { SyncStatusBar } from './SyncStatusBar';
import { useOfflineQueue } from './useOfflineQueue';
import {
  activityBody,
  checkActivity,
  checkLead,
  leadBody,
  localDateTime,
  type Errors,
  type FieldActivityForm,
  type FieldLeadForm,
} from './field-forms';

const label = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
const EMPTY_LEAD: FieldLeadForm = {
  fullName: '',
  mobile: '',
  productCategory: 'PL',
  amount: '',
  pincode: '',
  email: '',
  preferredLanguage: '',
  consent: false,
};
const emptyActivity = (): FieldActivityForm => ({
  subject: '',
  kind: 'VISIT',
  outcome: '',
  occurredAt: localDateTime(),
  minutes: '',
  note: '',
});

function useSaved() {
  const [saved, setSaved] = useState<string | null>(null);
  return {
    saved,
    show: (online: boolean) =>
      setSaved(online ? 'Saved. Sending now.' : 'Saved on this phone. It will be sent when signal returns.'),
    clear: () => setSaved(null),
  };
}

/** `carried`: the lead half-typed on /leads/new when the signal went; edits here go back to it until the lead is saved. */
function LeadForm({ online, carried }: { online: boolean; carried: FieldLeadForm | null }) {
  const { session } = useAuth();
  const [f, setF] = useState<FieldLeadForm>(carried ?? EMPTY_LEAD);
  const [errors, setErrors] = useState<Errors<FieldLeadForm>>({});
  const saved = useSaved();
  const set = (k: keyof FieldLeadForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = { ...f, [k]: k === 'consent' ? e.target.checked : e.target.value };
    setF(next);
    if (carried) holdLeadDraft(session?.user.id, draftFromFieldLead(next));
  };

  const save = async () => {
    const found = checkLead(f);
    setErrors(found);
    const owner = ownerOf(session);
    if (Object.keys(found).length || !owner) return;
    await enqueue(browserSyncDeps.store, owner, {
      kind: 'LEAD',
      path: '/v1/leads',
      body: leadBody(f),
      label: `Lead: ${f.fullName.trim()}`,
    });
    setF(EMPTY_LEAD);
    clearLeadDraft(); // saved here, so /leads/new starts empty again
    saved.show(online);
    if (online) void syncNow();
  };

  return (
    <Stack
      spacing={2}
      component="form"
      onSubmit={(e) => (e.preventDefault(), void save())}
      data-testid="field.lead"
    >
      {carried && !saved.saved && (
        <Alert severity="info" data-testid="field.lead.carried">
          Carried over from the lead you were typing. Ask the customer to confirm consent, then save.
        </Alert>
      )}
      {saved.saved && (
        <Alert severity="success" onClose={saved.clear} data-testid="field.lead.saved">
          {saved.saved}
        </Alert>
      )}
      <TextField
        label="Customer name"
        value={f.fullName}
        onChange={set('fullName')}
        error={!!errors.fullName}
        helperText={errors.fullName}
        inputProps={{ 'data-testid': 'field.lead.fullName' }}
        required
      />
      <TextField
        label="Mobile"
        value={f.mobile}
        onChange={set('mobile')}
        error={!!errors.mobile}
        helperText={errors.mobile}
        inputProps={{ inputMode: 'tel', 'data-testid': 'field.lead.mobile' }}
        required
      />
      <TextField
        select
        label="Loan type"
        value={f.productCategory}
        onChange={set('productCategory')}
        inputProps={{ 'data-testid': 'field.lead.productCategory' }}
      >
        {PRODUCT_CATEGORIES.map((c) => (
          <MenuItem key={c.value} value={c.value}>
            {c.label}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Amount needed (₹, optional)"
        value={f.amount}
        onChange={set('amount')}
        error={!!errors.amount}
        helperText={errors.amount}
        inputProps={{ inputMode: 'numeric', 'data-testid': 'field.lead.amount' }}
      />
      <TextField
        label="Email (optional)"
        type="email"
        value={f.email}
        onChange={set('email')}
        error={!!errors.email}
        helperText={errors.email}
        inputProps={{ inputMode: 'email', autoCapitalize: 'none', 'data-testid': 'field.lead.email' }}
      />
      <TextField
        select
        label="Preferred language (optional)"
        value={f.preferredLanguage}
        onChange={set('preferredLanguage')}
        helperText="Sends the lead to a telecaller who speaks it"
        inputProps={{ 'data-testid': 'field.lead.preferredLanguage' }}
      >
        <MenuItem value="">Not asked</MenuItem>
        {PREFERRED_LANGUAGES.map((code) => (
          <MenuItem key={code} value={code}>
            {PREFERRED_LANGUAGE_LABELS[code]}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Pincode (optional)"
        value={f.pincode}
        onChange={set('pincode')}
        error={!!errors.pincode}
        helperText={errors.pincode}
        inputProps={{ inputMode: 'numeric', 'data-testid': 'field.lead.pincode' }}
      />
      <Box>
        <FormControlLabel
          control={
            <Checkbox
              checked={f.consent}
              onChange={set('consent')}
              inputProps={{ 'data-testid': 'field.lead.consent' } as never}
            />
          }
          label="The customer agreed, in person, to be contacted about this loan"
        />
        {errors.consent && <FormHelperText error>{errors.consent}</FormHelperText>}
      </Box>
      <Button type="submit" variant="contained" size="large" data-testid="field.lead.save">
        Save lead
      </Button>
    </Stack>
  );
}

function ActivityForm({ online }: { online: boolean }) {
  const { session } = useAuth();
  const q = useOfflineQueue();
  const [f, setF] = useState<FieldActivityForm>(emptyActivity);
  const [errors, setErrors] = useState<Errors<FieldActivityForm>>({});
  const saved = useSaved();
  const queuedLeads = q.items.filter((i) => i.kind === 'LEAD');
  const [manual, setManual] = useState(queuedLeads.length === 0);
  const set = (k: keyof FieldActivityForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });

  const save = async () => {
    const found = checkActivity(f);
    setErrors(found);
    const owner = ownerOf(session);
    if (Object.keys(found).length || !owner) return;
    const { body, dependsOn } = activityBody(f);
    const lead = dependsOn ? queuedLeads.find((i) => i.id === dependsOn) : null;
    await enqueue(browserSyncDeps.store, owner, {
      kind: 'ACTIVITY',
      path: '/v1/activities',
      body,
      dependsOn,
      label: `${label(f.kind)}: ${lead ? lead.label.replace(/^Lead: /, '') : f.subject.trim()}`,
    });
    setF(emptyActivity());
    saved.show(online);
    if (online) void syncNow();
  };

  return (
    <Stack
      spacing={2}
      component="form"
      onSubmit={(e) => (e.preventDefault(), void save())}
      data-testid="field.activity"
    >
      {saved.saved && (
        <Alert severity="success" onClose={saved.clear} data-testid="field.activity.saved">
          {saved.saved}
        </Alert>
      )}
      {!manual ? (
        <TextField
          select
          label="About"
          value={f.subject}
          onChange={set('subject')}
          error={!!errors.subject}
          helperText={errors.subject}
          inputProps={{ 'data-testid': 'field.activity.subject' }}
        >
          {queuedLeads.map((i) => (
            <MenuItem key={i.id} value={`queued:${i.id}`}>
              {i.label.replace(/^Lead: /, '')} (saved on this phone)
            </MenuItem>
          ))}
        </TextField>
      ) : (
        <TextField
          label="Lead, customer or application ID"
          placeholder="lead_…, cust_… or app_…"
          value={f.subject}
          onChange={set('subject')}
          error={!!errors.subject}
          helperText={errors.subject ?? 'Shown on the record page, under its name.'}
          inputProps={{ 'data-testid': 'field.activity.subjectId', autoCapitalize: 'none' }}
        />
      )}
      {queuedLeads.length > 0 && (
        <Button
          size="small"
          onClick={() => (setManual(!manual), setF({ ...f, subject: '' }))}
          sx={{ alignSelf: 'flex-start' }}
          data-testid="field.activity.subjectMode"
        >
          {manual ? 'Pick a lead saved on this phone' : 'Enter an ID instead'}
        </Button>
      )}
      <TextField
        select
        label="What"
        value={f.kind}
        onChange={set('kind')}
        inputProps={{ 'data-testid': 'field.activity.kind' }}
      >
        {ACTIVITY_KINDS.map((k) => (
          <MenuItem key={k} value={k}>
            {label(k)}
          </MenuItem>
        ))}
      </TextField>
      {f.kind === 'CALL' && (
        <TextField
          select
          label="Outcome"
          value={f.outcome}
          onChange={set('outcome')}
          error={!!errors.outcome}
          helperText={errors.outcome}
          inputProps={{ 'data-testid': 'field.activity.outcome' }}
        >
          {ACTIVITY_OUTCOME_CODES.map((o) => (
            <MenuItem key={o} value={o}>
              {label(o)}
            </MenuItem>
          ))}
        </TextField>
      )}
      <TextField
        type="datetime-local"
        label="When"
        value={f.occurredAt}
        onChange={set('occurredAt')}
        error={!!errors.occurredAt}
        helperText={errors.occurredAt}
        InputLabelProps={{ shrink: true }}
        inputProps={{ 'data-testid': 'field.activity.occurredAt' }}
      />
      <TextField
        label="Minutes (optional)"
        value={f.minutes}
        onChange={set('minutes')}
        error={!!errors.minutes}
        helperText={errors.minutes}
        inputProps={{ inputMode: 'numeric', 'data-testid': 'field.activity.minutes' }}
      />
      <TextField
        label="Note (optional)"
        value={f.note}
        onChange={set('note')}
        error={!!errors.note}
        helperText={errors.note ?? 'No PAN, Aadhaar, account numbers or dates of birth.'}
        multiline
        minRows={3}
        inputProps={{ 'data-testid': 'field.activity.note' }}
      />
      <Button type="submit" variant="contained" size="large" data-testid="field.activity.save">
        Save activity
      </Button>
    </Stack>
  );
}

const NETWORK_CHIP: Record<Connection, { label: string; color: 'success' | 'warning' | 'error' }> = {
  ONLINE: { label: 'Online', color: 'success' },
  NO_SIGNAL: { label: 'Offline', color: 'warning' },
  SERVER_DOWN: { label: 'CRM unreachable', color: 'error' },
};

export function FieldPage() {
  const { session } = useAuth();
  const q = useOfflineQueue();
  const connection = useConnection();
  const navigate = useNavigate();
  // "Open CRM" pressed with no signal: the CRM cannot load, so say so and open it by itself once the signal is back.
  const [crmWaiting, setCrmWaiting] = useState(false);
  const [tab, setTab] = useState<'lead' | 'activity'>('lead');
  // Set when the shell switched here because the signal went: the page to go back to, offered once the signal returns.
  const state = useLocation().state as { from?: string } | null;
  const switchedHere = !!state?.from;
  const backTo = fieldReturnPath(state);
  // Read once: the lead half-typed on /leads/new, when that is where the shell switched from.
  const [carried] = useState(() => fieldLeadFromDraft(session?.user.id, state?.from));
  useEffect(() => {
    if (crmWaiting && connection !== 'NO_SIGNAL') navigate(backTo, { state: { fromField: true } });
  }, [crmWaiting, connection, backTo, navigate]);
  if (session === undefined)
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  if (!session) return <Navigate to="/login" replace state={{ from: '/field' }} />;

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }} data-testid="field">
      <AppBar position="sticky" elevation={0} sx={{ bgcolor: '#215988' }}>
        <Toolbar sx={{ gap: 1 }}>
          <Typography variant="h6" sx={{ flexGrow: 1, fontSize: '1.05rem' }}>
            Field mode
          </Typography>
          <Chip
            size="small"
            label={NETWORK_CHIP[connection].label}
            color={NETWORK_CHIP[connection].color}
            data-testid="field.network"
          />
          {/* White on the blue bar: the theme gives buttons slate text and outlined buttons a white fill, either of which makes
              this unreadable here, so both are set explicitly. */}
          <Button
            component={RouterLink}
            to={backTo}
            state={{ fromField: true }}
            onClick={(e: React.MouseEvent) => {
              if (connection !== 'NO_SIGNAL') return;
              e.preventDefault(); // the CRM cannot load with no signal; the shell would only send it back here
              setCrmWaiting(true);
            }}
            variant="outlined"
            size="small"
            sx={{
              color: 'common.white',
              bgcolor: 'transparent',
              borderColor: 'rgba(255,255,255,0.7)',
              '&:hover': { borderColor: 'common.white', bgcolor: 'rgba(255,255,255,0.12)' },
            }}
            data-testid="field.openCrm"
          >
            Open CRM
          </Button>
        </Toolbar>
      </AppBar>
      <Box sx={{ maxWidth: 560, mx: 'auto', p: 2 }}>
        {crmWaiting && connection === 'NO_SIGNAL' && (
          <Alert
            severity="info"
            sx={{ mb: 2 }}
            onClose={() => setCrmWaiting(false)}
            data-testid="field.crmWaiting"
          >
            The CRM needs a connection. It will open by itself as soon as the signal is back.
          </Alert>
        )}
        {connection === 'SERVER_DOWN' && (
          <Alert severity="error" sx={{ mb: 2 }} data-testid="field.serverDown">
            The internet is working, but the CRM server is not answering. What you save here is kept on this
            phone and sent once the server is back.
          </Alert>
        )}
        {connection === 'NO_SIGNAL' && switchedHere && (
          <Alert severity="warning" sx={{ mb: 2 }} data-testid="field.switched">
            No signal, so the CRM switched to field mode. What you save here is kept on this phone and sent
            when the signal returns.
          </Alert>
        )}
        {connection === 'ONLINE' && switchedHere && (
          <Alert
            severity="success"
            sx={{ mb: 2 }}
            action={
              <Button
                component={RouterLink}
                to={backTo}
                state={{ fromField: true }}
                color="inherit"
                size="small"
                data-testid="field.back"
              >
                Back to CRM
              </Button>
            }
            data-testid="field.signalBack"
          >
            Signal is back.
          </Alert>
        )}
        <SyncStatusBar />
        {q.online && (
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <PushOptIn />
          </Paper>
        )}
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ mb: 2 }}>
            <Tab value="lead" label="New lead" data-testid="field.tab.lead" />
            <Tab value="activity" label="Log activity" data-testid="field.tab.activity" />
          </Tabs>
          {tab === 'lead' ? (
            <LeadForm online={q.online} carried={carried} />
          ) : (
            <ActivityForm online={q.online} />
          )}
        </Paper>
      </Box>
    </Box>
  );
}
