// packages/contracts/src/telephony.ts — P4-14 telephony dialler (owner: Bhushan; added 2026-12-04, additive, Contracts section 15).
// Click-to-call bridges the agent's registered phone and the customer; the provider reports the call by a signed callback, which
// writes the telephony_call row and a CALL activity. A missed call or an IVR event creates a lead. A recording is opened only through
// a short-lived link, and every link is audited. The vendor (Exotel, Knowlarity or Ozonetel) is an open decision: Exotel is the first
// adapter and a simulated provider serves development (refused in production). Migration 0117 holds the tables.
import { z } from 'zod';

export const TELEPHONY_CAPABILITY = 'TELEPHONY.CALL';

/** The providers a TELEPHONY.CALL connection can be for. MOCK_TELEPHONY is simulated and refused in production. */
export const TELEPHONY_PROVIDERS = ['EXOTEL', 'MOCK_TELEPHONY'] as const;
export type TelephonyProvider = (typeof TELEPHONY_PROVIDERS)[number];

export const TELEPHONY_DIRECTIONS = ['OUTBOUND', 'INBOUND', 'MISSED'] as const;
export type TelephonyDirection = (typeof TELEPHONY_DIRECTIONS)[number];

/** A call's state. INITIATED until the provider reports; the last five are terminal and are never left. */
export const TELEPHONY_CALL_STATUSES = [
  'INITIATED',
  'RINGING',
  'IN_PROGRESS',
  'COMPLETED',
  'NO_ANSWER',
  'BUSY',
  'FAILED',
  'CANCELLED',
] as const;
export type TelephonyCallStatus = (typeof TELEPHONY_CALL_STATUSES)[number];
export const TERMINAL_CALL_STATUSES: readonly TelephonyCallStatus[] = [
  'COMPLETED',
  'NO_ANSWER',
  'BUSY',
  'FAILED',
  'CANCELLED',
];

/** The subjects a call can be placed on. */
export const TELEPHONY_SUBJECT_TYPES = ['LEAD', 'CUSTOMER'] as const;
export type TelephonySubjectType = (typeof TELEPHONY_SUBJECT_TYPES)[number];

/** E.164, as the lead and customer tables keep it. */
export const E164_PATTERN = /^\+[1-9][0-9]{7,14}$/;

/** POST /v1/telephony/calls (API-TEL-001). The number dialled is the subject's own; the client never sends one. */
export const StartCallRequestSchema = z
  .object({
    subjectType: z.enum(TELEPHONY_SUBJECT_TYPES),
    subjectId: z.string().min(3).max(80),
  })
  .strict();
export type StartCallRequest = z.infer<typeof StartCallRequestSchema>;

export const TelephonyCallDtoSchema = z.object({
  id: z.string(),
  direction: z.enum(TELEPHONY_DIRECTIONS),
  status: z.enum(TELEPHONY_CALL_STATUSES),
  provider: z.string(),
  subjectType: z.enum(TELEPHONY_SUBJECT_TYPES).nullable(),
  subjectId: z.string().nullable(),
  agentUserId: z.string().nullable(),
  /** Always masked: "+91 ******0001". */
  agentNumberMasked: z.string().nullable(),
  customerNumberMasked: z.string().nullable(),
  outcomeCode: z.string().nullable(),
  startedAt: z.string().datetime().nullable(),
  answeredAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  durationSeconds: z.number().int().nullable(),
  activityId: z.string().nullable(),
  leadId: z.string().nullable(),
  recordingAvailable: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  lockVersion: z.number().int(),
});
export type TelephonyCallDto = z.infer<typeof TelephonyCallDtoSchema>;

/** GET /v1/telephony/calls. A subject is required: the call log is always a subject's. */
export const ListCallsQuerySchema = z
  .object({
    subjectType: z.enum(TELEPHONY_SUBJECT_TYPES),
    subjectId: z.string().min(3).max(80),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  })
  .strict();
export type ListCallsQuery = z.infer<typeof ListCallsQuerySchema>;

/** GET /v1/telephony/calls/{id}/recording-link (API-TEL-003). The link opens the recording once it exists, for a few minutes. */
export const RecordingLinkDtoSchema = z.object({
  url: z.string(),
  expiresAt: z.string().datetime(),
});
export type RecordingLinkDto = z.infer<typeof RecordingLinkDtoSchema>;
/** How long a recording link stays open. */
export const RECORDING_LINK_TTL_SECONDS = 300;

/** Settings > Telephony: the phone a user takes calls on. Read masked; written in full by an administrator. */
export const AgentNumberDtoSchema = z.object({
  id: z.string(),
  userId: z.string(),
  numberMasked: z.string(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  updatedAt: z.string().datetime(),
  lockVersion: z.number().int(),
});
export type AgentNumberDto = z.infer<typeof AgentNumberDtoSchema>;

export const PutAgentNumberRequestSchema = z
  .object({
    phoneNumber: z.string().regex(E164_PATTERN, 'Must be an E.164 number such as +919800000001'),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
  })
  .strict();
export type PutAgentNumberRequest = z.infer<typeof PutAgentNumberRequestSchema>;

/** The caller's own mapping, for the Call button ("calls ring +91 ******0001"); null when the user has none. */
export const MyAgentNumberDtoSchema = z.object({
  numberMasked: z.string().nullable(),
  configured: z.boolean(),
});
export type MyAgentNumberDto = z.infer<typeof MyAgentNumberDtoSchema>;
