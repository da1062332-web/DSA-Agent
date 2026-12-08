// packages/contracts/src/integrations.ts
// Module 28: Integration Management (MOD-INT)
// Submodule SUB-INT.01: Adapter Framework (ENT-103 integration_connection, API-INT-001, API-INT-002)

import { z } from 'zod';
import { IdSchema } from './ids';

export const INTEGRATION_ENVIRONMENTS = ['SANDBOX', 'PRODUCTION'] as const;
export type IntegrationEnvironment = (typeof INTEGRATION_ENVIRONMENTS)[number];
export const IntegrationEnvironmentSchema = z.enum(INTEGRATION_ENVIRONMENTS);

export const INTEGRATION_STATUSES = ['ACTIVE', 'INACTIVE', 'DEGRADED', 'SUSPENDED'] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];
export const IntegrationStatusSchema = z.enum(INTEGRATION_STATUSES);

/**
 * TELEPHONY, FRAUD and LENDER were added 2026-11-26 (additive, Contracts §15, P1-06). They are registered once, here, so that the
 * lanes that add a vendor adapter for them (telephony P4-02 and P4-14, fraud P4-16, lender API P4-11) only add their own
 * descriptor to STANDARD_CAPABILITY_DESCRIPTORS and never touch this list.
 */
export const CAPABILITY_CATEGORIES = [
  'MESSAGING',
  'VERIFICATION',
  'STORAGE',
  'BANKING',
  'BUREAU',
  'TELEPHONY',
  'FRAUD',
  'LENDER',
] as const;
export type CapabilityCategory = (typeof CAPABILITY_CATEGORIES)[number];
export const CapabilityCategorySchema = z.enum(CAPABILITY_CATEGORIES);

/**
 * Metadata for a standardized provider capability descriptor.
 */
export const CapabilityDescriptorSchema = z.object({
  capability: z.string().min(1),
  displayName: z.string().min(1),
  category: CapabilityCategorySchema,
  description: z.string(),
  requiredConfigFields: z.array(z.string()),
  dataClassification: z.enum(['S1', 'S2', 'S3', 'S4']),
  supportedProviders: z.array(z.string()),
});
export type CapabilityDescriptor = z.infer<typeof CapabilityDescriptorSchema>;

/**
 * Health check status of an integration adapter.
 */
export const HealthCheckResultSchema = z.object({
  healthy: z.boolean(),
  latencyMs: z.number().nonnegative(),
  message: z.string().optional(),
  checkedAt: z.string().datetime(),
  statusCode: z.number().int().optional(),
});
export type HealthCheckResult = z.infer<typeof HealthCheckResultSchema>;

/**
 * ENT-103: Integration Connection Schema.
 * Guarantees zero plaintext secret persistence: only opaque `credentialRef` is stored.
 */
export const IntegrationConnectionSchema = z.object({
  id: IdSchema('itc'),
  tenantId: z.string(),
  provider: z.string().min(1),
  capability: z.string().min(1),
  environment: IntegrationEnvironmentSchema,
  credentialRef: z
    .string()
    .regex(
      /^vault:\/\/tenants\/[a-zA-Z0-9_-]+\/(sandbox|production)\/[a-zA-Z0-9_-]+\/credentials$/,
      'credentialRef must be a valid tenant vault URI (e.g., vault://tenants/{tenant_id}/{env}/{provider}/credentials)',
    ),
  config: z.record(z.string(), z.unknown()),
  status: IntegrationStatusSchema,
  health: HealthCheckResultSchema.nullable().optional(),
  // P3-03 (additive): the path a provider calls back on for a WhatsApp connection, for example
  // /public/v1/webhooks/messaging/twilio/wa_<random>. Null for every other connection. It is not a secret on its own (the callback is also
  // signed) but it is only shown to people who can read integrations.
  webhookPath: z.string().nullable().optional(),
  lockVersion: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  createdBy: z.string(),
  updatedAt: z.string().datetime(),
  updatedBy: z.string(),
});
export type IntegrationConnection = z.infer<typeof IntegrationConnectionSchema>;

/**
 * Query schema for GET /v1/integrations (API-INT-001)
 */
export const ListIntegrationsQuerySchema = z.object({
  environment: IntegrationEnvironmentSchema.optional(),
  capability: z.string().optional(),
  provider: z.string().optional(),
  status: IntegrationStatusSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});
export type ListIntegrationsQuery = z.input<typeof ListIntegrationsQuerySchema>;

/**
 * Payload schema for PUT /v1/integrations/:provider (API-INT-002)
 * Rejects any secret keys or plaintext passwords in config.
 */
const FORBIDDEN_SECRET_KEY_REGEX = /(password|secret|apikey|token|privatekey|bearer)/i;

export const ConfigureIntegrationRequestSchema = z.object({
  capability: z.string().min(1),
  environment: IntegrationEnvironmentSchema,
  credentialRef: z
    .string()
    .regex(
      /^vault:\/\/tenants\/[a-zA-Z0-9_-]+\/(sandbox|production)\/[a-zA-Z0-9_-]+\/credentials$/,
      'credentialRef must be a valid tenant vault URI',
    ),
  config: z.record(z.string(), z.unknown()).refine(
    (obj) => {
      for (const key of Object.keys(obj)) {
        if (FORBIDDEN_SECRET_KEY_REGEX.test(key)) {
          return false;
        }
      }
      return true;
    },
    {
      message:
        'Configuration must not contain secret or credential keys. Use credentialRef to reference secrets in vault.',
    },
  ),
  status: IntegrationStatusSchema.default('ACTIVE'),
});
export type ConfigureIntegrationRequest = z.infer<typeof ConfigureIntegrationRequestSchema>;

/**
 * Adapter execution result metadata
 */
export interface AdapterExecutionMetadata {
  provider: string;
  capability: string;
  environment: IntegrationEnvironment;
  durationMs: number;
  httpStatus?: number;
  externalTransactionId?: string;
  maskedPayloadSummary?: string;
}

/**
 * Standardized adapter output envelope
 */
export interface AdapterResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
    details?: unknown;
  };
  metadata: AdapterExecutionMetadata;
}

/**
 * Pre-registered standard capability descriptors in the platform.
 */
export const STANDARD_CAPABILITY_DESCRIPTORS: CapabilityDescriptor[] = [
  {
    capability: 'MESSAGING.SMS',
    displayName: 'Transactional SMS Dispatch',
    category: 'MESSAGING',
    description: 'Outbound SMS messaging with DLT template compliance and delivery tracking',
    // P4-08: in production a connection also needs dltEntityId (the DLT principal entity); each template carries its own DLT template id.
    requiredConfigFields: ['senderId'],
    dataClassification: 'S2',
    supportedProviders: ['TWILIO', 'MOCK'],
  },
  {
    capability: 'MESSAGING.EMAIL',
    displayName: 'Transactional Email Dispatch',
    category: 'MESSAGING',
    description: 'Outbound plain-text email from a domain-authenticated sender, one message per event',
    requiredConfigFields: ['fromAddress'],
    dataClassification: 'S2',
    supportedProviders: ['RESEND', 'MOCK'],
  },
  {
    capability: 'MESSAGING.WHATSAPP',
    displayName: 'WhatsApp Business Messaging',
    category: 'MESSAGING',
    description: 'WhatsApp Business API interactive and template notifications',
    requiredConfigFields: ['whatsappFrom', 'statusCallbackUrl'],
    dataClassification: 'S2',
    supportedProviders: ['TWILIO', 'MOCK'],
  },
  {
    capability: 'VERIFICATION.PAN',
    displayName: 'Instant PAN Verification',
    category: 'VERIFICATION',
    description: 'Real-time Income Tax Department PAN status and fuzzy name matching',
    requiredConfigFields: ['apiEndpoint', 'minMatchScore'],
    dataClassification: 'S3',
    supportedProviders: ['KARZA', 'SUREPASS', 'MOCK'],
  },
  {
    capability: 'VERIFICATION.GST',
    displayName: 'GSTIN Business Verification',
    category: 'VERIFICATION',
    description: 'GST Portal corporate registration, status, and filing compliance check',
    requiredConfigFields: ['apiEndpoint'],
    dataClassification: 'S2',
    supportedProviders: ['KARZA', 'SUREPASS', 'MOCK'],
  },
  {
    capability: 'VERIFICATION.BANK',
    displayName: 'Penny-Drop Bank Verification',
    category: 'BANKING',
    description: 'IMPS penny-drop bank account name verification and account validation',
    // KARZA (P1-06, 2026-11-26) answers the penny drop synchronously, so the provider-neutral fields are the endpoint and the
    // name-match threshold; the amount and webhook fields of the earlier SETU-shaped descriptor are not used by any adapter.
    requiredConfigFields: ['apiEndpoint', 'minMatchScore'],
    dataClassification: 'S3',
    supportedProviders: ['KARZA', 'SETU', 'MOCK'],
  },
  {
    // P4-15 (additive, 2026-11-28, owner Vaibhav). Asynchronous: submit, then a signed webhook or a poll. The vendor is undecided,
    // so only the simulated provider is listed; it is refused in production.
    capability: 'BANKING.ANALYSE',
    displayName: 'Bank Statement Analysis',
    category: 'BANKING',
    description:
      'Asynchronous bank-statement analysis: average balance, salary, EMI debits, bounces and cash-deposit share',
    requiredConfigFields: [],
    dataClassification: 'S3',
    supportedProviders: ['MOCK_BANKING'],
  },
  {
    // F-08 (additive, 2026-12-08, owner Vaibhav). A one-time Account Aggregator consent for a statement period: create the request, receive
    // the signed consent callback, fetch the data once on an approved consent and hand it to the analysis (then poll like BANKING.ANALYSE).
    // The AA technical provider is undecided, so only the simulated provider is listed; it is refused in production.
    capability: 'BANKING.AA_CONSENT',
    displayName: 'Account Aggregator Bank Statements',
    category: 'BANKING',
    description:
      'One-time Account Aggregator consent for a statement period, then a single fetch handed to the bank-statement analysis',
    requiredConfigFields: [],
    dataClassification: 'S3',
    supportedProviders: ['MOCK_AA'],
  },
  {
    capability: 'BUREAU.SOFT_PULL',
    displayName: 'Credit Bureau Soft Pull',
    category: 'BUREAU',
    // P1-05 (2026-11-28). No bureau vendor is chosen yet: CRIF is a placeholder provider id until it is. The request carries a PAN and a
    // date of birth, which the vendor receives and nothing here stores. Optional configuration: timeoutMs and unitCostAmount (what one
    // pull costs, a decimal string such as "45.00"; when absent no cost is recorded).
    description:
      'Soft pull of a credit-bureau summary (score, active accounts, monthly EMIs, days past due, enquiries) with the customer’s consent',
    requiredConfigFields: ['apiEndpoint'],
    dataClassification: 'S3',
    supportedProviders: ['CRIF', 'MOCK'],
  },
  {
    // P4-07 (additive, 2026-12-01). Reads the text of a PAN card or a bank statement page; the CRM keeps only a fixed list of masked fields from it
    // and never the text. An Aadhaar image is never sent to this capability. Optional configuration: apiEndpoint (https only), timeoutMs.
    capability: 'STORAGE.DOC_OCR',
    displayName: 'Document Text Reading (OCR)',
    category: 'STORAGE',
    description:
      'Reads the text of a scanned PAN card or bank statement page so the masked fields can be filled in',
    requiredConfigFields: [],
    dataClassification: 'S3',
    supportedProviders: ['GOOGLE_VISION', 'MOCK'],
  },
  {
    // P4-07 (additive, 2026-12-01). Fetches a document the customer issued to DigiLocker, with the customer's own authorisation and consent.
    capability: 'VERIFICATION.DIGILOCKER',
    displayName: 'DigiLocker Document Pull',
    category: 'VERIFICATION',
    description:
      'Fetches an issued document from DigiLocker for a customer who authorised it; the file then goes through the same scan and storage as an upload',
    requiredConfigFields: ['apiEndpoint'],
    dataClassification: 'S3',
    supportedProviders: ['DIGILOCKER', 'MOCK'],
  },
  {
    // P4-11 (additive, 2026-12-01). A lender's partner API: the case is pushed on submit and the lender reports status by signed webhook or when
    // asked. It is configured per lender (the lender_api_connection table, not an integration_connection), because each lender has its own
    // endpoint, credentials and status words. The package it receives holds identity documents, hence S3.
    capability: 'LENDER.CASE_STATUS',
    displayName: 'Lender API Case Status',
    category: 'LENDER',
    description:
      'Pushes a submitted case to a lender with a partner API and receives its status updates (a signed webhook, with polling as the fallback)',
    requiredConfigFields: ['apiEndpoint'],
    dataClassification: 'S3',
    supportedProviders: ['LENDER_REST', 'MOCK'],
  },
  {
    // P4-16 (additive, 2026-12-01). A fraud vendor's view of an application, asked after the internal checks (same mobile, e-mail, PAN or address on
    // several applications, the negative list, a name that does not match KYC). It receives a name, a mobile number, an e-mail address and a pincode,
    // never a PAN, an Aadhaar number or a document; it answers a band and a count of signals. A vendor that does not answer is never read as a pass.
    capability: 'FRAUD.CHECK',
    displayName: 'Fraud and Risk Check',
    category: 'FRAUD',
    description:
      'Asks a fraud vendor to rate an application LOW, MEDIUM or HIGH risk after the internal checks have run',
    requiredConfigFields: ['apiEndpoint'],
    dataClassification: 'S2',
    supportedProviders: ['FRAUD_REST', 'MOCK'],
  },
  {
    // P4-14 (additive, 2026-12-04, owner Bhushan). Click-to-call: the provider rings the agent's registered phone, then the customer, and reports
    // the call by a callback our URL signature proves. A missed call or an IVR choice becomes a lead. The vendor is an open decision: Exotel is the
    // first adapter; MOCK_TELEPHONY is simulated and refused in production. Numbers are S2. Optional configuration: subdomain (api.exotel.com or
    // api.in.exotel.com), callerId (the virtual number shown to the customer), missedCallBranchId and missedCallProductCategory.
    capability: 'TELEPHONY.CALL',
    displayName: 'Click-to-call Telephony',
    category: 'TELEPHONY',
    description:
      'Bridges an agent and a customer, reports the call (status, duration, recording) and turns a missed call or an IVR choice into a lead',
    requiredConfigFields: ['callerId'],
    dataClassification: 'S2',
    supportedProviders: ['EXOTEL', 'MOCK_TELEPHONY'],
  },
  {
    capability: 'STORAGE.DOC_SCAN',
    displayName: 'Document Malware Scan',
    category: 'STORAGE',
    description: 'Streamed antivirus and content policy scanning for uploaded borrower documents',
    requiredConfigFields: ['maxSizeBytes'],
    dataClassification: 'S1',
    supportedProviders: ['CLAMAV', 'MOCK'],
  },
];
