// Typed API client (owner: Dev 1, UI-PLT-001). Sends the Supabase access token as Bearer, an Idempotency-Key on
// every POST (one key per logical submit, reused on retry), If-Match when a version is given, and parses the
// Contracts §6 error envelope into ApiError. On 401 STEP_UP_REQUIRED it asks the StepUpDialog for a TOTP code,
// refreshes the session and retries once. Screen owners call it through TanStack Query hooks.
import { ErrorEnvelope, type ErrorDetail } from '@dsa/contracts';
import { getSupabase } from '../auth/supabase';
import { getStoredAuthToken } from '../auth/token';
import { readConfig } from '../config';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly httpStatus: number,
    message: string,
    readonly correlationId?: string,
    readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiRequest {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  /** The ETag version the edit is based on; sent as If-Match. */
  version?: number;
  /** A raw If-Match value, for callers that hold the ETag string as the API sent it. */
  ifMatch?: string;
  /** Reuse the same key when retrying the same submit. Generated for POSTs when omitted. */
  idempotencyKey?: string;
  query?: Record<string, string | number | undefined>;
}

type StepUpHandler = () => Promise<boolean>;
let stepUpHandler: StepUpHandler | null = null;

/** The StepUpProvider registers the dialog here; the client calls it on 401 STEP_UP_REQUIRED. */
export function registerStepUpHandler(handler: StepUpHandler | null): void {
  stepUpHandler = handler;
}

type SessionExpiredHandler = () => void;
let sessionExpiredHandler: SessionExpiredHandler | null = null;

/** The AuthProvider registers here; the client calls it when the API rejects the session with 401. */
export function registerSessionExpiredHandler(handler: SessionExpiredHandler | null): void {
  sessionExpiredHandler = handler;
}

type StepUpRefusedHandler = () => void;
let stepUpRefusedHandler: StepUpRefusedHandler | null = null;

/** The app shell registers here to learn that a step-up was asked for and could not be given (see StepUpProvider). */
export function registerStepUpRefusedHandler(handler: StepUpRefusedHandler | null): void {
  stepUpRefusedHandler = handler;
}

export const newIdempotencyKey = () => crypto.randomUUID();

export async function apiFetch<T>(path: string, req: ApiRequest = {}): Promise<T> {
  return (await apiRequest<T>(path, req)).data;
}

/** Like apiFetch, and also returns the ETag the API sent (for the next If-Match). */
export async function apiRequest<T>(path: string, req: ApiRequest = {}): Promise<{ data: T; etag?: string }> {
  const method = req.method ?? 'GET';
  const key = req.idempotencyKey ?? (method === 'POST' ? newIdempotencyKey() : undefined);
  try {
    return await send<T>(path, { ...req, method, idempotencyKey: key });
  } catch (err) {
    // 401 other than a step-up request: the token has expired or was revoked. Sign the user out.
    if (
      err instanceof ApiError &&
      err.httpStatus === 401 &&
      err.code !== 'STEP_UP_REQUIRED' &&
      sessionExpiredHandler
    ) {
      sessionExpiredHandler();
    }
    if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED' && stepUpHandler) {
      if (await stepUpHandler()) return send<T>(path, { ...req, method, idempotencyKey: key });
      stepUpRefusedHandler?.();
    }
    throw err;
  }
}

async function send<T>(path: string, req: ApiRequest): Promise<{ data: T; etag?: string }> {
  const config = readConfig();
  if (!config.success) throw new ApiError('INTERNAL_ERROR', 0, 'Web configuration is invalid.');

  const { data } = await getSupabase().auth.getSession();
  const headers = new Headers({ Accept: 'application/json' });
  const token = data.session?.access_token ?? getStoredAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (req.headers) {
    for (const [k, v] of Object.entries(req.headers)) {
      headers.set(k, v);
    }
  }
  if (req.body !== undefined) headers.set('Content-Type', 'application/json');
  if (req.idempotencyKey) headers.set('Idempotency-Key', req.idempotencyKey);
  if (req.version !== undefined) headers.set('If-Match', `"${req.version}"`);
  else if (req.ifMatch) headers.set('If-Match', req.ifMatch);

  const url = new URL(`${config.data.VITE_API_BASE_URL}${path}`);
  for (const [k, v] of Object.entries(req.query ?? {}))
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: req.method,
      headers,
      body:
        req.body === undefined
          ? undefined
          : typeof req.body === 'string'
            ? req.body
            : JSON.stringify(req.body),
      // Never answer from the browser's HTTP cache: responses are per user, and a revalidated cached copy could be
      // the previous user's.
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('DEPENDENCY_UNAVAILABLE', 0, 'Cannot reach the API. Is it running (npm run dev)?');
  }

  const body: unknown = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) {
    const env = ErrorEnvelope.safeParse(body);
    if (env.success) {
      const e = env.data.error;
      throw new ApiError(e.code, e.httpStatus, e.message, e.correlationId, e.details ?? []);
    }
    // A partial envelope (a proxy or an older handler) still carries a code and message worth showing.
    const partial = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | undefined)
      ?.error;
    if (partial && typeof partial.code === 'string') {
      throw new ApiError(
        partial.code,
        res.status,
        typeof partial.message === 'string' ? partial.message : `Request failed (${res.status}).`,
        undefined,
        Array.isArray(partial.details) ? (partial.details as ErrorDetail[]) : [],
      );
    }
    throw new ApiError('INTERNAL_ERROR', res.status, `Request failed (${res.status}).`);
  }
  return { data: body as T, etag: res.headers?.get('ETag') ?? undefined };
}

/** Shown wherever the API refuses a request for lack of permission. */
export const ACCESS_DENIED_TEXT =
  "You don't have access to this. Ask your administrator to grant you the permission.";

/**
 * Shown when payouts, approvals and role changes are refused because the project's authenticator sign-in is off. It is a
 * FORBIDDEN too, but no permission is missing, so ACCESS_DENIED_TEXT would send the reader to the wrong fix.
 */
export const SECOND_FACTOR_OFF_TEXT =
  'This is switched off because authenticator-app sign-in is turned off for this system. Your permission is fine: an administrator has to turn that sign-in on first.';

/** Shown when the API refuses a request because the tenant does not have the module (MODULE_NOT_ENABLED). */
export const MODULE_NOT_ENABLED_TEXT =
  'This feature is not enabled for your organisation. Ask your administrator if you need it.';

/**
 * Shown when a save is refused because someone changed the record first (VERSION_CONFLICT, 409). The API's own text ("ETag mismatch") is
 * technical (manual test report 2026-12-02, DEF-18).
 */
export const VERSION_CONFLICT_TEXT =
  'Someone else changed this record while you had it open. Reload the page to see their change, then try again.';

/** The lead state machine's refusal of a step that no longer applies, e.g. "Cannot execute T-LEAD-02 from state 'QUALIFIED'. …". */
const STALE_LEAD_STEP = /^Cannot execute T-LEAD-\d+ from (?:terminal\/closed )?state '([A-Z_]+)'/;

/** A step refused because the lead moved on in another tab or by another person (re-test 2026-12-02, LEAD-11). */
export const staleLeadStepText = (state: string): string =>
  `This lead is now ${state.replace(/_/g, ' ').toLowerCase()}, so that step no longer applies. Reload the page to see the latest.`;

/** The message a person reads for an API error code and message: plain words for the codes that have them, otherwise the API's message. */
export function plainErrorMessage(code: string, message: string): string {
  // The wording is the API's, in apps/api/src/http/financial-step-up.ts.
  if (code === 'FORBIDDEN') {
    return message.includes('the project has no second factor') ? SECOND_FACTOR_OFF_TEXT : ACCESS_DENIED_TEXT;
  }
  if (code === 'MODULE_NOT_ENABLED') return MODULE_NOT_ENABLED_TEXT;
  if (code === 'VERSION_CONFLICT') return VERSION_CONFLICT_TEXT;
  const stale = code === 'INVALID_TRANSITION' ? STALE_LEAD_STEP.exec(message) : null;
  if (stale) return staleLeadStepText(stale[1]!);
  return message;
}

/** True for the plain texts that mean "the record changed: reload" (the screen then offers a Refresh). */
export function isStaleRecordText(text: string): boolean {
  return (
    text === VERSION_CONFLICT_TEXT || /^This lead is now .+ Reload the page to see the latest\.$/.test(text)
  );
}

/** An error carrying an API code, from the shared client or from a feature's own ApiError class. */
const coded = (err: unknown): err is { code: string; message: string } =>
  err instanceof Error && typeof (err as { code?: unknown }).code === 'string';

const INTERNAL_CLASS_PATTERNS = [
  /System\.(Xml|IO|Data|Web|Net|Collections|Runtime|Threading|Security)/i,
  /XmlElement/i,
  /NullReferenceException|InvalidOperationException|ArgumentNullException/i,
  /\[object\s+Object\]/i,
];

function sanitizeErrorMessage(msg: string): string {
  if (INTERNAL_CLASS_PATTERNS.some((p) => p.test(msg))) {
    return 'An unexpected error occurred.';
  }
  return msg;
}

/** A readable message for an error, including field details from VALIDATION_ERROR. */
export function errorText(err: unknown): string {
  if (!(err instanceof ApiError)) {
    // A feature's own ApiError (leads, tasks, customers) carries the code too: the same plain words apply to it.
    if (coded(err)) return sanitizeErrorMessage(plainErrorMessage(err.code, err.message));
    const raw = err instanceof Error ? err.message : 'Something went wrong.';
    return sanitizeErrorMessage(raw);
  }
  // FORBIDDEN, MODULE_NOT_ENABLED (a plan matter, not the user's permission), VERSION_CONFLICT and a stale lead step get plain words.
  const plain = plainErrorMessage(err.code, err.message);
  if (plain !== err.message) return plain;
  const rawMsg = sanitizeErrorMessage(err.message);
  // An issue code (REQUIRED, NEEDS_LANGUAGE) reads as words; a message keeps its case, so a pattern like ^[A-Z0-9_-] stays right.
  const issueText = (issue: string) =>
    /^[A-Z0-9_]+$/.test(issue) ? issue.toLowerCase().replace(/_/g, ' ') : issue;
  const fields = err.details.filter((d) => d.field).map((d) => `${d.field}: ${issueText(d.issue)}`);
  const ref = err.correlationId ? ` (ref ${err.correlationId})` : '';
  return `${rawMsg}${fields.length ? ` — ${fields.join(', ')}` : ''}${ref}`;
}

/** Opens a streaming response (server-sent events) with the session token; the caller reads res.body. */
export async function apiStream(path: string, signal: AbortSignal): Promise<Response> {
  const config = readConfig();
  if (!config.success) throw new ApiError('INTERNAL_ERROR', 0, 'Web configuration is invalid.');
  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError('UNAUTHENTICATED', 401, 'Not signed in.');
  const res = await fetch(`${config.data.VITE_API_BASE_URL}${path}`, {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal,
  });
  if (!res.ok) {
    // Keep the API's own code (UNAUTHENTICATED, STEP_UP_REQUIRED, FORBIDDEN) so the caller can tell a refusal from an outage.
    const env = ErrorEnvelope.safeParse(await res.json().catch(() => undefined));
    if (env.success) {
      const e = env.data.error;
      throw new ApiError(e.code, e.httpStatus, e.message, e.correlationId, e.details ?? []);
    }
    throw new ApiError('INTERNAL_ERROR', res.status, `Stream failed (${res.status}).`);
  }
  return res;
}

/** A file the API sends (a pack, an export): its bytes, the name the API gave it, and its content type. Nothing is saved. */
export async function apiFetchFile(
  path: string,
): Promise<{ blob: Blob; filename: string | null; contentType: string }> {
  const config = readConfig();
  if (!config.success) throw new ApiError('INTERNAL_ERROR', 0, 'Web configuration is invalid.');

  const { data } = await getSupabase().auth.getSession();
  const token = data.session?.access_token;
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const url = path.startsWith('http') ? new URL(path) : new URL(`${config.data.VITE_API_BASE_URL}${path}`);
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const env = ErrorEnvelope.safeParse(body);
    if (env.success) {
      throw new ApiError(env.data.error.code, env.data.error.httpStatus, env.data.error.message);
    }
    throw new ApiError('INTERNAL_ERROR', res.status, `Download failed (${res.status})`);
  }

  let filename: string | null = null;
  const disposition = res.headers.get('content-disposition');
  if (disposition && disposition.includes('filename=')) {
    const match = /filename=["']?([^"';]+)["']?/.exec(disposition);
    if (match?.[1]) filename = match[1];
  }

  return { blob: await res.blob(), filename, contentType: res.headers.get('content-type') ?? '' };
}

/** Saves bytes the browser already holds as a file the user can open. */
export function saveBlob(blob: Blob, filename: string): void {
  const blobUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export async function apiDownload(path: string, defaultFilename: string): Promise<void> {
  const file = await apiFetchFile(path);
  saveBlob(file.blob, file.filename ?? defaultFilename);
}
