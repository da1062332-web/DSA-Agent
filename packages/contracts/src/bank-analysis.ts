// packages/contracts/src/bank-analysis.ts — owner: Vaibhav (P4-15 bank-statement analysis). Added 2026-11-28 (additive).
// POST /v1/applications/{id}/bank-analyses and GET /v1/applications/{id}/bank-analyses/latest. Money is { amount, currency }; the only
// account detail ever returned is its last four digits. Vendor secrets and raw vendor payloads are never part of this shape.
import { z } from 'zod';
import { MoneySchema } from './money';

export const BANK_ANALYSIS_STATUSES = ['REQUESTED', 'SUBMITTED', 'COMPLETED', 'FAILED'] as const;
export type BankAnalysisStatus = (typeof BANK_ANALYSIS_STATUSES)[number];

export const CreateBankAnalysisRequestSchema = z
  .object({
    documentVersionIds: z
      .array(z.string().regex(/^dvr_[A-Za-z0-9]{1,60}$/, 'must be a document version id'))
      .min(1)
      .max(24)
      .refine((ids) => new Set(ids).size === ids.length, 'document versions must not repeat'),
  })
  .strict();
export type CreateBankAnalysisRequest = z.infer<typeof CreateBankAnalysisRequestSchema>;

export const BankAnalysisSummarySchema = z.object({
  periodFrom: z.string(),
  periodTo: z.string(),
  averageBalance: MoneySchema,
  averageSalary: MoneySchema.nullable(),
  emiDebits: MoneySchema,
  bounceCount: z.number().int().nonnegative(),
  cashDepositShare: z.string(),
  accountLast4: z.string().regex(/^[0-9]{4}$/),
});
export type BankAnalysisSummary = z.infer<typeof BankAnalysisSummarySchema>;

export const BankAnalysisSchema = z.object({
  id: z.string(),
  applicationId: z.string(),
  status: z.enum(BANK_ANALYSIS_STATUSES),
  vendor: z.string(),
  documentVersionIds: z.array(z.string()),
  failureCode: z.string().nullable(),
  /** The provider report stored as a document, when the provider sends one (P4-15 7.6); null until then. */
  reportDocumentId: z.string().nullable(),
  summary: BankAnalysisSummarySchema.nullable(),
  submittedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  lockVersion: z.number().int(),
});
export type BankAnalysis = z.infer<typeof BankAnalysisSchema>;
