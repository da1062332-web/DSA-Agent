// P3-02 field mode (owner: Dipanshu). /field, outside the main shell so it opens with no signal: it needs only the stored sign-in,
// not /v1/me. New lead and Log activity save to the offline queue and send as soon as there is a connection; the sync bar shows what
// waits and what the API refused. A saved lead can be corrected here while it cannot yet exist in the CRM (offline-queue.ts
// canChange). Permissions are the API's: a queued item the user may not create comes back FAILED.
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
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Link as RouterLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import {
  CONSENT_CHANNELS,
  CONSENT_PURPOSES,
  LEAD_SOURCES,
  PRODUCT_CATEGORIES,
} from '../features/leads/validation';
import { useTypingGuard } from '../features/lenders/typing-guard';
import { useConnection, type Connection } from './connectivity';
import { fieldReturnPath } from './field-redirect';
import { useFieldReference } from './field-reference';
import { clearLeadDraft, draftFromFieldLead, fieldLeadFromDraft, holdLeadDraft } from './lead-draft';
import { canChange, enqueue, type QueueItem } from './offline-queue';
import { PushOptIn } from './PushOptIn';
import { browserSyncDeps, ownerOf, syncNow } from './runtime';
import { editItem, holdItem } from './sync';
import { SyncStatusBar } from './SyncStatusBar';
import { useOfflineQueue } from './useOfflineQueue';
import {
  activityBody,
  checkActivity,
  EMPTY_FIELD_LEAD,
  checkLead,
  leadBody,
  leadFormFromBody,
  localDateTime,
  type Errors,
  type FieldActivityForm,
  type FieldLeadForm,
} from './field-forms';

const label = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
const EMPTY_LEAD = EMPTY_FIELD_LEAD;
const PRIORITIES = [
  { value: 'HIGH', label: 'High' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'LOW', label: 'Low' },
] as const;

/** A heading between the groups of the lead form, the same groups as /leads/new. */
const Section = ({ children }: { children: React.ReactNode }) => (
  <Typography variant="subtitle2" color="text.secondary" sx={{ pt: 1, fontWeight: 600 }}>
    {children}
  </Typography>
);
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

/** One save at a time: a second tap while the first is still being stored is ignored. */
function useOnce() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async (op: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await op();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

/**
 * `carried`: the lead half-typed on /leads/new when the signal went; edits here go back to it until the lead is saved.
 * `kept`: what is typed in the new lead form, so it is still there after another tab or an edit.
 * `editing`: a lead saved on this phone being corrected; `onDone` closes it, true when the change was saved.
 */
function LeadForm({
  online,
  carried,
  kept,
  editing,
  onDone,
}: {
  online: boolean;
  carried: FieldLeadForm | null;
  kept?: MutableRefObject<FieldLeadForm | null>;
  editing?: QueueItem;
  onDone?: (changed: boolean) => void;
}) {
  const { session } = useAuth();
  const [f, setF] = useState<FieldLeadForm>(() =>
    editing ? leadFormFromBody(editing.body) : (kept?.current ?? carried ?? EMPTY_LEAD),
  );
  const [tooLate, setTooLate] = useState(false);
  const once = useOnce();
  const [errors, setErrors] = useState<Errors<FieldLeadForm>>({});
  const saved = useSaved();
  // Branches and connectors to pick from: kept on the phone, refreshed whenever there is a connection.
  const ref = useFieldReference(ownerOf(session), online);
  const tg = useTypingGuard();
  const change = (k: keyof FieldLeadForm, value: string | boolean) => {
    const next = { ...f, [k]: value };
    // While correcting a saved lead, a different purpose or channel is a different consent: it is confirmed again.
    if (editing && (k === 'consentPurpose' || k === 'consentChannel')) next.consent = false;
    setF(next);
    if (editing) return;
    if (kept) kept.current = next;
    if (carried) holdLeadDraft(session?.user.id, draftFromFieldLead(next));
  };
  const set = (k: keyof FieldLeadForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    change(k, k === 'consent' ? e.target.checked : e.target.value);

  const save = () =>
    once.run(async () => {
      // The second half of a double tap lands on the form just emptied: nothing to say about it.
      if (!editing && saved.saved && !f.fullName && !f.mobile) return;
      const found = checkLead(f);
      setErrors(found);
      const owner = ownerOf(session);
      if (Object.keys(found).length || !owner) return;
      const change = { body: leadBody(f), label: `Lead: ${f.fullName.trim()}` };
      if (editing) {
        if (await editItem(browserSyncDeps.store, owner, editing.id, change)) onDone?.(true);
        else setTooLate(true);
        return;
      }
      await enqueue(browserSyncDeps.store, owner, { kind: 'LEAD', path: '/v1/leads', ...change });
      setF(EMPTY_LEAD);
      if (kept) kept.current = EMPTY_LEAD;
      clearLeadDraft(); // saved here, so /leads/new starts empty again
      saved.show(online);
      if (online) void syncNow();
    });

  return (
    <Stack
      spacing={2}
      component="form"
      onSubmit={(e) => (e.preventDefault(), void save())}
      data-testid="field.lead"
    >
      {editing && (
        <Alert severity="info" data-testid="field.lead.editing">
          Correcting “{editing.label.replace(/^Lead: /, '')}”, saved on this phone.
          {editing.lastError && editing.status === 'FAILED'
            ? ` The server refused it: ${editing.lastError}`
            : ''}
        </Alert>
      )}
      {tooLate && (
        <Alert severity="error" data-testid="field.lead.tooLate">
          This lead has already been sent, so your changes were not saved. Correct it in the CRM.
        </Alert>
      )}
      {!editing && carried && !saved.saved && (
        <Alert severity="info" data-testid="field.lead.carried">
          Carried over from the lead you were typing. Ask the customer to confirm consent, then save.
        </Alert>
      )}
      {saved.saved && (
        <Alert severity="success" onClose={saved.clear} data-testid="field.lead.saved">
          {saved.saved}
        </Alert>
      )}
      <Section>Basic details</Section>
      <TextField
        label="Customer name"
        value={f.fullName}
        onChange={set('fullName')}
        error={!!errors.fullName}
        helperText={errors.fullName}
        inputProps={{ maxLength: 200, 'data-testid': 'field.lead.fullName' }}
        required
      />
      <TextField
        label="Mobile"
        value={f.mobile}
        onChange={tg.guard('mobile', 'phone', (v) => change('mobile', v), { maxLength: 16 })}
        {...tg.props('mobile', '10-digit Indian mobile number', errors.mobile)}
        inputProps={{ inputMode: 'tel', maxLength: 16, 'data-testid': 'field.lead.mobile' }}
        required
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
        label="Pincode (optional)"
        value={f.pincode}
        onChange={tg.guard('pincode', 'digits', (v) => change('pincode', v), { maxLength: 6 })}
        {...tg.props('pincode', '6-digit postal code', errors.pincode)}
        inputProps={{ inputMode: 'numeric', maxLength: 6, 'data-testid': 'field.lead.pincode' }}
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

      <Section>Product and loan requirement</Section>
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
        onChange={tg.guard('amount', 'rupees', (v) => change('amount', v))}
        {...tg.props('amount', undefined, errors.amount)}
        inputProps={{ inputMode: 'numeric', 'data-testid': 'field.lead.amount' }}
      />
      <TextField
        select
        label="Priority"
        value={f.priority}
        onChange={set('priority')}
        inputProps={{ 'data-testid': 'field.lead.priority' }}
      >
        {PRIORITIES.map((p) => (
          <MenuItem key={p.value} value={p.value}>
            {p.label}
          </MenuItem>
        ))}
      </TextField>

      <Section>Attribution and routing</Section>
      <TextField
        select
        label="Branch"
        value={f.branchId}
        onChange={set('branchId')}
        // The blank value is a real choice ("My home branch"), so show it instead of an empty box.
        SelectProps={{ displayEmpty: true }}
        InputLabelProps={{ shrink: true }}
        helperText={
          ref.branches.length
            ? 'Leave as your home branch, or choose another'
            : 'Your home branch. Other branches show here once field mode has had a connection.'
        }
        inputProps={{ 'data-testid': 'field.lead.branch' }}
      >
        <MenuItem value="">My home branch</MenuItem>
        {ref.branches.map((b) => (
          <MenuItem key={b.id} value={b.id}>
            {b.code ? `${b.code} — ${b.name}` : b.name}
          </MenuItem>
        ))}
        {/* A branch carried over from /leads/new that this phone has not kept yet still shows. */}
        {f.branchId && !ref.branches.some((b) => b.id === f.branchId) && (
          <MenuItem value={f.branchId}>{f.branchId}</MenuItem>
        )}
      </TextField>
      <TextField
        select
        label="Source"
        value={f.source}
        onChange={set('source')}
        inputProps={{ 'data-testid': 'field.lead.source' }}
      >
        {LEAD_SOURCES.map((s) => (
          <MenuItem key={s.value} value={s.value}>
            {s.label}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Sub source (optional)"
        value={f.subSource}
        onChange={set('subSource')}
        error={!!errors.subSource}
        helperText={errors.subSource}
        inputProps={{ maxLength: 100, 'data-testid': 'field.lead.subSource' }}
      />
      <TextField
        label="Campaign (optional)"
        value={f.campaign}
        onChange={set('campaign')}
        error={!!errors.campaign}
        helperText={errors.campaign}
        inputProps={{ maxLength: 100, 'data-testid': 'field.lead.campaign' }}
      />
      {(ref.connectors.length > 0 || f.connectorId) && (
        <TextField
          select
          label={f.source === 'REFERRAL' ? 'Referring connector / partner' : 'Connector / partner (optional)'}
          value={f.connectorId}
          onChange={set('connectorId')}
          helperText={
            f.source === 'REFERRAL'
              ? 'The registered partner earning referral attribution'
              : 'Optional partner referral attribution'
          }
          inputProps={{ 'data-testid': 'field.lead.connector' }}
        >
          <MenuItem value="">None</MenuItem>
          {ref.connectors.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
          {f.connectorId && !ref.connectors.some((c) => c.id === f.connectorId) && (
            <MenuItem value={f.connectorId}>{f.connectorId}</MenuItem>
          )}
        </TextField>
      )}

      <Section>Consent details (DPDP mandatory)</Section>
      <TextField
        select
        label="Consent purpose"
        value={f.consentPurpose}
        onChange={set('consentPurpose')}
        inputProps={{ 'data-testid': 'field.lead.consentPurpose' }}
      >
        {CONSENT_PURPOSES.map((c) => (
          <MenuItem key={c.value} value={c.value}>
            {c.label}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Notice version"
        value={f.noticeVersion}
        onChange={set('noticeVersion')}
        error={!!errors.noticeVersion}
        helperText={errors.noticeVersion}
        inputProps={{ maxLength: 40, 'data-testid': 'field.lead.noticeVersion' }}
        required
      />
      <TextField
        select
        label="Consent channel"
        value={f.consentChannel}
        onChange={set('consentChannel')}
        inputProps={{ 'data-testid': 'field.lead.consentChannel' }}
      >
        {CONSENT_CHANNELS.map((c) => (
          <MenuItem key={c.value} value={c.value}>
            {c.label}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label="Consent evidence reference (optional)"
        value={f.evidenceRef}
        onChange={set('evidenceRef')}
        error={!!errors.evidenceRef}
        helperText={errors.evidenceRef ?? 'Where the consent proof is kept'}
        inputProps={{ maxLength: 200, 'data-testid': 'field.lead.evidenceRef' }}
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
          label={`The customer gave this consent (${
            CONSENT_PURPOSES.find((c) => c.value === f.consentPurpose)?.label ?? f.consentPurpose
          }, ${CONSENT_CHANNELS.find((c) => c.value === f.consentChannel)?.label ?? f.consentChannel})`}
        />
        {errors.consent && <FormHelperText error>{errors.consent}</FormHelperText>}
      </Box>
      <Button
        type="submit"
        variant="contained"
        size="large"
        disabled={once.busy}
        data-testid="field.lead.save"
      >
        {editing ? 'Save changes' : 'Save lead'}
      </Button>
      {editing && (
        <Button onClick={() => onDone?.(false)} data-testid="field.lead.cancelEdit">
          Cancel
        </Button>
      )}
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
  // The saved leads are read after the form first draws, so the choice follows them until the user switches by hand.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const typedId = f.subject !== '' && !f.subject.startsWith('queued:');
  const manual = chosen ?? (queuedLeads.length === 0 || typedId);
  const once = useOnce();
  const queuedKeys = queuedLeads.map((i) => `queued:${i.id}`).join(' ');
  // A chosen lead that has since been sent or deleted is no longer a choice.
  useEffect(() => {
    setF((cur) =>
      cur.subject.startsWith('queued:') && !queuedKeys.split(' ').includes(cur.subject)
        ? { ...cur, subject: '' }
        : cur,
    );
  }, [queuedKeys]);
  const tg = useTypingGuard();
  const set = (k: keyof FieldActivityForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });

  const save = () =>
    once.run(async () => {
      if (saved.saved && !f.subject && !f.note) return; // the second half of a double tap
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
    });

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
          required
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
          required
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
          onClick={() => (setChosen(!manual), setF({ ...f, subject: '' }))}
          sx={{ alignSelf: 'flex-start' }}
          data-testid="field.activity.subjectMode"
        >
          {manual ? 'Pick a lead saved on this phone' : 'Enter an ID instead'}
        </Button>
      )}
      <TextField
        select
        label="What"
        required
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
          required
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
        required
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
        onChange={tg.guard('minutes', 'integer', (v) => setF((cur) => ({ ...cur, minutes: v })), {
          maxLength: 4,
        })}
        {...tg.props('minutes', undefined, errors.minutes)}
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
      <Button
        type="submit"
        variant="contained"
        size="large"
        disabled={once.busy}
        data-testid="field.activity.save"
      >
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
  const state = useLocation().state as { from?: string; editItemId?: string } | null;
  const switchedHere = !!state?.from;
  const backTo = fieldReturnPath(state);
  // Read once: the lead half-typed on /leads/new, when that is where the shell switched from.
  const [carried] = useState(() => fieldLeadFromDraft(session?.user.id, state?.from));
  const keptLead = useRef<FieldLeadForm | null>(null);
  const [editing, setEditing] = useState<QueueItem | null>(null);
  const [changed, setChanged] = useState(false);
  const startEdit = useCallback((item: QueueItem) => {
    setChanged(false);
    setTab('lead');
    setEditing(item);
  }, []);
  // Edit pressed in the sync list on a CRM page opens field mode on that item.
  const asked = useRef(state?.editItemId ?? null);
  useEffect(() => {
    const item = asked.current ? q.items.find((i) => i.id === asked.current) : undefined;
    if (!item) return;
    asked.current = null;
    if (canChange(item)) startEdit(item);
  }, [q.items, startEdit]);
  // Not sent while it is being corrected; sent as soon as the correction is saved or given up.
  useEffect(() => {
    if (!editing) return;
    const release = holdItem(editing.id);
    return () => {
      release();
      void syncNow();
    };
  }, [editing]);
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
        <SyncStatusBar onEdit={startEdit} />
        {changed && (
          <Alert
            severity="success"
            sx={{ mb: 2 }}
            onClose={() => setChanged(false)}
            data-testid="field.edit.saved"
          >
            Changes saved on this phone.
          </Alert>
        )}
        {/* PushOptIn draws its own card, and nothing at all when push is not set up, so no empty box shows. */}
        {q.online && <PushOptIn />}
        <Paper variant="outlined" sx={{ p: 2 }}>
          {editing ? (
            <LeadForm
              key={editing.id}
              online={q.online}
              carried={null}
              editing={editing}
              onDone={(saved) => {
                setEditing(null);
                setChanged(saved);
              }}
            />
          ) : (
            <>
              <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ mb: 2 }}>
                <Tab value="lead" label="New lead" data-testid="field.tab.lead" />
                <Tab value="activity" label="Log activity" data-testid="field.tab.activity" />
              </Tabs>
              {tab === 'lead' ? (
                <LeadForm online={q.online} carried={carried} kept={keptLead} />
              ) : (
                <ActivityForm online={q.online} />
              )}
            </>
          )}
        </Paper>
      </Box>
    </Box>
  );
}
