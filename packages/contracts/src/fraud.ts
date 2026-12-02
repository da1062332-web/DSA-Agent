// packages/contracts/src/fraud.ts — owner: Prathamesh (MOD-INT Integrations; added 2026-12-01, additive, Contracts section 15, P4-16).
// The fraud and risk check of a loan application: what a check says, how a person overrides a HIGH result, and the negative list.
//   API-FRD-001 GET  /v1/applications/{id}/fraud-check                        fraud.read: the latest check
//   API-FRD-002 GET  /v1/applications/{id}/fraud-checks                       fraud.read: the history
//   API-FRD-003 POST /v1/applications/{id}/fraud-checks                       fraud.read; Idempotency-Key: run (or re-run) the check
//   API-FRD-004 POST /v1/applications/{id}/fraud-checks/{checkId}/override    fraud.override; If-Match; Idempotency-Key: a reason is required
//   API-FRD-005 GET  /v1/fraud/negative-list                                  fraud.read
//   API-FRD-006 POST /v1/fraud/negative-list                                  fraud.override; Idempotency-Key
//   API-FRD-007 POST /v1/fraud/negative-list/{id}/deactivate                  fraud.override; If-Match; Idempotency-Key
// Nothing identifying is ever part of a check or an entry: a hit carries a fixed sentence and a count (never the other applications' ids, a mobile
// number, an e-mail address or a PAN), and a negative-list key is kept as a keyed hash with a masked form to show. A PAN typed to add an entry is
// hashed at once and never stored, logged or returned.
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

export const FRAUD_CAPABILITY = 'FRAUD.CHECK';

/** How far back the same mobile, e-mail, PAN or address is looked for on other applications. */
export const FRAUD_LOOKBACK_DAYS = 30;

export const FRAUD_BANDS = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type FraudBand = (typeof FRAUD_BANDS)[number];
export const FraudBandSchema = z.enum(FRAUD_BANDS);

/** The worst of the bands, in the order LOW < MEDIUM < HIGH. */
export const worstFraudBand = (...bands: readonly FraudBand[]): FraudBand =>
  bands.reduce<FraudBand>(
    (worst, b) => (FRAUD_BANDS.indexOf(b) > FRAUD_BANDS.indexOf(worst) ? b : worst),
    'LOW',
  );

export const FRAUD_HIT_CODES = [
  'SAME_MOBILE',
  'SAME_EMAIL',
  'SAME_PAN',
  'SAME_ADDRESS',
  'NEGATIVE_MOBILE',
  'NEGATIVE_EMAIL',
  'NEGATIVE_PAN',
  'NEGATIVE_EMPLOYER',
  'NAME_MISMATCH',
  'VENDOR_FLAG',
  'VENDOR_UNAVAILABLE',
] as const;
export type FraudHitCode = (typeof FRAUD_HIT_CODES)[number];

/** One reason a check is not LOW. `reason` is a sentence the API wrote from a fixed template; it never holds a value from a customer or a vendor. */
export const FraudHitSchema = z
  .object({
    code: z.enum(FRAUD_HIT_CODES),
    severity: z.enum(['MEDIUM', 'HIGH']),
    reason: z.string().min(1).max(300),
    /** How many other applications (or customers, or signals) the sentence is about, when it is about a number. */
    count: z.number().int().min(0).max(9999).optional(),
  })
  .strict();
export type FraudHit = z.infer<typeof FraudHitSchema>;

export const FRAUD_CHECK_TRIGGERS = ['MANUAL', 'STAGE', 'RETRY'] as const;
export const FRAUD_CHECK_STATUSES = ['COMPLETE', 'VENDOR_ERROR'] as const;
export const FRAUD_VENDOR_STATUSES = ['NOT_CONFIGURED', 'NO_CONSENT', 'OK', 'ERROR'] as const;
export type FraudVendorStatus = (typeof FRAUD_VENDOR_STATUSES)[number];

export const FraudCheckResourceSchema = z
  .object({
    id: z.string(),
    applicationId: z.string(),
    trigger: z.enum(FRAUD_CHECK_TRIGGERS),
    /** VENDOR_ERROR: a fraud vendor is connected but gave no answer. Such a check is never a pass. */
    status: z.enum(FRAUD_CHECK_STATUSES),
    /** The worst of the internal band and the vendor's. At least MEDIUM when the vendor did not answer. */
    band: FraudBandSchema,
    internalBand: FraudBandSchema,
    vendor: z
      .object({
        status: z.enum(FRAUD_VENDOR_STATUSES),
        provider: z.string().nullable(),
        band: FraudBandSchema.nullable(),
        reference: z.string().nullable(),
      })
      .strict(),
    hits: z.array(FraudHitSchema),
    /** This check put the application on hold. */
    holdApplied: z.boolean(),
    /**
     * Nothing holds the application back on account of this check: it is complete and its band is not HIGH, or its HIGH was overridden. A check
     * whose vendor did not answer is never cleared.
     */
    cleared: z.boolean(),
    /** A HIGH result with the same hits as one already overridden: not held again. */
    suppressedByCheckId: z.string().nullable(),
    override: z
      .object({ reason: z.string(), overriddenBy: z.string(), overriddenAt: z.string().datetime() })
      .strict()
      .nullable(),
    checkedAt: z.string().datetime(),
    version: z.number().int().min(0),
  })
  .strict();
export type FraudCheckResource = z.infer<typeof FraudCheckResourceSchema>;

export const FraudCheckListSchema = z.object({
  data: z.array(FraudCheckResourceSchema),
  meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
});

/** POST /v1/applications/{id}/fraud-checks: no input. The check reads the application as it is now. */
export const RunFraudCheckSchema = z.object({}).strict();

/** The reason is part of the audit trail, so it is plain words: nothing shaped like an identity or account number. */
const ReasonText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((t) => !freeTextNoS3(t), 'must not contain identity or account numbers');

export const OverrideFraudCheckSchema = z.object({ reason: ReasonText(5, 500) }).strict();
export type OverrideFraudCheckInput = z.infer<typeof OverrideFraudCheckSchema>;

export const FraudCheckOverrideResultSchema = FraudCheckResourceSchema.extend({
  /** The hold this check had put on the application was lifted by the override. False when there was none, or someone else had changed it. */
  holdReleased: z.boolean(),
});
export type FraudCheckOverrideResult = z.infer<typeof FraudCheckOverrideResultSchema>;

export const FraudCheckListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(200).optional(),
});

// ---- The negative list ------------------------------------------------------------------------------------------------------------------------

export const NEGATIVE_LIST_KINDS = ['MOBILE', 'EMAIL', 'PAN', 'EMPLOYER'] as const;
export type NegativeListKind = (typeof NEGATIVE_LIST_KINDS)[number];
export const NegativeListKindSchema = z.enum(NEGATIVE_LIST_KINDS);
export const NEGATIVE_LIST_SOURCES = ['MANUAL', 'INDUSTRY_LIST'] as const;

export const NegativeListEntryResourceSchema = z
  .object({
    id: z.string(),
    kind: NegativeListKindSchema,
    /** A masked mobile number, e-mail address or PAN, or the employer's name. Never the value of a person's number, address or PAN. */
    displayHint: z.string(),
    reason: z.string(),
    source: z.enum(NEGATIVE_LIST_SOURCES),
    active: z.boolean(),
    deactivatedAt: z.string().datetime().nullable(),
    deactivatedReason: z.string().nullable(),
    createdAt: z.string().datetime(),
    version: z.number().int().min(0),
  })
  .strict();
export type NegativeListEntryResource = z.infer<typeof NegativeListEntryResourceSchema>;

export const NegativeListPageSchema = z.object({
  data: z.array(NegativeListEntryResourceSchema),
  meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
});

export const NegativeListQuerySchema = z.object({
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  kind: NegativeListKindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});

const PAN_SHAPE = /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/;

/**
 * POST body. `value` is the mobile number, e-mail address, PAN or employer name to refuse. It is turned into a keyed hash and a masked form at once
 * and is never stored, logged, audited or returned. A PAN is allowed here (it is a structured field, not free text) and nowhere else.
 */
export const CreateNegativeListEntrySchema = z
  .object({
    kind: NegativeListKindSchema,
    value: z.string().trim().min(2).max(200),
    reason: ReasonText(3, 300),
  })
  .strict()
  .superRefine((v, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', path: ['value'], message });
    if (v.kind === 'PAN' && !PAN_SHAPE.test(v.value)) bad('A PAN is five letters, four digits and a letter.');
    if (v.kind === 'MOBILE' && !/^[+0-9][0-9 ()-]{6,19}$/.test(v.value))
      bad('A mobile number is digits, with an optional + and spaces.');
    if (v.kind === 'EMAIL' && !z.string().email().safeParse(v.value).success)
      bad('This is not an e-mail address.');
    if (v.kind === 'EMPLOYER') {
      if (v.value.length < 3) bad('An employer name is at least three characters.');
      // An employer's name is shown in clear, so it must not carry an identity or account number.
      if (freeTextNoS3(v.value)) bad('An employer name must not contain identity or account numbers.');
    }
  });
export type CreateNegativeListEntryInput = z.infer<typeof CreateNegativeListEntrySchema>;

export const DeactivateNegativeListEntrySchema = z.object({ reason: ReasonText(3, 300) }).strict();
export type DeactivateNegativeListEntryInput = z.infer<typeof DeactivateNegativeListEntrySchema>;
