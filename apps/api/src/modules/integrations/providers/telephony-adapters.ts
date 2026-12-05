// apps/api/src/modules/integrations/providers/telephony-adapters.ts — owner: Bhushan (P4-14, guest work in MOD-INT; folder owner Prathamesh
// told). The two TELEPHONY.CALL adapters. The vendor is an open decision (Exotel, Knowlarity or Ozonetel), so this file fixes what every such
// vendor has and adds Exotel first:
//   BRIDGE     ring the agent's phone, then the customer; the vendor's call id comes back.
//   RECORDING  the bytes of a recording the vendor kept, read with the connection's credentials.
//   callback   the vendor reports the call (status, times, duration, recording) and missed calls or IVR choices.
//
// Signatures. Exotel does not sign its callbacks, so the callback URL carries ours: sig = HMAC-SHA256(secret, connectionId + '.' + callId) for
// a call we placed, and HMAC-SHA256(secret, connectionId + '.' + 'INBOUND') for the missed-call and IVR URL an administrator pastes into the
// Exotel flow. The simulated provider signs the body itself (X-Telephony-Signature: v1=HMAC(secret, timestamp + '.' + raw body), within five
// minutes). A callback that does not verify is never parsed.
//
// Data handling. Numbers go to the vendor in the request only. Nothing here logs, and no error message or result carries a number back,
// except the caller's number of a missed call or an IVR event, which the lead that call creates needs.
//
// Production. MOCK_TELEPHONY is `simulated`: the registry refuses it under NODE_ENV=production and for PRODUCTION connections, and it refuses
// on its own too.
import crypto from 'node:crypto';
import {
  E164_PATTERN,
  TELEPHONY_CAPABILITY,
  type AdapterResult,
  type HealthCheckResult,
  type IntegrationEnvironment,
  type TelephonyCallStatus,
  type TelephonyCallbackEvent,
  type TelephonyCallbackInput,
} from '@dsa/contracts';
import { normalizeExternalError, type AdapterCallContext, type BaseAdapter } from '../adapter';
import type { ResolvedCredentials } from '../vault-port';

export const EXOTEL_PROVIDER = 'EXOTEL';
export const MOCK_TELEPHONY_PROVIDER = 'MOCK_TELEPHONY';
const MAX_SKEW_SECONDS = 300;
const INBOUND = 'INBOUND';

export type TelephonyAdapterInput =
  | {
      action: 'BRIDGE';
      callId: string;
      agentNumber: string;
      customerNumber: string;
      record: boolean;
      /** Full https URL with our signature in its query string; empty for a provider that signs its own callbacks. */
      statusCallbackUrl: string;
    }
  | { action: 'RECORDING'; recordingRef: string };

export type TelephonyAdapterOutput =
  { providerCallId: string } | { contentType: string; contentBase64: string };

/** What the telephony port needs from an adapter beyond BaseAdapter. */
export interface TelephonyAdapter extends BaseAdapter {
  /** The query string the callback URL of a call we place carries (Exotel), or {} when the provider signs its own callbacks. */
  callbackQuery(secret: string, connectionId: string, callId: string): Record<string, string>;
  /** The event a verified callback reports, or null when the signature does not verify or the body is not one we understand. */
  parseCallback(
    secret: string,
    connectionId: string,
    input: TelephonyCallbackInput,
  ): TelephonyCallbackEvent | null;
}

export const isTelephonyAdapter = (a: BaseAdapter | undefined): a is TelephonyAdapter =>
  !!a &&
  a.supportedCapabilities.includes(TELEPHONY_CAPABILITY) &&
  typeof (a as TelephonyAdapter).parseCallback === 'function';

/** The secret callbacks are signed with: a dedicated callback secret when the vault holds one, else the API token. */
export function callbackSecretOf(credentials: ResolvedCredentials): string | null {
  return credentials.metadata?.callbackSecret ?? credentials.authToken ?? credentials.apiSecret ?? null;
}

const hmacHex = (secret: string, data: string) =>
  crypto.createHmac('sha256', secret).update(data).digest('hex');

const sameHex = (given: string | undefined, expected: string): boolean => {
  if (!given || !/^[0-9a-f]{64}$/.test(given)) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
};

/** URL signature for Exotel callbacks (see the file header). */
export const urlSignature = (secret: string, connectionId: string, callIdOrInbound: string) =>
  hmacHex(secret, `${connectionId}.${callIdOrInbound}`);

/** The callback URL an administrator pastes into the Exotel flow for missed calls and IVR choices. */
export const inboundCallbackQuery = (secret: string, connectionId: string) => ({
  kind: INBOUND,
  sig: urlSignature(secret, connectionId, INBOUND),
});

const CALL_ID = /^tcl_[0-9A-HJKMNP-TV-Z]{26}$/;
const PROVIDER_CALL_ID = /^[A-Za-z0-9._:-]{1,200}$/;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** Exotel writes local Indian time without a zone ("2026-12-04 10:00:00"); an ISO time with a zone is taken as it is. */
function istTime(v: unknown): Date | null {
  const s = str(v);
  if (!s) return null;
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(s);
  const d = local ? new Date(`${local[1]}T${local[2]}+05:30`) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

const seconds = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,6}$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 86_400 ? n : null;
};

/** An Indian number as Exotel sends it ("09800000001", "9800000001", "+919800000001") in E.164, or null. */
export function toE164India(v: unknown): string | null {
  const s = str(v)?.replace(/[\s-]/g, '');
  if (!s) return null;
  if (E164_PATTERN.test(s)) return s;
  const d = s.replace(/^0+/, '');
  if (/^[6-9]\d{9}$/.test(d)) return `+91${d}`;
  if (/^91[6-9]\d{9}$/.test(d)) return `+${d}`;
  return null;
}

const EXOTEL_STATUS: Record<string, TelephonyCallStatus> = {
  queued: 'INITIATED',
  ringing: 'RINGING',
  'in-progress': 'IN_PROGRESS',
  completed: 'COMPLETED',
  busy: 'BUSY',
  'no-answer': 'NO_ANSWER',
  failed: 'FAILED',
  canceled: 'CANCELLED',
  cancelled: 'CANCELLED',
};

const fields = (input: TelephonyCallbackInput): Record<string, unknown> => {
  const body =
    input.body && typeof input.body === 'object' && !Array.isArray(input.body)
      ? (input.body as Record<string, unknown>)
      : {};
  return { ...input.query, ...body };
};

const result = <T>(
  provider: string,
  capability: string,
  started: number,
  environment: IntegrationEnvironment | undefined,
  body:
    | { success: true; data: T }
    | { success: false; error: { code: string; message: string; retryable: boolean } },
): AdapterResult<T> => ({
  ...body,
  metadata: { provider, capability, environment: environment ?? 'SANDBOX', durationMs: Date.now() - started },
});

export type TelephonyFetch = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
    redirect: 'error';
  },
) => Promise<{
  status: number;
  headers?: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface ExotelConfig {
  /** api.exotel.com (Singapore) or api.in.exotel.com (Mumbai). */
  subdomain?: string;
  /** The ExoPhone shown to the customer. */
  callerId?: string;
  /** Where Exotel reaches this API, https, without a path: the callback path is added to it. */
  callbackBaseUrl?: string;
  timeoutMs?: number;
}

const EXOTEL_HOSTS = new Set(['api.exotel.com', 'api.in.exotel.com']);
/** A recording is fetched only from Exotel's own hosts: the reference comes from a callback, and must never point the API anywhere else. */
const RECORDING_HOST = /(^|\.)exotel\.(com|in)$/;

export class ExotelTelephonyAdapter implements TelephonyAdapter {
  readonly providerId = EXOTEL_PROVIDER;
  readonly supportedCapabilities = [TELEPHONY_CAPABILITY] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX', 'PRODUCTION'];
  private readonly fetchImpl: TelephonyFetch;

  constructor(options: { fetchImpl?: TelephonyFetch } = {}) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
    if (!config || typeof config !== 'object')
      return { valid: false, errors: ['Configuration must be an object'] };
    const c = config as ExotelConfig;
    const errors: string[] = [];
    if (c.subdomain !== undefined && !EXOTEL_HOSTS.has(c.subdomain))
      errors.push('subdomain must be api.exotel.com or api.in.exotel.com');
    if (!toE164India(c.callerId)) errors.push('callerId must be the ExoPhone number');
    if (typeof c.callbackBaseUrl !== 'string' || !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(c.callbackBaseUrl))
      errors.push('callbackBaseUrl must be an https origin such as https://api.example.in');
    return { valid: errors.length === 0, errors: errors.length ? errors : undefined };
  }

  async checkHealth(config: ExotelConfig): Promise<HealthCheckResult> {
    const v = this.validateConfig(config);
    return {
      healthy: v.valid,
      latencyMs: 0,
      message: v.valid ? 'Configuration is complete.' : (v.errors ?? []).join('; '),
      checkedAt: new Date().toISOString(),
      statusCode: v.valid ? 200 : 422,
    };
  }

  callbackQuery(secret: string, connectionId: string, callId: string): Record<string, string> {
    return { callId, sig: urlSignature(secret, connectionId, callId) };
  }

  parseCallback(
    secret: string,
    connectionId: string,
    input: TelephonyCallbackInput,
  ): TelephonyCallbackEvent | null {
    const f = fields(input);
    const sig = str(input.query.sig) ?? undefined;
    const inbound = input.query.kind === INBOUND;
    const callId = inbound ? null : str(input.query.callId);
    if (!inbound && (!callId || !CALL_ID.test(callId))) return null;
    if (!sameHex(sig, urlSignature(secret, connectionId, inbound ? INBOUND : callId!))) return null;

    const providerCallId = str(f.CallSid);
    if (!providerCallId || !PROVIDER_CALL_ID.test(providerCallId)) return null;
    const digits = str(f.digits)?.replace(/"/g, '') ?? null;
    if (inbound) {
      const from = toE164India(f.CallFrom ?? f.From);
      if (!from) return null;
      const ivrChoice = digits && /^\d{1,4}$/.test(digits) ? digits : null;
      return {
        eventId: `${providerCallId}:${ivrChoice ? 'IVR' : 'MISSED'}`,
        kind: ivrChoice ? 'IVR' : 'MISSED_CALL',
        providerCallId,
        callId: null,
        status: 'NO_ANSWER',
        startedAt: istTime(f.StartTime ?? f.Created),
        answeredAt: null,
        endedAt: istTime(f.EndTime),
        durationSeconds: null,
        recordingRef: null,
        fromNumber: from,
        ivrChoice,
      };
    }
    const status = EXOTEL_STATUS[String(f.Status ?? f.CallStatus ?? '').toLowerCase()];
    if (!status) return null;
    const recording = str(f.RecordingUrl);
    const duration = seconds(f.ConversationDuration ?? f.DialCallDuration);
    const started = istTime(f.StartTime ?? f.DateCreated);
    return {
      // Exotel sends one terminal callback per call; its status makes a repeat of the same event recognisable.
      eventId: `${providerCallId}:${status}`,
      kind: 'CALL_STATUS',
      providerCallId,
      callId,
      status,
      startedAt: started,
      answeredAt: status === 'COMPLETED' && duration ? started : null,
      endedAt: istTime(f.EndTime ?? f.DateUpdated),
      durationSeconds: duration,
      recordingRef: recording && recording.length <= 2000 ? recording : null,
      fromNumber: null,
      ivrChoice: null,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: Record<string, unknown>,
    credentials: ResolvedCredentials,
    metadata: AdapterCallContext,
  ): Promise<AdapterResult<TOutput>> {
    const started = Date.now();
    const done = (b: Parameters<typeof result<TelephonyAdapterOutput>>[4]) =>
      result(EXOTEL_PROVIDER, capability, started, metadata.environment, b) as AdapterResult<TOutput>;
    const fail = (code: string, message: string, retryable = false) =>
      done({ success: false, error: { code, message, retryable } });
    const c = config as ExotelConfig;
    const sid = credentials.accountSid;
    const key = credentials.apiKey;
    const token = credentials.authToken;
    if (!sid || !key || !token) return fail('INTEGRATION_ERROR', 'The Exotel credentials are incomplete.');
    const auth = `Basic ${Buffer.from(`${key}:${token}`).toString('base64')}`;
    const timeout = AbortSignal.timeout(
      typeof c.timeoutMs === 'number' ? Math.min(Math.max(c.timeoutMs, 1000), 30_000) : 10_000,
    );
    const op = input as unknown as TelephonyAdapterInput;
    try {
      if (op.action === 'BRIDGE') {
        const host = c.subdomain && EXOTEL_HOSTS.has(c.subdomain) ? c.subdomain : 'api.exotel.com';
        const callerId = toE164India(c.callerId);
        if (!callerId || !op.statusCallbackUrl)
          return fail('INTEGRATION_ERROR', 'The Exotel connection is not configured.');
        const form = new URLSearchParams({
          From: op.agentNumber,
          To: op.customerNumber,
          CallerId: callerId,
          Record: op.record ? 'true' : 'false',
          StatusCallback: op.statusCallbackUrl,
          'StatusCallbackEvents[0]': 'terminal',
          StatusCallbackContentType: 'application/json',
          CustomField: op.callId,
        });
        const res = await this.fetchImpl(
          `https://${host}/v1/Accounts/${encodeURIComponent(sid)}/Calls/connect.json`,
          {
            method: 'POST',
            headers: {
              authorization: auth,
              'content-type': 'application/x-www-form-urlencoded',
              accept: 'application/json',
            },
            body: form.toString(),
            signal: timeout,
            redirect: 'error',
          },
        );
        const text = await res.text();
        if (res.status < 200 || res.status >= 300) {
          const retryable = res.status === 429 || res.status >= 500;
          return fail(
            retryable ? 'DEPENDENCY_UNAVAILABLE' : 'INTEGRATION_ERROR',
            `Exotel refused the call (HTTP ${res.status}).`,
            retryable,
          );
        }
        let callSid: string | null = null;
        try {
          callSid = str((JSON.parse(text) as { Call?: { Sid?: unknown } }).Call?.Sid);
        } catch {
          callSid = null;
        }
        if (!callSid || !PROVIDER_CALL_ID.test(callSid))
          return fail('INTEGRATION_ERROR', 'Exotel answered without a call id.');
        return done({ success: true, data: { providerCallId: callSid } });
      }
      if (op.action === 'RECORDING') {
        let url: URL;
        try {
          url = new URL(op.recordingRef);
        } catch {
          return fail('INTEGRATION_ERROR', 'The recording reference is not a URL.');
        }
        if (url.protocol !== 'https:' || !RECORDING_HOST.test(url.hostname))
          return fail('INTEGRATION_ERROR', 'The recording is not on an Exotel host.');
        const res = await this.fetchImpl(url.toString(), {
          method: 'GET',
          headers: { authorization: auth },
          signal: timeout,
          redirect: 'error',
        });
        if (res.status < 200 || res.status >= 300)
          return fail(
            'DEPENDENCY_UNAVAILABLE',
            `Exotel did not return the recording (HTTP ${res.status}).`,
            res.status >= 500,
          );
        const buf = Buffer.from(await res.arrayBuffer());
        const contentType = res.headers?.get('content-type') ?? 'audio/mpeg';
        return done({
          success: true,
          data: {
            contentType: /^audio\/[a-z0-9.+-]+$/i.test(contentType) ? contentType : 'audio/mpeg',
            contentBase64: buf.toString('base64'),
          },
        });
      }
      return fail('VALIDATION_ERROR', 'Unknown telephony action.');
    } catch (err) {
      const n = normalizeExternalError(err);
      return fail(n.code, n.message, n.retryable);
    }
  }
}

/** A one-second silent WAV, the simulated provider's recording. */
function silentWav(): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(rate);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate, 28);
  h.writeUInt16LE(1, 32);
  h.writeUInt16LE(8, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data.fill(128)]);
}

/** The simulated provider's callback, signed: for local runs and tests. */
export function buildMockTelephonyCallback(
  secret: string,
  event: Record<string, unknown>,
  nowSeconds = Math.floor(Date.now() / 1000),
): { headers: Record<string, string>; rawBody: Buffer } {
  const rawBody = Buffer.from(JSON.stringify(event));
  const ts = String(nowSeconds);
  const sig = `v1=${crypto.createHmac('sha256', secret).update(`${ts}.`).update(rawBody).digest('hex')}`;
  return { headers: { 'x-telephony-timestamp': ts, 'x-telephony-signature': sig }, rawBody };
}

const MOCK_STATUSES = new Set<string>([
  'INITIATED',
  'RINGING',
  'IN_PROGRESS',
  'COMPLETED',
  'NO_ANSWER',
  'BUSY',
  'FAILED',
  'CANCELLED',
]);

export class MockTelephonyAdapter implements TelephonyAdapter {
  readonly providerId = MOCK_TELEPHONY_PROVIDER;
  readonly supportedCapabilities = [TELEPHONY_CAPABILITY] as const;
  readonly supportedEnvironments: readonly IntegrationEnvironment[] = ['SANDBOX'];
  readonly simulated = true;

  constructor(private readonly nodeEnv: () => string | undefined = () => process.env.NODE_ENV) {}

  validateConfig(): { valid: boolean; errors?: string[] } {
    return { valid: true };
  }

  async checkHealth(): Promise<HealthCheckResult> {
    return {
      healthy: true,
      latencyMs: 0,
      message: 'Simulated telephony.',
      checkedAt: new Date().toISOString(),
      statusCode: 200,
    };
  }

  callbackQuery(): Record<string, string> {
    return {};
  }

  parseCallback(
    secret: string,
    _connectionId: string,
    input: TelephonyCallbackInput,
  ): TelephonyCallbackEvent | null {
    if (this.nodeEnv() === 'production') return null;
    const ts = input.headers['x-telephony-timestamp'] ?? '';
    const sig = input.headers['x-telephony-signature'] ?? '';
    if (!/^\d{9,11}$/.test(ts) || Math.abs(input.nowSeconds - Number(ts)) > MAX_SKEW_SECONDS) return null;
    const expected = `v1=${crypto.createHmac('sha256', secret).update(`${ts}.`).update(input.rawBody).digest('hex')}`;
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
      return null;
    const f = fields({ ...input, query: {} });
    const eventId = str(f.eventId);
    const providerCallId = str(f.providerCallId);
    const kind = f.kind === 'MISSED_CALL' || f.kind === 'IVR' ? f.kind : 'CALL_STATUS';
    const status = String(f.status ?? (kind === 'CALL_STATUS' ? '' : 'NO_ANSWER'));
    if (
      !eventId ||
      eventId.length > 200 ||
      !providerCallId ||
      !PROVIDER_CALL_ID.test(providerCallId) ||
      !MOCK_STATUSES.has(status)
    )
      return null;
    const callId = str(f.callId);
    if (kind === 'CALL_STATUS' && (!callId || !CALL_ID.test(callId))) return null;
    const from = kind === 'CALL_STATUS' ? null : toE164India(f.fromNumber);
    if (kind !== 'CALL_STATUS' && !from) return null;
    const ivr = str(f.ivrChoice);
    const recordingRef = str(f.recordingRef);
    return {
      eventId,
      kind,
      providerCallId,
      callId: kind === 'CALL_STATUS' ? callId : null,
      status: status as TelephonyCallStatus,
      startedAt: istTime(f.startedAt),
      answeredAt: istTime(f.answeredAt),
      endedAt: istTime(f.endedAt),
      durationSeconds: seconds(f.durationSeconds),
      recordingRef:
        recordingRef && /^mock-rec:[A-Za-z0-9_-]{1,100}$/.test(recordingRef) ? recordingRef : null,
      fromNumber: from,
      ivrChoice: kind === 'IVR' && ivr && /^\d{1,4}$/.test(ivr) ? ivr : null,
    };
  }

  async execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    _config: Record<string, unknown>,
    _credentials: ResolvedCredentials,
    metadata: AdapterCallContext,
  ): Promise<AdapterResult<TOutput>> {
    const started = Date.now();
    const done = (b: Parameters<typeof result<TelephonyAdapterOutput>>[4]) =>
      result(MOCK_TELEPHONY_PROVIDER, capability, started, metadata.environment, b) as AdapterResult<TOutput>;
    if (this.nodeEnv() === 'production' || metadata.environment === 'PRODUCTION')
      return done({
        success: false,
        error: {
          code: 'INTEGRATION_ERROR',
          message: 'The simulated telephony provider is not allowed in production.',
          retryable: false,
        },
      });
    const op = input as unknown as TelephonyAdapterInput;
    if (op.action === 'BRIDGE') {
      // A number ending in 0000 stands for a vendor that refuses the call, so the failure path can be tried locally.
      if (op.customerNumber.endsWith('0000'))
        return done({
          success: false,
          error: {
            code: 'INTEGRATION_ERROR',
            message: 'The simulated provider refused the call.',
            retryable: false,
          },
        });
      return done({ success: true, data: { providerCallId: `mock_${op.callId}` } });
    }
    if (op.action === 'RECORDING') {
      if (!/^mock-rec:[A-Za-z0-9_-]{1,100}$/.test(op.recordingRef))
        return done({
          success: false,
          error: { code: 'NOT_FOUND', message: 'No such recording.', retryable: false },
        });
      return done({
        success: true,
        data: { contentType: 'audio/wav', contentBase64: silentWav().toString('base64') },
      });
    }
    return done({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Unknown telephony action.', retryable: false },
    });
  }
}
