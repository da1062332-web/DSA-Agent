// apps/web/src/features/verifications/ConsentSelect.tsx — DEF-26. Chooses the consent that backs a verification from the consents the
// customer gave, instead of a typed consent record id that no screen shows. Used by "Run a provider check" and "Perform verification check".
// For a loan application the consents are its customer's (the server checks the same). A lead's consents come from GET /v1/leads/{id}/consents
// (Step 6, 2026-12-08). A person whose consents cannot be read keeps the typed id, so the form is never blocked by the picker.
import React, { useEffect, useMemo, useRef } from 'react';
import { Link as RouterLink, useInRouterContext } from 'react-router-dom';
import { Link, MenuItem, TextField } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { VerificationSubjectType } from '@dsa/contracts';
import { ApiError, apiFetch } from '../../api/client';
import { getCustomerConsents } from '../customers/api';
import type { ConsentResource } from '../customers/types';
import {
  RECORD_CONNECTOR_CONSENT_PATH,
  SUBJECT_WORDS,
  connectorConsentAsConsent,
  consentOptionLabel,
  type ConnectorKycConsentLike,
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

function RecordLink({ to, words }: { to: string; words: string }) {
  const inRouter = useInRouterContext();
  return inRouter ? (
    <Link component={RouterLink} to={to}>
      {words}
    </Link>
  ) : (
    <Link href={to}>{words}</Link>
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
    !complete || isLead ? null : subjectType === 'CUSTOMER' ? id : (application.data?.customerId ?? null);

  // A lead's own consents (GET /v1/leads/{id}/consents; recorded when the lead is captured).
  const leadConsents = useQuery({
    queryKey: ['lead-consents', id],
    queryFn: async () =>
      (await apiFetch<{ data: ConsentResource[] }>(`/v1/leads/${encodeURIComponent(id)}/consents`)).data,
    enabled: complete && isLead,
    retry: false,
  });
  const customerConsents = useQuery({
    queryKey: ['customer-consents', customerId],
    queryFn: () => getCustomerConsents(customerId as string),
    enabled: Boolean(customerId),
    retry: false,
  });
  // A connector has its own KYC consent (migration 0169). A 404 means it has none yet: a state, not an error.
  const isConnector = subjectType === 'CONNECTOR';
  const connectorConsent = useQuery<ConnectorKycConsentLike | null>({
    queryKey: ['connector-kyc-consent', id],
    queryFn: async () => {
      try {
        return await apiFetch<ConnectorKycConsentLike>(
          `/v1/connectors/${encodeURIComponent(id)}/kyc-consent`,
        );
      } catch (err) {
        if (err instanceof ApiError && err.httpStatus === 404) return null;
        throw err;
      }
    },
    enabled: complete && isConnector,
    retry: false,
  });
  const consents = isConnector ? connectorConsent : isLead ? leadConsents : customerConsents;
  const consentList = isConnector
    ? connectorConsent.data
      ? [connectorConsentAsConsent(connectorConsent.data)]
      : []
    : isLead
      ? leadConsents.data
      : customerConsents.data;
  const ownerId = isConnector || isLead ? (complete ? id : null) : customerId;
  const options = useMemo(
    () => (consents.isSuccess ? usableVerificationConsents(consentList, new Date()) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [consents.isSuccess, consents.data],
  );

  // A consent belongs to one subject, so a new kind of subject starts with no consent.
  const lastType = useRef(subjectType);
  useEffect(() => {
    if (lastType.current === subjectType) return;
    lastType.current = subjectType;
    if (value && !disabled) onChange('');
  }, [subjectType, value, disabled, onChange]);

  // Keep the chosen consent in step with the subject: one consent on offer is chosen for the person, and a consent of another subject
  // (left over after the id was changed) is dropped.
  useEffect(() => {
    if (disabled) return;
    if (!ownerId) {
      if (value && !complete) onChange('');
      return;
    }
    if (!consents.isSuccess) return;
    const next = pickConsent(options, value);
    if (next !== value) onChange(next);
  }, [disabled, ownerId, complete, consents.isSuccess, options, value, onChange]);

  const unreadable = consents.isError || (subjectType === 'LOAN_APPLICATION' && application.isError);
  if (unreadable) {
    const guidance =
      subjectType === 'LOAN_APPLICATION' && application.isError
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

  const recordLink = isConnector ? (
    <RecordLink to={RECORD_CONNECTOR_CONSENT_PATH} words="Record it on the connector's Verification tab" />
  ) : isLead ? (
    <RecordLink to={`/leads/${encodeURIComponent(id)}`} words="Open the lead" />
  ) : (
    <RecordLink
      to={recordVerificationConsentPath(ownerId ?? '')}
      words="Record one on the customer's consents page"
    />
  );
  const loading =
    complete && (consents.isLoading || (subjectType === 'LOAN_APPLICATION' && application.isLoading));
  let guidance: React.ReactNode;
  if (!complete)
    guidance = `Enter the ${SUBJECT_WORDS[subjectType]} id first. Its verification consents are then listed here.`;
  else if (loading || !consents.isSuccess) guidance = 'Loading the consents…';
  else if (options.length === 0) guidance = <>No active consent for verification checks. {recordLink}.</>;
  else guidance = 'Only active consents given for verification checks are listed.';
  // A form error replaces the guidance, but with no consent on offer the way to record one stays next to it.
  const noneOnOffer = complete && consents.isSuccess && options.length === 0 && Boolean(ownerId);
  const shownHelp: React.ReactNode = error ? (
    noneOnOffer ? (
      <>
        {helperText} {recordLink}.
      </>
    ) : (
      helperText
    )
  ) : (
    guidance
  );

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
