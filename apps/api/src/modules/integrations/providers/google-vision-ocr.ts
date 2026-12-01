// apps/api/src/modules/integrations/providers/google-vision-ocr.ts
// Module 28: Integration Management (MOD-INT) — everything vendor-specific about reading the text of a document with Google Cloud Vision (P4-07):
// the request, the answer and what a failure means. The rest of the code knows none of these formats, so another reader (a KYC vendor's OCR, AWS
// Textract) is a new file like this one. The OCR vendor is an open plan decision; Vision is built first because a call is one JSON POST with a key.
//
// Data handling. The file goes to the vendor in the request and nowhere else. NO AADHAAR IMAGE is ever sent here: the documents module covers an
// Aadhaar card in its own process and never calls this capability for one. The text that comes back is returned to the caller and is not stored,
// logged or put in an error by anything in this file; a failure is described by a fixed sentence.
//
// ── ASSUMED VENDOR CONTRACT (read from Google's public documentation, NOT run against a Google Cloud project) ──────────────────────────
//   image    POST {apiEndpoint|https://vision.googleapis.com}/v1/images:annotate, JSON
//            { requests: [ { image: { content: <base64> }, features: [ { type: "DOCUMENT_TEXT_DETECTION" } ] } ] }
//            answer 200 { responses: [ { fullTextAnnotation?: { text }, error?: { code, message } } ] }. No text found: no fullTextAnnotation.
//            A per-image error comes back inside a 200 answer.
//   pdf      POST {...}/v1/files:annotate, JSON
//            { requests: [ { inputConfig: { mimeType: "application/pdf", content: <base64> }, features: [ ... ], pages: [1,2,3,4,5] } ] }
//            (synchronous, at most 5 pages) answer 200 { responses: [ { responses: [ { fullTextAnnotation?: { text } } ], error? } ] }.
//   auth     header x-goog-api-key: <key from the vault> (never in the URL, so it is not in a log of URLs).
//   errors   400 bad request or image; 403 key not allowed or API not enabled; 429 quota; 5xx unavailable.
// A read changes nothing at the vendor, so a gateway error or a timeout may be tried again (twice at most here, then the caller decides).
import {
  failure,
  endpointProblem,
  postJson,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  type FetchLike,
  type Failure,
} from './vendor-http';

export const DEFAULT_VISION_API = 'https://vision.googleapis.com';
/** The largest file a request carries (Vision accepts 20 MB of request; base64 adds a third). */
export const MAX_OCR_FILE_BYTES = 12 * 1024 * 1024;
/** The most text kept from one answer. A card or a statement page is far below it. */
const MAX_TEXT_CHARS = 200_000;

export interface VisionConfig {
  apiEndpoint?: string;
  timeoutMs?: number;
}

export interface OcrAdapterInput {
  kind: 'READ_TEXT';
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  /** The file, base64. */
  contentBase64: string;
  correlationId: string;
}

export type OcrReadOutcome =
  | { ok: true; text: string }
  | { ok: false; failure: Failure; outcome: 'NOT_READ' | 'UNKNOWN'; called: boolean };

export function validateVisionConfig(c: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (c.apiEndpoint !== undefined) {
    const problem = endpointProblem(c.apiEndpoint);
    if (problem !== null) errors.push(problem);
  }
  return errors;
}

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
const asObject = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** The text of one annotation response, or null when it has an error. No text found is an empty string. */
function textOf(response: Record<string, unknown> | null): string | null {
  if (!response || response.error) return null;
  const full = asObject(response.fullTextAnnotation);
  return typeof full?.text === 'string' ? full.text : '';
}

export async function readTextWithVision(
  options: { fetchImpl: FetchLike; config: VisionConfig; apiKey: string | undefined },
  input: OcrAdapterInput,
): Promise<OcrReadOutcome> {
  const { config, apiKey } = options;
  const refused = (f: Failure): OcrReadOutcome => ({
    ok: false,
    failure: f,
    outcome: 'NOT_READ',
    called: false,
  });
  if (!apiKey)
    return refused(failure('INTERNAL_ERROR', 'The text-reading provider key is not available in the vault.'));
  const base = endpointProblem(config.apiEndpoint ?? DEFAULT_VISION_API);
  if (base !== null) {
    return refused(
      failure(
        'VALIDATION_ERROR',
        `The text-reading connection is not usable: ${base.replace('apiEndpoint', 'the API endpoint')}.`,
        422,
      ),
    );
  }
  const approxBytes = Math.floor((input.contentBase64.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > MAX_OCR_FILE_BYTES) {
    return refused(failure('VALIDATION_ERROR', 'The file is empty or too large to read.', 422));
  }
  const timeoutMs =
    typeof config.timeoutMs === 'number' && config.timeoutMs >= 100 && config.timeoutMs <= MAX_TIMEOUT_MS
      ? config.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const root = (config.apiEndpoint ?? DEFAULT_VISION_API).replace(/\/+$/, '');
  const features = [{ type: 'DOCUMENT_TEXT_DETECTION' }];
  const pdf = input.mimeType === 'application/pdf';
  const request = pdf
    ? {
        inputConfig: { mimeType: 'application/pdf', content: input.contentBase64 },
        features,
        pages: [1, 2, 3, 4, 5],
      }
    : { image: { content: input.contentBase64 }, features };

  const answer = await postJson(
    {
      fetchImpl: options.fetchImpl,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      retryDelayMs: 300,
      vendor: 'The text-reading provider',
    },
    `${root}/v1/${pdf ? 'files' : 'images'}:annotate`,
    { 'x-goog-api-key': apiKey },
    { requests: [request] },
    timeoutMs,
    2,
  );
  if (!answer.ok) {
    // A 4xx is the vendor refusing this file or this key: known not read. A gateway error, a timeout, a network failure: unknown, try again.
    const status = answer.failure.httpStatus;
    const refusedByVendor = status !== undefined && status >= 400 && status < 500 && status !== 408;
    return {
      ok: false,
      failure: answer.failure,
      outcome: refusedByVendor ? 'NOT_READ' : 'UNKNOWN',
      called: true,
    };
  }
  const body = parseObject(answer.text);
  const first = asObject(Array.isArray(body?.responses) ? (body!.responses as unknown[])[0] : null);
  if (!first) {
    return {
      ok: false,
      failure: failure(
        'INTERNAL_ERROR',
        'The text-reading provider returned an answer this adapter does not recognise.',
      ),
      outcome: 'UNKNOWN',
      called: true,
    };
  }
  let text: string | null;
  if (pdf) {
    const pages = Array.isArray(first.responses) ? (first.responses as unknown[]) : null;
    if (!pages || first.error) text = null;
    else {
      const parts = pages.map((p) => textOf(asObject(p)));
      text = parts.some((p) => p === null) ? null : parts.join('\n\f\n');
    }
  } else {
    text = textOf(first);
  }
  if (text === null) {
    // The vendor answered, and said it could not read this file.
    return {
      ok: false,
      failure: failure('VALIDATION_ERROR', 'The text-reading provider could not read this file.', 422),
      outcome: 'NOT_READ',
      called: true,
    };
  }
  return { ok: true, text: text.slice(0, MAX_TEXT_CHARS) };
}
