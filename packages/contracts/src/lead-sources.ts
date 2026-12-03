// packages/contracts/src/lead-sources.ts — owner: Bhushan (task P4-02 of the multi-lender plan; migration 0114).
// Lead-capture connectors and lead scoring. Added 2026-12-03 (Contracts §15). An ad platform or marketplace (Facebook Lead Ads, Google
// Ads lead forms, JustDial, or any system that signs like API-INT-006) posts each new enquiry to its connector's webhook; the CRM
// verifies the signature, keeps the event once, maps the provider's fields to lead fields and creates the lead through the ordinary
// lead create (consent, duplicate check, routing). Every lead carries a 0-100 score with the reasons for it.
//   API-LSC-001 GET   /v1/lead-sources                      integration.manage (or integration.read)
//   API-LSC-002 POST  /v1/lead-sources                      integration.manage; Idempotency-Key. Answers the signing secret ONCE.
//   API-LSC-003 PATCH /v1/lead-sources/{id}                 integration.manage; If-Match
//   API-LSC-004 POST  /v1/lead-sources/{id}/secret          integration.manage; If-Match. A new secret, answered once.
//   API-LSC-005 GET   /v1/lead-sources/{id}/events          integration.manage (or integration.read); the latest events
//   API-LSC-006 POST  /public/v1/lead-sources/{id}/events   the provider's signed webhook (no user token)
//   API-LSC-007 GET   /public/v1/lead-sources/{id}/events   Facebook's subscription handshake (hub.challenge)
import { z } from 'zod';
import { LOAN_CATEGORIES } from './products';
import { freeTextNoS3 } from './s3-text';

/** The providers a connector can be for. The same list is the CHECK on lead_source_connector.provider (migration 0114). */
export const LEAD_SOURCE_PROVIDERS = ['FACEBOOK', 'GOOGLE_ADS', 'JUSTDIAL', 'GENERIC'] as const;
export type LeadSourceProvider = (typeof LEAD_SOURCE_PROVIDERS)[number];
export const LeadSourceProviderSchema = z.enum(LEAD_SOURCE_PROVIDERS);

export const LEAD_SOURCE_PROVIDER_LABELS: Record<LeadSourceProvider, string> = {
  FACEBOOK: 'Facebook Lead Ads',
  GOOGLE_ADS: 'Google Ads lead form',
  JUSTDIAL: 'JustDial',
  GENERIC: 'Other system (signed webhook)',
};

/** lead.source of a lead the connector creates. FACEBOOK, GOOGLE_ADS and JUSTDIAL were added to lead.source by migration 0114. */
export const LEAD_SOURCE_FOR_PROVIDER: Record<LeadSourceProvider, string> = {
  FACEBOOK: 'FACEBOOK',
  GOOGLE_ADS: 'GOOGLE_ADS',
  JUSTDIAL: 'JUSTDIAL',
  GENERIC: 'API',
};

/**
 * How each provider proves a call is its own:
 *  FACEBOOK   X-Hub-Signature-256: sha256=HMAC-SHA256(app secret, raw body). The app secret is Facebook's: the owner pastes it in.
 *  GOOGLE_ADS the body's google_key equals the key the owner typed into Google Ads (the generated secret).
 *  JUSTDIAL, GENERIC  X-Webhook-Timestamp (within 5 minutes), X-Webhook-Id and X-Webhook-Signature: v1=HMAC-SHA256(secret,
 *             timestamp + '.' + raw body), as API-INT-006.
 */
export const LEAD_SOURCE_SIGNATURE_HELP: Record<LeadSourceProvider, string> = {
  FACEBOOK:
    'Paste your Facebook app secret. Facebook signs each call with it (X-Hub-Signature-256). For the subscription, use the connector id as the verify token.',
  GOOGLE_ADS: 'Copy the key shown once into the "Key" field of the lead form webhook in Google Ads.',
  JUSTDIAL:
    'Give the secret shown once to JustDial. Each call carries X-Webhook-Id, X-Webhook-Timestamp and X-Webhook-Signature (v1 HMAC-SHA256).',
  GENERIC:
    'Give the secret shown once to the sending system. Each call carries X-Webhook-Id, X-Webhook-Timestamp and X-Webhook-Signature (v1 HMAC-SHA256).',
};

/** The lead fields a provider field can fill. firstName and lastName are joined into the full name. */
export const LEAD_FIELD_TARGETS = [
  'fullName',
  'firstName',
  'lastName',
  'mobile',
  'email',
  'pincode',
  'productCategory',
  'amount',
  'campaign',
  'preferredLanguage',
  'consent',
] as const;
export type LeadFieldTarget = (typeof LEAD_FIELD_TARGETS)[number];
export const LeadFieldTargetSchema = z.enum(LEAD_FIELD_TARGETS);

export const LEAD_FIELD_TARGET_LABELS: Record<LeadFieldTarget, string> = {
  fullName: 'Full name',
  firstName: 'First name',
  lastName: 'Last name',
  mobile: 'Mobile',
  email: 'E-mail',
  pincode: 'Pincode',
  productCategory: 'Loan type',
  amount: 'Loan amount',
  campaign: 'Campaign',
  preferredLanguage: 'Preferred language',
  consent: 'Consent (yes/no)',
};

const safe = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');

export const LeadFieldMappingEntrySchema = z
  .object({
    /** The provider's field name (Facebook field_data name, Google column_id, or a top-level key). */
    sourceField: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/, 'letters, digits, _ . : - only'),
    target: LeadFieldTargetSchema,
  })
  .strict();
export type LeadFieldMappingEntry = z.infer<typeof LeadFieldMappingEntrySchema>;

export const LeadFieldMappingSchema = z
  .array(LeadFieldMappingEntrySchema)
  .min(1)
  .max(40)
  .refine((m) => new Set(m.map((e) => e.sourceField.toLowerCase())).size === m.length, {
    message: 'each provider field is mapped once',
  })
  .refine((m) => m.some((e) => e.target === 'mobile'), { message: 'map a field to Mobile' })
  .refine((m) => m.some((e) => e.target === 'fullName' || e.target === 'firstName'), {
    message: 'map a field to Full name or First name',
  });

/** A starting mapping per provider: the field names each platform sends by default. The owner can change it. */
export const DEFAULT_LEAD_FIELD_MAPPINGS: Record<LeadSourceProvider, LeadFieldMappingEntry[]> = {
  FACEBOOK: [
    { sourceField: 'full_name', target: 'fullName' },
    { sourceField: 'phone_number', target: 'mobile' },
    { sourceField: 'email', target: 'email' },
    { sourceField: 'post_code', target: 'pincode' },
    { sourceField: 'loan_type', target: 'productCategory' },
    { sourceField: 'loan_amount', target: 'amount' },
  ],
  GOOGLE_ADS: [
    { sourceField: 'FULL_NAME', target: 'fullName' },
    { sourceField: 'PHONE_NUMBER', target: 'mobile' },
    { sourceField: 'EMAIL', target: 'email' },
    { sourceField: 'POSTAL_CODE', target: 'pincode' },
  ],
  JUSTDIAL: [
    { sourceField: 'name', target: 'fullName' },
    { sourceField: 'mobile', target: 'mobile' },
    { sourceField: 'email', target: 'email' },
    { sourceField: 'pincode', target: 'pincode' },
    { sourceField: 'category', target: 'productCategory' },
  ],
  GENERIC: [
    { sourceField: 'name', target: 'fullName' },
    { sourceField: 'mobile', target: 'mobile' },
    { sourceField: 'email', target: 'email' },
    { sourceField: 'pincode', target: 'pincode' },
    { sourceField: 'product', target: 'productCategory' },
    { sourceField: 'amount', target: 'amount' },
  ],
};

/** A secret the owner pastes in (Facebook's app secret), or that the API generates for the other providers. */
export const LeadSourceSecretSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,128}$/, '16 to 128 letters, digits, _ or -');

const NoticeVersion = z.string().regex(/^[A-Za-z0-9._-]{2,40}$/, '2 to 40 letters, digits, . _ or -');

export const LeadSourceConnectorCreateSchema = z
  .object({
    name: safe(3, 80),
    provider: LeadSourceProviderSchema,
    branchId: z.string().min(3).max(64),
    productCategory: z.enum(LOAN_CATEGORIES).optional(),
    campaign: safe(1, 100).optional(),
    /** The privacy notice the platform's form shows; recorded on the lead's consent as source-declared. */
    noticeVersion: NoticeVersion,
    fieldMapping: LeadFieldMappingSchema,
    /** FACEBOOK: required (the app secret). Others: leave out and one is generated and shown once. */
    secret: LeadSourceSecretSchema.optional(),
  })
  .strict()
  .refine((b) => b.provider !== 'FACEBOOK' || b.secret !== undefined, {
    message: 'Facebook needs the app secret',
    path: ['secret'],
  });
export type LeadSourceConnectorCreate = z.infer<typeof LeadSourceConnectorCreateSchema>;

export const LeadSourceConnectorPatchSchema = z
  .object({
    name: safe(3, 80).optional(),
    branchId: z.string().min(3).max(64).optional(),
    productCategory: z.enum(LOAN_CATEGORIES).nullable().optional(),
    campaign: safe(1, 100).nullable().optional(),
    noticeVersion: NoticeVersion.optional(),
    fieldMapping: LeadFieldMappingSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'nothing to change' });
export type LeadSourceConnectorPatch = z.infer<typeof LeadSourceConnectorPatchSchema>;

export const LeadSourceSecretRotateSchema = z.object({ secret: LeadSourceSecretSchema.optional() }).strict();

export const LeadSourceEventQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  status: z.enum(['CREATED', 'REJECTED']).optional(),
});

export interface LeadSourceConnector {
  id: string;
  name: string;
  provider: LeadSourceProvider;
  branchId: string;
  productCategory: string | null;
  campaign: string | null;
  noticeVersion: string;
  fieldMapping: LeadFieldMappingEntry[];
  active: boolean;
  /** The last four characters of the secret, so the owner can tell which one is set. Never the secret. */
  secretHint: string;
  /** Where the provider posts: /public/v1/lead-sources/{id}/events (the web adds its API origin). */
  webhookPath: string;
  lastEventAt: string | null;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

/** POST /v1/lead-sources and POST /v1/lead-sources/{id}/secret: the connector, and a generated secret in this one answer. */
export interface LeadSourceConnectorWithSecret extends LeadSourceConnector {
  /** null when the owner supplied the secret (Facebook). */
  signingSecret: string | null;
}

export const LEAD_SOURCE_EVENT_STATUSES = ['CREATED', 'REJECTED'] as const;
export type LeadSourceEventStatus = (typeof LEAD_SOURCE_EVENT_STATUSES)[number];

export interface LeadSourceEventError {
  /** The lead field or provider field at fault; never its value. */
  field: string;
  issue: string;
}

export interface LeadSourceEvent {
  id: string;
  connectorId: string;
  providerEventId: string;
  status: LeadSourceEventStatus;
  leadId: string | null;
  errors: LeadSourceEventError[];
  /** The fields received, masked: names, mobile and e-mail masked, unmapped values not kept. */
  fields: Record<string, string>;
  receivedAt: string;
}

/** One line of a lead's score: what earned (or cost) the points. Stored in lead.score_reasons (migration 0114). */
export interface LeadScoreReason {
  code: string;
  points: number;
  label: string;
}
