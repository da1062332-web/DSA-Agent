// Dedupe depth: internal and lender dedupe (task P4-03, owner: Bhushan; migration 0115). Added 2026-12-03, Contracts §15 (additive).
// A match is only ever flagged for a manager's decision, never merged by the system. A lender's dedupe answer is recorded with the
// lender's reference masked; the reference itself is never stored, logged or returned.
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

/** Why two records were matched. */
export const DEDUPE_MATCH_REASONS = ['MOBILE', 'EMAIL', 'NAME_BIRTH_YEAR_PINCODE', 'PAN'] as const;
export type DedupeMatchReason = (typeof DEDUPE_MATCH_REASONS)[number];
export const DEDUPE_MATCH_REASON_LABELS: Record<DedupeMatchReason, string> = {
  MOBILE: 'Same mobile',
  EMAIL: 'Same e-mail',
  NAME_BIRTH_YEAR_PINCODE: 'Same name, birth year and pincode',
  PAN: 'Same PAN',
};

/** A lender's dedupe answer: no record with the lender, a record found (existing or live customer), or a negative listing. */
export const LENDER_DEDUPE_OUTCOMES = ['CLEAR', 'MATCH', 'NEGATIVE'] as const;
export type LenderDedupeOutcome = (typeof LENDER_DEDUPE_OUTCOMES)[number];
export const LENDER_DEDUPE_OUTCOME_LABELS: Record<LenderDedupeOutcome, string> = {
  CLEAR: 'Clear: no record with the lender',
  MATCH: 'Match: the lender already has this borrower',
  NEGATIVE: 'Negative: the lender will not take this borrower',
};

export const DUPLICATE_REVIEW_SUBJECTS = ['LEAD', 'CUSTOMER'] as const;
export type DuplicateReviewSubject = (typeof DUPLICATE_REVIEW_SUBJECTS)[number];

const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'shri', 'sri', 'smt', 'kumari', 'km']);

/**
 * The name as the possible-duplicate match compares it: accents removed, lower case, letters only, titles (Mr, Dr, Shri, Smt...)
 * dropped, and the words sorted, so "Dr. Amit  Kumar" and "kumar amit" are the same key. Null when no Latin letters are left.
 */
export function normalisedNameKey(name: string): string | null {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !HONORIFICS.has(w));
  return words.length === 0 ? null : [...words].sort().join(' ');
}

/** A lender reference as stored: asterisks and, for a reference of 8 or more characters, its last four. Never the reference. */
export function maskLenderReference(reference: string): string {
  const clean = reference.replace(/[^A-Za-z0-9]/g, '');
  return clean.length >= 8 ? `****${clean.slice(-4)}` : '****';
}

export const LenderReferenceSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[A-Za-z0-9/_.-]+$/, 'letters, digits and / _ . - only');

/** API-DDP-001: a lender's dedupe answer on a lender case. The lender is the case's own. */
export const LenderDedupeResultCreateSchema = z
  .object({
    outcome: z.enum(LENDER_DEDUPE_OUTCOMES),
    /** The lender's reference for the check; stored masked only. */
    lenderReference: LenderReferenceSchema.optional(),
    note: z
      .string()
      .trim()
      .min(3)
      .max(300)
      .refine((s) => !freeTextNoS3(s), 'must not contain identity or account numbers')
      .optional(),
    /** When the lender answered; defaults to now, and may not be in the future. */
    checkedAt: z.string().datetime().optional(),
  })
  .strict();
export type LenderDedupeResultCreate = z.infer<typeof LenderDedupeResultCreateSchema>;

export interface DedupeResult {
  id: string;
  source: 'INTERNAL' | 'LENDER';
  subjectType: 'LEAD' | 'CUSTOMER' | 'LENDER_CASE';
  subjectId: string;
  lenderCaseId: string | null;
  lenderId: string | null;
  outcome: LenderDedupeOutcome;
  matchReasons: DedupeMatchReason[];
  matchedIds: string[];
  referenceMasked: string | null;
  note: string | null;
  checkedAt: string;
  recordedBy: string;
}

/** One pair in the duplicate review screen; a customer pair is confirmed or dismissed, never merged. */
export interface DuplicateReviewResource {
  id: string;
  subjectType: DuplicateReviewSubject;
  leftId: string;
  rightId: string;
  classification: 'POSSIBLE' | 'EXACT' | 'ATTRIBUTION_CONFLICT';
  matchReasons: DedupeMatchReason[];
  status: 'OPEN' | 'MERGED' | 'DISMISSED' | 'CONFIRMED';
  resolution: 'MERGE' | 'DISMISS' | 'CONFIRM' | null;
  survivorId: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  version: number;
  createdAt: string;
}

export const API_DDP = {
  RECORD_LENDER_DEDUPE: 'API-DDP-001',
  LIST_LENDER_CASE_DEDUPE: 'API-DDP-002',
} as const;
