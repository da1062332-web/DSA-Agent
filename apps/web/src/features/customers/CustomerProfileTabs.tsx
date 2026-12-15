// Customer page tabs for task P1-02 (owner: Bhushan): Profile (employment, income), Identity (PAN and date of birth, masked, with a
// reveal that needs a reason and a step-up code) and Addresses. Every value is validated with the same zod schemas the API uses.
import { useEffect, useState } from 'react';
import { displayPan } from '../../shell/display';
import { PincodeField, pincodeProblem, useMasterChoices, usePincodeStatus } from '../../shell/MasterPicker';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import {
  ADDRESS_OWNERSHIPS,
  ADDRESS_TYPES,
  BANK_ACCOUNT_TYPES,
  CONSTITUTIONS,
  CustomerAddressCreate,
  CustomerBankAccountUpsert,
  CustomerIdentityUpsert,
  CustomerProfileUpsert,
  EMPLOYMENT_TYPES,
  type CustomerAddressView,
  type CustomerBankAccountView,
  type CustomerProfileView,
} from '@dsa/contracts';
import { hasPermission, useMe } from '../../api/useMe';
import {
  ApiError,
  addCustomerAddress,
  getCustomerBankAccount,
  getCustomerIdentity,
  getCustomerProfile,
  listCustomerAddresses,
  removeCustomerAddress,
  revealCustomerField,
  saveCustomerBankAccount,
  saveCustomerIdentity,
  saveCustomerProfile,
  updateCustomerAddress,
} from './api';
import { incomeLabelFor, profilePlanFor, type ProfileFieldKey } from './profile-fields';

const label = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
const errorText = (err: unknown) =>
  err instanceof ApiError ? `${err.message}` : err instanceof Error ? err.message : 'Something went wrong.';
const isConflict = (err: unknown) => err instanceof ApiError && err.code === 'VERSION_CONFLICT';
/**
 * The message for a failed save. On 409 VERSION_CONFLICT someone else saved first: the latest data is reloaded (`reload`) and the
 * user is told to check it and save again, so a stale form never overwrites another person's change.
 */
export function saveErrorMessage(err: unknown, what: string, reload: () => void): string {
  if (isConflict(err)) {
    reload();
    return `Someone else changed this ${what} while you were editing. The latest version has been loaded; check it and save again.`;
  }
  return errorText(err);
}
/** Rupees typed by the user → the API's money string. Empty means "not given". */
const toMoney = (rupees: string) =>
  rupees.trim() === ''
    ? null
    : { amount: Number(rupees.replace(/,/g, '')).toFixed(2), currency: 'INR' as const };
const firstIssue = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) =>
  result.success
    ? null
    : `${result.error!.issues[0]!.path.map(String).join('.')}: ${result.error!.issues[0]!.message}`;

export function CustomerProfileTabs({
  customerId,
  readOnly,
  activeTab,
  onTabChange,
}: {
  customerId: string;
  readOnly: boolean;
  activeTab?: number;
  onTabChange?: (tab: number) => void;
}) {
  const [internalTab, setInternalTab] = useState(0);
  const tab = activeTab ?? internalTab;
  const setTab = (next: number) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const bankQ = useQuery({
    queryKey: ['customer-bank-account', customerId],
    queryFn: () => getCustomerBankAccount(customerId),
  });
  const bankMissing = bankQ.data ? !bankQ.data.bankAccount.isComplete : false;

  return (
    <Card sx={{ borderRadius: 2 }} data-testid="customer.profile-tabs">
      <Tabs
        value={tab}
        onChange={(_e, v: number) => setTab(v)}
        sx={{ px: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        <Tab label="Profile" data-testid="customer.tab.profile" />
        <Tab label="Identity" data-testid="customer.tab.identity" />
        <Tab label="Addresses" data-testid="customer.tab.addresses" />
        <Tab
          label={
            <Stack direction="row" spacing={0.75} alignItems="center">
              <span>Bank Account</span>
              {bankMissing && <Chip size="small" label="Required" color="warning" variant="outlined" />}
            </Stack>
          }
          data-testid="customer.tab.bank-account"
        />
      </Tabs>
      <CardContent>
        {tab === 0 && (
          <ProfileTab customerId={customerId} readOnly={readOnly} onOpenBankAccount={() => setTab(3)} />
        )}
        {tab === 1 && <IdentityTab customerId={customerId} readOnly={readOnly} />}
        {tab === 2 && <AddressesTab customerId={customerId} readOnly={readOnly} />}
        {tab === 3 && <BankAccountTab customerId={customerId} readOnly={readOnly} />}
      </CardContent>
    </Card>
  );
}

// ---- Profile --------------------------------------------------------------------------------------------------------------------

export function ProfileTab({
  customerId,
  readOnly,
  onOpenBankAccount,
}: {
  customerId: string;
  readOnly: boolean;
  onOpenBankAccount?: () => void;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['customer-profile', customerId],
    queryFn: () => getCustomerProfile(customerId),
  });
  const [form, setForm] = useState<Record<string, string>>({});
  // P4-06: constitution choices come from the business masters (a tenant may hide values), limited to the API codes.
  const constitutionChoices = useMasterChoices('constitutions', CONSTITUTIONS, form.constitution);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const p: CustomerProfileView | undefined = q.data?.profile;
    if (!p) return;
    setForm({
      constitution: p.constitution ?? '',
      employmentType: p.employmentType ?? '',
      employerName: p.employerName ?? '',
      businessName: p.businessName ?? '',
      vintageMonths: p.vintageMonths === null ? '' : String(p.vintageMonths),
      gstin: p.gstin ?? '',
      udyamNumber: p.udyamNumber ?? '',
      monthlyIncome: p.monthlyIncome?.amount ?? '',
      monthlyObligations: p.monthlyObligations?.amount ?? '',
    });
  }, [q.data]);

  const save = useMutation({
    mutationFn: (payload: object) => saveCustomerProfile(customerId, payload, q.data?.etag ?? '"0"'),
    onSuccess: () => {
      setMessage({ ok: true, text: 'Profile saved.' });
      qc.invalidateQueries({ queryKey: ['customer-profile', customerId] });
      qc.invalidateQueries({ queryKey: [`/v1/customers/${customerId}/profile`] });
    },
    onError: (err) =>
      setMessage({
        ok: false,
        text: saveErrorMessage(err, 'profile', () =>
          qc.invalidateQueries({ queryKey: ['customer-profile', customerId] }),
        ),
      }),
  });

  if (q.isLoading) return <CircularProgress size={24} />;
  if (q.isError) return <Alert severity="error">{errorText(q.error)}</Alert>;

  const set = (k: string) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  // Until the form is filled from the saved profile (one render after it loads), the saved type decides, so the right fields never flash.
  const employmentType = form.employmentType ?? q.data?.profile.employmentType;
  const plan = profilePlanFor(employmentType);
  const onSave = () => {
    const text = (k: string) => (form[k]?.trim() ? form[k]!.trim() : null);
    // Only the fields this employment type asks for are sent. One that is not shown is left out, so the API keeps what is stored and
    // changing the type never wipes (or revalidates) a business name, GSTIN or employer the person is no longer asked about.
    const asked = (k: ProfileFieldKey) => plan.fields.includes(k);
    const payload = {
      constitution: text('constitution'),
      employmentType: text('employmentType'),
      ...(asked('employerName') ? { employerName: text('employerName') } : {}),
      ...(asked('businessName') ? { businessName: text('businessName') } : {}),
      ...(asked('vintageMonths')
        ? { vintageMonths: form.vintageMonths?.trim() ? Number(form.vintageMonths) : null }
        : {}),
      ...(asked('gstin') ? { gstin: text('gstin') } : {}),
      ...(asked('udyamNumber') ? { udyamNumber: text('udyamNumber') } : {}),
      monthlyIncome: toMoney(form.monthlyIncome ?? ''),
      monthlyObligations: toMoney(form.monthlyObligations ?? ''),
    };
    const issue = firstIssue(CustomerProfileUpsert.safeParse(payload));
    if (issue) return setMessage({ ok: false, text: issue });
    setMessage(null);
    save.mutate(payload);
  };

  const field = (k: string, lbl: string, props: object = {}) => (
    <TextField
      label={lbl}
      value={form[k] ?? ''}
      onChange={set(k)}
      fullWidth
      size="small"
      disabled={readOnly}
      inputProps={{ 'data-testid': `customer.profile.${k}` }}
      {...props}
    />
  );
  const select = (
    k: string,
    lbl: string,
    options: readonly string[],
    labelOf: (o: string) => string | null = () => null,
  ) =>
    field(k, lbl, {
      select: true,
      children: [
        <MenuItem key="" value="">
          Not set
        </MenuItem>,
        ...options.map((o) => (
          <MenuItem key={o} value={o}>
            {labelOf(o) ?? label(o)}
          </MenuItem>
        )),
      ],
    });

  return (
    <Stack spacing={2}>
      {q.data?.profile.hasBankAccount === false && (
        <Alert
          severity="warning"
          data-testid="customer.profile.bank-required"
          action={
            onOpenBankAccount ? (
              <Button
                color="inherit"
                size="small"
                onClick={onOpenBankAccount}
                data-testid="customer.profile.go-bank-account"
              >
                Add Bank Account
              </Button>
            ) : undefined
          }
        >
          Bank account details are required before this customer&apos;s loan application can proceed.
        </Alert>
      )}
      {message && <Alert severity={message.ok ? 'success' : 'error'}>{message.text}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          {select(
            'constitution',
            'Business type',
            constitutionChoices.map((c) => c.code),
            (o) => constitutionChoices.find((c) => c.code === o)?.label ?? null,
          )}
        </Grid>
        <Grid item xs={12} md={6}>
          {select('employmentType', 'Employment type', EMPLOYMENT_TYPES)}
        </Grid>
        {/* The questions follow the employment type (profile-fields.ts): a salaried customer is asked about the company, a business
            owner about the business, GSTIN and Udyam. */}
        {plan.fields.includes('employerName') && (
          <Grid item xs={12} md={6}>
            {field('employerName', plan.labels.employerName ?? 'Employer name', {
              placeholder: 'e.g. Acme Technologies Pvt Ltd',
            })}
          </Grid>
        )}
        {plan.fields.includes('businessName') && (
          <Grid item xs={12} md={6}>
            {field('businessName', plan.labels.businessName ?? 'Business name')}
          </Grid>
        )}
        {plan.fields.includes('vintageMonths') && (
          <Grid item xs={12} md={plan.fields.length > 3 ? 4 : 6}>
            {field('vintageMonths', plan.labels.vintageMonths ?? 'Months in job or business', {
              type: 'number',
            })}
          </Grid>
        )}
        {plan.fields.includes('gstin') && (
          <Grid item xs={12} md={plan.fields.length > 3 ? 4 : 6}>
            {field('gstin', plan.labels.gstin ?? 'GSTIN', { placeholder: '27ABCDE1234F1Z5' })}
          </Grid>
        )}
        {plan.fields.includes('udyamNumber') && (
          <Grid item xs={12} md={4}>
            {field('udyamNumber', plan.labels.udyamNumber ?? 'Udyam number', {
              placeholder: 'UDYAM-MH-01-0001234',
            })}
          </Grid>
        )}
        {plan.hint && (
          <Grid item xs={12}>
            <Typography variant="body2" color="text.secondary" data-testid="customer.profile.employment-hint">
              {plan.hint}
            </Typography>
          </Grid>
        )}
        <Grid item xs={12} md={6}>
          {field('monthlyIncome', incomeLabelFor(employmentType), { type: 'number' })}
        </Grid>
        <Grid item xs={12} md={6}>
          {field('monthlyObligations', 'Monthly EMIs and other payments (₹)', { type: 'number' })}
        </Grid>
      </Grid>
      {readOnly && (
        // TC-WF3-004: a user who cannot edit used to see greyed-out fields with no explanation, which read as "no screen".
        <Alert severity="info" data-testid="customer.profile.readonly-reason">
          You can see this profile but not change it. Income and EMIs are entered by a user with the
          customer.update permission (the relationship manager, or loan operations), and only while the
          customer is active.
        </Alert>
      )}
      {!readOnly && (
        <Box>
          <Button
            variant="contained"
            onClick={onSave}
            disabled={save.isPending}
            data-testid="customer.profile.save"
          >
            {save.isPending ? 'Saving…' : 'Save profile'}
          </Button>
        </Box>
      )}
    </Stack>
  );
}

// ---- Identity -------------------------------------------------------------------------------------------------------------------

export function IdentityTab({ customerId, readOnly }: { customerId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const me = useMe();
  const canReveal = hasPermission(me.data, 'customer.reveal_sensitive');
  const q = useQuery({
    queryKey: ['customer-identity', customerId],
    queryFn: () => getCustomerIdentity(customerId),
  });
  const [pan, setPan] = useState('');
  const [dob, setDob] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [revealField, setRevealField] = useState<'PAN' | 'DATE_OF_BIRTH' | null>(null);
  const [reason, setReason] = useState('');
  const [revealed, setRevealed] = useState<{ field: string; value: string } | null>(null);

  // A revealed value is shown for 30 seconds, then hidden again.
  useEffect(() => {
    if (!revealed) return;
    const t = setTimeout(() => setRevealed(null), 30_000);
    return () => clearTimeout(t);
  }, [revealed]);

  const save = useMutation({
    mutationFn: (payload: { pan?: string; dateOfBirth?: string }) =>
      saveCustomerIdentity(customerId, payload, q.data?.etag ?? '"0"'),
    onSuccess: () => {
      setPan('');
      setDob('');
      // A same-PAN match is shown by the standing warning below (identity.possibleDuplicatePan), so it is not repeated here.
      setMessage({ ok: true, text: 'Saved.' });
      qc.invalidateQueries({ queryKey: ['customer-identity', customerId] });
    },
    onError: (err) =>
      setMessage({
        ok: false,
        text: saveErrorMessage(err, 'identity', () =>
          qc.invalidateQueries({ queryKey: ['customer-identity', customerId] }),
        ),
      }),
  });

  const reveal = useMutation({
    mutationFn: () => revealCustomerField(customerId, revealField!, reason.trim()),
    onSuccess: (r) => {
      setRevealed({ field: revealField!, value: r.value });
      setRevealField(null);
      setReason('');
    },
    onError: (err) =>
      setMessage({
        ok: false,
        text: JSON.stringify(err instanceof ApiError ? err.details : '').includes('PROJECT_SECOND_FACTOR_OFF')
          ? 'Reveal is switched off until two-factor sign-in is enabled for this organisation.'
          : errorText(err),
      }),
  });

  if (q.isLoading) return <CircularProgress size={24} />;
  if (q.isError) return <Alert severity="error">{errorText(q.error)}</Alert>;
  const identity = q.data!.identity;

  const onSave = () => {
    const payload: { pan?: string; dateOfBirth?: string } = {};
    if (pan.trim()) payload.pan = pan.trim();
    if (dob) payload.dateOfBirth = dob;
    const issue = firstIssue(CustomerIdentityUpsert.safeParse(payload));
    if (issue) return setMessage({ ok: false, text: issue });
    setMessage(null);
    save.mutate(payload);
  };

  return (
    <Stack spacing={2}>
      {message && <Alert severity={message.ok ? 'success' : 'error'}>{message.text}</Alert>}
      {identity.possibleDuplicatePan && (
        <Alert severity="warning" data-testid="customer.identity.duplicate">
          Another customer has the same PAN. It is flagged for duplicate review; nothing was merged.
        </Alert>
      )}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <Typography variant="caption" color="text.secondary">
            PAN
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography data-testid="customer.identity.pan-masked" sx={{ fontFamily: 'monospace' }}>
              {revealed?.field === 'PAN' ? revealed.value : (displayPan(identity.panMasked) ?? 'Not stored')}
            </Typography>
            {canReveal && identity.panMasked && revealed?.field !== 'PAN' && (
              <Button
                size="small"
                onClick={() => setRevealField('PAN')}
                data-testid="customer.identity.reveal-pan"
              >
                Reveal
              </Button>
            )}
          </Stack>
        </Grid>
        <Grid item xs={12} md={6}>
          <Typography variant="caption" color="text.secondary">
            Date of birth
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography data-testid="customer.identity.dob-masked">
              {revealed?.field === 'DATE_OF_BIRTH'
                ? revealed.value
                : identity.hasDateOfBirth
                  ? `Stored (born ${identity.birthYear})`
                  : 'Not stored'}
            </Typography>
            {canReveal && identity.hasDateOfBirth && revealed?.field !== 'DATE_OF_BIRTH' && (
              <Button
                size="small"
                onClick={() => setRevealField('DATE_OF_BIRTH')}
                data-testid="customer.identity.reveal-dob"
              >
                Reveal
              </Button>
            )}
          </Stack>
        </Grid>
      </Grid>
      {!readOnly && (
        <Grid container spacing={2}>
          <Grid item xs={12} md={5}>
            <TextField
              label={identity.panMasked ? 'Replace PAN' : 'PAN'}
              value={pan}
              onChange={(e) => setPan(e.target.value.toUpperCase())}
              size="small"
              fullWidth
              autoComplete="off"
              placeholder="ABCDE1234F"
              inputProps={{ maxLength: 10, 'data-testid': 'customer.identity.pan' }}
            />
          </Grid>
          <Grid item xs={12} md={4}>
            <TextField
              label="Date of birth"
              type="date"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              size="small"
              fullWidth
              InputLabelProps={{ shrink: true }}
              inputProps={{ 'data-testid': 'customer.identity.dob' }}
            />
          </Grid>
          <Grid item xs={12} md={3}>
            <Button
              variant="contained"
              onClick={onSave}
              disabled={save.isPending || (!pan.trim() && !dob)}
              data-testid="customer.identity.save"
            >
              {save.isPending ? 'Saving…' : 'Save identity'}
            </Button>
          </Grid>
        </Grid>
      )}
      <Typography variant="caption" color="text.secondary">
        PAN and date of birth are stored encrypted. Aadhaar numbers are never stored.
      </Typography>

      <Dialog open={revealField !== null} onClose={() => setRevealField(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Reveal {revealField === 'PAN' ? 'PAN' : 'date of birth'}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            The value is shown for 30 seconds. Your name and reason are recorded in the audit trail, and you
            may be asked for your authenticator code.
          </Typography>
          <TextField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            fullWidth
            required
            placeholder="Banking partner query on login"
            inputProps={{ 'data-testid': 'customer.identity.reveal-reason' }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRevealField(null)} data-testid="customer.identity.reveal-cancel">
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={() => reveal.mutate()}
            disabled={reason.trim().length < 5 || reveal.isPending}
            data-testid="customer.identity.reveal-confirm"
          >
            Reveal
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

// ---- Addresses ------------------------------------------------------------------------------------------------------------------

const EMPTY_ADDRESS: Record<string, string> = {
  addressType: 'CURRENT',
  line1: '',
  line2: '',
  landmark: '',
  city: '',
  state: '',
  pincode: '',
  ownership: '',
  yearsAtAddress: '',
};

export function AddressesTab({ customerId, readOnly }: { customerId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['customer-addresses', customerId],
    queryFn: () => listCustomerAddresses(customerId),
  });
  const [editing, setEditing] = useState<CustomerAddressView | 'new' | null>(null);
  const [form, setForm] = useState<Record<string, string>>(EMPTY_ADDRESS);
  const pinCheck = usePincodeStatus(form.pincode ?? '');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['customer-addresses', customerId] });

  const save = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      if (editing === 'new') return addCustomerAddress(customerId, payload as never);
      const { addressType: _type, ...changes } = payload;
      return updateCustomerAddress(customerId, editing as CustomerAddressView, changes as never);
    },
    onSuccess: () => {
      setEditing(null);
      setMessage({ ok: true, text: 'Address saved.' });
      refresh();
    },
    onError: (err) => {
      // On a conflict the dialog closes so the reloaded address is shown, not the stale form.
      if (isConflict(err)) setEditing(null);
      setMessage({ ok: false, text: saveErrorMessage(err, 'address', refresh) });
    },
  });
  const remove = useMutation({
    mutationFn: (a: CustomerAddressView) => removeCustomerAddress(customerId, a),
    onSuccess: () => {
      setMessage({ ok: true, text: 'Address removed.' });
      refresh();
    },
    onError: (err) => setMessage({ ok: false, text: saveErrorMessage(err, 'address', refresh) }),
  });

  if (q.isLoading) return <CircularProgress size={24} />;
  if (q.isError) return <Alert severity="error">{errorText(q.error)}</Alert>;
  const addresses = q.data ?? [];
  const freeTypes = ADDRESS_TYPES.filter((t) => !addresses.some((a) => a.addressType === t));

  const open = (a: CustomerAddressView | 'new') => {
    setMessage(null);
    setEditing(a);
    setForm(
      a === 'new'
        ? { ...EMPTY_ADDRESS, addressType: freeTypes[0] ?? 'CURRENT' }
        : {
            addressType: a.addressType,
            line1: a.line1,
            line2: a.line2 ?? '',
            landmark: a.landmark ?? '',
            city: a.city,
            state: a.state,
            pincode: a.pincode,
            ownership: a.ownership ?? '',
            yearsAtAddress: a.yearsAtAddress === null ? '' : String(a.yearsAtAddress),
          },
    );
  };
  const onSave = () => {
    const opt = (k: string) => (form[k]?.trim() ? form[k]!.trim() : null);
    const payload = {
      addressType: form.addressType,
      line1: form.line1?.trim(),
      line2: opt('line2'),
      landmark: opt('landmark'),
      city: form.city?.trim(),
      state: form.state?.trim(),
      pincode: form.pincode?.trim(),
      ownership: opt('ownership'),
      yearsAtAddress: form.yearsAtAddress?.trim() ? Number(form.yearsAtAddress) : null,
    };
    const issue = firstIssue(CustomerAddressCreate.safeParse(payload));
    if (issue) return setMessage({ ok: false, text: issue });
    // A changed pincode the India Post list does not have is refused here too, not only by the API.
    const before = editing && editing !== 'new' ? editing.pincode : '';
    const pinProblem = payload.pincode !== before ? pincodeProblem(pinCheck.status) : null;
    if (pinProblem) return setMessage({ ok: false, text: pinProblem });
    save.mutate(payload);
  };
  const set = (k: string) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const input = (k: string, lbl: string, props: object = {}) => (
    <TextField
      label={lbl}
      value={form[k] ?? ''}
      onChange={set(k)}
      fullWidth
      size="small"
      inputProps={{ 'data-testid': `customer.address.${k}` }}
      {...props}
    />
  );

  return (
    <Stack spacing={2}>
      {message && <Alert severity={message.ok ? 'success' : 'error'}>{message.text}</Alert>}
      {readOnly && (
        // TC-WF3-006: without this reason, a user who cannot edit saw "No addresses yet" and no Add address button, with no explanation.
        <Alert severity="info" data-testid="customer.address.readonly-reason">
          You can see this customer's addresses but not add or change them. Addresses are entered by a user
          with the customer.update permission, and only while the customer is active.
        </Alert>
      )}
      {addresses.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No addresses yet.
        </Typography>
      )}
      {addresses.map((a) => (
        <Box
          key={a.id}
          sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}
          data-testid="customer.address.item"
        >
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
            <Box>
              <Chip size="small" label={label(a.addressType)} sx={{ mb: 0.5 }} />
              <Typography variant="body2">
                {[a.line1, a.line2, a.landmark].filter(Boolean).join(', ')}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {a.city}, {a.state} {a.pincode}
                {a.ownership ? ` · ${label(a.ownership)}` : ''}
                {a.yearsAtAddress !== null ? ` · ${a.yearsAtAddress} years` : ''}
              </Typography>
            </Box>
            {!readOnly && (
              <Stack direction="row" spacing={1}>
                <Button size="small" onClick={() => open(a)} data-testid="customer.address.edit">
                  Edit
                </Button>
                <Button
                  size="small"
                  color="error"
                  onClick={() => remove.mutate(a)}
                  disabled={remove.isPending}
                  data-testid="customer.address.remove"
                >
                  Remove
                </Button>
              </Stack>
            )}
          </Stack>
        </Box>
      ))}
      {!readOnly && freeTypes.length > 0 && (
        <Box>
          <Button variant="outlined" onClick={() => open('new')} data-testid="customer.address.add">
            Add address
          </Button>
        </Box>
      )}

      <Dialog open={editing !== null} onClose={() => setEditing(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{editing === 'new' ? 'Add address' : 'Edit address'}</DialogTitle>
        <DialogContent>
          {/* While the dialog is open the tab's own message is hidden behind it, so a validation or save error is shown here. */}
          {message && !message.ok && (
            <Alert severity="error" sx={{ mb: 2 }} data-testid="customer.address.dialog-error">
              {message.text}
            </Alert>
          )}
          <Grid container spacing={2} sx={{ mt: 0 }}>
            <Grid item xs={12} md={6}>
              {input('addressType', 'Type', {
                select: true,
                disabled: editing !== 'new',
                children: (editing === 'new' ? freeTypes : ADDRESS_TYPES).map((t) => (
                  <MenuItem key={t} value={t}>
                    {label(t)}
                  </MenuItem>
                )),
              })}
            </Grid>
            <Grid item xs={12} md={6}>
              {input('ownership', 'Ownership', {
                select: true,
                children: [
                  <MenuItem key="" value="">
                    Not set
                  </MenuItem>,
                  ...ADDRESS_OWNERSHIPS.map((o) => (
                    <MenuItem key={o} value={o}>
                      {label(o)}
                    </MenuItem>
                  )),
                ],
              })}
            </Grid>
            <Grid item xs={12}>
              {input('line1', 'Address line 1', { required: true })}
            </Grid>
            <Grid item xs={12} md={6}>
              {input('line2', 'Address line 2')}
            </Grid>
            <Grid item xs={12} md={6}>
              {input('landmark', 'Landmark')}
            </Grid>
            <Grid item xs={12} md={4}>
              {input('city', 'City', { required: true })}
            </Grid>
            <Grid item xs={12} md={4}>
              {input('state', 'State', { required: true })}
            </Grid>
            <Grid item xs={12} md={4}>
              {/* Suggests pincodes from the India Post list and refuses six digits that are not on it. */}
              <PincodeField
                size="small"
                value={form.pincode ?? ''}
                onChange={(pin) => setForm((f) => ({ ...f, pincode: pin }))}
                data-testid="customer.address.pincode"
              />
            </Grid>
            <Grid item xs={12} md={4}>
              {input('yearsAtAddress', 'Years at address', { type: 'number' })}
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditing(null)} data-testid="customer.address.cancel">
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={onSave}
            disabled={save.isPending}
            data-testid="customer.address.save"
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

// ---- Bank Account ---------------------------------------------------------------------------------------------------------------

export function BankAccountTab({ customerId, readOnly }: { customerId: string; readOnly: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['customer-bank-account', customerId],
    queryFn: () => getCustomerBankAccount(customerId),
  });
  const [accountHolderName, setAccountHolderName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifscCode, setIfscCode] = useState('');
  const [accountType, setAccountType] = useState<'SAVINGS' | 'CURRENT' | ''>('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const b: CustomerBankAccountView | undefined = q.data?.bankAccount;
    if (!b) return;
    setAccountHolderName(b.accountHolderName ?? '');
    setBankName(b.bankName ?? '');
    setAccountNumber('');
    setIfscCode(b.ifscCode ?? '');
    setAccountType(b.accountType ?? '');
  }, [q.data]);

  const save = useMutation({
    mutationFn: (payload: {
      accountHolderName: string;
      bankName: string;
      accountNumber?: string;
      ifscCode: string;
      accountType: 'SAVINGS' | 'CURRENT';
    }) => saveCustomerBankAccount(customerId, payload, q.data?.etag ?? '"0"'),
    onSuccess: () => {
      setAccountNumber('');
      setMessage({ ok: true, text: 'Bank account details saved.' });
      qc.invalidateQueries({ queryKey: ['customer-bank-account', customerId] });
      qc.invalidateQueries({ queryKey: ['customer-profile', customerId] });
      qc.invalidateQueries({ queryKey: [`/v1/customers/${customerId}/profile`] });
    },
    onError: (err) =>
      setMessage({
        ok: false,
        text: saveErrorMessage(err, 'bank account', () =>
          qc.invalidateQueries({ queryKey: ['customer-bank-account', customerId] }),
        ),
      }),
  });

  if (q.isLoading) return <CircularProgress size={24} />;
  if (q.isError) return <Alert severity="error">{errorText(q.error)}</Alert>;

  const bank = q.data?.bankAccount;
  const hasSavedAccount = Boolean(bank?.hasAccountNumber);

  const onSave = () => {
    const trimmedAccount = accountNumber.trim();
    if (!hasSavedAccount && !trimmedAccount) {
      setMessage({ ok: false, text: 'Account number is required.' });
      return;
    }
    const payload = {
      accountHolderName: accountHolderName.trim(),
      bankName: bankName.trim(),
      ...(trimmedAccount ? { accountNumber: trimmedAccount } : {}),
      ifscCode: ifscCode.trim().toUpperCase(),
      accountType: (accountType || undefined) as 'SAVINGS' | 'CURRENT',
    };
    const issue = firstIssue(CustomerBankAccountUpsert.safeParse(payload));
    if (issue) return setMessage({ ok: false, text: issue });
    setMessage(null);
    save.mutate(payload);
  };

  return (
    <Stack spacing={2} data-testid="customer.bank-account-tab">
      {!bank?.isComplete && (
        <Alert severity="warning" data-testid="customer.bank-account.required-notice">
          Bank account details are mandatory. Without a saved bank account, the customer profile is incomplete
          and loan applications cannot proceed.
        </Alert>
      )}
      {bank?.isComplete && bank.accountNumberMasked && (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <Chip
            size="small"
            color="success"
            variant="outlined"
            label={`Saved Account: ${bank.accountNumberMasked}`}
            data-testid="customer.bank-account.masked"
          />
          <Chip size="small" variant="outlined" label={`${bank.bankName} · ${bank.ifscCode}`} />
          <Chip
            size="small"
            variant="outlined"
            label={bank.accountType === 'CURRENT' ? 'Current' : 'Savings'}
          />
        </Stack>
      )}
      {message && <Alert severity={message.ok ? 'success' : 'error'}>{message.text}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <TextField
            label="Account Holder Name *"
            value={accountHolderName}
            onChange={(e) => setAccountHolderName(e.target.value)}
            fullWidth
            size="small"
            disabled={readOnly}
            inputProps={{ 'data-testid': 'customer.bank.accountHolderName' }}
          />
        </Grid>
        <Grid item xs={12} md={6}>
          <TextField
            label="Bank Name *"
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            fullWidth
            size="small"
            disabled={readOnly}
            inputProps={{ 'data-testid': 'customer.bank.bankName' }}
          />
        </Grid>
        <Grid item xs={12} md={4}>
          <TextField
            label={hasSavedAccount ? 'Account Number (leave blank to keep saved)' : 'Account Number *'}
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value.replace(/\s+/g, ''))}
            placeholder={bank?.accountNumberMasked ?? '9 to 18 digits'}
            helperText={
              hasSavedAccount
                ? `Saved: ${bank?.accountNumberMasked}. Stored encrypted.`
                : '9 to 18 digits. Stored encrypted and shown masked.'
            }
            fullWidth
            size="small"
            disabled={readOnly}
            inputProps={{ 'data-testid': 'customer.bank.accountNumber' }}
          />
        </Grid>
        <Grid item xs={12} md={4}>
          <TextField
            label="IFSC Code *"
            value={ifscCode}
            onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
            placeholder="HDFC0001234"
            fullWidth
            size="small"
            disabled={readOnly}
            inputProps={{ 'data-testid': 'customer.bank.ifscCode' }}
          />
        </Grid>
        <Grid item xs={12} md={4}>
          <TextField
            select
            label="Account Type *"
            value={accountType}
            onChange={(e) => setAccountType(e.target.value as 'SAVINGS' | 'CURRENT' | '')}
            fullWidth
            size="small"
            disabled={readOnly}
            inputProps={{ 'data-testid': 'customer.bank.accountType' }}
          >
            <MenuItem value="">Select type</MenuItem>
            {BANK_ACCOUNT_TYPES.map((t) => (
              <MenuItem key={t} value={t}>
                {t === 'SAVINGS' ? 'Savings' : 'Current'}
              </MenuItem>
            ))}
          </TextField>
        </Grid>
      </Grid>
      {readOnly && (
        <Alert severity="info" data-testid="customer.bank.readonly-reason">
          You can view masked bank account details but not change them. Updates require customer.update
          permission on an active customer.
        </Alert>
      )}
      {!readOnly && (
        <Box>
          <Button
            variant="contained"
            onClick={onSave}
            disabled={save.isPending}
            data-testid="customer.bank.save"
          >
            {save.isPending ? 'Saving…' : 'Save bank account'}
          </Button>
        </Box>
      )}
    </Stack>
  );
}
