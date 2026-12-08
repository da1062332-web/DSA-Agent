// packages/contracts/src/aa-consent.ts — owner: Vaibhav (task F-08 Account Aggregator consent; built by Bhushan). Added 2026-12-08 (additive).
// POST /v1/applications/{id}/aa-consents and GET /v1/applications/{id}/aa-consents/latest. A one-time Account Aggregator consent request for a
// statement period. What is kept and returned is only the request's status and dates: no consent handle, no account detail, no fetched data.
import { z } from 'zod';
import { DateOnlySchema } from './date-only';

export const AA_CONSENT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'] as const;
export type AaConsentStatus = (typeof AA_CONSENT_STATUSES)[number];

/** The longest statement period one request may ask for, in days (two years and a day, so a leap year still fits). */
export const AA_MAX_RANGE_DAYS = 731;
/** How long a request can be approved and its data fetched, in days from the request. */
export const AA_CONSENT_REQUEST_TTL_DAYS = 7;

const dayNumber = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;

export const CreateAaConsentRequestSchema = z
  .object({
    rangeFrom: DateOnlySchema,
    rangeTo: DateOnlySchema,
  })
  .strict()
  .refine((v) => v.rangeFrom <= v.rangeTo, {
    message: 'The period must start on or before its last day.',
    path: ['rangeFrom'],
  })
  .refine((v) => dayNumber(v.rangeTo) - dayNumber(v.rangeFrom) <= AA_MAX_RANGE_DAYS, {
    message: `The period can be at most ${AA_MAX_RANGE_DAYS} days.`,
    path: ['rangeTo'],
  });
export type CreateAaConsentRequest = z.infer<typeof CreateAaConsentRequestSchema>;

export const AaConsentRequestSchema = z.object({
  id: z.string(),
  applicationId: z.string(),
  status: z.enum(AA_CONSENT_STATUSES),
  vendor: z.string(),
  rangeFrom: DateOnlySchema,
  rangeTo: DateOnlySchema,
  expiresAt: z.string(),
  decidedAt: z.string().nullable(),
  /** When the data was fetched and handed to the analysis; null until then. The analysis is the application's latest bank analysis. */
  fetchedAt: z.string().nullable(),
  createdAt: z.string(),
  lockVersion: z.number().int(),
});
export type AaConsentRequest = z.infer<typeof AaConsentRequestSchema>;
