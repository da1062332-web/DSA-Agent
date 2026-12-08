// packages/contracts/src/connector.ts — Module 27: Connector Management (MOD-CON)
import { z } from 'zod';
import { containsS2SensitiveData } from './activity';
import { IdSchema } from './ids';
import { DateOnlySchema } from './date-only';
import { freeTextNoS3 } from './s3-text';

export const CONNECTOR_TYPES = [
  'INDIVIDUAL',
  'PROPRIETORSHIP',
  'PARTNERSHIP',
  'PVT_LTD',
  'PUBLIC_LTD',
  'LLP',
] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

export const CONNECTOR_STATUSES = [
  'DRAFT',
  'PENDING_VERIFICATION',
  'ACTIVE',
  'SUSPENDED',
  'TERMINATED',
] as const;
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number];

export const BANK_ACCOUNT_STATUSES = ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'DISABLED'] as const;
export type BankAccountStatus = (typeof BANK_ACCOUNT_STATUSES)[number];

export const AGREEMENT_STATUSES = ['DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED'] as const;
export type AgreementStatus = (typeof AGREEMENT_STATUSES)[number];

export const DISPUTE_STATUSES = ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED'] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const DISPUTE_RESOLUTIONS = [
  'ATTRIBUTED_TO_FIRST',
  'ATTRIBUTED_TO_CLAIMANT',
  'SPLIT_COMMISSION',
  'DISMISSED_ORGANIC',
] as const;
export type DisputeResolution = (typeof DISPUTE_RESOLUTIONS)[number];

export const ATTRIBUTION_CHANGE_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type AttributionChangeRequestStatus = (typeof ATTRIBUTION_CHANGE_REQUEST_STATUSES)[number];

// Helper to mask PAN: ABCDE1234F -> ABCDE****F
export function maskPan(pan: string): string {
  if (pan.length !== 10) return pan;
  return `${pan.slice(0, 5)}****${pan.slice(9)}`;
}

// Helper to mask account number: 123456789012 -> ********9012
export function maskAccountNumber(acc: string): string {
  if (acc.length < 4) return '****';
  return `${'*'.repeat(acc.length - 4)}${acc.slice(-4)}`;
}

// ==========================================
// API-CON-001: POST /v1/connectors
// ==========================================
export const CreateConnectorSchema = z.object({
  connectorType: z.enum(CONNECTOR_TYPES),
  legalName: z
    .string()
    .min(3)
    .max(255)
    .refine((s) => !containsS2SensitiveData(s), {
      message: 'Legal name must not contain sensitive account or PAN patterns.',
    }),
  contactPerson: z.string().min(2).max(100),
  mobileE164: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Must be a valid E.164 mobile number'),
  email: z.string().email(),
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Invalid Indian PAN format (e.g. ABCDE1234F)'),
  gstin: z
    .string()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Invalid GSTIN format')
    .optional()
    .nullable(),
  primaryBranchId: IdSchema('br'),
  relationshipOwnerUserId: IdSchema('usr'),
  // P2-03 commission split. The connector's own share of the lender's commission, a fraction (0.6 = 60%); the DSA keeps the rest.
  // null on an update clears it, so the standard share applies again.
  splitShareRate: z.number().min(0).max(1).optional().nullable(),
});
export type CreateConnectorInput = z.infer<typeof CreateConnectorSchema>;

// ==========================================
// API-CON-002: GET /v1/connectors Query
// ==========================================
export const ListConnectorsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
  status: z.enum(CONNECTOR_STATUSES).optional(),
  branchId: z.string().optional(),
  connectorType: z.enum(CONNECTOR_TYPES).optional(),
  q: z.string().optional(),
});
export type ListConnectorsQuery = z.infer<typeof ListConnectorsQuerySchema>;

// ==========================================
// API-CON-003: PATCH /v1/connectors/{id}
// ==========================================
export const UpdateConnectorSchema = z.object({
  legalName: z
    .string()
    .min(3)
    .max(255)
    .refine((s) => !containsS2SensitiveData(s), {
      message: 'Legal name must not contain sensitive patterns.',
    })
    .optional(),
  contactPerson: z.string().min(2).max(100).optional(),
  mobileE164: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/)
    .optional(),
  email: z.string().email().optional(),
  gstin: z
    .string()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/)
    .optional()
    .nullable(),
  primaryBranchId: IdSchema('br').optional(),
  relationshipOwnerUserId: IdSchema('usr').optional(),
  // Required when relationshipOwnerUserId changes (checked in the service). Recorded in the audit event.
  ownerChangeReason: z.string().trim().min(5).max(500).optional(),
  // P2-03 commission split. The connector's own share of the lender's commission, a fraction (0.6 = 60%); the DSA keeps the rest.
  // null on an update clears it, so the standard share applies again.
  splitShareRate: z.number().min(0).max(1).optional().nullable(),
});
export type UpdateConnectorInput = z.infer<typeof UpdateConnectorSchema>;

// ==========================================
// GET /v1/connectors/lookup (picker data; no API-CON id). Minimal fields only: no PAN, mobile, e-mail, bank or agreement data.
// ==========================================
export const ConnectorLookupQuerySchema = z.object({
  status: z.enum(CONNECTOR_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});
export type ConnectorLookupQuery = z.infer<typeof ConnectorLookupQuerySchema>;

export interface ConnectorLookupItem {
  id: string;
  legalName: string;
  status: string;
  primaryBranchId: string;
}

// ==========================================
// API-CON-005: POST /v1/connectors/{id}/activation
// ==========================================
export const ActivateConnectorSchema = z.object({
  verificationId: IdSchema('ver'),
  remarks: z.string().max(500).optional(),
});
export type ActivateConnectorInput = z.infer<typeof ActivateConnectorSchema>;

// ==========================================
// API-CON-006: POST /v1/connectors/{id}/status
// ==========================================
export const UpdateConnectorStatusSchema = z.object({
  // ACTIVE is not a target here. A connector is activated only through POST /v1/connectors/{id}/activation, which needs a VERIFIED record of
  // that connector (AUD-P0-01, docs/CONNECTOR_COMPREHENSIVE_AUDIT.md).
  targetStatus: z.enum(['SUSPENDED', 'TERMINATED'], {
    message: 'To activate a connector, use the activation route, which checks its verification record.',
  }),
  reason: z
    .string()
    .min(5)
    .max(500)
    .refine((s) => !containsS2SensitiveData(s), {
      message: 'Status change reason must not contain sensitive data.',
    }),
});
export type UpdateConnectorStatusInput = z.infer<typeof UpdateConnectorStatusSchema>;

// ==========================================
// API-CON-007: POST /v1/connectors/{id}/bank-accounts
// ==========================================
export const CreateConnectorBankAccountSchema = z.object({
  accountHolderName: z.string().min(3).max(255),
  accountNumber: z.string().regex(/^\d{9,18}$/, 'Account number must be 9 to 18 digits'),
  ifscCode: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC code format (e.g. HDFC0001234)'),
  verificationId: IdSchema('ver').optional().nullable(),
});
export type CreateConnectorBankAccountInput = z.infer<typeof CreateConnectorBankAccountSchema>;

export const ApproveConnectorBankAccountSchema = z.object({
  remarks: z.string().max(500).optional(),
});
export type ApproveConnectorBankAccountInput = z.infer<typeof ApproveConnectorBankAccountSchema>;

// ==========================================
// API-CON-004: POST /v1/connectors/{id}/agreements
// ==========================================
export const CreateConnectorAgreementSchema = z.object({
  validFrom: z.string().datetime(),
  validTo: z.string().datetime(),
  permittedProducts: z.array(z.string().min(2)).min(1),
  shareRuleScope: z.string().min(2).max(100),
  evidenceRef: z.string().min(3),
});
export type CreateConnectorAgreementInput = z.infer<typeof CreateConnectorAgreementSchema>;

// ==========================================
// POST and GET /v1/connectors/{id}/kyc-consent (CON-POST- and CON-GET-CONNECTORS-BY-ID-KYC-CONSENT)
// Added 2026-12-07 (additive, Contracts §15; owner decision 2026-12-07, option A, migration 0169).
// ==========================================

/** How the connector gave the consent. The same values consent_record accepts for every subject. */
export const CONNECTOR_CONSENT_CHANNELS = [
  'IN_PERSON',
  'PHONE',
  'WEB_FORM',
  'EMAIL',
  'OTP',
  'DOCUMENT',
] as const;
export type ConnectorConsentChannel = (typeof CONNECTOR_CONSENT_CHANNELS)[number];

/**
 * The connector's consent to its own KYC check, given with the onboarding agreement and recorded by staff. `noticeVersion` is the
 * version of the consent text the connector signed (upper case, as the database requires: CON-KYC-V1). `evidenceRef` points at the
 * signed copy (a document id or file reference), never at an identity number. `.strict()`: an unknown key is a 422, never ignored.
 */
export const RecordConnectorKycConsentSchema = z
  .object({
    noticeVersion: z
      .string()
      .trim()
      .transform((s) => s.toUpperCase())
      .refine(
        (s) => /^[A-Z0-9._-]{2,40}$/.test(s),
        'must be 2-40 letters, digits, dots, dashes or underscores',
      ),
    channel: z.enum(CONNECTOR_CONSENT_CHANNELS),
    evidenceRef: z
      .string()
      .trim()
      .min(3)
      .max(512)
      .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers'),
    expiresAt: z.string().datetime().optional(),
  })
  .strict();
export type RecordConnectorKycConsentInput = z.input<typeof RecordConnectorKycConsentSchema>;

/** The connector's active KYC consent. The verification records of the check name it as consentRecordId. */
export const ConnectorKycConsentSchema = z.object({
  consentId: IdSchema('cnst'),
  connectorId: IdSchema('con'),
  noticeVersion: z.string(),
  channel: z.enum(CONNECTOR_CONSENT_CHANNELS),
  evidenceRef: z.string().nullable(),
  capturedBy: z.string(),
  capturedAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
});
export type ConnectorKycConsent = z.infer<typeof ConnectorKycConsentSchema>;

// ==========================================
// Connector compliance: undertaking, certification, training (RBI NBFC RBC Second Amendment Directions 2026, 101F, 101D, 101B; in
// force 2027-01-01). POST /v1/connectors/{id}/compliance-records, GET /v1/connectors/{id}/compliance, GET /v1/connectors/dsa-list.
// Added 2026-12-07 (additive, Contracts §15; migration 0173).
// ==========================================

export const CONNECTOR_COMPLIANCE_KINDS = ['UNDERTAKING', 'CERTIFICATION', 'TRAINING'] as const;
export type ConnectorComplianceKind = (typeof CONNECTOR_COMPLIANCE_KINDS)[number];

/** Free text on a compliance record: trimmed, bounded, and never an identity or account number (freeTextNoS3). */
const complianceText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');

const complianceDay = DateOnlySchema;

/**
 * One compliance document of a connector, as staff record it. A correction or renewal is recorded again; the newest of each kind is the
 * one in force. `evidenceRef` points at the uploaded signed copy or certificate (a document id or file reference). Days are YYYY-MM-DD.
 * The API also refuses a signed, issued or completed day in the future.
 */
export const RecordConnectorComplianceSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('UNDERTAKING'),
        /** The version of the undertaking / code of conduct signed, upper case as stored (e.g. DSA-UNDERTAKING-V1). */
        documentVersion: z
          .string()
          .trim()
          .transform((s) => s.toUpperCase())
          .refine(
            (s) => /^[A-Z0-9._-]{2,40}$/.test(s),
            'must be 2-40 letters, digits, dots, dashes or underscores',
          ),
        signedOn: complianceDay,
        evidenceRef: complianceText(3, 512),
      })
      .strict(),
    z
      .object({
        kind: z.literal('CERTIFICATION'),
        certificationType: complianceText(2, 120),
        issuer: complianceText(2, 120),
        certificateNumber: complianceText(2, 60),
        issuedOn: complianceDay,
        validTo: complianceDay,
        evidenceRef: complianceText(3, 512),
      })
      .strict(),
    z
      .object({
        kind: z.literal('TRAINING'),
        courseName: complianceText(2, 160),
        completedOn: complianceDay,
        evidenceRef: complianceText(3, 512),
      })
      .strict(),
  ])
  .superRefine((v, ctx) => {
    if (v.kind === 'CERTIFICATION' && v.validTo <= v.issuedOn) {
      ctx.addIssue({ code: 'custom', path: ['validTo'], message: 'must be after issuedOn' });
    }
  });
export type RecordConnectorComplianceInput = z.input<typeof RecordConnectorComplianceSchema>;

export const ConnectorComplianceRecordSchema = z.object({
  id: IdSchema('ccr'),
  connectorId: IdSchema('con'),
  kind: z.enum(CONNECTOR_COMPLIANCE_KINDS),
  documentVersion: z.string().nullable(),
  signedOn: z.string().nullable(),
  certificationType: z.string().nullable(),
  issuer: z.string().nullable(),
  certificateNumber: z.string().nullable(),
  issuedOn: z.string().nullable(),
  validTo: z.string().nullable(),
  courseName: z.string().nullable(),
  completedOn: z.string().nullable(),
  evidenceRef: z.string(),
  recordedBy: z.string(),
  recordedAt: z.string().datetime(),
});
export type ConnectorComplianceRecord = z.infer<typeof ConnectorComplianceRecordSchema>;

/**
 * What a connector still lacks. UNDERTAKING and ACTIVE_AGREEMENT block activation (101F: no sales work before the signed undertaking;
 * an agreement in force says what it may source). The others are reported so they can be closed before the lender asks.
 */
export const CONNECTOR_COMPLIANCE_GAPS = [
  'UNDERTAKING',
  'ACTIVE_AGREEMENT',
  'CERTIFICATION',
  'CERTIFICATION_EXPIRED',
  'TRAINING',
] as const;
export type ConnectorComplianceGap = (typeof CONNECTOR_COMPLIANCE_GAPS)[number];
export const ACTIVATION_COMPLIANCE_GAPS: readonly ConnectorComplianceGap[] = [
  'UNDERTAKING',
  'ACTIVE_AGREEMENT',
];

export const ConnectorComplianceSummarySchema = z.object({
  connectorId: IdSchema('con'),
  undertaking: ConnectorComplianceRecordSchema.nullable(),
  certification: ConnectorComplianceRecordSchema.nullable(),
  training: ConnectorComplianceRecordSchema.nullable(),
  activeAgreement: z
    .object({
      id: IdSchema('cag'),
      validFrom: z.string().datetime(),
      validTo: z.string().datetime(),
      permittedProducts: z.array(z.string()),
    })
    .nullable(),
  /** Every gap, in CONNECTOR_COMPLIANCE_GAPS order. */
  gaps: z.array(z.enum(CONNECTOR_COMPLIANCE_GAPS)),
  /** The gaps that block activation (a subset of gaps). Empty means activation may proceed on a verified KYC check. */
  activationBlockers: z.array(z.enum(CONNECTOR_COMPLIANCE_GAPS)),
  history: z.array(ConnectorComplianceRecordSchema),
});
export type ConnectorComplianceSummary = z.infer<typeof ConnectorComplianceSummarySchema>;

/**
 * The gaps of a connector from its newest record of each kind and whether an agreement is in force. `today` is a YYYY-MM-DD day: a
 * certification whose validTo is before today has expired. One rule, used by the API and shown by the web.
 */
export function connectorComplianceGaps(input: {
  undertaking: unknown | null;
  certificationValidTo: string | null;
  training: unknown | null;
  hasActiveAgreement: boolean;
  today: string;
}): ConnectorComplianceGap[] {
  const gaps: ConnectorComplianceGap[] = [];
  if (!input.undertaking) gaps.push('UNDERTAKING');
  if (!input.hasActiveAgreement) gaps.push('ACTIVE_AGREEMENT');
  if (!input.certificationValidTo) gaps.push('CERTIFICATION');
  else if (input.certificationValidTo < input.today) gaps.push('CERTIFICATION_EXPIRED');
  if (!input.training) gaps.push('TRAINING');
  return gaps;
}

/** GET /v1/connectors/dsa-list: the DSA list a DSA gives its lenders (101C). Cursor-paginated; no PAN, mobile or e-mail. */
export const DsaListQuerySchema = z
  .object({
    status: z.enum(CONNECTOR_STATUSES).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(200),
  })
  .strict();
export type DsaListQuery = z.infer<typeof DsaListQuerySchema>;

export const DsaListItemSchema = z.object({
  connectorId: IdSchema('con'),
  legalName: z.string(),
  connectorType: z.string(),
  status: z.string(),
  primaryBranchId: z.string(),
  agreementValidFrom: z.string().datetime().nullable(),
  agreementValidTo: z.string().datetime().nullable(),
  permittedProducts: z.array(z.string()),
  undertakingVersion: z.string().nullable(),
  undertakingSignedOn: z.string().nullable(),
  certificationType: z.string().nullable(),
  certificationIssuer: z.string().nullable(),
  certificateNumber: z.string().nullable(),
  certificationValidTo: z.string().nullable(),
  trainingCompletedOn: z.string().nullable(),
  gaps: z.array(z.enum(CONNECTOR_COMPLIANCE_GAPS)),
});
export type DsaListItem = z.infer<typeof DsaListItemSchema>;

// ==========================================
// API-CON-011: POST /v1/connectors/{id}/users
// ==========================================
export const InviteConnectorUserSchema = z.object({
  email: z.string().email(),
  displayName: z.string().min(2).max(100),
  mobileE164: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/)
    .optional()
    .nullable(),
});
export type InviteConnectorUserInput = z.infer<typeof InviteConnectorUserSchema>;

// ==========================================
// Portal users of a connector: POST /v1/connectors/{id}/users/{userId}/access and .../invitation/revocation
// ==========================================
/** SUSPEND an active portal login, or REACTIVATE a suspended one. The reason goes into the audit trail. */
export const ConnectorPortalAccessSchema = z
  .object({ action: z.enum(['SUSPEND', 'REACTIVATE']), reason: z.string().trim().min(5).max(500) })
  .strict();
export type ConnectorPortalAccessInput = z.infer<typeof ConnectorPortalAccessSchema>;

/** Withdraws an invitation that has not been accepted. The login is deactivated and can never be activated. */
export const ConnectorPortalRevocationSchema = z
  .object({ reason: z.string().trim().min(5).max(500) })
  .strict();
export type ConnectorPortalRevocationInput = z.infer<typeof ConnectorPortalRevocationSchema>;

/**
 * A portal login of a connector, as internal staff see it. The login is a separate record from the connector (a connector may have none,
 * or several). It holds no role: portal access comes from its identity and its link to the connector.
 */
export interface ConnectorPortalUser {
  id: string;
  connectorId: string;
  displayName: string;
  email: string;
  /** INVITED until the invitee sets a password; then ACTIVE. SUSPENDED or DEACTIVATED when access is withdrawn. */
  status: string;
  invitation: {
    /** NONE, PENDING, EXPIRED or ACCEPTED, from the latest invitation. */
    state: string;
    /** QUEUED or SENDING: not sent yet. SENT, FAILED or CANCELLED. Null when there is no invitation. */
    deliveryState: string | null;
    /** A short failure code from the delivery worker, never a provider message. */
    lastFailure: string | null;
    sentAt: string | null;
    expiresAt: string | null;
    resendCount: number;
    acceptedAt: string | null;
  };
  createdAt: string;
}

// ==========================================
// API-CON-009: POST /v1/attribution-change-requests
// ==========================================
export const CreateAttributionChangeRequestSchema = z.object({
  leadId: IdSchema('lead'),
  proposedConnectorId: IdSchema('con'),
  reason: z
    .string()
    .min(5)
    .max(1000)
    .refine((s) => !containsS2SensitiveData(s), {
      message: 'Reason must not contain plaintext financial or PAN patterns.',
    }),
  evidenceRef: z.string().min(3),
  recalculationProposal: z.string().max(500).optional().nullable(),
});
export type CreateAttributionChangeRequestInput = z.infer<typeof CreateAttributionChangeRequestSchema>;

export const ApproveAttributionChangeRequestSchema = z.object({
  remarks: z.string().max(500).optional(),
});
export type ApproveAttributionChangeRequestInput = z.infer<typeof ApproveAttributionChangeRequestSchema>;

// ==========================================
// API-CON-008: POST /v1/attribution-disputes/{id}/resolution
// ==========================================
export const ResolveAttributionDisputeSchema = z.object({
  resolution: z.enum(DISPUTE_RESOLUTIONS),
  resolvedConnectorId: IdSchema('con').optional().nullable(),
  resolutionNotes: z
    .string()
    .min(5)
    .max(1000)
    .refine((s) => !containsS2SensitiveData(s), {
      message: 'Resolution notes must not contain sensitive plaintext data.',
    }),
});
export type ResolveAttributionDisputeInput = z.infer<typeof ResolveAttributionDisputeSchema>;

// ==========================================
// Response Resource Types
// ==========================================
export interface ConnectorResource {
  id: string;
  tenantId: string;
  connectorType: ConnectorType;
  legalName: string;
  contactPerson: string;
  mobileE164: string;
  email: string;
  panMasked: string;
  gstin: string | null;
  primaryBranchId: string;
  relationshipOwnerUserId: string;
  status: ConnectorStatus;
  /** P2-03: the connector's own share of the lender's commission, a fraction 0..1; null when none is set (the standard share applies). */
  splitShareRate: number | null;
  lockVersion: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ConnectorBankAccountResource {
  id: string;
  tenantId: string;
  connectorId: string;
  accountHolderName: string;
  accountMasked: string;
  ifscCode: string;
  verificationId: string | null;
  status: BankAccountStatus;
  coolingUntil: string | null;
  lockVersion: number;
  createdAt: string;
  createdBy: string;
  approvedAt: string | null;
  approvedBy: string | null;
  updatedAt: string;
  updatedBy: string;
}

export interface ConnectorAgreementResource {
  id: string;
  tenantId: string;
  connectorId: string;
  version: number;
  validFrom: string;
  validTo: string;
  permittedProducts: string[];
  shareRuleScope: string;
  evidenceRef: string;
  status: AgreementStatus;
  lockVersion: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface AttributionChangeRequestResource {
  id: string;
  tenantId: string;
  leadId: string;
  previousConnectorId: string | null;
  proposedConnectorId: string;
  reason: string;
  evidenceRef: string;
  recalculationProposal: string | null;
  status: AttributionChangeRequestStatus;
  requesterId: string;
  approverId: string | null;
  approvedAt: string | null;
  lockVersion: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface AttributionDisputeResource {
  id: string;
  tenantId: string;
  leadId: string;
  claimantConnectorIds: string[];
  resolvedConnectorId: string | null;
  resolution: DisputeResolution | null;
  status: DisputeStatus;
  resolverUserId: string | null;
  resolutionNotes: string | null;
  lockVersion: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

// ==========================================
// Connector workspace reads: the dashboard summary, a connector's referrals and its activity (internal, /v1).
// ==========================================
export const ConnectorSummaryQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
export type ConnectorSummaryQuery = z.infer<typeof ConnectorSummaryQuerySchema>;

export const ConnectorActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ConnectorActivityQuery = z.infer<typeof ConnectorActivityQuerySchema>;

/**
 * The dashboard counts. A figure the caller may not see is null, not zero: attribution disputes need connector.dispute_resolve,
 * partner disputes and earnings need a finance permission. Money is a decimal string in rupees.
 */
export interface ConnectorSummaryResource {
  range: { from: string | null; to: string | null };
  connectors: { total: number; byStatus: Record<ConnectorStatus, number> };
  referrals: { total: number; pending: number; converted: number };
  disputes: { attributionOpen: number | null; partnerOpen: number | null };
  earnings: { currency: 'INR'; expected: string; approved: string; paid: string; held: string } | null;
}

/** A referral attributed to the connector, as staff see it. The mobile number is never returned. */
export interface ConnectorReferralResource {
  id: string;
  customerName: string;
  productCategory: string;
  state: string;
  duplicateFlag: string;
  createdAt: string;
  updatedAt: string;
  applicationId: string | null;
  applicationStatus: string | null;
}

/** One line of a connector's activity. The payload of the event is not returned, only what happened, by whom, and why. */
export interface ConnectorActivityResource {
  id: string;
  occurredAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorId: string;
  actorName: string | null;
  reason: string | null;
}
