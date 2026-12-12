// Lender matches on /applications/:id (owner: Dipanshu; task P1-04, API-APP-LMR-001..003). Which lenders will take this file, for how
// much and at what EMI. The inputs are prefilled by the server from the application and its recorded figures; the user fills the
// gaps and runs. Each run is stored, so the latest result is shown on return. An ELIGIBLE row can open a lender case in one click,
// through the lender-cases create flow (POST /v1/applications/{id}/lender-cases, lender_case.submit). Needs lender_match.run.
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  ACTIVE_LENDER_CASE_STATUSES,
  CONSTITUTIONS,
  type LenderCaseStatus,
  type LenderMatchInputSource,
  type LenderMatchPrefill,
  type LenderMatchResultView,
  type LenderMatchRun,
} from '@dsa/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, apiFetch, errorText, newIdempotencyKey } from '../../api/client';
import { hasPermission, useMe } from '../../api/useMe';
import { createLenderCase, fetchLenderCases } from '../lender-cases/api';
import type { Empanelment } from '../lenders/types';
import { DataTable } from '../../ui';
import { EMPLOYMENT_LABELS, EMPLOYMENT_OPTIONS } from '../lenders/policy-form';
import { useTypingGuard, type GuardKind, type GuardOptions } from '../lenders/typing-guard';
import {
  FIELD_TEXT,
  LIMIT_TEXT,
  REASON_TEXT,
  bpsText,
  empanelmentFor,
  formToRun,
  startingForm,
  rupees,
  type MatchForm,
} from './lender-matches';

const CONSTITUTION_LABELS: Record<string, string> = {
  INDIVIDUAL: 'Individual',
  PROPRIETORSHIP: 'Proprietorship',
  PARTNERSHIP: 'Partnership',
  LLP: 'LLP',
  PRIVATE_LIMITED: 'Private Limited',
  PUBLIC_LIMITED: 'Public Limited',
  TRUST: 'Trust',
  HUF: 'HUF',
};

const DISPLAY_LABEL: Record<keyof MatchForm, string> = {
  requestedAmount: 'Loan amount (₹)',
  tenureMonths: 'Tenure (months)',
  collateralValue: 'Property value (₹)',
  monthlyIncome: 'Monthly income (₹)',
  monthlyObligations: 'Existing EMIs (₹ / month)',
  bureauScore: 'Credit / CIBIL score',
  ageYears: 'Borrower age (years)',
  pincode: 'Pincode (6 digits)',
  employmentType: 'Applicant type',
  constitution: 'Constitution / business type',
  vintageMonths: 'Work experience (months)',
};

const OUTCOME = {
  ELIGIBLE: { label: 'Eligible', color: 'success' },
  NEEDS_DATA: { label: 'Needs data', color: 'info' },
  NOT_ELIGIBLE: { label: 'Not eligible', color: 'default' },
} as const;

const SOURCE_TEXT: Record<LenderMatchInputSource, string> = {
  APPLICATION: 'from the application',
  FINANCIAL_INPUT: 'from the recorded figures',
  ENTERED: 'entered',
  // 2026-11-28: the borrower's profile, the borrower plus earning co-applicants (clubbed), and the property on the file.
  CUSTOMER_PROFILE: "from the borrower's profile",
  CO_APPLICANTS: 'borrower and co-applicants together',
  COLLATERAL: 'from the pledged property',
  // P4-04: the profile's obligations less the EMI of the loan being transferred.
  BALANCE_TRANSFER: 'less the EMI of the loan being transferred',
};

export function LenderMatchesCard({
  applicationId,
  productCategory,
}: {
  applicationId: string;
  productCategory: string;
}) {
  const me = useMe();
  const canRun = hasPermission(me.data, 'lender_match.run');
  const canCreateCase = hasPermission(me.data, 'lender_case.submit');
  // TC-WF3-014: a manager (the eligibility.override permission) may override a Not eligible result, with a reason.
  const canOverride = hasPermission(me.data, 'eligibility.override');
  const qc = useQueryClient();
  const base = `/v1/applications/${applicationId}/lender-matches`;

  const prefill = useQuery({
    queryKey: [base, 'inputs'],
    queryFn: () => apiFetch<LenderMatchPrefill>(`${base}/inputs`),
    enabled: canRun,
  });
  const latest = useQuery({
    queryKey: [base, 'latest'],
    // No run yet is 404 NO_MATCH_RUN: an empty state, not an error.
    queryFn: () =>
      apiFetch<LenderMatchRun>(`${base}/latest`).catch((e: unknown) => {
        if (e instanceof ApiError && e.httpStatus === 404) return null;
        throw e;
      }),
    enabled: canRun,
  });

  const begin = () =>
    prefill.data && !latest.isPending ? startingForm(prefill.data.inputs, latest.data?.inputs ?? null) : null;
  const [form, setForm] = useState<MatchForm | null>(() => begin()?.form ?? null);
  const [remembered, setRemembered] = useState<Partial<MatchForm>>(() => begin()?.remembered ?? {});
  const [errors, setErrors] = useState<Partial<Record<keyof MatchForm, string>>>({});
  // Filled once, when both the file's values and the last run are known.
  useEffect(() => {
    if (!prefill.data || latest.isPending || form !== null) return;
    const start = startingForm(prefill.data.inputs, latest.data?.inputs ?? null);
    setForm(start.form);
    setRemembered(start.remembered);
  }, [prefill.data, latest.isPending, latest.data, form]);

  const tg = useTypingGuard();

  // One Idempotency-Key per run: a retry after a network error returns the same run.
  const key = useRef(newIdempotencyKey());
  const run = useMutation({
    meta: { handled: true },
    mutationFn: (body: object) =>
      apiFetch<LenderMatchRun>(base, { method: 'POST', body, idempotencyKey: key.current }),
    onSuccess: (data) => {
      key.current = newIdempotencyKey();
      qc.setQueryData([base, 'latest'], data);
    },
  });

  if (!canRun) return null;

  const submit = () => {
    if (!form) return;
    const r = formToRun(form);
    setErrors(r.errors);
    if (r.body) run.mutate(r.body);
  };
  const set = (f: keyof MatchForm) => (e: { target: { value: string } }) =>
    setForm((s) => (s ? { ...s, [f]: e.target.value } : s));
  /** An input box; `kind` guards what can be typed (numbers only for amounts, months, age, score and pincode). */
  const field = (f: keyof MatchForm, help?: string, kind?: GuardKind, limits?: GuardOptions) => {
    const source = prefill.data?.sources[f];
    const sourceNote = source
      ? SOURCE_TEXT[source]
      : remembered[f] !== undefined && form?.[f] === remembered[f]
        ? 'from your last match'
        : null;
    const note = sourceNote && help ? `${help} · ${sourceNote}` : (sourceNote ?? help);
    return (
      <TextField
        fullWidth
        size="small"
        label={DISPLAY_LABEL[f]}
        value={form?.[f] ?? ''}
        onChange={
          kind ? tg.guard(f, kind, (v) => setForm((s) => (s ? { ...s, [f]: v } : s)), limits) : set(f)
        }
        {...(kind ? tg.props(f, note, errors[f]) : { error: !!errors[f], helperText: errors[f] ?? note })}
        inputProps={{ 'data-testid': `lenderMatches.input.${f}` }}
      />
    );
  };
  const result = latest.data ?? null;
  const constitutionOptions =
    form?.constitution && !(CONSTITUTIONS as readonly string[]).includes(form.constitution)
      ? [form.constitution, ...CONSTITUTIONS]
      : [...CONSTITUTIONS];

  return (
    <Card sx={{ mb: 3 }} data-testid="lenderMatches.card">
      <CardHeader
        title={<Typography variant="h6">Banking partner matches</Typography>}
        subheader="Check which banks and NBFCs match this loan. An estimate only — it is not an offer or an approval."
      />
      <Divider />
      <CardContent>
        {prefill.error ? <Alert severity="error">{errorText(prefill.error)}</Alert> : null}
        {form && (
          <Stack spacing={2.5}>
            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, display: 'block', mb: 1.5 }}
              >
                1. Loan &amp; property
              </Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={4}>
                  {field('requestedAmount', 'Amount needed in ₹', 'rupees')}
                </Grid>
                <Grid item xs={12} sm={4}>
                  {field('tenureMonths', 'Repayment period in months', 'integer', { max: 480 })}
                </Grid>
                <Grid item xs={12} sm={4}>
                  {field('collateralValue', 'Market value for secured loans', 'rupees')}
                </Grid>
              </Grid>
            </Box>

            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, display: 'block', mb: 1.5 }}
              >
                2. Income &amp; credit
              </Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={4}>
                  {field('monthlyIncome', 'Combined monthly income', 'rupees')}
                </Grid>
                <Grid item xs={12} sm={4}>
                  {field('monthlyObligations', 'Enter 0 if no existing EMIs', 'rupees')}
                </Grid>
                <Grid item xs={12} sm={4}>
                  {field('bureauScore', '300 to 900', 'integer', { max: 900 })}
                </Grid>
              </Grid>
            </Box>

            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6, display: 'block', mb: 1.5 }}
              >
                3. Borrower details
              </Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={4}>
                  {field('ageYears', 'Completed years (18–100)', 'integer', { max: 100 })}
                </Grid>
                <Grid item xs={12} sm={4}>
                  {field('pincode', '6-digit area pincode', 'digits', { maxLength: 6 })}
                </Grid>
                <Grid item xs={12} sm={4}>
                  <TextField
                    select
                    fullWidth
                    size="small"
                    label={DISPLAY_LABEL.employmentType}
                    value={form.employmentType}
                    onChange={set('employmentType')}
                    helperText={
                      prefill.data?.sources.employmentType
                        ? SOURCE_TEXT[prefill.data.sources.employmentType]
                        : 'Select salaried or self-employed'
                    }
                    inputProps={{ 'data-testid': 'lenderMatches.input.employmentType' }}
                  >
                    <MenuItem value="">Not selected</MenuItem>
                    {EMPLOYMENT_OPTIONS.map((t) => (
                      <MenuItem key={t} value={t}>
                        {EMPLOYMENT_LABELS[t]}
                      </MenuItem>
                    ))}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={4}>
                  <TextField
                    select
                    fullWidth
                    size="small"
                    label={DISPLAY_LABEL.constitution}
                    value={form.constitution}
                    onChange={set('constitution')}
                    error={!!errors.constitution}
                    helperText={
                      errors.constitution ??
                      (prefill.data?.sources.constitution
                        ? SOURCE_TEXT[prefill.data.sources.constitution]
                        : 'Individual for salaried, or firm type')
                    }
                    inputProps={{ 'data-testid': 'lenderMatches.input.constitution' }}
                  >
                    <MenuItem value="">Not selected</MenuItem>
                    {constitutionOptions.map((c) => (
                      <MenuItem key={c} value={c}>
                        {CONSTITUTION_LABELS[c] ?? c}
                      </MenuItem>
                    ))}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={4}>
                  {field('vintageMonths', 'Total months in current job/business', 'integer', { max: 1200 })}
                </Grid>
              </Grid>
            </Box>

            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1.5,
                pt: 1,
                borderTop: 1,
                borderColor: 'divider',
              }}
            >
              <Typography variant="body2" color="text.secondary">
                Update any figure above and click to check eligible banking partners.
              </Typography>
              <Button
                variant="contained"
                onClick={submit}
                disabled={run.isPending}
                data-testid="lenderMatches.run"
              >
                {run.isPending ? 'Checking banks…' : 'Run banking partner match'}
              </Button>
            </Box>
          </Stack>
        )}
        {run.error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {errorText(run.error)}
          </Alert>
        ) : null}
      </CardContent>
      <Divider />
      {result ? (
        <MatchResults
          run={result}
          applicationId={applicationId}
          category={productCategory}
          canCreateCase={canCreateCase}
          canOverride={canOverride}
        />
      ) : (
        <CardContent>
          <Typography variant="body2" color="text.secondary" data-testid="lenderMatches.empty">
            {latest.isPending ? 'Loading…' : 'No match has been run for this application yet.'}
          </Typography>
        </CardContent>
      )}
    </Card>
  );
}

/**
 * A figure that only an ELIGIBLE row has. Other rows get an empty fragment, not null: the DataTable shows "Not set" for a blank
 * cell, which would read as missing data when the figure simply does not apply.
 */
const figure = (r: LenderMatchResultView, text: string | null | undefined): ReactNode =>
  r.outcome === 'ELIGIBLE' ? (text ?? null) : <></>;

function MatchResults({
  run,
  applicationId,
  category,
  canCreateCase,
  canOverride,
}: {
  run: LenderMatchRun;
  applicationId: string;
  category: string;
  canCreateCase: boolean;
  canOverride: boolean;
}) {
  if (run.policyCount === 0)
    return (
      <Box data-testid="lenderMatches.results">
        <CardContent>
          <Alert severity="warning" data-testid="lenderMatches.nothingToCheck">
            {`No banking partner could be checked (run ${new Date(run.evaluatedAt).toLocaleString()}). A banking partner is checked only when it has an ACTIVE credit policy for this loan type and your firm has a current DSA code with it. Add these under Banking partners, then run the match again.`}
          </Alert>
        </CardContent>
      </Box>
    );
  return (
    <Box data-testid="lenderMatches.results">
      <CardContent sx={{ pb: 0 }}>
        <Typography variant="body2" color="text.secondary">
          {`${run.eligibleCount} of ${run.policyCount} banking partner policies eligible · run ${new Date(run.evaluatedAt).toLocaleString()}`}
        </Typography>
      </CardContent>
      <DataTable<LenderMatchResultView>
        dataTestId="lenderMatches.table"
        data={run.results}
        keyExtractor={(r) => r.policyId}
        emptyMessage="No banking partner has an ACTIVE policy for this product category where your firm has a current DSA code."
        columns={[
          { id: 'rank', header: '#', render: (r) => r.rank },
          {
            id: 'lender',
            header: 'Banking partner',
            render: (r) => (
              <>
                <Typography variant="body2" fontWeight={600}>
                  {r.lenderName}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {r.productName}
                </Typography>
              </>
            ),
          },
          {
            id: 'outcome',
            header: 'Outcome',
            render: (r) => (
              <Chip
                size="small"
                label={OUTCOME[r.outcome].label}
                color={OUTCOME[r.outcome].color}
                data-testid={`lenderMatches.outcome.${r.policyId}`}
              />
            ),
          },
          {
            id: 'why',
            header: 'Why',
            render: (r) =>
              r.outcome === 'ELIGIBLE'
                ? r.limitedBy
                  ? `Limited by ${LIMIT_TEXT[r.limitedBy]}`
                  : ''
                : r.outcome === 'NEEDS_DATA'
                  ? `Needs: ${r.missingFields.map((f) => FIELD_TEXT[f]).join(', ')}`
                  : r.reasons.map((x) => REASON_TEXT[x]).join('; '),
          },
          {
            id: 'amount',
            header: 'Eligible amount',
            align: 'right',
            render: (r) => figure(r, rupees(r.eligibleAmount)),
          },
          {
            id: 'emi',
            header: 'EMI',
            align: 'right',
            render: (r) =>
              figure(
                r,
                r.emiMin && r.emiMax
                  ? r.emiMin.amount === r.emiMax.amount
                    ? rupees(r.emiMin)
                    : `${rupees(r.emiMin)} – ${rupees(r.emiMax)}`
                  : null,
              ),
          },
          { id: 'foir', header: 'EMI % of income', align: 'right', render: (r) => figure(r, bpsText(r.foirBps)) },
          {
            id: 'fee',
            header: 'Processing fee',
            align: 'right',
            // An eligible row without a fee is a policy that charges none, not a missing value.
            render: (r) => figure(r, r.processingFee ? rupees(r.processingFee) : 'None'),
          },
          {
            id: 'action',
            header: '',
            align: 'right',
            render: (r) =>
              r.outcome === 'ELIGIBLE' && canCreateCase ? (
                <CreateCaseButton result={r} applicationId={applicationId} category={category} />
              ) : r.outcome === 'NOT_ELIGIBLE' ? (
                <OverrideControl
                  result={r}
                  runId={run.id}
                  applicationId={applicationId}
                  canOverride={canOverride}
                />
              ) : (
                <></>
              ),
          },
        ]}
      />
    </Box>
  );
}

/**
 * TC-WF3-014: a manager records, with a reason, that a Not eligible lender is still to be considered for this file. The rule result and
 * the eligible amount do not change; the run keeps the override beside the result, and the card shows it.
 */
function OverrideControl({
  result,
  runId,
  applicationId,
  canOverride,
}: {
  result: LenderMatchResultView;
  runId: string;
  applicationId: string;
  canOverride: boolean;
}) {
  const qc = useQueryClient();
  const base = `/v1/applications/${applicationId}/lender-matches`;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const key = useRef(newIdempotencyKey());
  const override = useMutation({
    meta: { handled: true },
    mutationFn: () =>
      apiFetch<LenderMatchRun>(`${base}/${runId}/overrides`, {
        method: 'POST',
        body: { policyId: result.policyId, reason: reason.trim() },
        idempotencyKey: key.current,
      }),
    onSuccess: (data) => {
      key.current = newIdempotencyKey();
      qc.setQueryData([base, 'latest'], data);
      setOpen(false);
      setReason('');
    },
  });

  if (result.override) {
    return (
      <Tooltip title={`Reason: ${result.override.reason}`}>
        <Chip
          size="small"
          color="warning"
          variant="outlined"
          label="Manager override"
          data-testid={`lenderMatches.overridden.${result.policyId}`}
        />
      </Tooltip>
    );
  }
  if (!canOverride) return <></>;

  const length = reason.trim().length;
  const valid = length >= 10 && length <= 500;
  return (
    <>
      <Button
        size="small"
        variant="outlined"
        onClick={() => setOpen(true)}
        data-testid={`lenderMatches.override.${result.policyId}`}
      >
        Override
      </Button>
      <Dialog open={open} onClose={() => !override.isPending && setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Override “Not eligible” for {result.lenderName}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            The rule result stays as it is. The override records that a manager still wants this banking
            partner considered for the file, with the reason below.
          </Typography>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            label="Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            helperText="10 to 500 characters. Do not write PAN, Aadhaar or account numbers."
            inputProps={{ 'data-testid': 'lenderMatches.override.reason', maxLength: 500 }}
          />
          {override.error ? (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorText(override.error)}
            </Alert>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={override.isPending}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={!valid || override.isPending}
            onClick={() => override.mutate()}
            data-testid="lenderMatches.override.submit"
          >
            Record override
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** Opens a lender case for this lender and product version under the lender's current empanelment for the category. */
function CreateCaseButton({
  result,
  applicationId,
  category,
}: {
  result: LenderMatchResultView;
  applicationId: string;
  category: string;
}) {
  const qc = useQueryClient();
  const key = useRef(newIdempotencyKey());
  // The file's lender cases (the same cache the lender-attempts panel uses). A lender that already has an open case on this file
  // cannot get a second one, so its button says so up front instead of failing on click.
  const cases = useQuery({
    queryKey: ['lender-cases', applicationId],
    queryFn: () => fetchLenderCases(applicationId),
    meta: { handled: true },
  });
  const open = openCaseFor(cases.data ?? [], result.lenderId);
  const priorCase = !open
    ? (cases.data ?? []).find(
        (c) => c.lenderId === result.lenderId && (c.status === 'REJECTED' || c.status === 'WITHDRAWN'),
      )
    : undefined;
  const create = useMutation({
    meta: { handled: true },
    mutationFn: async () => {
      const list = await apiFetch<{ data: Empanelment[] }>(`/v1/lenders/${result.lenderId}/empanelments`);
      const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
      const emp = empanelmentFor(list.data, category, today);
      if (!emp)
        throw new Error(
          `${result.lenderName} has no current DSA code for ${category}, so no case can be opened.`,
        );
      return createLenderCase(
        applicationId,
        { lenderId: result.lenderId, productVersionId: result.productVersionId, empanelmentId: emp.id },
        key.current,
      );
    },
    onSuccess: async () => {
      key.current = newIdempotencyKey();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['lender-cases', applicationId] }),
        qc.invalidateQueries({ queryKey: [`/v1/applications/${applicationId}`] }),
      ]);
    },
  });
  if (create.isSuccess) return <Chip size="small" color="success" variant="outlined" label="Case created" />;
  const blocked = open ? CASE_ALREADY_OPEN : null;
  return (
    <Stack alignItems="flex-end" sx={{ maxWidth: 240 }}>
      <Tooltip
        title={
          blocked ??
          (create.error
            ? createCaseErrorText(create.error)
            : 'Open a banking partner case for this banking partner and product')
        }
      >
        <span>
          <Button
            size="small"
            variant="outlined"
            disabled={create.isPending || blocked !== null}
            onClick={() => create.mutate()}
            data-testid={`lenderMatches.createCase.${result.policyId}`}
          >
            Create banking partner case
          </Button>
        </span>
      </Tooltip>
      {/* The reason is written out, not only in the tooltip: a phone or tablet cannot hover. */}
      {blocked ? (
        <Typography
          variant="caption"
          color="text.secondary"
          textAlign="right"
          data-testid={`lenderMatches.createCase.${result.policyId}.open`}
        >
          {blocked}
        </Typography>
      ) : create.error ? (
        <Typography
          variant="caption"
          color="error"
          textAlign="right"
          data-testid={`lenderMatches.createCase.${result.policyId}.error`}
        >
          {createCaseErrorText(create.error)}
        </Typography>
      ) : priorCase ? (
        <Typography
          variant="caption"
          color="text.secondary"
          textAlign="right"
          data-testid={`lenderMatches.createCase.${result.policyId}.prior`}
        >
          {priorCase.status === 'REJECTED'
            ? 'Previous attempt rejected — you can re-apply or pick another bank'
            : 'Previous attempt withdrawn — you can re-apply'}
        </Typography>
      ) : null}
    </Stack>
  );
}

export const CASE_ALREADY_OPEN =
  'A banking partner case for this banking partner is already open on this file.';
export const OTHER_CASE_OPEN =
  'Another banking partner case is open on this file, and only one banking partner at a time is allowed. Withdraw or close it first.';

/** Why Create lender case failed, in plain words. The one-lender-at-a-time refusal names no internal case id. */
export function createCaseErrorText(err: unknown): string {
  // By code, not class: the lender-case client throws its own ApiError (features/lender-cases/api.ts).
  if ((err as { code?: unknown } | null)?.code === 'ACTIVE_CASE_EXISTS') return OTHER_CASE_OPEN;
  return errorText(err);
}

/** The open lender case this file already has with the lender, if any (open = any status the one-per-lender rule counts). */
export function openCaseFor<T extends { lenderId: string; status: string }>(
  cases: T[],
  lenderId: string,
): T | undefined {
  return cases.find(
    (c) => c.lenderId === lenderId && ACTIVE_LENDER_CASE_STATUSES.has(c.status as LenderCaseStatus),
  );
}
