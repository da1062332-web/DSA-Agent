// packages/contracts/src/drip.ts — owner: Prathamesh (MOD-MSG, task P4-08; added 2026-11-30, additive, Contracts section 15).
// Drip campaigns: a short run of reminders for a lead that has not answered. A campaign has 1 to 7 steps (a delay, a channel, a template code)
// and starts when its entry event happens. An enrolment stops when the customer replies (WhatsApp), opts out or withdraws consent, the lead
// leaves the state it was in, or the campaign is paused. Inbound SMS and email replies are not read, so those two channels stop only by consent.
import { z } from 'zod';
import { MessageChannelSchema } from './messaging';

export const DRIP_CAMPAIGN_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED'] as const;
export type DripCampaignStatus = (typeof DRIP_CAMPAIGN_STATUSES)[number];
export const DripCampaignStatusSchema = z.enum(DRIP_CAMPAIGN_STATUSES);

/** The events a campaign can start on. Only a new lead today. */
export const DRIP_ENTRY_EVENTS = ['lead.created'] as const;
export type DripEntryEvent = (typeof DRIP_ENTRY_EVENTS)[number];

export const DRIP_ENROLMENT_STATUSES = ['ACTIVE', 'COMPLETED', 'STOPPED'] as const;
export type DripEnrolmentStatus = (typeof DRIP_ENROLMENT_STATUSES)[number];

export const DRIP_STOP_REASONS = [
  'REPLIED',
  'OPTED_OUT',
  'CONSENT_WITHDRAWN',
  'STAGE_CHANGED',
  'CAMPAIGN_PAUSED',
  'NO_CONTACT',
  'STEP_UNAVAILABLE',
] as const;
export type DripStopReason = (typeof DRIP_STOP_REASONS)[number];

/** At most this many steps, and at most this many minutes (7 days) from the enrolment to the last step. */
export const MAX_DRIP_STEPS = 7;
export const MAX_DRIP_TOTAL_MINUTES = 7 * 24 * 60;

const TEMPLATE_CODE = /^[a-z0-9._-]{3,50}$/;

export const DripStepInputSchema = z.object({
  /** Minutes after the previous step was sent (after the enrolment, for the first step). */
  delayMinutes: z.number().int().min(0).max(MAX_DRIP_TOTAL_MINUTES),
  channel: MessageChannelSchema,
  templateCode: z
    .string()
    .regex(TEMPLATE_CODE, 'templateCode must be lowercase letters, digits, ., _ or -, 3 to 50 characters'),
});
export type DripStepInput = z.infer<typeof DripStepInputSchema>;

const stepsRule = (steps: DripStepInput[], ctx: z.RefinementCtx, path: (string | number)[]) => {
  const total = steps.reduce((sum, s) => sum + s.delayMinutes, 0);
  if (total > MAX_DRIP_TOTAL_MINUTES) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'The steps must all be sent within 7 days of the enrolment',
      path,
    });
  }
};

export const CreateDripCampaignSchema = z
  .object({
    code: z
      .string()
      .regex(TEMPLATE_CODE, 'code must be lowercase letters, digits, ., _ or -, 3 to 50 characters'),
    name: z.string().trim().min(1).max(120),
    entryEventType: z.enum(DRIP_ENTRY_EVENTS).default('lead.created'),
    stopOnReply: z.boolean().default(true),
    stopOnStageChange: z.boolean().default(true),
    steps: z.array(DripStepInputSchema).min(1).max(MAX_DRIP_STEPS),
  })
  .superRefine((v, ctx) => stepsRule(v.steps, ctx, ['steps']));
export type CreateDripCampaignInput = z.infer<typeof CreateDripCampaignSchema>;

/** PATCH: the steps may be replaced only while the campaign is a DRAFT; the name and the two stop switches may change while PAUSED too. */
export const UpdateDripCampaignSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    stopOnReply: z.boolean().optional(),
    stopOnStageChange: z.boolean().optional(),
    steps: z.array(DripStepInputSchema).min(1).max(MAX_DRIP_STEPS).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' })
  .superRefine((v, ctx) => {
    if (v.steps) stepsRule(v.steps, ctx, ['steps']);
  });
export type UpdateDripCampaignInput = z.infer<typeof UpdateDripCampaignSchema>;

export const DripStepSchema = z.object({
  position: z.number().int().min(1).max(MAX_DRIP_STEPS),
  delayMinutes: z.number().int().nonnegative(),
  channel: MessageChannelSchema,
  templateCode: z.string(),
});
export type DripStep = z.infer<typeof DripStepSchema>;

export const DripCampaignSchema = z.object({
  id: z.string().regex(/^drp_[A-Za-z0-9_-]+$/),
  tenantId: z.string(),
  code: z.string(),
  name: z.string(),
  status: DripCampaignStatusSchema,
  entryEventType: z.enum(DRIP_ENTRY_EVENTS),
  stopOnReply: z.boolean(),
  stopOnStageChange: z.boolean(),
  steps: z.array(DripStepSchema),
  /** How many enrolments are running now. */
  activeEnrolments: z.number().int().nonnegative(),
  lockVersion: z.number().int().nonnegative(),
  createdAt: z.string(),
  createdBy: z.string(),
  updatedAt: z.string(),
  updatedBy: z.string(),
});
export type DripCampaign = z.infer<typeof DripCampaignSchema>;

export const DripEnrolmentSchema = z.object({
  id: z.string().regex(/^dre_[A-Za-z0-9_-]+$/),
  campaignId: z.string(),
  subjectType: z.literal('LEAD'),
  subjectId: z.string(),
  status: z.enum(DRIP_ENROLMENT_STATUSES),
  stopReason: z.enum(DRIP_STOP_REASONS).nullable(),
  nextStepPosition: z.number().int().nullable(),
  nextRunAt: z.string().nullable(),
  enrolledState: z.string(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type DripEnrolment = z.infer<typeof DripEnrolmentSchema>;

export const ListDripCampaignsQuerySchema = z.object({
  status: DripCampaignStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});
export type ListDripCampaignsQuery = z.infer<typeof ListDripCampaignsQuerySchema>;

export const ListDripEnrolmentsQuerySchema = z.object({
  status: z.enum(DRIP_ENROLMENT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});
export type ListDripEnrolmentsQuery = z.infer<typeof ListDripEnrolmentsQuerySchema>;
