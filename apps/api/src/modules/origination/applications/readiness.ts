import { AppError, type BorrowerFinancials } from '@dsa/contracts';
import type { Router } from 'express';
import { sql } from 'kysely';
import { requireCtx } from '../../../http/request';
import type { ApiDeps } from '../../types';
import { isComplete } from './application-port';
import { applicationScope } from './applications';
import { CHECKLIST_DONE_STATUSES } from './checklist-schemas';
import type { Row } from './db';

export type StageKey =
  | 'draft'
  | 'documents'
  | 'review'
  | 'ready'
  | 'lender'
  | 'sanctioned'
  | 'disbursed';

export interface ReadinessItem {
  code: string;
  label: string;
  state: 'done' | 'todo' | 'optional';
  hint?: string;
  fixPath?: string;
}

export interface StageBlocker {
  code: string;
  field: string;
  message: string;
  fixPath: string;
}

export interface StageReadiness {
  key: StageKey;
  label: string;
  status: string;
  position: 'done' | 'current' | 'upcoming' | 'stopped';
  readyToAdvance: boolean;
  openCount: number;
  items: ReadinessItem[];
  blockers: StageBlocker[];
}

export interface ApplicationReadiness {
  applicationId: string;
  customerId: string;
  status: string;
  activeStage: StageKey;
  stages: StageReadiness[];
  summary: {
    productChosen: boolean;
    primaryProfileComplete: boolean;
    primaryProfileMissing: string[];
    bankAccountComplete: boolean;
    coApplicantCount: number;
    coApplicantProfilesComplete: boolean;
    collateralCount: number;
    collateralRequired: boolean;
    checklistTotal: number;
    checklistMandatory: number;
    checklistOutstandingMandatory: number;
    checklistComplete: boolean;
    eligibleLenders: number;
    feeDisclosureCount: number;
    lenderCaseCount: number;
  };
}

const SECURED_CATEGORIES = new Set(['HL', 'LAP']);
const NON_WORKING_EMPLOYMENT = new Set(['RETIRED', 'HOMEMAKER', 'STUDENT']);
const AFTER_SUBMISSION = new Set([
  'SUBMITTED',
  'UNDER_PROCESSING',
  'QUERY_RAISED',
  'QUERY_RESPONDED',
  'SANCTIONED',
  'PARTIALLY_DISBURSED',
  'DISBURSED',
  'CLOSED',
]);
const SANCTIONED_CASES = new Set(['SANCTIONED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED']);

const STAGE_DEFS: readonly { key: StageKey; label: string; status: string }[] = [
  { key: 'draft', label: 'Draft', status: 'DRAFT' },
  { key: 'documents', label: 'Documents', status: 'DOCUMENTS_PENDING' },
  { key: 'review', label: 'Credit review', status: 'UNDER_REVIEW' },
  { key: 'ready', label: 'Ready', status: 'READY_FOR_SUBMISSION' },
  { key: 'lender', label: 'With banking partner', status: 'SUBMITTED' },
  { key: 'sanctioned', label: 'Approved', status: 'SANCTIONED' },
  { key: 'disbursed', label: 'Paid out', status: 'DISBURSED' },
];

/** Evaluates missing borrower profile fields using the canonical CRM financials view. */
export function missingProfileFieldsFromFinancials(
  f: BorrowerFinancials | null | undefined,
  partyType: 'INDIVIDUAL' | 'ENTITY',
  opts: { requireBankAccount?: boolean } = {},
): string[] {
  const missing: string[] = [];
  if (partyType === 'ENTITY' && !f?.constitution) {
    missing.push('Constitution');
  }
  if (!f?.employmentType) {
    missing.push('Employment type');
  }
  const needsWork = !f?.employmentType || !NON_WORKING_EMPLOYMENT.has(f.employmentType);
  if (needsWork) {
    if (f?.hasWorkplaceName === false) {
      missing.push('Employer or business name');
    }
    if (f?.vintageMonths === null || f?.vintageMonths === undefined) {
      missing.push('Years in work');
    }
  }
  if (!f?.monthlyIncome) {
    missing.push('Monthly income');
  }
  if (!f?.monthlyObligations) {
    missing.push('Monthly EMIs');
  }
  if (opts.requireBankAccount && f?.hasBankAccount === false) {
    missing.push('Bank account details');
  }
  return missing;
}

export interface ReadinessInput {
  applicationId: string;
  customerId: string;
  status: string;
  productCategory: string;
  productVersionId: string | null;
  requestedAmount: string | number;
  tenureMonths: number | null;
  purposeCode: string | null;
  applicantType: string;
  primaryCustomerId: string;
  primaryPartyType: 'INDIVIDUAL' | 'ENTITY';
  primaryFinancials: BorrowerFinancials | null;
  coApplicants: { customerId: string; partyType: 'INDIVIDUAL' | 'ENTITY'; financials: BorrowerFinancials | null }[];
  collateralCount: number;
  checklistItems: { mandatory: boolean; status: string }[];
  eligibleLenders: number;
  feeDisclosureCount: number;
  lenderCaseStatuses: string[];
  hasFinancialsPort: boolean;
}

function resolveActiveIndex(status: string): number {
  if (status === 'PARTIALLY_DISBURSED' || status === 'DISBURSED' || status === 'CLOSED') {
    return STAGE_DEFS.findIndex((s) => s.key === 'disbursed');
  }
  const idx = STAGE_DEFS.findIndex((s) => s.status === status);
  return idx >= 0 ? idx : 0;
}

/** Pure stage-by-stage backend readiness calculator matching transition and submission rules. */
export function computeApplicationReadiness(input: ReadinessInput): ApplicationReadiness {
  const activeIdx = resolveActiveIndex(input.status);
  const activeStage = STAGE_DEFS[activeIdx]!.key;
  const terminalStopped = ['REJECTED', 'WITHDRAWN', 'CANCELLED'].includes(input.status);
  const activeDone = input.status === 'DISBURSED' || input.status === 'CLOSED';

  const positionFor = (idx: number): StageReadiness['position'] => {
    if (idx < activeIdx || (idx === activeIdx && activeDone)) return 'done';
    if (idx === activeIdx) return terminalStopped ? 'stopped' : 'current';
    return 'upcoming';
  };

  const amountNum = Number(input.requestedAmount);
  const validAmount = Number.isFinite(amountNum) && amountNum > 0;
  const validTenure =
    input.tenureMonths !== null &&
    Number.isInteger(input.tenureMonths) &&
    input.tenureMonths >= 1 &&
    input.tenureMonths <= 480;
  const validPurpose = Boolean(input.purposeCode && input.purposeCode.trim().length > 0);
  const productChosen = Boolean(input.productVersionId);
  const collateralRequired = SECURED_CATEGORIES.has(input.productCategory);
  const collateralOk = !collateralRequired || input.collateralCount > 0;

  const primaryProfileMissing = input.hasFinancialsPort
    ? missingProfileFieldsFromFinancials(input.primaryFinancials, input.primaryPartyType, {
        requireBankAccount: true,
      })
    : [];
  const primaryProfileComplete = !input.hasFinancialsPort || primaryProfileMissing.length === 0;
  const bankAccountComplete = !input.hasFinancialsPort || Boolean(input.primaryFinancials?.hasBankAccount);

  const coAppMissingDetails: { customerId: string; missing: string[] }[] = [];
  if (input.hasFinancialsPort) {
    for (const ca of input.coApplicants) {
      const missing = missingProfileFieldsFromFinancials(ca.financials, ca.partyType, {
        requireBankAccount: false,
      });
      if (missing.length > 0) coAppMissingDetails.push({ customerId: ca.customerId, missing });
    }
  }
  const coApplicantProfilesComplete = coAppMissingDetails.length === 0;

  const mandatoryItems = input.checklistItems.filter((i) => i.mandatory);
  const outstandingMandatory = mandatoryItems.filter(
    (i) => !CHECKLIST_DONE_STATUSES.includes(i.status as never),
  ).length;
  const checklistComplete = input.checklistItems.length > 0 && isComplete(input.checklistItems as never);

  const draftPath = `/applications/${encodeURIComponent(input.applicationId)}?step=draft`;
  const docsPath = `/documents?application=${encodeURIComponent(input.applicationId)}`;
  const reviewPath = `/applications/${encodeURIComponent(input.applicationId)}?step=review`;
  const readyPath = `/applications/${encodeURIComponent(input.applicationId)}?step=ready`;
  const primaryProfilePath = `/customers/${encodeURIComponent(input.primaryCustomerId)}`;

  const stages: StageReadiness[] = STAGE_DEFS.map((def, idx) => {
    const position = positionFor(idx);
    const items: ReadinessItem[] = [];
    const blockers: StageBlocker[] = [];

    const pushTodo = (
      code: string,
      field: string,
      label: string,
      message: string,
      fixPath: string,
      hint?: string,
    ) => {
      items.push({ code, label, state: 'todo', hint, fixPath });
      blockers.push({ code, field, message, fixPath });
    };

    switch (def.key) {
      case 'draft': {
        if (primaryProfileComplete) {
          items.push({
            code: 'PRIMARY_PROFILE',
            label: "Primary applicant's profile & bank account filled",
            state: 'done',
          });
        } else {
          pushTodo(
            'PRIMARY_PROFILE',
            'income',
            "Primary applicant's profile filled",
            `Primary applicant profile is incomplete (${primaryProfileMissing.join(', ')}).`,
            primaryProfilePath,
            `Missing on customer profile: ${primaryProfileMissing.join(', ')}.`,
          );
        }

        if (input.coApplicants.length > 0) {
          if (coApplicantProfilesComplete) {
            items.push({
              code: 'CO_APPLICANT_PROFILES',
              label: 'Co-applicant profiles filled',
              state: 'done',
            });
          } else {
            const first = coAppMissingDetails[0]!;
            pushTodo(
              'CO_APPLICANT_PROFILES',
              'coApplicantProfile',
              'Co-applicant profiles filled',
              `Co-applicant profile is incomplete (${first.missing.join(', ')}).`,
              `/customers/${encodeURIComponent(first.customerId)}`,
              `Missing on co-applicant profile: ${first.missing.join(', ')}.`,
            );
          }
        }

        if (validAmount && validTenure && validPurpose) {
          items.push({
            code: 'LOAN_REQUEST',
            label: 'Loan amount, tenure and purpose entered',
            state: 'done',
          });
        } else {
          const parts: string[] = [];
          if (!validAmount) parts.push('amount');
          if (!validTenure) parts.push('tenure');
          if (!validPurpose) parts.push('purpose');
          pushTodo(
            'LOAN_REQUEST',
            !validAmount ? 'amount' : !validTenure ? 'tenure' : 'purpose',
            'Loan amount, tenure and purpose entered',
            `Enter the loan ${parts.join(', ')} on Draft.`,
            draftPath,
            `Missing: ${parts.join(', ')}.`,
          );
        }

        if (productChosen) {
          items.push({
            code: 'PRODUCT_SELECTED',
            label: 'Product and active version chosen',
            state: 'done',
          });
        } else {
          pushTodo(
            'PRODUCT_SELECTED',
            'product',
            'Product and active version chosen',
            'Choose the product and version in force today.',
            draftPath,
            'Selecting a product builds the required document checklist.',
          );
        }

        if (collateralRequired) {
          if (collateralOk) {
            items.push({ code: 'COLLATERAL', label: 'Property collateral added', state: 'done' });
          } else {
            pushTodo(
              'COLLATERAL',
              'collateral',
              'Property collateral added',
              'Add at least one pledged property for this secured loan.',
              draftPath,
              'Required for Home Loan and Loan Against Property.',
            );
          }
        } else {
          items.push({
            code: 'COLLATERAL',
            label: 'Collateral details',
            state: input.collateralCount > 0 ? 'done' : 'optional',
          });
        }
        break;
      }

      case 'documents': {
        if (bankAccountComplete) {
          items.push({ code: 'BANK_ACCOUNT', label: 'Primary applicant bank account saved', state: 'done' });
        } else {
          pushTodo(
            'BANK_ACCOUNT',
            'bankAccount',
            'Primary applicant bank account saved',
            'Save bank account details on the customer profile before proceeding.',
            primaryProfilePath,
          );
        }

        if (input.checklistItems.length > 0) {
          items.push({ code: 'CHECKLIST_GENERATED', label: 'Document checklist generated', state: 'done' });
        } else {
          pushTodo(
            'CHECKLIST_GENERATED',
            'documents',
            'Document checklist generated',
            'Choose a product on Draft to generate the document checklist.',
            productChosen ? docsPath : draftPath,
          );
        }

        if (checklistComplete) {
          items.push({
            code: 'MANDATORY_DOCUMENTS',
            label: 'Mandatory documents verified & accepted',
            state: 'done',
          });
        } else if (input.checklistItems.length > 0) {
          pushTodo(
            'MANDATORY_DOCUMENTS',
            'documents',
            'Mandatory documents verified & accepted',
            `${outstandingMandatory} mandatory document(s) still need acceptance or waiver.`,
            docsPath,
          );
        }
        break;
      }

      case 'review': {
        if (bankAccountComplete) {
          items.push({ code: 'BANK_ACCOUNT', label: 'Primary applicant bank account saved', state: 'done' });
        } else {
          pushTodo(
            'BANK_ACCOUNT',
            'bankAccount',
            'Primary applicant bank account saved',
            'Add bank account details on the customer profile before marking ready.',
            primaryProfilePath,
          );
        }

        if (checklistComplete) {
          items.push({
            code: 'MANDATORY_DOCUMENTS',
            label: 'Mandatory documents accepted',
            state: 'done',
          });
        } else {
          pushTodo(
            'MANDATORY_DOCUMENTS',
            'documents',
            'Mandatory documents accepted',
            input.checklistItems.length === 0
              ? 'Generate and complete the document checklist first.'
              : `${outstandingMandatory} mandatory document(s) still outstanding.`,
            docsPath,
          );
        }

        if (input.eligibleLenders > 0) {
          items.push({
            code: 'LENDER_MATCH',
            label: `${input.eligibleLenders} eligible banking partner(s) matched`,
            state: 'done',
          });
        } else {
          pushTodo(
            'LENDER_MATCH',
            'eligibility',
            'Eligible banking partner matched',
            'Run banking partner matching and confirm at least one eligible lender.',
            reviewPath,
          );
        }
        break;
      }

      case 'ready': {
        if (input.feeDisclosureCount > 0) {
          items.push({ code: 'FEE_DISCLOSURE', label: 'Customer fee disclosure recorded', state: 'done' });
        } else {
          pushTodo(
            'FEE_DISCLOSURE',
            'feeDisclosure',
            'Customer fee disclosure recorded',
            'Record customer fee & rate disclosure before submitting to a banking partner.',
            readyPath,
          );
        }

        const submitted = input.lenderCaseStatuses.some((s) => AFTER_SUBMISSION.has(s));
        if (submitted) {
          items.push({ code: 'LENDER_SUBMITTED', label: 'Submitted to banking partner', state: 'done' });
        } else {
          pushTodo(
            'LENDER_SUBMITTED',
            'stage',
            'Submitted to banking partner',
            'Create a banking partner attempt, build its package and submit it.',
            readyPath,
          );
        }
        break;
      }

      case 'lender': {
        const sanctioned =
          input.lenderCaseStatuses.some((s) => SANCTIONED_CASES.has(s)) ||
          ['SANCTIONED', 'PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED'].includes(input.status);
        items.push({
          code: 'LENDER_DECISION',
          label: 'Banking partner sanction recorded',
          state: sanctioned ? 'done' : 'todo',
          fixPath: `/applications/${encodeURIComponent(input.applicationId)}?step=lender`,
        });
        break;
      }

      case 'sanctioned': {
        const disbursed =
          input.lenderCaseStatuses.some((s) => ['PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED'].includes(s)) ||
          ['PARTIALLY_DISBURSED', 'DISBURSED', 'CLOSED'].includes(input.status);
        items.push({
          code: 'DISBURSAL',
          label: 'Loan payout / disbursement recorded',
          state: disbursed ? 'done' : 'todo',
          fixPath: `/applications/${encodeURIComponent(input.applicationId)}?step=sanctioned`,
        });
        break;
      }

      case 'disbursed': {
        items.push({
          code: 'CLOSED',
          label: 'Application payout completed & closed',
          state: input.status === 'CLOSED' ? 'done' : 'optional',
        });
        break;
      }
    }

    const openCount = items.filter((i) => i.state === 'todo').length;
    return {
      key: def.key,
      label: def.label,
      status: def.status,
      position,
      readyToAdvance: openCount === 0,
      openCount,
      items,
      blockers,
    };
  });

  return {
    applicationId: input.applicationId,
    customerId: input.customerId,
    status: input.status,
    activeStage,
    stages,
    summary: {
      productChosen,
      primaryProfileComplete,
      primaryProfileMissing,
      bankAccountComplete,
      coApplicantCount: input.coApplicants.length,
      coApplicantProfilesComplete,
      collateralCount: input.collateralCount,
      collateralRequired,
      checklistTotal: input.checklistItems.length,
      checklistMandatory: mandatoryItems.length,
      checklistOutstandingMandatory: outstandingMandatory,
      checklistComplete,
      eligibleLenders: input.eligibleLenders,
      feeDisclosureCount: input.feeDisclosureCount,
      lenderCaseCount: input.lenderCaseStatuses.length,
    },
  };
}

export function registerReadinessRoutes(router: Router, deps: ApiDeps): void {
  router.get('/applications/:id/readiness', async (req, res) => {
    const ctx = requireCtx(req);
    deps.authz.requirePermission(ctx, 'application.read');

    const body = await deps.txRunner.withTenantTx(ctx, async (tx) => {
      const app = (
        await sql<Row>`
          select * from loan_application
           where id = ${req.params.id} and ${applicationScope(ctx, 'application.read')}`.execute(tx)
      ).rows[0];
      if (!app) throw AppError.of('NOT_FOUND', 'Application not found.');
      const appId = String(app.id);

      const partyRows = (
        await sql<{ customer_id: string; role: string; party_type: string }>`
          select customer_id, role, party_type
            from application_party
           where application_id = ${appId} and removed_at is null`.execute(tx)
      ).rows;

      const primaryParty = partyRows.find((p) => p.role === 'PRIMARY');
      const primaryCustomerId = primaryParty?.customer_id ?? String(app.customer_id);
      const primaryPartyType: 'INDIVIDUAL' | 'ENTITY' =
        primaryParty?.party_type === 'ENTITY' || String(app.applicant_type) === 'NON_INDIVIDUAL'
          ? 'ENTITY'
          : 'INDIVIDUAL';
      const coApplicantRows = partyRows.filter((p) => p.role === 'CO_APPLICANT');

      const customerIds = [primaryCustomerId, ...coApplicantRows.map((p) => p.customer_id)];
      const financialsList = deps.borrowerFinancialsPort
        ? await deps.borrowerFinancialsPort.getFinancials(tx, customerIds)
        : [];
      const finById = new Map(financialsList.map((f) => [f.customerId, f]));

      const collateralRes = await sql<{ n: number }>`
        select count(*)::int as n
          from application_collateral
         where application_id = ${appId} and removed_at is null`.execute(tx);

      const checklistRes = await sql<{ mandatory: boolean; status: string }>`
        select mandatory, status
          from checklist_item
         where application_id = ${appId}`.execute(tx);

      const matchRes = await sql<{ eligible_count: number }>`
        select eligible_count
          from lender_match_run
         where application_id = ${appId}
         order by evaluated_at desc, id desc
         limit 1`.execute(tx);

      const feeRes = await sql<{ n: number }>`
        select count(*)::int as n
          from application_fee_disclosure
         where application_id = ${appId}`.execute(tx);

      const casesRes = await sql<{ status: string }>`
        select status
          from lender_case
         where application_id = ${appId}`.execute(tx);

      return computeApplicationReadiness({
        applicationId: appId,
        customerId: String(app.customer_id),
        status: String(app.status),
        productCategory: String(app.product_category),
        productVersionId: (app.product_version_id as string | null) ?? null,
        requestedAmount: String(app.requested_amount ?? 0),
        tenureMonths:
          app.tenure_months === null || app.tenure_months === undefined ? null : Number(app.tenure_months),
        purposeCode: (app.purpose_code as string | null) ?? null,
        applicantType: String(app.applicant_type ?? 'SALARIED'),
        primaryCustomerId,
        primaryPartyType,
        primaryFinancials: finById.get(primaryCustomerId) ?? null,
        coApplicants: coApplicantRows.map((p) => ({
          customerId: p.customer_id,
          partyType: p.party_type === 'ENTITY' ? 'ENTITY' : 'INDIVIDUAL',
          financials: finById.get(p.customer_id) ?? null,
        })),
        collateralCount: Number(collateralRes.rows[0]?.n ?? 0),
        checklistItems: checklistRes.rows.map((r) => ({
          mandatory: Boolean(r.mandatory),
          status: String(r.status),
        })),
        eligibleLenders: Number(matchRes.rows[0]?.eligible_count ?? 0),
        feeDisclosureCount: Number(feeRes.rows[0]?.n ?? 0),
        lenderCaseStatuses: casesRes.rows.map((r) => String(r.status)),
        hasFinancialsPort: Boolean(deps.borrowerFinancialsPort),
      });
    });

    res.json(body);
  });
}
