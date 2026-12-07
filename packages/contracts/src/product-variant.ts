// P4-04 product variants (owner: Dipanshu). Balance transfer, top-up and insurance cross-sell on a loan application (migration 0123).
// Shared by the API (validation) and the web app (forms). Added 2026-12-01 (additive, Contracts §15).
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

export const PRODUCT_VARIANTS = ['FRESH', 'BALANCE_TRANSFER', 'TOP_UP'] as const;
export type ProductVariant = (typeof PRODUCT_VARIANTS)[number];

export const INSURANCE_TYPES = ['CREDIT_LIFE', 'HEALTH', 'PROPERTY'] as const;
export type InsuranceType = (typeof INSURANCE_TYPES)[number];

/** The category an insurance line's commission is reported and paid under (P2-01 reads it); one per insurance type. */
export const INSURANCE_COMMISSION_CATEGORIES = ['INS_CREDIT_LIFE', 'INS_HEALTH', 'INS_PROPERTY'] as const;
export type InsuranceCommissionCategory = (typeof INSURANCE_COMMISSION_CATEGORIES)[number];
export const insuranceCommissionCategory = (t: InsuranceType): InsuranceCommissionCategory =>
  `INS_${t}` as InsuranceCommissionCategory;

/** Statuses of the loan a top-up can be added to: money has gone out. */
export const TOP_UP_PARENT_STATUSES = ['PARTIALLY_DISBURSED', 'DISBURSED'] as const;

const inrAmount = z.object({
  amount: z
    .string()
    .regex(/^\d{1,16}(\.\d{1,2})?$/, 'a decimal string, up to 2 places')
    .refine((v) => Number(v) > 0, 'must be greater than zero'),
  currency: z.literal('INR'),
});

const safeName = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers');

/**
 * The loan a balance transfer moves. There is no loan account number: account numbers are not stored in the MVP (S3 rule), so a body
 * that sends one (under any key) is refused with 422 by .strict(), and a number typed into the lender name by the S3 text check.
 */
export const BalanceTransferInputSchema = z
  .object({
    existingLenderName: safeName,
    outstandingPrincipal: inrAmount,
    currentEmi: inrAmount,
    monthsPaid: z.number().int().min(0).max(480),
  })
  .strict();
export type BalanceTransferInput = z.infer<typeof BalanceTransferInputSchema>;

export const BalanceTransferSchema = z.object({
  existingLenderName: z.string(),
  outstandingPrincipal: z.object({ amount: z.string(), currency: z.literal('INR') }),
  currentEmi: z.object({ amount: z.string(), currency: z.literal('INR') }),
  monthsPaid: z.number().int(),
});
export type BalanceTransfer = z.infer<typeof BalanceTransferSchema>;

/**
 * The variant part of an application create or edit. Each variant brings exactly its own detail: BALANCE_TRANSFER needs
 * balanceTransfer, TOP_UP needs topUpOfApplicationId, FRESH takes neither.
 */
export const ProductVariantFieldsSchema = z.object({
  productVariant: z.enum(PRODUCT_VARIANTS).optional(),
  balanceTransfer: BalanceTransferInputSchema.nullable().optional(),
  topUpOfApplicationId: z.string().trim().min(3).max(64).nullable().optional(),
});

/** The field problems of a variant choice; empty when consistent. `variant` is the variant the application will have. */
export function variantIssues(
  variant: ProductVariant,
  v: { balanceTransfer?: unknown; topUpOfApplicationId?: string | null },
): { field: string; issue: string }[] {
  const issues: { field: string; issue: string }[] = [];
  if (variant === 'BALANCE_TRANSFER' && !v.balanceTransfer)
    issues.push({ field: 'balanceTransfer', issue: 'REQUIRED' });
  if (variant !== 'BALANCE_TRANSFER' && v.balanceTransfer)
    issues.push({ field: 'balanceTransfer', issue: 'NOT_ALLOWED' });
  if (variant === 'TOP_UP' && !v.topUpOfApplicationId)
    issues.push({ field: 'topUpOfApplicationId', issue: 'REQUIRED' });
  if (variant !== 'TOP_UP' && v.topUpOfApplicationId)
    issues.push({ field: 'topUpOfApplicationId', issue: 'NOT_ALLOWED' });
  return issues;
}

export const InsuranceLineInputSchema = z
  .object({
    insuranceType: z.enum(INSURANCE_TYPES),
    premium: inrAmount,
    provider: safeName,
  })
  .strict();
export type InsuranceLineInput = z.infer<typeof InsuranceLineInputSchema>;

export const InsuranceLineSchema = z.object({
  id: z.string(),
  applicationId: z.string(),
  insuranceType: z.enum(INSURANCE_TYPES),
  commissionCategory: z.enum(INSURANCE_COMMISSION_CATEGORIES),
  premium: z.object({ amount: z.string(), currency: z.literal('INR') }),
  provider: z.string(),
  createdAt: z.string(),
});
export type InsuranceLine = z.infer<typeof InsuranceLineSchema>;

export const InsuranceLineListSchema = z.object({
  data: z.array(InsuranceLineSchema),
  meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
});

/** A disbursed application of the same customer that a top-up can point at (GET /v1/applications/{id}/top-up-candidates). */
export const TopUpCandidateSchema = z.object({
  id: z.string(),
  productCategory: z.string(),
  requestedAmount: z.object({ amount: z.string(), currency: z.string() }),
  status: z.enum(TOP_UP_PARENT_STATUSES),
  createdAt: z.string(),
});
export type TopUpCandidate = z.infer<typeof TopUpCandidateSchema>;
