// apps/api/src/modules/integrations/providers/twilio-whatsapp.ts
// Module 28: Integration Management (MOD-INT) — everything Twilio-specific about WhatsApp (P3-03): the template send, the template approval
// lookup, the callback signature and the callback payload. The rest of the code (the adapter, the messaging module, the web) knows none of
// these formats, so a Meta Cloud adapter can be added later without touching them.
//
// Data handling. The customer's number exists only in the outgoing request and in a callback that is being read; no message here carries it,
// and nothing here logs. A failure is described by a fixed sentence and, at most, the vendor's numeric error code.
//
// ── ASSUMED VENDOR CONTRACT (read from Twilio's public documentation, NOT run against a Twilio account) ─────────────────────────────
// No Twilio account, WhatsApp sender or sandbox exists for this project yet, so every assumption of the wire format is kept in this file:
//   send       POST {apiEndpoint|https://api.twilio.com}/2010-04-01/Accounts/{AccountSid}/Messages.json, application/x-www-form-urlencoded,
//              HTTP basic auth (AccountSid : AuthToken). Fields: To "whatsapp:+E164", From "whatsapp:+E164" (or MessagingServiceSid),
//              ContentSid (the approved template, "HX..."), ContentVariables (JSON {"1": "...", "2": "..."}), StatusCallback.
//              Answer: HTTP 201 with JSON { sid, status, error_code }. status queued/accepted/sending/scheduled = taken, sent = sent,
//              failed/undelivered = refused.
//   approval   GET {contentApiEndpoint|https://content.twilio.com}/v1/Content/{ContentSid}/ApprovalRequests, same auth.
//              Answer: JSON { whatsapp: { status, rejection_reason } }, status unsubmitted/received/pending/approved/rejected/paused/disabled.
//   callback   POST, application/x-www-form-urlencoded, header X-Twilio-Signature = base64(HMAC-SHA1(AuthToken, URL + the POST parameters
//              sorted by name, each as name followed by value)). A receipt has MessageSid and MessageStatus (queued, sent, delivered, read,
//              failed, undelivered) and ErrorCode; a reply has MessageSid, From "whatsapp:+E164" and Body and no MessageStatus.
// A send is attempted ONCE and never repeated here: a repeat after a timeout could message the customer twice.
import crypto from 'node:crypto';
import { toE164Mobile, type MessageStatus, type TemplateProviderStatus } from '@dsa/contracts';
import {
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  endpointProblem,
  failure,
  httpFailure,
  networkFailure,
  type Failure,
} from './vendor-http';

export const DEFAULT_TWILIO_API = 'https://api.twilio.com';
export const DEFAULT_TWILIO_CONTENT_API = 'https://content.twilio.com';

/** The part of fetch these calls use (GET for a lookup, POST for a send); a test passes its own. The default is the global fetch. */
export type TwilioFetch = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
    redirect: 'error';
  },
) => Promise<{ status: number; text(): Promise<string> }>;

export interface TwilioWhatsAppConfig {
  /** The WhatsApp sender, E.164 ("+14155238886"). Needed unless a messaging service is set. */
  whatsappFrom?: string;
  /** A Twilio messaging service (starts with MG) to send through instead of a single sender number. */
  messagingServiceSid?: string;
  /** The https URL Twilio calls with receipts and replies (this API's callback path for the connection). Also what a callback is signed over. */
  statusCallbackUrl?: string;
  /** Override of https://api.twilio.com (a sandbox or a test double). */
  apiEndpoint?: string;
  /** Override of https://content.twilio.com. */
  contentApiEndpoint?: string;
  timeoutMs?: number;
}

export interface TwilioCredentials {
  accountSid?: string;
  authToken?: string;
}

export type WhatsAppAdapterInput =
  | {
      kind: 'SEND_TEMPLATE';
      mobile: string;
      providerTemplateId: string;
      language: string;
      variables: string[];
      correlationId: string;
    }
  | { kind: 'TEMPLATE_STATUS'; providerTemplateId: string };

export interface WhatsAppSendOutput {
  providerMessageId: string;
  status: 'QUEUED' | 'SENT';
}

export interface WhatsAppStatusOutput {
  status: TemplateProviderStatus;
  reason: string | null;
}

/** What a failed send leaves for the caller to decide with: was the message surely not sent, or may it have been? */
export interface WhatsAppFailureData {
  delivery: 'NOT_SENT' | 'UNKNOWN';
  /** False when the adapter refused before it made any request to Twilio (nothing was sent, nothing was asked). */
  called: boolean;
  /** Twilio's numeric error code when it gave one (digits only). */
  vendorErrorCode?: string;
}

export type Outcome<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      failure: Failure;
      delivery: 'NOT_SENT' | 'UNKNOWN';
      called: boolean;
      vendorErrorCode?: string;
    };

const SID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const ACCOUNT_SID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MESSAGING_SERVICE_PATTERN = /^MG[0-9a-fA-F]{32}$/;
const FROM_PATTERN = /^\+[1-9]\d{9,14}$/;

export function validateWhatsAppConfig(c: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (
    c.whatsappFrom !== undefined &&
    (typeof c.whatsappFrom !== 'string' || !FROM_PATTERN.test(c.whatsappFrom))
  ) {
    errors.push('whatsappFrom must be an E.164 number such as +14155238886');
  }
  if (
    c.messagingServiceSid !== undefined &&
    (typeof c.messagingServiceSid !== 'string' || !MESSAGING_SERVICE_PATTERN.test(c.messagingServiceSid))
  ) {
    errors.push(
      'messagingServiceSid must be a Twilio messaging service id (MG followed by 32 hexadecimal digits)',
    );
  }
  for (const key of ['statusCallbackUrl', 'apiEndpoint', 'contentApiEndpoint'] as const) {
    if (c[key] === undefined) continue;
    const problem = endpointProblem(c[key]);
    if (problem !== null) errors.push(problem.replace('apiEndpoint', key));
  }
  return errors;
}

const clampTimeout = (config: { timeoutMs?: number }): number =>
  typeof config.timeoutMs === 'number' && config.timeoutMs >= 100 && config.timeoutMs <= MAX_TIMEOUT_MS
    ? config.timeoutMs
    : DEFAULT_TIMEOUT_MS;

const basicAuth = (credentials: TwilioCredentials): string | null =>
  credentials.accountSid && credentials.authToken
    ? `Basic ${Buffer.from(`${credentials.accountSid}:${credentials.authToken}`).toString('base64')}`
    : null;

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Twilio's numeric error code from an answer body, digits only; anything else is dropped. */
function vendorErrorCodeOf(text: string): string | undefined {
  const body = parseJsonObject(text);
  const code = body?.code ?? body?.error_code;
  const asText = typeof code === 'number' ? String(code) : typeof code === 'string' ? code : '';
  return /^\d{1,6}$/.test(asText) ? asText : undefined;
}

const unrecognized = (what: string): Failure =>
  failure('INTERNAL_ERROR', `Twilio returned an answer this adapter does not recognise (${what}).`);

/** HTTP statuses after which a message was surely not sent: Twilio looked at the request and refused it. */
const isSurelyRefused = (status: number): boolean =>
  status === 429 || (status >= 400 && status < 500 && status !== 408);

export interface CallOptions {
  fetchImpl: TwilioFetch;
  config: TwilioWhatsAppConfig;
  credentials: TwilioCredentials;
}

/** What posting a message needs of a connection's settings, whichever channel it is (WhatsApp and SMS share the post). */
export interface TwilioPostOptions {
  fetchImpl: TwilioFetch;
  config: { apiEndpoint?: string; timeoutMs?: number };
  credentials: TwilioCredentials;
}

// ── send ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function sendRequestProblem(
  input: Extract<WhatsAppAdapterInput, { kind: 'SEND_TEMPLATE' }>,
  config: TwilioWhatsAppConfig,
): Failure | null {
  if (!SID_PATTERN.test(input.providerTemplateId)) {
    return failure('VALIDATION_ERROR', 'The template has no usable provider template id.', 422);
  }
  if (toE164Mobile(input.mobile) === null) {
    return failure('VALIDATION_ERROR', 'The recipient mobile number is not a valid number.', 422);
  }
  if (!config.messagingServiceSid && !config.whatsappFrom) {
    return failure(
      'VALIDATION_ERROR',
      'The WhatsApp connection is not usable: no sender number or messaging service is set.',
      422,
    );
  }
  const callback = config.statusCallbackUrl === undefined ? null : endpointProblem(config.statusCallbackUrl);
  if (config.statusCallbackUrl === undefined || callback !== null) {
    return failure(
      'VALIDATION_ERROR',
      'The WhatsApp connection is not usable: statusCallbackUrl is not set to an https URL.',
      422,
    );
  }
  const base = endpointProblem(config.apiEndpoint ?? DEFAULT_TWILIO_API);
  if (base !== null)
    return failure(
      'VALIDATION_ERROR',
      `The WhatsApp connection is not usable: ${base.replace('apiEndpoint', 'the API endpoint')}.`,
      422,
    );
  return null;
}

export function buildSendForm(
  input: Extract<WhatsAppAdapterInput, { kind: 'SEND_TEMPLATE' }>,
  config: TwilioWhatsAppConfig,
): string {
  const to = toE164Mobile(input.mobile) as string;
  const form = new URLSearchParams();
  form.set('To', `whatsapp:${to}`);
  if (config.messagingServiceSid) form.set('MessagingServiceSid', config.messagingServiceSid);
  else form.set('From', `whatsapp:${config.whatsappFrom as string}`);
  form.set('ContentSid', input.providerTemplateId);
  const variables: Record<string, string> = {};
  input.variables.forEach((value, index) => {
    variables[String(index + 1)] = value;
  });
  form.set('ContentVariables', JSON.stringify(variables));
  form.set('StatusCallback', config.statusCallbackUrl as string);
  return form.toString();
}

export async function sendWhatsAppTemplate(
  options: CallOptions,
  input: Extract<WhatsAppAdapterInput, { kind: 'SEND_TEMPLATE' }>,
): Promise<Outcome<WhatsAppSendOutput>> {
  const problem = sendRequestProblem(input, options.config);
  if (problem !== null) {
    return { ok: false, failure: problem, delivery: 'NOT_SENT', called: false };
  }
  return postTwilioMessage(options, buildSendForm(input, options.config));
}

/**
 * One POST of a message form to Twilio's Messages API and what its answer means (shared by WhatsApp and SMS). The caller has checked the
 * request itself; this checks the credentials, makes the call ONCE and classifies the outcome: surely not sent (Twilio refused it, or the call
 * was never made), may have been sent (a timeout, a dropped connection, a 5xx or an unreadable answer), or taken.
 */
export async function postTwilioMessage(
  options: TwilioPostOptions,
  formBody: string,
): Promise<Outcome<WhatsAppSendOutput>> {
  // Twilio looked at the request and refused it (called), or the adapter refused before it asked Twilio anything (not called).
  const refused = (f: Failure, called: boolean, vendorErrorCode?: string): Outcome<WhatsAppSendOutput> => ({
    ok: false,
    failure: f,
    delivery: 'NOT_SENT',
    called,
    ...(vendorErrorCode ? { vendorErrorCode } : {}),
  });
  const unknown = (f: Failure, vendorErrorCode?: string): Outcome<WhatsAppSendOutput> => ({
    ok: false,
    failure: f,
    delivery: 'UNKNOWN',
    called: true,
    ...(vendorErrorCode ? { vendorErrorCode } : {}),
  });
  const { config, credentials } = options;
  const auth = basicAuth(credentials);
  if (auth === null || !ACCOUNT_SID_PATTERN.test(credentials.accountSid as string)) {
    return refused(
      failure('INTERNAL_ERROR', 'The Twilio account credentials are not available in the vault.'),
      false,
    );
  }

  const url = `${(config.apiEndpoint ?? DEFAULT_TWILIO_API).replace(/\/+$/, '')}/2010-04-01/Accounts/${encodeURIComponent(credentials.accountSid as string)}/Messages.json`;
  let status: number;
  let text: string;
  try {
    const res = await options.fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        authorization: auth,
      },
      body: formBody,
      signal: AbortSignal.timeout(clampTimeout(config)),
      redirect: 'error',
    });
    status = res.status;
    text = await res.text();
  } catch (err) {
    // A timeout or a dropped connection: the message may or may not have been sent.
    return unknown(networkFailure(err));
  }

  if (status < 200 || status >= 300) {
    const f = httpFailure(status, 'Twilio');
    return isSurelyRefused(status)
      ? refused(f, true, vendorErrorCodeOf(text))
      : unknown(f, vendorErrorCodeOf(text));
  }

  const body = parseJsonObject(text);
  const sid = typeof body?.sid === 'string' ? body.sid : '';
  const vendorStatus = typeof body?.status === 'string' ? body.status.toLowerCase() : '';
  if (body === null || !/^[A-Za-z0-9]{10,64}$/.test(sid)) {
    // Twilio said 2xx but the answer cannot be read: the message was probably taken, so it is not "surely not sent".
    return unknown(unrecognized('send'));
  }
  if (vendorStatus === 'failed' || vendorStatus === 'undelivered' || vendorStatus === 'canceled') {
    return refused(
      failure('VALIDATION_ERROR', 'Twilio did not accept the message.', 422),
      true,
      vendorErrorCodeOf(text),
    );
  }
  if (vendorStatus === 'sent' || vendorStatus === 'delivered' || vendorStatus === 'read') {
    return { ok: true, value: { providerMessageId: sid, status: 'SENT' } };
  }
  if (['queued', 'accepted', 'sending', 'scheduled', 'receiving', 'received'].includes(vendorStatus)) {
    return { ok: true, value: { providerMessageId: sid, status: 'QUEUED' } };
  }
  return unknown(unrecognized('send status'));
}

// ── template approval ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
function templateStatusOf(word: string): TemplateProviderStatus | null {
  switch (word) {
    case 'unsubmitted':
      return 'NOT_SUBMITTED';
    case 'received':
    case 'pending':
      return 'PENDING';
    case 'approved':
      return 'APPROVED';
    case 'rejected':
    case 'paused':
    case 'disabled':
      return 'REJECTED';
    default:
      return null;
  }
}

export async function fetchTemplateApproval(
  options: CallOptions,
  input: Extract<WhatsAppAdapterInput, { kind: 'TEMPLATE_STATUS' }>,
): Promise<Outcome<WhatsAppStatusOutput>> {
  // A lookup sends nothing: `delivery` only says whether the request was made (UNKNOWN) or refused before it was (NOT_SENT).
  const refused = (f: Failure, called = false): Outcome<WhatsAppStatusOutput> => ({
    ok: false,
    failure: f,
    delivery: 'NOT_SENT',
    called,
  });
  const unknown = (f: Failure): Outcome<WhatsAppStatusOutput> => ({
    ok: false,
    failure: f,
    delivery: 'UNKNOWN',
    called: true,
  });
  const { config, credentials } = options;
  if (!SID_PATTERN.test(input.providerTemplateId)) {
    return refused(failure('VALIDATION_ERROR', 'The template has no usable provider template id.', 422));
  }
  const endpoint = config.contentApiEndpoint ?? DEFAULT_TWILIO_CONTENT_API;
  const problem = endpointProblem(endpoint);
  if (problem !== null) {
    return refused(
      failure(
        'VALIDATION_ERROR',
        `The WhatsApp connection is not usable: ${problem.replace('apiEndpoint', 'the content API endpoint')}.`,
        422,
      ),
    );
  }
  const auth = basicAuth(credentials);
  if (auth === null) {
    return refused(
      failure('INTERNAL_ERROR', 'The Twilio account credentials are not available in the vault.'),
    );
  }

  let status: number;
  let text: string;
  try {
    const res = await options.fetchImpl(
      `${endpoint.replace(/\/+$/, '')}/v1/Content/${encodeURIComponent(input.providerTemplateId)}/ApprovalRequests`,
      {
        method: 'GET',
        headers: { accept: 'application/json', authorization: auth },
        signal: AbortSignal.timeout(clampTimeout(config)),
        redirect: 'error',
      },
    );
    status = res.status;
    text = await res.text();
  } catch (err) {
    return unknown(networkFailure(err));
  }
  if (status === 404) {
    return refused(failure('NOT_FOUND', 'Twilio does not know this provider template id.', 404), true);
  }
  if (status < 200 || status >= 300) {
    return unknown(httpFailure(status, 'Twilio'));
  }
  const body = parseJsonObject(text);
  const whatsapp = body?.whatsapp;
  const record =
    whatsapp !== null && typeof whatsapp === 'object' && !Array.isArray(whatsapp)
      ? (whatsapp as Record<string, unknown>)
      : null;
  const word = typeof record?.status === 'string' ? record.status.trim().toLowerCase() : '';
  const mapped = templateStatusOf(word);
  if (mapped === null) return unknown(unrecognized('approval status'));
  const rejection = typeof record?.rejection_reason === 'string' ? record.rejection_reason.trim() : '';
  const reason = mapped === 'REJECTED' ? (rejection !== '' ? rejection : word).slice(0, 300) : null;
  return { ok: true, value: { status: mapped, reason } };
}

// ── callbacks ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The signature Twilio puts in X-Twilio-Signature for this URL and these POST parameters. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + (params[key] ?? ''), url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

/** Constant-time check of X-Twilio-Signature. A missing or malformed header is simply false. */
export function verifyTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | undefined,
): boolean {
  if (!authToken || !signature) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** Twilio's message status word as ours; null for a word this code does not know (it is acknowledged and ignored). */
export function mapTwilioMessageStatus(word: string): Exclude<MessageStatus, 'BLOCKED'> | null {
  switch (word.trim().toLowerCase()) {
    case 'queued':
    case 'accepted':
    case 'sending':
    case 'scheduled':
      return 'QUEUED';
    case 'sent':
      return 'SENT';
    case 'delivered':
      return 'DELIVERED';
    case 'read':
      return 'READ';
    case 'failed':
      return 'FAILED';
    case 'undelivered':
      return 'UNDELIVERED';
    default:
      return null;
  }
}

export type TwilioCallback =
  | {
      kind: 'RECEIPT';
      providerMessageId: string;
      status: Exclude<MessageStatus, 'BLOCKED'>;
      errorCode: string | null;
    }
  | { kind: 'REPLY'; providerMessageId: string; from: string; body: string }
  | { kind: 'IGNORED' };

/** Reads one callback's parameters. It trusts nothing: a field that is missing or not the expected shape makes the callback IGNORED. */
export function parseTwilioCallback(params: Record<string, string>): TwilioCallback {
  const sid = (params.MessageSid ?? params.SmsSid ?? '').trim();
  if (!/^[A-Za-z0-9]{10,64}$/.test(sid)) return { kind: 'IGNORED' };
  const statusWord = params.MessageStatus ?? params.SmsStatus;
  if (params.MessageStatus !== undefined) {
    const status = mapTwilioMessageStatus(params.MessageStatus);
    if (status === null) return { kind: 'IGNORED' };
    const code = (params.ErrorCode ?? '').trim();
    return {
      kind: 'RECEIPT',
      providerMessageId: sid,
      status,
      errorCode: /^\d{1,6}$/.test(code) ? code : null,
    };
  }
  const from = (params.From ?? '').replace(/^whatsapp:/i, '').trim();
  if (statusWord !== undefined && statusWord.toLowerCase() !== 'received') return { kind: 'IGNORED' };
  if (from === '' || params.Body === undefined) return { kind: 'IGNORED' };
  return { kind: 'REPLY', providerMessageId: sid, from, body: params.Body };
}
