// packages/contracts/src/messaging.ts — owner: Dev 1 / Dev 5
// Module: MOD-MSG (Domain DOM-C — Follow-ups & Communication)
// Canonical entities: ENT-035 (message_template), ENT-036 (message)
import { z } from 'zod';
import { IdSchema } from './ids';

export const MESSAGE_CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];
export const MessageChannelSchema = z.enum(MESSAGE_CHANNELS);

export const TEMPLATE_CATEGORIES = ['TRANSACTIONAL', 'MARKETING', 'OPERATIONAL', 'AUTHENTICATION'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
export const TemplateCategorySchema = z.enum(TEMPLATE_CATEGORIES);

export const TEMPLATE_STATUSES = ['DRAFT', 'APPROVED', 'DEPRECATED', 'ARCHIVED'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];
export const TemplateStatusSchema = z.enum(TEMPLATE_STATUSES);

/**
 * Where a template stands with the provider (P3-03). TemplateStatus is the CRM's own review (DRAFT, then APPROVED by a second person);
 * this is the provider's approval, which a WhatsApp business-initiated message needs as well. NOT_SUBMITTED is every template that has not
 * been checked with the provider (and every email or SMS template).
 */
export const TEMPLATE_PROVIDER_STATUSES = ['NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type TemplateProviderStatus = (typeof TEMPLATE_PROVIDER_STATUSES)[number];
export const TemplateProviderStatusSchema = z.enum(TEMPLATE_PROVIDER_STATUSES);

export const MESSAGE_DIRECTIONS = ['OUTBOUND', 'INBOUND'] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];
export const MessageDirectionSchema = z.enum(MESSAGE_DIRECTIONS);

// READ (P3-03): the customer opened a WhatsApp message. It is the last step forward: DELIVERED never replaces it.
export const MESSAGE_STATUSES = [
  'BLOCKED',
  'QUEUED',
  'SENT',
  'DELIVERED',
  'FAILED',
  'UNDELIVERED',
  'READ',
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export const MessageStatusSchema = z.enum(MESSAGE_STATUSES);

export const BLOCKED_REASONS = [
  'UNAUTHORIZED',
  'SUBJECT_NOT_FOUND',
  'CONSENT_REQUIRED',
  'CONSENT_WITHDRAWN',
  'OPT_OUT_CHANNEL',
  'QUIET_HOURS',
  'FREQUENCY_CAPPED',
  'TEMPLATE_NOT_FOUND',
  'TEMPLATE_NOT_APPROVED',
  'TEMPLATE_VARIABLES_INVALID',
  'PROVIDER_NOT_CONFIGURED',
  'RECIPIENT_INVALID',
] as const;
export type BlockedReason = (typeof BLOCKED_REASONS)[number];
export const BlockedReasonSchema = z.enum(BLOCKED_REASONS);

export const TemplateVariableDeclarationSchema = z.object({
  name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,49}$/, 'variable name must be alphanumeric identifier'),
  required: z.boolean().default(true),
  description: z.string().max(200).optional(),
});
export type TemplateVariableDeclaration = z.infer<typeof TemplateVariableDeclarationSchema>;

/**
 * ENT-035: Message Template
 */
export const CreateTemplateSchema = z
  .object({
    code: z
      .string()
      .min(3)
      .max(50)
      .regex(/^[a-z0-9._-]+$/, 'code must be lowercase alphanumeric with ., _, or -'),
    channel: MessageChannelSchema,
    language: z.string().min(2).max(10).default('en'),
    category: TemplateCategorySchema.default('TRANSACTIONAL'),
    body: z.string().min(1).max(5000),
    variables: z.array(TemplateVariableDeclarationSchema).default([]),
    providerTemplateId: z.string().max(100).nullable().optional(),
    // P4-08 (additive): the DLT registration of an SMS template (India), and an email's subject line (may use {{variables}}).
    dltEntityId: z
      .string()
      .regex(/^[A-Za-z0-9]{8,40}$/, 'DLT entity id must be 8 to 40 letters or digits')
      .nullable()
      .optional(),
    dltTemplateId: z
      .string()
      .regex(/^[A-Za-z0-9]{8,40}$/, 'DLT template id must be 8 to 40 letters or digits')
      .nullable()
      .optional(),
    subject: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]*$/, 'subject must be one line')
      .nullable()
      .optional(),
    status: TemplateStatusSchema.default('APPROVED'),
  })
  .superRefine((data, ctx) => {
    // If template is approved, all variables used in body via {{var}} must be declared in variables
    if (data.status === 'APPROVED') {
      const declared = new Set(data.variables.map((v) => v.name));
      const matches = data.body.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g);
      for (const m of matches) {
        const varName = m[1];
        if (varName && !declared.has(varName)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Template body uses undeclared variable: '{{${varName}}}'`,
            path: ['variables'],
          });
        }
      }
    }
  });
export type CreateTemplateInput = z.infer<typeof CreateTemplateSchema>;

export const MessageTemplateSchema = z.object({
  id: IdSchema('tmpl'),
  tenantId: z.string(),
  code: z.string(),
  channel: MessageChannelSchema,
  language: z.string(),
  category: TemplateCategorySchema,
  body: z.string(),
  variables: z.array(TemplateVariableDeclarationSchema),
  providerTemplateId: z.string().nullable().optional(),
  // P4-08 (additive, optional): see CreateTemplateSchema.
  dltEntityId: z.string().nullable().optional(),
  dltTemplateId: z.string().nullable().optional(),
  subject: z.string().nullable().optional(),
  version: z.number().int().positive(),
  status: TemplateStatusSchema,
  // P3-03 (additive): the provider's approval. Optional so a template written before it existed still parses; the API always returns it.
  providerStatus: TemplateProviderStatusSchema.optional(),
  providerStatusReason: z.string().nullable().optional(),
  providerStatusAt: z.string().nullable().optional(),
  lockVersion: z.number().int().nonnegative(),
  createdAt: z.string(),
  createdBy: z.string(),
  updatedAt: z.string(),
  updatedBy: z.string(),
});
export type MessageTemplate = z.infer<typeof MessageTemplateSchema>;

/**
 * A mobile number as E.164 ("+919876543210"), or null when it cannot be one (P3-03). One definition, so what a message is sent to, what a
 * reply is matched against and what an opt-out is stored under are always the same number. A number with "+" keeps its country code; a bare
 * 10-digit number is an Indian mobile (+91); 91 followed by ten digits is an Indian mobile with its code; any other 11 to 15 digits is taken
 * as a country code and number. Spaces, dashes, brackets and a leading 0 are ignored.
 */
export function toE164Mobile(raw: string): string | null {
  const text = raw.trim();
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) {
    return /^[1-9]\d{9,14}$/.test(digits) ? `+${digits}` : null;
  }
  const national = digits.replace(/^0+/, '');
  if (/^[6-9]\d{9}$/.test(national)) return `+91${national}`;
  if (/^91[6-9]\d{9}$/.test(national)) return `+${national}`;
  if (/^[1-9]\d{10,14}$/.test(national)) return `+${national}`;
  return null;
}

/**
 * Recipient schema with S2 validation (no PAN/Aadhaar/bank account)
 */
export const MessageRecipientSchema = z
  .object({
    email: z.string().email().optional(),
    mobile: z
      .string()
      .regex(/^\+?[1-9]\d{9,14}$/, 'valid E.164 phone number')
      .optional(),
    name: z.string().max(100).optional(),
  })
  .refine((data) => Boolean(data.email || data.mobile), {
    message: 'Recipient must specify at least an email or mobile phone number',
  });
export type MessageRecipient = z.infer<typeof MessageRecipientSchema>;

/**
 * ENT-036: Message Dispatch Input (POST /v1/messages)
 */
export const SendMessageSchema = z.object({
  subjectType: z.enum(['LEAD', 'CUSTOMER', 'LOAN_APPLICATION']),
  subjectId: z.string().min(1),
  channel: MessageChannelSchema,
  templateCode: z.string().min(1),
  templateVersion: z.number().int().positive().optional(),
  recipient: MessageRecipientSchema,
  variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  correlationId: z.string().optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageSchema>;

export const MessageStatusHistoryEntrySchema = z.object({
  status: MessageStatusSchema,
  timestamp: z.string(),
  reason: z.string().optional(),
  providerEventId: z.string().optional(),
});
export type MessageStatusHistoryEntry = z.infer<typeof MessageStatusHistoryEntrySchema>;

/**
 * ENT-036: Message Record
 */
export const MessageRecordSchema = z.object({
  id: IdSchema('msg'),
  tenantId: z.string(),
  direction: MessageDirectionSchema,
  channel: MessageChannelSchema,
  subjectType: z.string(),
  subjectId: z.string(),
  // P3-03: null for an INBOUND reply, which has no template. An OUTBOUND message always has one (database CHECK).
  templateVersionId: z.string().nullable(),
  recipientHash: z.string(),
  recipientMasked: z.string(),
  variablesRedacted: z.record(z.string(), z.unknown()),
  provider: z.string(),
  providerMessageId: z.string().nullable().optional(),
  status: MessageStatusSchema,
  statusHistory: z.array(MessageStatusHistoryEntrySchema),
  blockedReason: z.string().nullable().optional(),
  // P3-03 (additive): the customer's reply with PAN, Aadhaar, account numbers and dates of birth masked, at most 1000 characters. INBOUND only.
  bodyRedacted: z.string().nullable().optional(),
  lockVersion: z.number().int().nonnegative(),
  createdAt: z.string(),
  createdBy: z.string(),
  updatedAt: z.string(),
  updatedBy: z.string(),
});
export type MessageRecord = z.infer<typeof MessageRecordSchema>;

/**
 * Filter for Listing Messages (GET /v1/messages?subjectType=&subjectId=)
 */
export const ListMessagesQuerySchema = z.object({
  subjectType: z.enum(['LEAD', 'CUSTOMER', 'LOAN_APPLICATION']).optional(),
  subjectId: z.string().min(1).optional(),
  channel: MessageChannelSchema.optional(),
  status: MessageStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});
export type ListMessagesQuery = z.infer<typeof ListMessagesQuerySchema>;

/**
 * Filter for Listing Templates (GET /v1/message-templates)
 */
export const ListTemplatesQuerySchema = z.object({
  channel: MessageChannelSchema.optional(),
  category: TemplateCategorySchema.optional(),
  status: TemplateStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});
export type ListTemplatesQuery = z.infer<typeof ListTemplatesQuerySchema>;

/**
 * Fills a template's {{variable}} placeholders (P4-08). One definition, so what the server sends, what the preview in the template editor
 * shows and what a test expects are the same text. A variable that is missing or null becomes an empty string; the value is never trimmed or
 * escaped (email and SMS bodies are plain text).
 */
export function interpolateTemplate(body: string, variables: Record<string, unknown>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    const value = variables[key];
    return value !== undefined && value !== null ? String(value) : '';
  });
}

/**
 * RBI (NBFC – Responsible Business Conduct) Second Amendment Directions, 2026, para 101O (from 1 January 2027): a DSA must not mislead a customer
 * about its business name or pose as the lender's employee. So every template names the DSA through {{companyName}}, which the server fills with
 * the tenant's legal name (a person cannot type another), and {{lenderName}}, when a template uses it, with the lender of the application.
 * A template is approved only if its body holds {{companyName}}.
 */
export const SENDER_NAME_VARIABLE = 'companyName' as const;
/** The variables the server fills for a person's send: the DSA's name and, for an application, its lender. */
export const SENDER_IDENTITY_VARIABLES = ['companyName', 'lenderName'] as const;
export type SenderIdentityVariable = (typeof SENDER_IDENTITY_VARIABLES)[number];
/** True when a template body names the DSA ({{companyName}}, spaces inside the braces allowed, as interpolateTemplate reads them). */
export function templateNamesSender(body: string): boolean {
  return /\{\{\s*companyName\s*\}\}/.test(body);
}
/** What a person is told when a template does not name the DSA. Fixed words only. */
export const SENDER_NAME_MISSING_TEXT =
  'Add {{companyName}} to the template: from 1 January 2027 every message must name your business (RBI 101O).';

/**
 * The stage messages a tenant can have sent automatically (P4-08). Each code names the template a tenant writes (and has approved) for the
 * channels it wants; nothing is sent for a stage and channel without one. The meaning of each stage is fixed in the API:
 *   stage.lead-created        a lead was captured
 *   stage.application-login   the application went to a lender (status SUBMITTED)
 *   stage.query-raised        a lender raised a query on the case
 *   stage.sanctioned          the application is sanctioned
 *   stage.rejected            the application is rejected
 *   stage.disbursed           the loan is fully disbursed
 */
export const STAGE_TEMPLATE_CODES = [
  'stage.lead-created',
  'stage.application-login',
  'stage.query-raised',
  'stage.sanctioned',
  'stage.rejected',
  'stage.disbursed',
] as const;
export type StageTemplateCode = (typeof STAGE_TEMPLATE_CODES)[number];

/** The only variables a stage message can fill (P4-08). A template that needs another one is skipped, never sent half empty. */
export const STAGE_VARIABLES = [
  'customerName',
  'companyName',
  'applicationId',
  'lenderName',
  'loanAmount',
  'dueDate',
] as const;
export type StageVariable = (typeof STAGE_VARIABLES)[number];

/** What an email is sent with when its template has no subject. */
export const DEFAULT_EMAIL_SUBJECT = 'An update about your loan enquiry';
