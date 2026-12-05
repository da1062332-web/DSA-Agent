// packages/contracts/src/data-migration.ts — F-02 import of a DSA's existing data. Added 2026-12-05 (Contracts §15, additive; owner
// Bhushan, imports lane). Four import targets that bring a DSA's records over from its old system: partners, applications, lender cases
// and opening payout balances. Each has a downloadable template, a preview that checks every row and writes nothing, a commit that
// creates the records through the owning module, and an undo for 24 hours that removes only the records nobody has changed since.
//
// Imported records are migrated history, not new business: they send nothing. No customer message, no routing, no commission
// calculation and no domain outbox event is produced for them; each is audited, and the link to its batch is what marks it migrated.
import { z } from 'zod';
import type { RequestContext, Tx } from './kernel';

export const MIGRATION_IMPORT_TARGETS = [
  'CONNECTOR',
  'APPLICATION',
  'LENDER_CASE',
  'OPENING_PAYABLE',
] as const;
export type MigrationImportTarget = (typeof MIGRATION_IMPORT_TARGETS)[number];
export const isMigrationImportTarget = (t: string): t is MigrationImportTarget =>
  (MIGRATION_IMPORT_TARGETS as readonly string[]).includes(t);

export interface ImportTemplateColumn {
  /** The column heading in the template, which is also the field name the row is read by. */
  name: string;
  required: boolean;
  description: string;
  /** A synthetic example for the template's second row. */
  example: string;
}

const col = (
  name: string,
  required: boolean,
  description: string,
  example: string,
): ImportTemplateColumn => ({
  name,
  required,
  description,
  example,
});

/**
 * The template of each target. The column heading is the field: a file made from the template needs no mapping step, and a file from
 * elsewhere is mapped onto these names. References to other records are by the DSA's own keys (partnerCode, applicationRef, a
 * customer's mobile, a lender's name), resolved when the row is checked, because the DSA's old system knows none of our ids.
 */
export const IMPORT_TEMPLATES: Record<MigrationImportTarget, ImportTemplateColumn[]> = {
  CONNECTOR: [
    col(
      'partnerCode',
      true,
      "The DSA's own code for the partner; later files refer to the partner by it.",
      'P-0001',
    ),
    col(
      'connectorType',
      true,
      'INDIVIDUAL, PROPRIETORSHIP, PARTNERSHIP, PVT_LTD, PUBLIC_LTD or LLP.',
      'INDIVIDUAL',
    ),
    col('legalName', true, 'Legal name, 3 to 255 characters.', 'Synthetic Partner One'),
    col('contactPerson', true, 'Who to speak to, 2 to 100 characters.', 'Synthetic Person'),
    col('mobile', true, '10-digit Indian mobile or E.164.', '9876500001'),
    col('email', true, 'Email address.', 'partner.one@example.com'),
    col(
      'pan',
      true,
      "The partner's PAN. Stored encrypted and shown masked, as when a partner is added by hand.",
      'AAAPA1234A',
    ),
    col('gstin', false, 'GSTIN, when registered.', ''),
  ],
  APPLICATION: [
    col(
      'applicationRef',
      true,
      "The DSA's own file number; lender cases refer to the application by it.",
      'APP-0001',
    ),
    col(
      'customerMobile',
      true,
      'Mobile of a customer already in the CRM (import customers first).',
      '9876500101',
    ),
    col('productCategory', true, 'PL, BL, MSME, LAP, HL, VL, GL, EL or OTHER.', 'PL'),
    col('requestedAmount', true, 'Rupees, up to two decimals.', '500000'),
    col(
      'applicantType',
      true,
      'SALARIED, SELF_EMPLOYED_PROFESSIONAL, SELF_EMPLOYED_BUSINESS or NON_INDIVIDUAL.',
      'SALARIED',
    ),
    col(
      'lenderName',
      false,
      "The product's lender, as named in Lenders. Needed with productName for any status after DRAFT.",
      '',
    ),
    col('productName', false, 'The product, as named under that lender.', ''),
    col('tenureMonths', false, '1 to 480.', '36'),
    col('purposeCode', false, 'PERSONAL_NEEDS, MEDICAL, EDUCATION, HOME_PURCHASE, … or OTHER.', ''),
    col('status', false, 'Current status; DRAFT when empty. CANCELLED is not imported.', 'DRAFT'),
  ],
  LENDER_CASE: [
    col('applicationRef', true, 'The applicationRef of an imported application.', 'APP-0001'),
    col('lenderName', true, 'The lender, as named in Lenders.', 'Synthetic Bank'),
    col('dsaCode', true, "The DSA code of this DSA's empanelment with that lender.", 'DSA-SB-01'),
    col('lenderReference', true, "The lender's own reference for the case.", 'SB-LN-000001'),
    col('status', true, 'Current status, e.g. SUBMITTED, SANCTIONED, DISBURSED.', 'SUBMITTED'),
    col(
      'submittedOn',
      false,
      'YYYY-MM-DD. Required for any status after PACKAGE_READY except WITHDRAWN.',
      '2026-10-01',
    ),
    col('submissionChannel', false, 'PORTAL, EMAIL, API or PHYSICAL; PORTAL when empty.', 'PORTAL'),
    col(
      'declineReason',
      false,
      'For REJECTED: POLICY, INCOME, CREDIT_HISTORY, DOCUMENTATION, LOCATION, CUSTOMER_DECLINED or OTHER.',
      '',
    ),
  ],
  OPENING_PAYABLE: [
    col('reference', true, "The DSA's own reference for this balance; one row per reference.", 'OB-0001'),
    col('partnerCode', true, 'The partnerCode of an imported partner.', 'P-0001'),
    col('lenderName', true, 'The lender the commission came from, as named in Lenders.', 'Synthetic Bank'),
    col('amount', true, 'Rupees owed to the partner and not yet paid, up to two decimals.', '12500.00'),
    col('asOfDate', true, 'YYYY-MM-DD, the date of the balance.', '2026-11-30'),
  ],
};

/** One rejected row, as the preview and the error report show it. The raw value is masked before it is returned or stored. */
export interface MigrationRowError {
  rowNumber: number;
  field?: string;
  issue: string;
  message: string;
  rawValue?: string;
}

/** POST /v1/imports/{id}/validate. Checks every row, writes no record, and stores the outcome on the batch (status READY). */
export interface ImportPreviewResponse {
  batchId: string;
  targetEntity: MigrationImportTarget;
  totalRows: number;
  /** Rows that would create a record. */
  validRows: number;
  invalidRows: number;
  /** Rows whose key was imported before, by this batch or an earlier one, or repeats an earlier row of the file: skipped, not errors. */
  alreadyImportedRows: number;
  /** Every error, in row order, capped at 1,000; the full list is in the error report. */
  errors: MigrationRowError[];
  durationMs: number;
}

/** What undo did with each record of the batch. */
export interface ImportUndoResult {
  deleted: number;
  /** Changed since the import (its version moved), so kept. */
  changed: number;
  /** Something else now refers to it (a lender case, a payout, a document), so kept. */
  inUse: number;
  /** Already gone. */
  gone: number;
}

export const ImportUndoRecordOutcomeSchema = z.enum(['DELETED', 'CHANGED', 'IN_USE', 'GONE']);
export type ImportUndoRecordOutcome = z.infer<typeof ImportUndoRecordOutcomeSchema>;

// ---------------------------------------------------------------------------------------------------------------------------------
// Ports. The imports module owns batches and import_record_link; each target's records are created by the module that owns them.
// ---------------------------------------------------------------------------------------------------------------------------------

/** Resolves the DSA's own keys to records imported earlier (by any batch of the tenant whose link still stands). */
export interface ImportReferenceResolver {
  resolve(entity: MigrationImportTarget, sourceKey: string): Promise<string | null>;
}

/** Master data a row names by the DSA's words. Implemented by the modules that own it, composed in wiring. Inside caller tx. */
export interface MigrationLookupPort {
  /** The customer with this mobile; `ambiguous` when more than one has it. */
  customerByMobile(
    tx: Tx,
    ctx: RequestContext,
    mobileE164: string,
  ): Promise<{ id: string; branchId: string } | 'ambiguous' | null>;
  lenderByName(tx: Tx, name: string): Promise<{ id: string } | null>;
  /** The product's version in force at `at`, for a lender's product named `productName`. */
  productVersion(
    tx: Tx,
    lenderId: string,
    productName: string,
    at: Date,
  ): Promise<{ productVersionId: string; category: string } | null>;
  empanelment(tx: Tx, lenderId: string, dsaCode: string): Promise<{ id: string } | null>;
  /** The application's product version, which its lender cases carry; null when the application does not exist in the tenant. */
  applicationProduct(
    tx: Tx,
    ctx: RequestContext,
    applicationId: string,
  ): Promise<{ productVersionId: string | null } | null>;
}

export type MigrationRowCheck<P = unknown> =
  { ok: true; plan: P } | { ok: false; error: Omit<MigrationRowError, 'rowNumber'> };

export interface MigrationRowEnv {
  refs: ImportReferenceResolver;
  lookup: MigrationLookupPort;
}

/**
 * One import target, implemented by the module that owns its records. `sourceKey` is the row's own key (the DSA's partner code, file
 * number, lender and reference): a key imported before is skipped before any check, so the same file twice changes nothing and reports
 * no duplicate errors. `check` validates a row and resolves its references without
 * writing; `create` writes the checked row with its audit record and returns the record's lock_version, which undo compares later.
 * `create` must emit no outbox event and call no routing or commission engine: an imported record is history, not an event.
 * `prepare` may load per-batch caches (for example the tenant's existing PAN hashes), so a 5,000-row preview is not 5,000 queries.
 */
export interface MigrationImportHandler<P = unknown, S = unknown> {
  readonly target: MigrationImportTarget;
  prepare?(tx: Tx, ctx: RequestContext): Promise<S>;
  sourceKey(row: Record<string, string>): string | null;
  check(
    tx: Tx,
    ctx: RequestContext,
    row: Record<string, string>,
    env: MigrationRowEnv,
    state: S,
  ): Promise<MigrationRowCheck<P>>;
  create(
    tx: Tx,
    ctx: RequestContext,
    batchId: string,
    plan: P,
    state: S,
  ): Promise<{ recordId: string; lockVersion: number }>;
}
