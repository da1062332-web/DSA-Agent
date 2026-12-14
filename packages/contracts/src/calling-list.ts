// packages/contracts/src/calling-list.ts — owner: Bhushan (crm/leads; migration 0195). Added 2026-12-14 (Contracts §15), additive.
// Calling lists: the Owner uploads names and mobile numbers and shares them out to telecallers. A telecaller sees only their own
// entries, reveals a number (audited) and records what happened. Only INTERESTED creates a lead. Numbers are masked in every list.
import { z } from 'zod';
import './zod-openapi';
import { CursorQuery, listResponse } from './pagination';
import { LOAN_CATEGORIES } from './products';
import { freeTextNoS3 } from './s3-text';
import { PreferredLanguageSchema } from './telecalling';

/** PENDING and CALLBACK are open; the rest close the entry. The same list is the CHECK on calling_list_entry.status. */
export const CALLING_ENTRY_STATUSES = [
  'PENDING',
  'CALLBACK',
  'INTERESTED',
  'NOT_INTERESTED',
  'WRONG_NUMBER',
  'DO_NOT_CALL',
] as const;
export type CallingEntryStatus = (typeof CALLING_ENTRY_STATUSES)[number];
export const OPEN_CALLING_ENTRY_STATUSES = ['PENDING', 'CALLBACK'] as const;

export const CALLING_OUTCOMES = [
  'INTERESTED',
  'CALLBACK',
  'NOT_INTERESTED',
  'WRONG_NUMBER',
  'DO_NOT_CALL',
] as const;
export type CallingOutcome = (typeof CALLING_OUTCOMES)[number];

/** The most data rows one upload takes, and the largest file (base64 characters, about 2 MB of CSV). */
export const CALLING_LIST_MAX_ROWS = 5000;
export const CALLING_LIST_MAX_BASE64 = 2_800_000;

const safeText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !freeTextNoS3(s), 'must not contain identity, account or date-of-birth values');

const userId = z.string().min(3).max(64);

/** POST /v1/calling-lists (Idempotency-Key). The CSV needs a header row with a name column and a mobile column. */
export const CreateCallingListSchema = z
  .object({
    name: safeText(2, 120),
    fileName: safeText(1, 200),
    contentBase64: z.string().min(1).max(CALLING_LIST_MAX_BASE64, 'the file is larger than 2 MB'),
  })
  .strict();
export type CreateCallingListInput = z.infer<typeof CreateCallingListSchema>;

/** Why a row was left out. The row number counts data rows from 1; the number itself is never returned. */
export const CALLING_SKIP_REASONS = [
  'INVALID_NAME',
  'INVALID_MOBILE',
  'DUPLICATE_IN_FILE',
  'ALREADY_ON_A_LIST',
  'DO_NOT_CALL',
] as const;
export type CallingSkipReason = (typeof CALLING_SKIP_REASONS)[number];
export const CallingSkippedRowSchema = z.object({
  rowNumber: z.number().int(),
  reason: z.enum(CALLING_SKIP_REASONS),
});
export type CallingSkippedRow = z.infer<typeof CallingSkippedRowSchema>;

export const CallingListSchema = z.object({
  id: z.string(),
  name: z.string(),
  fileName: z.string(),
  createdAt: z.string().datetime(),
  totalRows: z.number().int(),
  addedCount: z.number().int(),
  skipped: z.object({
    invalid: z.number().int(),
    duplicateInFile: z.number().int(),
    alreadyListed: z.number().int(),
    doNotCall: z.number().int(),
  }),
  /** How the entries stand now. `unassigned` counts open entries nobody has been given. */
  progress: z.object({
    unassigned: z.number().int(),
    pending: z.number().int(),
    callback: z.number().int(),
    interested: z.number().int(),
    notInterested: z.number().int(),
    wrongNumber: z.number().int(),
    doNotCall: z.number().int(),
  }),
});
export type CallingList = z.infer<typeof CallingListSchema>;

/** The answer to an upload: the list, and the first rows that were left out. */
export const CreatedCallingListSchema = CallingListSchema.extend({
  skippedRows: z.array(CallingSkippedRowSchema),
});
export type CreatedCallingList = z.infer<typeof CreatedCallingListSchema>;

export const CallingEntrySchema = z.object({
  id: z.string(),
  listId: z.string(),
  fullName: z.string(),
  mobileMasked: z.string(),
  status: z.enum(CALLING_ENTRY_STATUSES),
  assignedUserId: z.string().nullable(),
  /** Null when unassigned, or when the person no longer works calling lists. */
  assignedUserName: z.string().nullable(),
  callbackAt: z.string().datetime().nullable(),
  note: z.string().nullable(),
  attempts: z.number().int(),
  leadId: z.string().nullable(),
  lockVersion: z.number().int(),
});
export type CallingEntry = z.infer<typeof CallingEntrySchema>;

export const CallingListQuerySchema = CursorQuery.strict();
export const CallingListEntriesQuerySchema = CursorQuery.extend({
  status: z.enum(CALLING_ENTRY_STATUSES).optional(),
}).strict();
/** GET /v1/calling-list-entries: the caller's own entries. OPEN (default) is what is left to call. */
export const MyCallingEntriesQuerySchema = CursorQuery.extend({
  view: z.enum(['OPEN', 'DONE']).default('OPEN'),
}).strict();
export const CallingListsResponseSchema = listResponse(CallingListSchema);
export const CallingEntriesResponseSchema = listResponse(CallingEntrySchema);

export const CallingAssigneesResponseSchema = z.object({
  data: z.array(z.object({ userId: z.string(), displayName: z.string() })),
});
export type CallingAssignee = z.infer<typeof CallingAssigneesResponseSchema>['data'][number];

/**
 * POST /v1/calling-lists/{id}/assignments (Idempotency-Key). With one person in `userIds` they get the entries; with several the
 * entries are shared out equally. Without `entryIds` the list's open entries that nobody holds are used; with `entryIds` those
 * entries are given (again), whoever holds them now.
 */
export const AssignCallingEntriesSchema = z
  .object({
    userIds: z
      .array(userId)
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length, 'must not name a person twice'),
    entryIds: z
      .array(z.string().regex(/^cle_[0-9A-HJKMNP-TV-Z]{26}$/, 'must be a cle_ identifier'))
      .min(1)
      .max(500)
      .optional(),
  })
  .strict();
export type AssignCallingEntriesInput = z.infer<typeof AssignCallingEntriesSchema>;

export const AssignCallingEntriesResultSchema = z.object({
  assigned: z.number().int(),
  perUser: z.array(z.object({ userId: z.string(), count: z.number().int() })),
});
export type AssignCallingEntriesResult = z.infer<typeof AssignCallingEntriesResultSchema>;

/** What a lead needs beyond the name and number on the entry. `consentGiven` is the telecaller's confirmation on the call. */
export const CallingLeadDetailsSchema = z
  .object({
    fullName: safeText(2, 200),
    branchId: z.string().min(1).max(64),
    productCategory: z.enum(LOAN_CATEGORIES),
    pincode: z
      .string()
      .regex(/^[1-9][0-9]{5}$/, 'pincode must be 6 digits')
      .optional(),
    preferredLanguage: PreferredLanguageSchema.optional(),
    consentGiven: z.literal(true),
  })
  .strict();
export type CallingLeadDetails = z.infer<typeof CallingLeadDetailsSchema>;

/** POST /v1/calling-list-entries/{id}/outcomes (If-Match, Idempotency-Key). */
export const CallingOutcomeInputSchema = z
  .object({
    outcome: z.enum(CALLING_OUTCOMES),
    note: safeText(1, 500).optional(),
    /** Required with CALLBACK: when to call again, with its offset (the web sends India time, +05:30). */
    callbackAt: z.string().datetime({ offset: true }).optional(),
    /** Required with INTERESTED, and only with it. */
    lead: CallingLeadDetailsSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (v.outcome === 'CALLBACK' && !v.callbackAt) issue('callbackAt', 'A call back needs a date and time');
    if (v.outcome !== 'CALLBACK' && v.callbackAt) issue('callbackAt', 'A time goes only with Call back');
    if (v.outcome === 'INTERESTED' && !v.lead) issue('lead', 'Interested needs the lead details');
    if (v.outcome !== 'INTERESTED' && v.lead) issue('lead', 'Lead details go only with Interested');
  });
export type CallingOutcomeInput = z.infer<typeof CallingOutcomeInputSchema>;

export const CallingOutcomeResultSchema = CallingEntrySchema.extend({
  /** Set when this outcome created a lead: how the duplicate check classified it (NONE when it is new). */
  leadDuplicateFlag: z.enum(['NONE', 'POSSIBLE', 'EXACT', 'ATTRIBUTION_CONFLICT']).nullable(),
});
export type CallingOutcomeResult = z.infer<typeof CallingOutcomeResultSchema>;

/** POST /v1/calling-list-entries/{id}/phone-reveal: the full number, once, for the person about to call. */
export const CallingPhoneSchema = z.object({
  entryId: z.string(),
  mobile: z.string(),
  telUri: z.string(),
  revealedAt: z.string().datetime(),
});
export type CallingPhone = z.infer<typeof CallingPhoneSchema>;
