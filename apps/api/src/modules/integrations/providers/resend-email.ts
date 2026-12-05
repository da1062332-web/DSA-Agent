// apps/api/src/modules/integrations/providers/resend-email.ts
// Module 28: Integration Management (MOD-INT) — everything vendor-specific about sending one transactional email (P4-08): the request, the answer
// and what a failure means. The rest of the code (the adapter, the messaging module, the web) knows none of these formats, so another provider
// (SES, SendGrid) is a new file like this one. The email vendor is an open plan decision; Resend is built first because its answer carries the
// message id in the body and it needs only a bearer key.
//
// Data handling. The customer's address and the text exist only in the outgoing request; nothing here logs, and no message built here carries
// them. A failure is described by a fixed sentence.
//
// ── ASSUMED VENDOR CONTRACT (read from Resend's public documentation, NOT run against a Resend account) ──────────────────────────────
//   send     POST {apiEndpoint|https://api.resend.com}/emails, JSON { from, to: [address], subject, text }, headers Authorization "Bearer <key>",
//            a User-Agent (Resend refuses a request without one) and Idempotency-Key (a retry by Resend's rules cannot send twice).
//            Answer: HTTP 200 with JSON { id }. 4xx (validation, a sender domain that is not verified, 429 for a rate limit or a quota) means
//            the email was refused; 5xx, a timeout or an unreadable answer means it may have been taken.
//   receipts NOT read: this task takes no email delivery webhook, so an accepted email is SENT (handed to the provider) and stays so.
// A send is attempted ONCE and never repeated here: a repeat after a timeout could email the customer twice.
import {
  endpointProblem,
  failure,
  postJson,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  type FetchLike,
  type Failure,
} from './vendor-http';
import type { Outcome, WhatsAppSendOutput } from './twilio-whatsapp';

export const DEFAULT_RESEND_API = 'https://api.resend.com';
export const MAX_EMAIL_CHARS = 20_000;

export interface ResendConfig {
  /** The sender: an address on a domain the provider has verified, or "Name <address>". */
  fromAddress?: string;
  apiEndpoint?: string;
  timeoutMs?: number;
}

export interface EmailAdapterInput {
  kind: 'SEND_EMAIL';
  to: string;
  subject: string;
  /** Plain text. */
  body: string;
  correlationId: string;
  /** P4-05: files to attach (a scheduled report's CSV), base64 in `content`. Resend takes them as { filename, content }. */
  attachments?: Array<{ filename: string; contentType: string; content: string }>;
}

/** Resend accepts up to 40 MB per email after encoding; stay well under it. */
export const MAX_ATTACHMENT_BASE64_CHARS = 16 * 1024 * 1024;
const ATTACHMENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const FROM = /^(?:[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+|[^<>\r\n]{1,80}\s<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>)$/;

export function validateEmailConfig(c: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (c.fromAddress !== undefined && (typeof c.fromAddress !== 'string' || !FROM.test(c.fromAddress))) {
    errors.push('fromAddress must be an address or "Name <address>" on a domain the provider has verified');
  }
  if (c.apiEndpoint !== undefined) {
    const problem = endpointProblem(c.apiEndpoint);
    if (problem !== null) errors.push(problem);
  }
  return errors;
}

/** What is wrong with this email before anything is asked of the provider, or null. */
export function emailRequestProblem(input: EmailAdapterInput, config: ResendConfig): Failure | null {
  if (!ADDRESS.test(input.to) || input.to.length > 254) {
    return failure('VALIDATION_ERROR', 'The recipient email address is not a valid address.', 422);
  }
  // A line break in the subject is how a header is smuggled into an email.
  if (input.subject.trim() === '' || input.subject.length > 200 || /[\r\n]/.test(input.subject)) {
    return failure('VALIDATION_ERROR', 'The subject must be one line of 1 to 200 characters.', 422);
  }
  if (input.body.trim() === '' || input.body.length > MAX_EMAIL_CHARS) {
    return failure('VALIDATION_ERROR', `The text must be 1 to ${MAX_EMAIL_CHARS} characters.`, 422);
  }
  if (input.attachments) {
    const total = input.attachments.reduce((n, a) => n + a.content.length, 0);
    if (input.attachments.length > 5 || total > MAX_ATTACHMENT_BASE64_CHARS) {
      return failure('VALIDATION_ERROR', 'The attachments are too large to send by email.', 422);
    }
    if (
      input.attachments.some((a) => !ATTACHMENT_NAME.test(a.filename) || !/^[A-Za-z0-9+/=]*$/.test(a.content))
    ) {
      return failure('VALIDATION_ERROR', 'An attachment has an invalid file name or content.', 422);
    }
  }
  if (!config.fromAddress || !FROM.test(config.fromAddress)) {
    return failure(
      'VALIDATION_ERROR',
      'The email connection is not usable: no valid fromAddress is set.',
      422,
    );
  }
  const base = endpointProblem(config.apiEndpoint ?? DEFAULT_RESEND_API);
  if (base !== null) {
    return failure(
      'VALIDATION_ERROR',
      `The email connection is not usable: ${base.replace('apiEndpoint', 'the API endpoint')}.`,
      422,
    );
  }
  return null;
}

/** HTTP statuses after which an email was surely not sent: the provider looked at the request and refused it. */
const isSurelyRefused = (status: number): boolean =>
  status === 429 || (status >= 400 && status < 500 && status !== 408);

const parseObject = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

export async function sendResendEmail(
  options: { fetchImpl: FetchLike; config: ResendConfig; apiKey: string | undefined },
  input: EmailAdapterInput,
): Promise<Outcome<WhatsAppSendOutput>> {
  const { config, apiKey } = options;
  const notSent = (f: Failure, called: boolean): Outcome<WhatsAppSendOutput> => ({
    ok: false,
    failure: f,
    delivery: 'NOT_SENT',
    called,
  });
  const unknown = (f: Failure): Outcome<WhatsAppSendOutput> => ({
    ok: false,
    failure: f,
    delivery: 'UNKNOWN',
    called: true,
  });

  const problem = emailRequestProblem(input, config);
  if (problem !== null) return notSent(problem, false);
  if (!apiKey)
    return notSent(failure('INTERNAL_ERROR', 'The email provider key is not available in the vault.'), false);

  const timeoutMs =
    typeof config.timeoutMs === 'number' && config.timeoutMs >= 100 && config.timeoutMs <= MAX_TIMEOUT_MS
      ? config.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const headers: Record<string, string> = {
    authorization: `Bearer ${apiKey}`,
    'user-agent': 'dsa-crm/1.0',
  };
  // Stable for one send, so a retry on the provider's side cannot send twice.
  if (/^[A-Za-z0-9_.:-]{1,256}$/.test(input.correlationId)) headers['idempotency-key'] = input.correlationId;

  const answer = await postJson(
    {
      fetchImpl: options.fetchImpl,
      sleep: async () => undefined,
      retryDelayMs: 0,
      vendor: 'The email provider',
    },
    `${(config.apiEndpoint ?? DEFAULT_RESEND_API).replace(/\/+$/, '')}/emails`,
    headers,
    {
      from: config.fromAddress,
      to: [input.to],
      subject: input.subject,
      text: input.body,
      ...(input.attachments && input.attachments.length > 0
        ? { attachments: input.attachments.map((a) => ({ filename: a.filename, content: a.content })) }
        : {}),
    },
    timeoutMs,
    1,
  );
  if (!answer.ok) {
    const status = answer.failure.httpStatus;
    return status !== undefined && isSurelyRefused(status)
      ? notSent(answer.failure, true)
      : unknown(answer.failure);
  }
  const body = parseObject(answer.text);
  const id = typeof body?.id === 'string' ? body.id : '';
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(id)) {
    // A 2xx whose answer cannot be read: the email was probably taken, so it is not "surely not sent".
    return unknown(
      failure('INTERNAL_ERROR', 'The email provider returned an answer this adapter does not recognise.'),
    );
  }
  // Accepted for delivery. With no delivery receipt read, SENT (handed to the provider) is as far as the message goes.
  return { ok: true, value: { providerMessageId: id, status: 'SENT' } };
}
