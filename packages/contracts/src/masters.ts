// packages/contracts/src/masters.ts — owner: Vaibhav (P4-06 business masters, migration 0108). Added 2026-11-30 (additive).
// GET /v1/masters/{dataset}?q=&limit=, GET /v1/masters/{dataset}/{code}, PUT /v1/masters/{dataset}/overrides/{code}.
// A master list is the platform list (master_data_item) with the tenant's overrides applied: a tenant may add a value, rename one or
// hide one. Hidden or retired values never appear in a search, but a single lookup still returns them so old records keep their label.
import { z } from 'zod';

/** Lists served by /v1/masters. document_types is the tenant's own document master (documents module), read only here. */
export const MASTER_DATASETS = [
  'pincodes',
  'ifsc',
  'states',
  'industries',
  'constitutions',
  'end_uses',
  'property_types',
  'occupations',
  'loan_categories',
  'document_types',
] as const;
export type MasterDataset = (typeof MASTER_DATASETS)[number];

/** Lists a tenant may add to, rename or hide values in. Pincodes, IFSC and states are official lists and stay as published. */
export const OVERRIDABLE_MASTER_DATASETS = [
  'industries',
  'constitutions',
  'end_uses',
  'property_types',
  'occupations',
  'loan_categories',
] as const satisfies readonly MasterDataset[];

/**
 * Lists whose codes are fixed by another API (constitution: CONSTITUTIONS in customer-profile; property type:
 * COLLATERAL_PROPERTY_TYPES in application-collateral). A tenant may hide or rename their values but not add codes, because the
 * owning API would refuse them. Migration 0160 keeps the platform lists equal to those codes.
 */
export const CLOSED_MASTER_DATASETS = [
  'constitutions',
  'property_types',
] as const satisfies readonly MasterDataset[];

export const MasterDatasetSchema = z.enum(MASTER_DATASETS);

export const MasterSearchQuerySchema = z
  .object({
    q: z.string().trim().max(60).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(20),
    /** true also lists hidden and retired values (the Configuration screen); pickers leave it off. */
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();
export type MasterSearchQuery = z.infer<typeof MasterSearchQuerySchema>;

export const MasterValueSchema = z.object({
  code: z.string(),
  label: z.string(),
  active: z.boolean(),
  /** PLATFORM: the platform value as published; OVERRIDDEN: renamed or hidden by the tenant; TENANT: added by the tenant. */
  source: z.enum(['PLATFORM', 'OVERRIDDEN', 'TENANT']),
  /** Extra platform fields, e.g. district and state for a pincode, bank and branch for an IFSC. */
  attributes: z.record(z.string(), z.unknown()),
});
export type MasterValue = z.infer<typeof MasterValueSchema>;

export const MasterListResponseSchema = z.object({
  data: z.array(MasterValueSchema),
  meta: z.object({
    nextCursor: z.null(),
    limit: z.number().int(),
    dataset: MasterDatasetSchema,
    version: z.string(),
  }),
});
export type MasterListResponse = z.infer<typeof MasterListResponseSchema>;

export const MasterOverridePutSchema = z
  .object({
    /** Required when the code is not on the platform list (a tenant value); null keeps the platform label. */
    label: z.string().trim().min(1).max(160).nullable().default(null),
    active: z.boolean(),
  })
  .strict();
export type MasterOverridePut = z.infer<typeof MasterOverridePutSchema>;

export const MasterOverrideSchema = z.object({
  id: z.string(),
  dataset: MasterDatasetSchema,
  code: z.string(),
  label: z.string().nullable(),
  active: z.boolean(),
  version: z.number().int(),
});
export type MasterOverride = z.infer<typeof MasterOverrideSchema>;

export const MASTER_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/**
 * An Indian bank account number as the connector onboarding schema already accepts it (connector.ts, which holds the
 * same regex inline and predates this constant; worth collapsing into this one, Vaibhav's call). Named here so the
 * NEFT payout formatter checks a stored account against the same shape it was admitted under, rather than a third
 * copy of the rule — P3-04 (Devyani).
 */
export const BANK_ACCOUNT_NUMBER_PATTERN = /^\d{9,18}$/;
