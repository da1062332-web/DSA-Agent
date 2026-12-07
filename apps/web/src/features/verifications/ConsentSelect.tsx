// apps/web/src/features/verifications/ConsentSelect.tsx — DEF-26. Chooses the consent that backs a verification from the consents the
// customer gave, instead of a typed consent record id that no screen shows. Used by "Run a provider check" and "Perform verification check".
// For a loan application the consents are its customer's (the server checks the same). Leads have no consent list in the API yet, so a lead
// keeps the typed id; so does a person whose consents cannot be read, so the form is never blocked by the picker.
import React, { useEffect, useMemo, useRef } from 'react';
import { Link as RouterLink, useInRouterContext } from 'react-router-dom';
import { Link, MenuItem, TextField } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { VerificationSubjectType } from '@dsa/contracts';
import { apiFetch } from '../../api/client';
import { getCustomerConsents } from '../customers/api';
import {
  SUBJECT_WORDS,
  consentOptionLabel,
  isCompleteSubjectId,
  pickConsent,
  recordVerificationConsentPath,
  usableVerificationConsents,
} from './verification-consents';

export interface ConsentSelectProps {
  subjectType: VerificationSubjectType;
  subjectId: string;
  value: string;
  onChange: (consentRecordId: string) => void;
  disabled?: boolean;
  /** A message from the form's own checks; shown instead of the picker's guidance. */
  error?: boolean;
  helperText?: string;
  testId?: string;
  required?: boolean;
}

function RecordLink({ customerId }: { customerId: string }) {
  const inRouter = useInRouterContext();
  const to = recordVerificationConsentPath(customerId);
  return inRouter ? (
    <Link component={RouterLink} to={to}>
      Record one on the customer's consents page
    </Link>
  ) : (
    <Link href={to}>Record one on the customer's consents page</Link>
  );
}

export function ConsentSelect(props: ConsentSelectProps) {
  const { subjectType, value, onChange, disabled, error, helperText, testId, required } = props;
  const id = props.subjectId.trim();
  const complete = isCompleteSubjectId(subjectType, id);
  const isLead = subjectType === 'LEAD';

  const application = useQuery({
    queryKey: ['verification-consent-application', id],
    queryFn: () => apiFetch<{ customerId: string }>(`/v1/applications/${encodeURIComponent(id)}`),
    enabled: complete && subjectType === 'LOAN_APPLICATION',
    retry: false,
  });
  const customerId =
    !complete || isLead
      ? null
      : subjectType === 'CUSTOMER'
        ? id
        : (application.data?.customerId ?? null);

  const consents = useQuery({
    queryKey: ['customer-consents', customerId],
    queryFn: () => getCustomerConsents(customerId as string),
    enabled: Boolean(customerId),
    retry: false,
  });
  const options = useMemo(
    () => (consents.isSuccess ? usableVerificationConsents(consents.data, new Date()) : []),
    [consents.isSuccess, consents.data],
  );

  // A consent belongs to one subject, so a new kind of subject starts with no consent (also for a lead, whose id is typed).
  const lastType = useRef(subjectType);
  useEffect(() => {
    if (lastType.current === subjectType) return;
    lastType.current = subjectType;
    if (value && !disabled) onChange('');
  }, [subjectType, value, disabled, onChange]);

  // Keep the chosen consent in step with the subject: one consent on offer is chosen for the person, and a consent of another subject
  // (left over after the id was changed) is dropped.
  useEffect(() => {
    if (isLead || disabled) return;
    if (!customerId) {
      if (value && !complete) onChange('');
      return;
    }
    if (!consents.isSuccess) return;
    const next = pickConsent(options, value);
    if (next !== value) onChange(next);
  }, [isLead, disabled, customerId, complete, consents.isSuccess, options, value, onChange]);

  const unreadable = consents.isError || (subjectType === 'LOAN_APPLICATION' && application.isError);
  if (isLead || unreadable) {
    const guidance = isLead
      ? "Leads' consents cannot be listed here yet. Paste the consent record id (cnst_…)."
      : subjectType === 'LOAN_APPLICATION' && application.isError
        ? 'This loan application could not be found. Check the id, or paste the consent record id (cnst_…).'
        : 'The consents could not be loaded. Paste the consent record id (cnst_…).';
    return (
      <TextField
        size="small"
        fullWidth
        required={required}
        label="Consent record id (cnst_…)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        error={error}
        helperText={error ? helperText : guidance}
        autoComplete="off"
        spellCheck={false}
        data-testid={testId}
      />
    );
  }

  const loading = complete && (consents.isLoading || (subjectType === 'LOAN_APPLICATION' && application.isLoading));
  let guidance: React.ReactNode;
  if (!complete) guidance = `Enter the ${SUBJECT_WORDS[subjectType]} id first. Its verification consents are then listed here.`;
  else if (loading || !consents.isSuccess) guidance = 'Loading the consents…';
  else if (options.length === 0)
    guidance = (
      <>
        No active consent for verification checks. <RecordLink customerId={customerId as string} />.
      </>
    );
  else guidance = 'Only active consents given for verification checks are listed.';
  // A form error replaces the guidance, but with no consent on offer the way to record one stays next to it.
  const noneOnOffer = complete && consents.isSuccess && options.length === 0 && Boolean(customerId);
  const shownHelp: React.ReactNode = error
    ? noneOnOffer
      ? (
          <>
            {helperText} <RecordLink customerId={customerId as string} />.
          </>
        )
      : helperText
    : guidance;

  const shown = options.some((c) => c.id === value) ? value : '';
  return (
    <TextField
      select
      size="small"
      fullWidth
      required={required}
      label="Verification consent"
      value={shown}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled || options.length === 0}
      error={error}
      helperText={shownHelp}
      data-testid={testId}
    >
      {options.map((c) => (
        <MenuItem key={c.id} value={c.id}>
          {consentOptionLabel(c)}
        </MenuItem>
      ))}
    </TextField>
  );
}
