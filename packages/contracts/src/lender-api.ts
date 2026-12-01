// packages/contracts/src/lender-api.ts — owner: Prathamesh (MOD-INT Integrations; added 2026-12-01, additive, Contracts section 15, P4-11).
// The lender API connection: how one lender's partner API is reached and how its words for a status map to ours.
//   API-LAC-001 GET  /v1/lenders/{id}/api-connection         integration.read
//   API-LAC-002 PUT  /v1/lenders/{id}/api-connection         integration.manage; If-Match when it already exists
//   API-LAC-003 POST /v1/lenders/{id}/api-connection/test    integration.manage; Idempotency-Key
//   API-LAC-004 GET  /v1/lender-cases/{id}/api-status        lender_case.read: whether the case is fed by the lender's API, and when it last synced
// Nothing secret is ever part of a connection: the credentials are a vault reference, and the webhook is verified with a secret that stays in the
// vault. The statuses a lender may report are a subset of LENDER_CASE_STATUSES: it can never move a case back to DRAFT or PACKAGE_READY.
import { z } from 'zod';
import { LenderCaseStatusEnum, StatusSourceEnum } from './lender-case';
import { freeTextNoS3 } from './s3-text';

export const LENDER_API_CAPABILITY = 'LENDER.CASE_STATUS';

/** The case statuses a lender can report. The same list is enforced by the database (migration 0137, lender_api_status_map_ok). */
export const LENDER_API_REPORTABLE_STATUSES = [
  'SUBMITTED',
  'UNDER_PROCESSING',
  'QUERY_RAISED',
  'QUERY_RESPONDED',
  'SANCTIONED',
  'REJECTED',
  'WITHDRAWN',
  'SANCTION_EXPIRED',
  'SANCTION_CANCELLED',
  'PARTIALLY_DISBURSED',
  'DISBURSED',
  'CLOSED',
] as const;
export type LenderApiReportableStatus = (typeof LENDER_API_REPORTABLE_STATUSES)[number];
export const LenderApiReportableStatusSchema = z.enum(LENDER_API_REPORTABLE_STATUSES);

export const LENDER_API_ENVIRONMENTS = ['SANDBOX', 'PRODUCTION'] as const;

/** A lender's own word for a status: plain words only (no identity or account number fits). */
export const LenderStatusWord = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[A-Za-z0-9 _.-]+$/, 'must be plain words (letters, digits, space, dot, dash, underscore)')
  .refine((w) => !freeTextNoS3(w), 'must not contain identity or account numbers');

/** The non-secret settings of a connection. Every key is listed, so a secret cannot ride along under a name of its own. */
export const LenderApiConfigSchema = z
  .object({
    apiEndpoint: z
      .string()
      .url()
      .max(300)
      .refine((u) => u.startsWith('https://'), 'must be an https URL')
      .optional(),
    timeoutMs: z.number().int().min(100).max(30_000).optional(),
    /** How often cases the lender has not updated are asked about, in minutes. Default 60. */
    pollIntervalMinutes: z.number().int().min(5).max(1440).optional(),
  })
  .strict();
export type LenderApiConfig = z.infer<typeof LenderApiConfigSchema>;

/** PUT body. Replaces the whole connection of one lender in one environment. */
export const PutLenderApiConnectionSchema = z
  .object({
    provider: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'must be an upper-case provider id such as LENDER_REST'),
    environment: z.enum(LENDER_API_ENVIRONMENTS),
    /** A reference into the vault, never the credential. */
    credentialsRef: z
      .string()
      .regex(
        /^vault:\/\/tenants\/[A-Za-z0-9_-]+\/(sandbox|production)\/[A-Za-z0-9_-]+\/credentials$/,
        'must be a vault reference such as vault://tenants/{tenant_id}/{sandbox|production}/{name}/credentials',
      ),
    config: LenderApiConfigSchema.default({}),
    /** The lender's words (keys) to the statuses they mean (values). Switching the connection on needs at least one. */
    statusMap: z.record(LenderStatusWord, LenderApiReportableStatusSchema).default({}),
    active: z.boolean(),
  })
  .strict()
  .refine((b) => !b.active || Object.keys(b.statusMap).length > 0, {
    message: 'a connection cannot be switched on without a status map',
    path: ['statusMap'],
  })
  .refine((b) => Object.keys(b.statusMap).length <= 100, {
    message: 'at most 100 status words',
    path: ['statusMap'],
  });
export type PutLenderApiConnectionInput = z.infer<typeof PutLenderApiConnectionSchema>;

export const LenderApiSyncOutcomeSchema = z.enum([
  'PUSHED',
  'UPDATED',
  'NO_CHANGE',
  'FAILED',
  'TEST_OK',
  'TEST_FAILED',
]);
export type LenderApiSyncOutcome = z.infer<typeof LenderApiSyncOutcomeSchema>;

export const LenderApiConnectionResourceSchema = z.object({
  id: z.string(),
  lenderId: z.string(),
  provider: z.string(),
  environment: z.enum(LENDER_API_ENVIRONMENTS),
  credentialsRef: z.string(),
  config: LenderApiConfigSchema,
  statusMap: z.record(z.string(), LenderApiReportableStatusSchema),
  active: z.boolean(),
  /** The path the lender calls with its signed status updates (under /public/v1). */
  webhookPath: z.string(),
  lastSyncAt: z.string().nullable(),
  lastSyncOutcome: LenderApiSyncOutcomeSchema.nullable(),
  version: z.number().int(),
});
export type LenderApiConnectionResource = z.infer<typeof LenderApiConnectionResourceSchema>;

export const LenderApiTestResultSchema = z.object({
  healthy: z.boolean(),
  message: z.string(),
  latencyMs: z.number().int().nonnegative(),
  checkedAt: z.string(),
});
export type LenderApiTestResult = z.infer<typeof LenderApiTestResultSchema>;

/** API-LAC-004: what the case screen shows. No configuration, no credential. */
export const LenderCaseApiStatusSchema = z.object({
  /** True when the case's lender has an ACTIVE API connection. */
  connected: z.boolean(),
  provider: z.string().nullable(),
  environment: z.enum(LENDER_API_ENVIRONMENTS).nullable(),
  lastSyncAt: z.string().nullable(),
  lastSyncOutcome: LenderApiSyncOutcomeSchema.nullable(),
  /** Where the case's current status came from. */
  statusSource: StatusSourceEnum.nullable(),
  lastStatusAt: z.string().nullable(),
  /** The case status, so the badge needs one read. */
  status: LenderCaseStatusEnum,
});
export type LenderCaseApiStatus = z.infer<typeof LenderCaseApiStatusSchema>;

/**
 * What the lender's signed webhook carries (the wire format is ASSUMED until the first lender's API document is read; see
 * apps/api/src/modules/integrations/providers/lender-rest-adapter.ts). Free text is length-limited here and checked again before it is stored.
 */
export const LenderApiWebhookPayloadSchema = z
  .object({
    /** The lender's reference for the case (the one it returned when the case was pushed). */
    reference: z.string().min(1).max(100),
    /** The lender's own word for the status. */
    status: z.string().min(1).max(60),
    reason: z.string().max(1000).optional(),
    query: z
      .object({
        text: z.string().min(1).max(1000),
        dueDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      })
      .optional(),
  })
  .passthrough();
export type LenderApiWebhookPayload = z.infer<typeof LenderApiWebhookPayloadSchema>;
