// The work of one stage of a loan file (owner: Bhushan, 2026-11-28). The stepper above picks the stage; this shows what the stage is
// for, a "to finish this step" checklist ticked from the file's own data, the action that moves the file on (only on the stage the
// file is at), and the cards for that stage's work. A finished stage stays open to look back at; an upcoming one says what it needs.
import type { CollateralView, CustomerProfileView } from '@dsa/contracts';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  Stack,
  Typography,
} from '@mui/material';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { apiFetch } from '../../../api/client';
import { fetchLatestLenderMatch } from '../latest-match';
import { hasPermission, useMe } from '../../../api/useMe';
import { AppButton } from '../../../ui';
import { useLookup, useResource } from '../../admin/api';
import { ChecklistCard } from '../../documents/ChecklistCard';
import { useChecklist } from '../../documents/api';
import { DownloadPackageButton } from '../../lender-cases/DownloadPackageButton';
import { LenderCasePanel } from '../../lender-cases/LenderCasePanel';
import { PriorStepsBanner } from '../ApplicationContextBar';
import type { Application } from '../ApplicationsPage';
import { BankingCard } from '../BankingCard';
import { CollateralCard } from '../CollateralCard';
import { InsuranceCard } from '../InsuranceCard'; // P4-04 (Dipanshu)
import { ProductVariantCard } from '../ProductVariantCard'; // P4-04 (Dipanshu)
import { FeeDisclosureCard } from '../FeeDisclosureCard';
import { LenderMatchesCard } from '../LenderMatchesCard';
import { JOURNEY, stagePosition, type JourneyState } from '../loan-file';
import { useApplicationReadiness } from '../readiness';
import {
  missingProfileFields,
  openChecks,
  SECURED_CATEGORIES,
  stageChecks,
  type CheckState,
  type FileFacts,
} from '../stage-checks';
import { ApplicantsTab } from './ApplicantsTab';
import { DownloadApplicationButton } from './DownloadApplicationButton';
import { EligibilityTab } from './EligibilityTab';
import { CUSTOMER_UPLOAD_LINKS_OPEN } from '../../document-sharing/upload-links-state';

interface Party {
  customerId: string;
  role: 'PRIMARY' | 'CO_APPLICANT' | 'GUARANTOR';
  partyType: 'INDIVIDUAL' | 'ENTITY';
  removedAt: string | null;
}

const MARK: Record<CheckState, { symbol: string; color: string; label: string }> = {
  done: { symbol: '✓', color: 'success.main', label: 'Done' },
  todo: { symbol: '○', color: 'warning.main', label: 'To do' },
  optional: { symbol: '–', color: 'text.disabled', label: 'Optional' },
  unknown: { symbol: '?', color: 'text.disabled', label: 'Cannot be checked with your permissions' },
};

/** Everything the checklists need, read once for the file. A part the caller cannot read stays null ("not known"). */
export function useFileFacts(app: Application): FileFacts {
  const me = useMe();
  const parties = useLookup<Party>(`/v1/applications/${app.id}/parties`);
  const collateral = useLookup<CollateralView>(`/v1/applications/${app.id}/collateral`);
  const inputs = useResource<{ declaredMonthlyIncome: unknown; verifiedMonthlyIncome: unknown }>(
    `/v1/applications/${app.id}/eligibility-inputs`,
  );

  const live = (parties.data ?? []).filter((p) => p.removedAt === null);
  const primaryParty = live.find((p) => p.role === 'PRIMARY');
  const primaryCustomerId = primaryParty?.customerId ?? app.customerId;
  const primaryPartyType: 'INDIVIDUAL' | 'ENTITY' =
    primaryParty?.partyType ?? (app.applicantType === 'NON_INDIVIDUAL' ? 'ENTITY' : 'INDIVIDUAL');
  const coApplicantParties = live.filter((p) => p.role === 'CO_APPLICANT');
  const applicantTargets = [
    { customerId: primaryCustomerId, partyType: primaryPartyType },
    ...coApplicantParties.map((p) => ({ customerId: p.customerId, partyType: p.partyType })),
  ];
  const profileQueries = useQueries({
    queries: applicantTargets.map((t) => ({
      queryKey: [`/v1/customers/${t.customerId}/profile`],
      queryFn: () => apiFetch<CustomerProfileView>(`/v1/customers/${t.customerId}/profile`),
      enabled: Boolean(t.customerId),
    })),
  });

  const checklist = useChecklist(app.id);
  const canMatch = hasPermission(me.data, 'lender_match.run');
  const matchBase = `/v1/applications/${app.id}/lender-matches`;
  const match = useQuery({
    queryKey: [matchBase, 'latest'],
    queryFn: () => fetchLatestLenderMatch(matchBase),
    enabled: canMatch,
  });
  const canCases = hasPermission(me.data, 'lender_case.read');
  const cases = useLookup<{ status: string }>(`/v1/applications/${app.id}/lender-cases`, {}, canCases);

  const onApplication = !!(inputs.data?.declaredMonthlyIncome || inputs.data?.verifiedMonthlyIncome);
  const primaryQuery = profileQueries[0];
  let borrowerIncome: boolean | null;
  let applicantProfileComplete: boolean | null;
  let applicantBankAccountComplete: boolean | null;
  let applicantProfileMissing: string[] = [];

  if (primaryQuery?.error) {
    borrowerIncome = onApplication || inputs.error ? (onApplication ? true : null) : false;
    applicantProfileComplete = null;
    applicantBankAccountComplete = null;
  } else if (primaryQuery?.data) {
    applicantProfileMissing = missingProfileFields(primaryQuery.data, primaryPartyType, {
      requireBankAccount: true,
    });
    applicantProfileComplete = applicantProfileMissing.length === 0;
    applicantBankAccountComplete = Boolean(primaryQuery.data.hasBankAccount);
    borrowerIncome = !!(onApplication || primaryQuery.data.monthlyIncome);
  } else {
    borrowerIncome = onApplication ? true : false;
    applicantProfileComplete = false;
    applicantBankAccountComplete = null;
  }

  let coApplicantProfilesComplete: boolean | null = true;
  const coApplicantProfileMissing: string[] = [];
  if (coApplicantParties.length > 0) {
    let anyError = false;
    let anyPending = false;
    let anyIncomplete = false;
    coApplicantParties.forEach((party, idx) => {
      const q = profileQueries[idx + 1];
      if (q?.error) {
        anyError = true;
      } else if (q?.data) {
        const missing = missingProfileFields(q.data, party.partyType);
        if (missing.length > 0) {
          anyIncomplete = true;
          const prefix =
            coApplicantParties.length === 1 ? 'Missing on co-applicant profile' : `Co-applicant ${idx + 1}`;
          coApplicantProfileMissing.push(`${prefix}: ${missing.join(', ')}`);
        }
      } else {
        anyPending = true;
      }
    });
    if (anyIncomplete) {
      coApplicantProfilesComplete = false;
    } else if (anyError) {
      coApplicantProfilesComplete = null;
    } else if (anyPending) {
      coApplicantProfilesComplete = false;
    } else {
      coApplicantProfilesComplete = true;
    }
  }

  const summary = checklist.data?.summary;
  return {
    productCategory: app.productCategory,
    productChosen: !!app.productVersionId,
    tenureMonths: app.tenureMonths,
    purposeCode: app.purposeCode,
    borrowerIncome,
    applicantProfileComplete,
    applicantProfileMissing,
    applicantBankAccountComplete,
    coApplicants: coApplicantParties.length,
    coApplicantProfilesComplete,
    coApplicantProfileMissing,
    collateralItems: collateral.error ? null : (collateral.data?.length ?? 0),
    checklist: summary
      ? {
          total: summary.total,
          outstandingMandatory: summary.outstandingMandatory,
          complete: summary.complete,
        }
      : null,
    eligibleLenders: canMatch && match.data !== undefined ? (match.data?.eligibleCount ?? 0) : null,
    lenderCases: canCases && cases.data ? cases.data.map((c) => c.status) : null,
  };
}

interface DisplayCheckItem {
  label: string;
  state: CheckState;
  hint?: string;
  fixPath?: string;
}

function Checklist({ items }: { items: DisplayCheckItem[] }) {
  return (
    <Stack spacing={1} data-testid="application.stage-checklist">
      {items.map((c) => (
        <Stack
          key={c.label}
          direction="row"
          spacing={1.5}
          alignItems="flex-start"
          justifyContent="space-between"
          data-state={c.state}
        >
          <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ minWidth: 0 }}>
            <Box
              title={MARK[c.state].label}
              sx={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                fontSize: 13,
                fontWeight: 700,
                color: c.state === 'done' ? '#fff' : MARK[c.state].color,
                bgcolor: c.state === 'done' ? 'success.main' : 'transparent',
                border: c.state === 'done' ? 'none' : '2px solid',
                borderColor: MARK[c.state].color,
              }}
            >
              {MARK[c.state].symbol}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography
                variant="body2"
                sx={{
                  fontWeight: c.state === 'todo' ? 600 : 500,
                  color: c.state === 'optional' ? 'text.secondary' : 'text.primary',
                }}
              >
                {c.label}
                {c.state === 'optional' && ' (optional)'}
              </Typography>
              {c.hint && c.state !== 'done' && (
                <Typography variant="caption" color="text.secondary">
                  {c.hint}
                </Typography>
              )}
            </Box>
          </Stack>
          {c.state === 'todo' && c.fixPath && (
            <Button
              size="small"
              variant="text"
              component={RouterLink}
              to={c.fixPath}
              sx={{ flexShrink: 0, minWidth: 'auto', py: 0 }}
            >
              Fix
            </Button>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

export function StagePanel({
  app,
  journey,
  index,
  onSelect,
  nextStep,
  loanRequest,
}: {
  app: Application;
  journey: JourneyState;
  index: number;
  onSelect: (index: number) => void;
  /** The other actions on the file (withdraw, cancel, send back), shown after the step's work on the stage the file is at. */
  nextStep: ReactNode;
  /** The loan request form (the Draft stage). */
  loanRequest: ReactNode;
}) {
  const me = useMe();
  const stage = JOURNEY[index]!;
  const position = stagePosition(index, journey);
  const facts = useFileFacts(app);
  const readiness = useApplicationReadiness(app.id);
  const backendStage = readiness.data?.stages.find((s) => s.key === stage.key);
  const checks: DisplayCheckItem[] = backendStage
    ? backendStage.items.map((i) => ({
        label: i.label,
        state: i.state,
        hint: i.hint,
        fixPath: i.fixPath,
      }))
    : stageChecks(stage.key, facts);
  const open = openChecks(checks);
  const current = journey.activeIndex;
  // An upcoming step's work can be previewed (a DSA often checks eligibility before the documents are in); it does not move the file.
  const [preview, setPreview] = useState(false);
  useEffect(() => setPreview(false), [index]);
  const [optionalOpen, setOptionalOpen] = useState(
    () => Boolean(app.productVariant && app.productVariant !== 'FRESH'),
  );

  const chip =
    position === 'current'
      ? { label: 'Current step', color: 'primary' as const }
      : position === 'done'
        ? { label: 'Done', color: 'success' as const }
        : position === 'stopped'
          ? { label: 'Stopped here', color: 'error' as const }
          : { label: 'Upcoming', color: 'default' as const };

  const securedLoan = (SECURED_CATEGORIES as readonly string[]).includes(app.productCategory);
  const showCollateralInline = securedLoan || (facts.collateralItems ?? 0) > 0;

  let work: ReactNode = null;
  switch (stage.key) {
    case 'draft':
      work = (
        <>
          <ApplicantsTab app={app} />
          {loanRequest}
          {showCollateralInline && <CollateralCard app={app} />}
          <Accordion
            expanded={optionalOpen}
            onChange={(_, exp) => setOptionalOpen(exp)}
            variant="outlined"
            sx={{ borderRadius: '12px !important', '&:before': { display: 'none' } }}
          >
            <AccordionSummary expandIcon={<Typography variant="body2">{optionalOpen ? '▲' : '▼'}</Typography>}>
              <Typography variant="subtitle2" fontWeight={600}>
                Optional: Balance transfer / top-up, insurance{!showCollateralInline ? ' & collateral' : ''}
              </Typography>
            </AccordionSummary>
            <AccordionDetails>
              <Stack spacing={2}>
                <ProductVariantCard app={app} />
                <InsuranceCard app={app} />
                {!showCollateralInline && <CollateralCard app={app} />}
              </Stack>
            </AccordionDetails>
          </Accordion>
        </>
      );
      break;
    case 'documents':
      work = (
        <>
          <Stack direction="row" spacing={1} justifyContent="flex-end" flexWrap="wrap" useFlexGap sx={{ mb: -1 }}>
            <AppButton
              size="small"
              variant="outlined"
              to={`/documents?application=${encodeURIComponent(app.id)}`}
              dataTestId="application.stage-documents-page"
            >
              Open full Documents page
            </AppButton>
            {hasPermission(me.data, 'document.upload') && CUSTOMER_UPLOAD_LINKS_OPEN && (
              <AppButton
                size="small"
                variant="outlined"
                to={`/document-sharing?applicationId=${encodeURIComponent(app.id)}&action=upload-link`}
                dataTestId="application.stage-upload-link"
              >
                Send the customer an upload link
              </AppButton>
            )}
          </Stack>
          <ChecklistCard applicationId={app.id} />
        </>
      );
      break;
    case 'review':
      work = (
        <>
          <EligibilityTab app={app} />
          <BankingCard applicationId={app.id} />
        </>
      );
      break;
    case 'ready':
      work = (
        <>
          {hasPermission(me.data, 'lender_match.run') && (
            <LenderMatchesCard applicationId={app.id} productCategory={app.productCategory} />
          )}
          <FeeDisclosureCard applicationId={app.id} />
          <div data-slot="application.lender-cases">
            <LenderCasePanel applicationId={app.id} productCategory={app.productCategory} />
          </div>
        </>
      );
      break;
    case 'lender': {
      const readyIndex = JOURNEY.findIndex((j) => j.key === 'ready');
      work = (
        <>
          {app.status === 'REJECTED' && (
            <Alert
              severity="info"
              sx={{ mb: 2 }}
              action={
                readyIndex >= 0 ? (
                  <AppButton
                    size="small"
                    variant="outlined"
                    onClick={() => onSelect(readyIndex)}
                    dataTestId="application.reapply-eligible-bank"
                  >
                    Choose another eligible bank
                  </AppButton>
                ) : undefined
              }
            >
              A banking partner rejected this file. You can re-apply to another eligible banking partner on
              this same application—go back to Step {readyIndex + 1} to pick from your eligible matches, or
              click <b>+ New Banking Partner Attempt</b> below.
            </Alert>
          )}
          <div data-slot="application.lender-cases">
            <LenderCasePanel applicationId={app.id} productCategory={app.productCategory} />
          </div>
        </>
      );
      break;
    }
    case 'disbursed':
      work = (
        <>
          {(app.status === 'DISBURSED' || app.status === 'CLOSED') && (
            <Alert
              severity="success"
              sx={{ mb: 2 }}
              action={
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <DownloadApplicationButton app={app} variant="contained" />
                  <DownloadPackageButton applicationId={app.id} />
                </Stack>
              }
            >
              This loan application is completed. You can download a copy of the full application or
              print/save it as a PDF.
            </Alert>
          )}
          <div data-slot="application.lender-cases">
            <LenderCasePanel applicationId={app.id} productCategory={app.productCategory} />
          </div>
        </>
      );
      break;
    default:
      work = (
        <div data-slot="application.lender-cases">
          <LenderCasePanel applicationId={app.id} productCategory={app.productCategory} />
        </div>
      );
  }

  return (
    <Box data-testid={`application.stage-panel.${stage.key}`}>
      <PriorStepsBanner applicationId={app.id} targetStage={stage.key} />
      <Box
        sx={{
          border: 1,
          borderColor: position === 'current' ? 'primary.light' : 'divider',
          borderRadius: '12px',
          bgcolor: 'background.paper',
          p: 2.5,
          mb: 3,
        }}
      >
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.5 }}>
            Step {index + 1} of {JOURNEY.length}
          </Typography>
          <Chip size="small" label={chip.label} color={chip.color} sx={{ fontWeight: 700 }} />
        </Stack>
        <Typography variant="h6" sx={{ fontWeight: 700, mt: 0.5 }}>
          {stage.label}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {stage.purpose}
        </Typography>
        <Typography
          variant="caption"
          component="div"
          sx={{ mt: 0.5, mb: 2 }}
          data-testid="application.stage-moves-on"
        >
          <b>How it moves on:</b> {stage.movesOn}
        </Typography>

        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
          {position === 'done' ? 'What this step needed' : 'To finish this step'}
          {position !== 'done' && open > 0 ? ` · ${open} to do` : ''}
        </Typography>
        <Checklist items={checks} />

        {position === 'upcoming' && (
          <Alert severity="info" sx={{ mt: 2 }} data-testid="application.stage-upcoming">
            The file is at {JOURNEY[current]?.label ?? 'an earlier step'}. This step opens once that one is
            finished.{' '}
            <Box
              component="button"
              type="button"
              onClick={() => onSelect(current)}
              sx={{
                border: 0,
                p: 0,
                bgcolor: 'transparent',
                color: 'primary.main',
                cursor: 'pointer',
                font: 'inherit',
                textDecoration: 'underline',
              }}
            >
              Go to the current step
            </Box>
            {' · '}
            <Box
              component="button"
              type="button"
              onClick={() => setPreview((p) => !p)}
              data-testid="application.stage-preview"
              sx={{
                border: 0,
                p: 0,
                bgcolor: 'transparent',
                color: 'primary.main',
                cursor: 'pointer',
                font: 'inherit',
                textDecoration: 'underline',
              }}
            >
              {preview ? 'Hide the preview' : 'Preview this step'}
            </Box>
          </Alert>
        )}
      </Box>

      {(position !== 'upcoming' || preview) && <Box sx={{ '& > *': { mb: 3 } }}>{work}</Box>}

      {/* Last, after the step's work: withdraw, cancel or send back is decided once the documents and eligibility have been seen. */}
      {position === 'current' || position === 'stopped' ? nextStep : null}
    </Box>
  );
}
