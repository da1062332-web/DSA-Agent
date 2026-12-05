// apps/api/src/modules/origination/applications/import-target.ts — written for F-02 (import of a DSA's existing data).
// The APPLICATION target: one file per row, for a customer already in the CRM (found by mobile), in the status the DSA's old system
// had it. The insert is the one insertDraftApplication makes (application, PRIMARY party, one CREATE history row, audit), with two
// differences that make it migrated history rather than new business: the status is the imported one, and no outbox event is
// written, so no checklist is generated, no routing runs and nobody is messaged.
import {
  LOAN_CATEGORIES,
  PRODUCT_APPLICANT_TYPES,
  type MigrationImportHandler,
  type MigrationRowCheck,
} from '@dsa/contracts';
import { sql } from 'kysely';
import type { ApiDeps } from '../../types';

const PURPOSE_CODES = [
  'PERSONAL_NEEDS',
  'MEDICAL',
  'EDUCATION',
  'HOME_PURCHASE',
  'HOME_IMPROVEMENT',
  'VEHICLE',
  'WORKING_CAPITAL',
  'BUSINESS_EXPANSION',
  'DEBT_CONSOLIDATION',
  'OTHER',
] as const;

/** Every status but CANCELLED, which needs a cancel reason and is not worth migrating. */
export const IMPORTABLE_APPLICATION_STATUSES = [
  'DRAFT',
  'DOCUMENTS_PENDING',
  'UNDER_REVIEW',
  'READY_FOR_SUBMISSION',
  'SUBMITTED',
  'SANCTIONED',
  'PARTIALLY_DISBURSED',
  'DISBURSED',
  'CLOSED',
  'REJECTED',
  'WITHDRAWN',
] as const;

export interface ApplicationImportPlan {
  customerId: string;
  branchId: string;
  productCategory: string;
  requestedAmount: string;
  tenureMonths: number | null;
  purposeCode: string | null;
  applicantType: string;
  productVersionId: string | null;
  status: string;
}

const AMOUNT = /^\d{1,16}(\.\d{1,2})?$/;

function normaliseMobile(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return raw.trim();
}

export function createApplicationImportHandler(
  deps: Pick<ApiDeps, 'audit' | 'ids'>,
): MigrationImportHandler<ApplicationImportPlan> {
  const err = (
    field: string,
    issue: string,
    message: string,
    rawValue?: string,
  ): MigrationRowCheck<ApplicationImportPlan> => ({
    ok: false,
    error: { field, issue, message, ...(rawValue !== undefined ? { rawValue } : {}) },
  });

  return {
    target: 'APPLICATION',

    sourceKey: (row) => (row['applicationRef'] ?? '').trim() || null,

    async check(tx, ctx, row, env) {
      const ref = (row['applicationRef'] ?? '').trim();
      if (!ref || ref.length > 100)
        return err(
          'applicationRef',
          'REQUIRED',
          'Each application needs an applicationRef of up to 100 characters.',
        );

      const mobile = normaliseMobile(row['customerMobile'] ?? '');
      if (!/^\+[1-9][0-9]{7,14}$/.test(mobile)) {
        return err(
          'customerMobile',
          'INVALID_MOBILE',
          'The customer mobile must be a 10-digit Indian number or E.164.',
        );
      }
      const customer = await env.lookup.customerByMobile(tx, ctx, mobile);
      if (customer === 'ambiguous') {
        return err(
          'customerMobile',
          'AMBIGUOUS_CUSTOMER',
          'More than one customer has this mobile; merge them first.',
        );
      }
      if (!customer)
        return err(
          'customerMobile',
          'CUSTOMER_NOT_FOUND',
          'No customer has this mobile. Import customers first.',
        );

      const category = (row['productCategory'] ?? '').trim().toUpperCase();
      if (!(LOAN_CATEGORIES as readonly string[]).includes(category)) {
        return err(
          'productCategory',
          'INVALID',
          `productCategory must be one of ${LOAN_CATEGORIES.join(', ')}.`,
          category,
        );
      }
      const amount = (row['requestedAmount'] ?? '').replace(/,/g, '').trim();
      if (!AMOUNT.test(amount) || Number(amount) <= 0) {
        return err(
          'requestedAmount',
          'INVALID_AMOUNT',
          'requestedAmount must be a positive amount in rupees.',
          amount,
        );
      }
      const applicantType = (row['applicantType'] ?? '').trim().toUpperCase();
      if (!(PRODUCT_APPLICANT_TYPES as readonly string[]).includes(applicantType)) {
        return err(
          'applicantType',
          'INVALID',
          `applicantType must be one of ${PRODUCT_APPLICANT_TYPES.join(', ')}.`,
          applicantType,
        );
      }
      const tenureRaw = (row['tenureMonths'] ?? '').trim();
      const tenure = tenureRaw ? Number(tenureRaw) : null;
      if (tenure !== null && (!Number.isInteger(tenure) || tenure < 1 || tenure > 480)) {
        return err(
          'tenureMonths',
          'INVALID',
          'tenureMonths must be a whole number from 1 to 480.',
          tenureRaw,
        );
      }
      const purpose = (row['purposeCode'] ?? '').trim().toUpperCase() || null;
      if (purpose && !(PURPOSE_CODES as readonly string[]).includes(purpose)) {
        return err(
          'purposeCode',
          'INVALID',
          `purposeCode must be one of ${PURPOSE_CODES.join(', ')}.`,
          purpose,
        );
      }
      const status = (row['status'] ?? '').trim().toUpperCase() || 'DRAFT';
      if (!(IMPORTABLE_APPLICATION_STATUSES as readonly string[]).includes(status)) {
        return err(
          'status',
          'INVALID_STATUS',
          `status must be one of ${IMPORTABLE_APPLICATION_STATUSES.join(', ')}.`,
          status,
        );
      }

      const lenderName = (row['lenderName'] ?? '').trim();
      const productName = (row['productName'] ?? '').trim();
      let productVersionId: string | null = null;
      if (lenderName || productName) {
        if (!lenderName || !productName) {
          return err(
            lenderName ? 'productName' : 'lenderName',
            'REQUIRED',
            'Give both lenderName and productName, or neither.',
          );
        }
        const lender = await env.lookup.lenderByName(tx, lenderName);
        if (!lender) return err('lenderName', 'LENDER_NOT_FOUND', 'No lender has this name.', lenderName);
        const version = await env.lookup.productVersion(tx, lender.id, productName, ctx.now);
        if (!version)
          return err(
            'productName',
            'PRODUCT_NOT_FOUND',
            'The lender has no product of this name in force.',
            productName,
          );
        if (version.category !== category) {
          return err(
            'productCategory',
            'CATEGORY_MISMATCH',
            `The product is ${version.category}, not ${category}.`,
            category,
          );
        }
        productVersionId = version.productVersionId;
      }
      // T-APP-01: only a DRAFT may be without a product.
      if (status !== 'DRAFT' && !productVersionId) {
        return err(
          'productName',
          'PRODUCT_REQUIRED',
          `An application in ${status} needs its lenderName and productName.`,
        );
      }

      return {
        ok: true,
        plan: {
          customerId: customer.id,
          branchId: customer.branchId,
          productCategory: category,
          requestedAmount: Number(amount).toFixed(2),
          tenureMonths: tenure,
          purposeCode: purpose,
          applicantType,
          productVersionId,
          status,
        },
      };
    },

    async create(tx, ctx, batchId, plan) {
      const tenantId = ctx.principal.tenantId;
      const applicationId = deps.ids.next('app');
      await sql`
        insert into loan_application (id, tenant_id, branch_id, customer_id, lead_id, product_category, product_version_id,
                                      requested_amount, currency, tenure_months, purpose_code, applicant_type,
                                      status, sales_owner_id, created_by, updated_by)
        values (${applicationId}, ${tenantId}, ${plan.branchId}, ${plan.customerId}, null, ${plan.productCategory},
                ${plan.productVersionId}, ${plan.requestedAmount}, 'INR', ${plan.tenureMonths}, ${plan.purposeCode},
                ${plan.applicantType}, ${plan.status}, ${ctx.principal.id}, ${ctx.principal.id}, ${ctx.principal.id})`.execute(
        tx,
      );
      await sql`
        insert into application_party (id, tenant_id, application_id, customer_id, role, party_type, created_by)
        values (${deps.ids.next('pty')}, ${tenantId}, ${applicationId}, ${plan.customerId}, 'PRIMARY',
                ${plan.applicantType === 'NON_INDIVIDUAL' ? 'ENTITY' : 'INDIVIDUAL'}, ${ctx.principal.id})`.execute(
        tx,
      );
      await sql`
        insert into application_status_history (id, tenant_id, application_id, from_status, to_status,
                                                transition_code, reason_code, actor, occurred_at)
        values (${deps.ids.next('ash')}, ${tenantId}, ${applicationId}, null, ${plan.status}, 'CREATE', 'IMPORTED',
                ${ctx.principal.id}, ${ctx.now})`.execute(tx);
      await deps.audit.record(tx, ctx, {
        action: 'application.imported',
        entityType: 'LOAN_APPLICATION',
        entityId: applicationId,
        after: { status: plan.status, productCategory: plan.productCategory, importBatchId: batchId },
        permissionUsed: 'import.run',
      });
      return { recordId: applicationId, lockVersion: 0 };
    },
  };
}
