// packages/contracts/src/partner-tax.ts — F-01 (tax on partner payouts), added 2026-12-05 (additive, Contracts §15).
//
// When the DSA pays a Sub-DSA or connector its commission it deducts tax at source under section 194H and, when the
// partner is GST-registered and has sent its own invoice, adds GST to the payment. These are the shapes the API and
// the web app share. The arithmetic is in apps/api/src/modules/finance/partner-tax.ts; the rates and the threshold are
// tenant settings (finance.tds*, finance.partnerGstRateBps), never constants in code.
import { z } from 'zod';
import { DateOnlySchema } from './date-only';

/** Why a line was taxed at its rate. BELOW_THRESHOLD lines carry a rate of 0. */
export const TDS_BASES = ['STANDARD', 'NO_PAN', 'LOWER_DEDUCTION', 'BELOW_THRESHOLD'] as const;
export type TdsBasis = (typeof TDS_BASES)[number];

/** PENDING until the payout is paid; VOID when the payout is cancelled, rejected or fails; REVERSED when a paid payable is clawed back. */
export const PAYOUT_TAX_LINE_STATUSES = ['PENDING', 'PAID', 'VOID', 'REVERSED'] as const;
export type PayoutTaxLineStatus = (typeof PAYOUT_TAX_LINE_STATUSES)[number];

/** Basis points: 200 is 2%. */
const Bps = z.number().int().min(0).max(10_000);

export const ConnectorTaxProfileSchema = z.object({
  connectorId: z.string(),
  gstRegistered: z.boolean(),
  /**
   * False when the partner's PAN is inoperative (not linked to Aadhaar, section 139AA). A connector always has a PAN on file, so
   * this is how "the partner has no PAN" reaches the higher rate.
   */
  panOperative: z.boolean(),
  /** A lower-deduction certificate (section 197): its rate, applied only from validFrom to validTo inclusive. */
  ldcRateBps: Bps.nullable(),
  ldcValidFrom: DateOnlySchema.nullable(),
  ldcValidTo: DateOnlySchema.nullable(),
  /** 0 while no profile has been saved (the defaults are shown); the If-Match for the first save is then 0. */
  lockVersion: z.number().int(),
  updatedAt: z.string().nullable(),
});
export type ConnectorTaxProfile = z.infer<typeof ConnectorTaxProfileSchema>;

export const PutConnectorTaxProfileInputSchema = z
  .object({
    gstRegistered: z.boolean(),
    panOperative: z.boolean().default(true),
    ldcRateBps: Bps.nullable().default(null),
    ldcValidFrom: DateOnlySchema.nullable().default(null),
    ldcValidTo: DateOnlySchema.nullable().default(null),
  })
  .strict()
  .superRefine((v, issue) => {
    const set = [v.ldcRateBps, v.ldcValidFrom, v.ldcValidTo].filter((x) => x !== null).length;
    if (set !== 0 && set !== 3) {
      issue.addIssue({
        code: 'custom',
        path: ['ldcRateBps'],
        message: 'A lower-deduction certificate needs its rate, valid-from and valid-to together.',
      });
    }
    if (v.ldcValidFrom && v.ldcValidTo && v.ldcValidFrom > v.ldcValidTo) {
      issue.addIssue({
        code: 'custom',
        path: ['ldcValidTo'],
        message: 'Valid-to must not be before valid-from.',
      });
    }
  });
export type PutConnectorTaxProfileInput = z.infer<typeof PutConnectorTaxProfileInputSchema>;

/** The tax worked out on one payout line. Money is rupees as a string with two decimals, like every amount here. */
export const PayoutLineTaxSchema = z.object({
  gross: z.string(),
  gstRateBps: Bps,
  gstAmount: z.string(),
  tdsRateBps: Bps,
  tdsBasis: z.enum(TDS_BASES),
  tdsAmount: z.string(),
  net: z.string(),
  financialYear: z.string(),
  quarter: z.number().int().min(1).max(4),
  status: z.enum(PAYOUT_TAX_LINE_STATUSES),
});
export type PayoutLineTax = z.infer<typeof PayoutLineTaxSchema>;

/** `quarter=2026-Q3`: the year is the first year of the Indian financial year, so 2026-Q3 is October to December 2026 and 2026-Q4 is January to March 2027. */
export const TdsRegisterQuerySchema = z
  .object({ quarter: z.string().regex(/^\d{4}-Q[1-4]$/, 'Use YYYY-Qn, for example 2026-Q3.') })
  .strict();
export type TdsRegisterQuery = z.infer<typeof TdsRegisterQuerySchema>;

/** The tenant's partner-tax settings, as the finance module reads them through PartnerTaxConfigPort. */
export interface PartnerTaxConfig {
  tdsRateBps: number;
  /** The yearly amount per partner (rupees, whole) that commission must exceed before TDS applies. */
  tdsThresholdRupees: number;
  tdsNoPanRateBps: number;
  gstRateBps: number;
}

/** The setting keys that hold PartnerTaxConfig (M-082 `setting` table, TENANT scope). One list, used by the API and the migration's verify. */
export const PARTNER_TAX_SETTING_KEYS = {
  tdsRateBps: 'finance.tdsRateBps',
  tdsThresholdRupees: 'finance.tdsThresholdRupees',
  tdsNoPanRateBps: 'finance.tdsNoPanRateBps',
  gstRateBps: 'finance.partnerGstRateBps',
} as const satisfies Record<keyof PartnerTaxConfig, string>;
