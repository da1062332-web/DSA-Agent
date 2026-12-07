// P4-12 internal support desk (owner: Dipanshu; migration 0124). Staff report a system problem against the record and stage they were on;
// admins and owners work it to a root cause. Shared by the API (validation) and the web app (forms). Added 2026-12-02 (additive,
// Contracts §15).
import { z } from 'zod';
import { freeTextNoS3 } from './s3-text';

/** What a ticket is about. GENERAL has no record. */
export const SUPPORT_REFERENCE_TYPES = [
  'LEAD',
  'CUSTOMER',
  'LOAN_APPLICATION',
  'LENDER_CASE',
  'LENDER',
  'GENERAL',
] as const;
export type SupportReferenceType = (typeof SUPPORT_REFERENCE_TYPES)[number];

export const SUPPORT_ISSUE_TYPES = [
  'BUG',
  'DATA_FIX',
  'ACCESS',
  'LENDER_INTEGRATION',
  'HOW_TO',
  'OTHER',
] as const;
export type SupportIssueType = (typeof SUPPORT_ISSUE_TYPES)[number];

export const SUPPORT_PRIORITIES = ['P1', 'P2', 'P3'] as const;
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];

export const SUPPORT_TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

/** Hours a ticket of each priority has when the tenant has not set its own (P1 4 h, P2 1 day, P3 3 days). */
export const DEFAULT_SUPPORT_SLA_HOURS: Record<SupportPriority, number> = { P1: 4, P2: 24, P3: 72 };

/**
 * The moves a ticket may make. RESOLVED → IN_PROGRESS reopens a ticket whose fix did not hold; CLOSED is final. Moving to RESOLVED
 * needs a root cause.
 */
export const SUPPORT_TRANSITIONS: Record<SupportTicketStatus, readonly SupportTicketStatus[]> = {
  OPEN: ['IN_PROGRESS', 'RESOLVED'],
  IN_PROGRESS: ['RESOLVED'],
  RESOLVED: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: [],
};

/** True while the SLA clock runs. */
export const supportTicketIsOpen = (s: SupportTicketStatus): boolean => s === 'OPEN' || s === 'IN_PROGRESS';

const noS3 = 'must not contain a PAN, Aadhaar, account number or date of birth';
const freeText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((s) => !freeTextNoS3(s), noS3);

export const SupportTicketCreateSchema = z
  .object({
    referenceType: z.enum(SUPPORT_REFERENCE_TYPES),
    referenceId: z.string().trim().min(3).max(64).nullable().optional(),
    /** The record's status when the problem was seen, e.g. SUBMITTED. */
    stageAtReport: z
      .string()
      .trim()
      .regex(/^[A-Z][A-Z0-9_]{0,59}$/, 'an upper-case status code')
      .nullable()
      .optional(),
    issueType: z.enum(SUPPORT_ISSUE_TYPES),
    priority: z.enum(SUPPORT_PRIORITIES).default('P3'),
    title: freeText(3, 120),
    description: freeText(3, 2000),
  })
  .strict()
  .superRefine((v, c) => {
    const general = v.referenceType === 'GENERAL';
    if (general && v.referenceId)
      c.addIssue({ code: 'custom', path: ['referenceId'], message: 'NOT_ALLOWED' });
    if (!general && !v.referenceId)
      c.addIssue({ code: 'custom', path: ['referenceId'], message: 'REQUIRED' });
  });
export type SupportTicketCreate = z.infer<typeof SupportTicketCreateSchema>;

/** PATCH (If-Match; support_ticket.manage): reprioritise, assign (null unassigns) or reclassify. */
export const SupportTicketPatchSchema = z
  .object({
    priority: z.enum(SUPPORT_PRIORITIES).optional(),
    assigneeId: z.string().trim().min(3).max(64).nullable().optional(),
    issueType: z.enum(SUPPORT_ISSUE_TYPES).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to change');
export type SupportTicketPatch = z.infer<typeof SupportTicketPatchSchema>;

/** POST .../transitions (Idem, If-Match; support_ticket.manage). RESOLVED needs rootCause. */
export const SupportTicketTransitionSchema = z
  .object({
    toStatus: z.enum(SUPPORT_TICKET_STATUSES),
    rootCause: freeText(5, 1000).optional(),
  })
  .strict();
export type SupportTicketTransition = z.infer<typeof SupportTicketTransitionSchema>;

export const SupportTicketSchema = z.object({
  id: z.string(),
  referenceType: z.enum(SUPPORT_REFERENCE_TYPES),
  referenceId: z.string().nullable(),
  stageAtReport: z.string().nullable(),
  issueType: z.enum(SUPPORT_ISSUE_TYPES),
  priority: z.enum(SUPPORT_PRIORITIES),
  status: z.enum(SUPPORT_TICKET_STATUSES),
  title: z.string(),
  description: z.string(),
  reporterId: z.string(),
  assigneeId: z.string().nullable(),
  rootCause: z.string().nullable(),
  dueAt: z.string(),
  /** Set once, when the SLA passed while the ticket was still open. */
  breachedAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  resolvedBy: z.string().nullable(),
  closedAt: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SupportTicket = z.infer<typeof SupportTicketSchema>;

export const SupportTicketListSchema = z.object({
  data: z.array(SupportTicketSchema),
  meta: z.object({ nextCursor: z.string().nullable(), limit: z.number().int() }),
});

/** GET /v1/support-tickets filters. `mine` is the reporter's own list; without support_ticket.manage it is the only list there is. */
export const SupportTicketListQuerySchema = z
  .object({
    status: z.enum(SUPPORT_TICKET_STATUSES).optional(),
    priority: z.enum(SUPPORT_PRIORITIES).optional(),
    assigneeId: z.string().trim().min(3).max(64).optional(),
    breached: z.enum(['true', 'false']).optional(),
    mine: z.enum(['true', 'false']).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/** The SLA hours per priority (GET and PUT /v1/support-tickets/sla-settings). */
export const SupportSlaSettingsSchema = z.object({
  hours: z.object({
    P1: z.number().int().min(1).max(720),
    P2: z.number().int().min(1).max(720),
    P3: z.number().int().min(1).max(720),
  }),
});
export type SupportSlaSettings = z.infer<typeof SupportSlaSettingsSchema>;

/** Hours from the tenant's settings, else the default; and the due time from the moment the ticket was reported. */
export function supportDueAt(
  createdAt: Date,
  priority: SupportPriority,
  hours: Partial<Record<SupportPriority, number>> = {},
): Date {
  return new Date(createdAt.getTime() + (hours[priority] ?? DEFAULT_SUPPORT_SLA_HOURS[priority]) * 3_600_000);
}

/** Why a transition is refused, or null when it is allowed. */
export function supportTransitionProblem(
  from: SupportTicketStatus,
  to: SupportTicketStatus,
  rootCause: string | undefined,
): { code: 'INVALID_STATE' | 'VALIDATION_ERROR'; field?: string; message: string } | null {
  if (!SUPPORT_TRANSITIONS[from].includes(to)) {
    // Plain words, not enum names: "An in-progress ticket cannot move to closed."
    const word = (s: SupportTicketStatus) => s.toLowerCase().replace('_', '-');
    const article = /^[aeiou]/.test(word(from)) ? 'An' : 'A';
    return {
      code: 'INVALID_STATE',
      message: `${article} ${word(from)} ticket cannot move to ${word(to)}.`,
    };
  }
  if (to === 'RESOLVED' && !rootCause?.trim()) {
    return {
      code: 'VALIDATION_ERROR',
      field: 'rootCause',
      message: 'Say what caused the problem before resolving it.',
    };
  }
  return null;
}
