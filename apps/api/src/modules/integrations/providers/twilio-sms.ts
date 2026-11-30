// apps/api/src/modules/integrations/providers/twilio-sms.ts
// Module 28: Integration Management (MOD-INT) — everything Twilio-specific about a transactional SMS (P4-08). The call, the answer and the
// error classes are shared with WhatsApp (postTwilioMessage in twilio-whatsapp.ts); this file only builds the SMS request and decides what an
// SMS needs before it may be sent. In India a commercial SMS has to match a template registered on the DLT platform, so in production the
// request must carry the DLT principal entity id (from the connection) and the DLT template id (from the template), and the sender id is the
// registered header. Nothing here logs, and no message here carries the number or the text.
//
// ── ASSUMED VENDOR CONTRACT (read from Twilio's public documentation, NOT run against a Twilio account) ─────────────────────────────
//   send     POST {apiEndpoint|https://api.twilio.com}/2010-04-01/Accounts/{AccountSid}/Messages.json, application/x-www-form-urlencoded, basic
//            auth. Fields: To "+E164", From (the alphanumeric sender id or a number), Body, and for Indian traffic DltEntityId and DltTemplateId
//            (Twilio's error 21901 "DltTemplateId is invalid" shows the parameter exists; its exact name and the DltEntityId name are an
//            assumption to confirm against the Messages resource reference and the India SMS guidelines). Answer: HTTP 201 with JSON { sid, status }.
//   receipts NOT read: this task takes no SMS delivery callback, so no StatusCallback is sent.
// A send is attempted ONCE and never repeated here: a repeat after a timeout could message the customer twice.
import { toE164Mobile } from '@dsa/contracts';
import { endpointProblem, failure, type Failure } from './vendor-http';
import {
  DEFAULT_TWILIO_API,
  postTwilioMessage,
  type Outcome,
  type TwilioPostOptions,
  type WhatsAppSendOutput,
} from './twilio-whatsapp';

export interface TwilioSmsConfig {
  /** The sender: an alphanumeric header registered on DLT (up to 11 letters or digits) or a number. */
  senderId?: string;
  /** The DLT principal entity id of the business sending. Required in production. */
  dltEntityId?: string;
  apiEndpoint?: string;
  timeoutMs?: number;
}

export interface SmsAdapterInput {
  kind: 'SEND_SMS';
  mobile: string;
  /** The finished text; for Indian commercial traffic it must match the DLT template. */
  body: string;
  /** The DLT registration of the template; null when it has none. Required in production. */
  dltTemplateId: string | null;
  correlationId: string;
}

/** The longest text one request carries (Twilio refuses more than 1600 characters). */
export const MAX_SMS_CHARS = 1600;

const SENDER_PATTERN = /^(?:[A-Za-z0-9]{3,11}|\+[1-9]\d{7,14})$/;
const DLT_PATTERN = /^[A-Za-z0-9]{8,40}$/;

export function validateSmsConfig(c: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (c.senderId !== undefined && (typeof c.senderId !== 'string' || !SENDER_PATTERN.test(c.senderId))) {
    errors.push('senderId must be 3 to 11 letters or digits (a DLT header) or an E.164 number');
  }
  if (
    c.dltEntityId !== undefined &&
    (typeof c.dltEntityId !== 'string' || !DLT_PATTERN.test(c.dltEntityId))
  ) {
    errors.push('dltEntityId must be 8 to 40 letters or digits');
  }
  if (c.apiEndpoint !== undefined) {
    const problem = endpointProblem(c.apiEndpoint);
    if (problem !== null) errors.push(problem);
  }
  return errors;
}

/** What is wrong with this SMS before anything is asked of Twilio, or null. `production` is whether the runtime is production. */
export function smsRequestProblem(
  input: SmsAdapterInput,
  config: TwilioSmsConfig,
  production: boolean,
): Failure | null {
  if (toE164Mobile(input.mobile) === null) {
    return failure('VALIDATION_ERROR', 'The recipient mobile number is not a valid number.', 422);
  }
  if (input.body.trim() === '' || input.body.length > MAX_SMS_CHARS) {
    return failure('VALIDATION_ERROR', `The message text must be 1 to ${MAX_SMS_CHARS} characters.`, 422);
  }
  if (!config.senderId || !SENDER_PATTERN.test(config.senderId)) {
    return failure('VALIDATION_ERROR', 'The SMS connection is not usable: no valid sender id is set.', 422);
  }
  if (production && (!config.dltEntityId || !input.dltTemplateId)) {
    return failure(
      'VALIDATION_ERROR',
      'An SMS cannot be sent in production without the DLT entity id (connection) and the DLT template id (template).',
      422,
    );
  }
  if (input.dltTemplateId !== null && !DLT_PATTERN.test(input.dltTemplateId)) {
    return failure('VALIDATION_ERROR', 'The template has no usable DLT template id.', 422);
  }
  const base = endpointProblem(config.apiEndpoint ?? DEFAULT_TWILIO_API);
  if (base !== null) {
    return failure(
      'VALIDATION_ERROR',
      `The SMS connection is not usable: ${base.replace('apiEndpoint', 'the API endpoint')}.`,
      422,
    );
  }
  return null;
}

export function buildSmsForm(input: SmsAdapterInput, config: TwilioSmsConfig): string {
  const form = new URLSearchParams();
  form.set('To', toE164Mobile(input.mobile) as string);
  form.set('From', config.senderId as string);
  form.set('Body', input.body);
  if (config.dltEntityId) form.set('DltEntityId', config.dltEntityId);
  if (input.dltTemplateId) form.set('DltTemplateId', input.dltTemplateId);
  return form.toString();
}

export async function sendTwilioSms(
  options: TwilioPostOptions & { config: TwilioSmsConfig },
  input: SmsAdapterInput,
  production: boolean,
): Promise<Outcome<WhatsAppSendOutput>> {
  const problem = smsRequestProblem(input, options.config, production);
  if (problem !== null) return { ok: false, failure: problem, delivery: 'NOT_SENT', called: false };
  return postTwilioMessage(options, buildSmsForm(input, options.config));
}
