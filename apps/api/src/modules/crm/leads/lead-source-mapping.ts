// apps/api/src/modules/crm/leads/lead-source-mapping.ts — owner: Bhushan (task P4-02 of the multi-lender plan; migration 0114).
// The pure part of a lead-source connector, with no I/O so every rule is unit-tested (TEST-LSC-*):
//   verifyProviderCall    did the provider sign this call (per-provider scheme, see LEAD_SOURCE_SIGNATURE_HELP)
//   extractProviderFields the provider's event id and its form fields, flattened to name -> text
//   mapLeadFields         the connector's mapping and defaults applied: a lead create input, or the errors (field and issue, never a
//                         value); an optional field that cannot be read is dropped with a warning instead of losing the lead
//   maskedFields          what is kept of the event: names, mobile and e-mail masked, values of unmapped fields not kept
import crypto from 'node:crypto';
import {
  freeTextNoS3,
  LEAD_SOURCE_FOR_PROVIDER,
  PREFERRED_LANGUAGES,
  type LeadFieldMappingEntry,
  type LeadFieldTarget,
  type LeadSourceEventError,
  type LeadSourceProvider,
} from '@dsa/contracts';
import type { CreateLeadInput } from './types';

export const MAX_SKEW_SECONDS = 300;
const MAX_FIELDS = 100;
const MAX_VALUE_LENGTH = 500;

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const hmacHex = (secret: string, ...parts: (string | Buffer)[]) => {
  const h = crypto.createHmac('sha256', secret);
  for (const p of parts) h.update(p);
  return h.digest('hex');
};

export interface ProviderCall {
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
  body: unknown;
  nowSeconds: number;
}

/** True only when the call carries a valid signature for this provider and secret. Never throws. */
export function verifyProviderCall(
  provider: LeadSourceProvider,
  secret: string,
  call: ProviderCall,
): boolean {
  try {
    if (provider === 'FACEBOOK') {
      const given = call.headers['x-hub-signature-256'] ?? '';
      return given.length > 0 && safeEqual(given, `sha256=${hmacHex(secret, call.rawBody)}`);
    }
    if (provider === 'GOOGLE_ADS') {
      const key = (call.body as { google_key?: unknown } | null)?.google_key;
      return typeof key === 'string' && key.length > 0 && safeEqual(key, secret);
    }
    const ts = call.headers['x-webhook-timestamp'] ?? '';
    const signature = call.headers['x-webhook-signature'] ?? '';
    if (!/^\d{9,11}$/.test(ts) || !signature) return false;
    if (Math.abs(call.nowSeconds - Number(ts)) > MAX_SKEW_SECONDS) return false;
    return safeEqual(signature, `v1=${hmacHex(secret, `${ts}.`, call.rawBody)}`);
  } catch {
    return false;
  }
}

const text = (v: unknown): string | null => {
  if (typeof v === 'string') return v.trim().slice(0, MAX_VALUE_LENGTH);
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v) && v.length > 0) return text(v[0]);
  return null;
};

export interface ProviderEvent {
  /** The provider's id for the event; for a provider that sends none, a hash of the body (the same body twice is one event). */
  eventId: string;
  fields: Record<string, string>;
  /** A provider's own test event (Google's "send test data"): kept, never made a lead. */
  isTest: boolean;
}

/** The event id and the form fields of a verified call. */
export function extractProviderFields(
  provider: LeadSourceProvider,
  call: Pick<ProviderCall, 'headers' | 'body' | 'rawBody'>,
): ProviderEvent {
  const fields: Record<string, string> = {};
  const put = (k: unknown, v: unknown) => {
    if (typeof k !== 'string' || !k || Object.keys(fields).length >= MAX_FIELDS) return;
    const t = text(v);
    if (t !== null && t !== '') fields[k.slice(0, 80)] = t;
  };
  const body = (call.body && typeof call.body === 'object' ? call.body : {}) as Record<string, unknown>;
  let eventId: string | null = null;
  let isTest = false;

  if (provider === 'FACEBOOK') {
    // The retrieved lead ({ id | leadgen_id, field_data: [{ name, values }] }) or the change notification shape.
    const change = (body.entry as { changes?: { value?: Record<string, unknown> }[] }[] | undefined)?.[0]
      ?.changes?.[0]?.value;
    const lead = change ?? body;
    eventId = text(lead.leadgen_id) ?? text(lead.id);
    for (const f of (lead.field_data as { name?: unknown; values?: unknown }[] | undefined) ?? [])
      put(f?.name, f?.values);
    for (const k of ['ad_id', 'form_id', 'campaign_name', 'ad_name', 'adset_name']) put(k, lead[k]);
  } else if (provider === 'GOOGLE_ADS') {
    eventId = text(body.lead_id);
    isTest = body.is_test === true;
    for (const c of (body.user_column_data as
      { column_id?: unknown; string_value?: unknown }[] | undefined) ?? [])
      put(c?.column_id, c?.string_value);
    for (const k of ['campaign_id', 'adgroup_id', 'form_id', 'gcl_id']) put(k, body[k]);
  } else {
    eventId = call.headers['x-webhook-id'] ?? text(body.leadid) ?? text(body.lead_id) ?? text(body.id);
    for (const [k, v] of Object.entries(body)) if (typeof v !== 'object' || Array.isArray(v)) put(k, v);
  }
  // Nothing from the request becomes an id we store unless it is plain; otherwise the body's hash stands in.
  const plain = eventId && /^[A-Za-z0-9._:-]{1,200}$/.test(eventId) ? eventId : null;
  return {
    eventId: plain ?? `sha256:${crypto.createHash('sha256').update(call.rawBody).digest('hex')}`,
    fields,
    isTest,
  };
}

const PRODUCT_WORDS: [RegExp, string][] = [
  [/^(pl|personal)/i, 'PL'],
  [/^(bl|business)/i, 'BL'],
  [/^msme|^sme/i, 'MSME'],
  [/^lap$|against\s+property|property\s+loan|mortgage/i, 'LAP'],
  [/^(hl|home|housing)/i, 'HL'],
  [/^(vl|vehicle|car|auto|two.?wheeler|bike)/i, 'VL'],
  [/^(gl|gold)/i, 'GL'],
  [/^(el|education|student)/i, 'EL'],
  [/^other/i, 'OTHER'],
];

/** "Personal Loan", "personal_loan", "PL" -> PL; null when unrecognised. */
export function productFromText(value: string): string | null {
  const v = value.trim();
  for (const [re, code] of PRODUCT_WORDS) if (re.test(v)) return code;
  return null;
}

/** "5,00,000", "Rs 500000", "5 lakh", "5L", "1.2 crore" -> "500000.00"; null when not a positive amount. */
export function amountFromText(value: string): string | null {
  const v = value.toLowerCase().replace(/,/g, '');
  const m = /(\d+(?:\.\d+)?)/.exec(v);
  if (!m) return null;
  let n = Number(m[1]);
  if (/\b(crore|cr)\b/.test(v)) n *= 10_000_000;
  else if (/\b(lakh|lac|lakhs|l)\b|\dl\b/.test(v)) n *= 100_000;
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000_000_000) return null;
  return n.toFixed(2);
}

const LANGUAGE_WORDS: Record<string, string> = {
  english: 'EN',
  hindi: 'HI',
  marathi: 'MR',
  kannada: 'KN',
  tamil: 'TA',
  telugu: 'TE',
  gujarati: 'GU',
  bengali: 'BN',
  bangla: 'BN',
  malayalam: 'ML',
  punjabi: 'PA',
};
export function languageFromText(value: string): string | null {
  const v = value.trim();
  if ((PREFERRED_LANGUAGES as readonly string[]).includes(v.toUpperCase())) return v.toUpperCase();
  return LANGUAGE_WORDS[v.toLowerCase()] ?? null;
}

const NO_WORDS = /^(no|n|false|0|declined|deny|denied|disagree)$/i;

export interface ConnectorConfig {
  id: string;
  name: string;
  provider: LeadSourceProvider;
  branchId: string;
  productCategory: string | null;
  campaign: string | null;
  noticeVersion: string;
  fieldMapping: LeadFieldMappingEntry[];
}

export interface MappedLead {
  /** Set when the lead can be created; then `errors` holds only warnings about optional fields that were dropped. */
  input: CreateLeadInput | null;
  errors: LeadSourceEventError[];
}

/** Applies the connector's mapping and defaults. Pure: the same fields always give the same input and errors. */
export function mapLeadFields(
  connector: ConnectorConfig,
  event: Pick<ProviderEvent, 'eventId' | 'fields'>,
): MappedLead {
  const lower = new Map(Object.entries(event.fields).map(([k, v]) => [k.toLowerCase(), v]));
  const got: Partial<Record<LeadFieldTarget, string>> = {};
  for (const m of connector.fieldMapping) {
    const v = lower.get(m.sourceField.toLowerCase());
    if (v !== undefined && v !== '' && got[m.target] === undefined) got[m.target] = v;
  }
  const errors: LeadSourceEventError[] = [];
  const fatal: LeadSourceEventError[] = [];

  const fullName = (got.fullName ?? [got.firstName, got.lastName].filter(Boolean).join(' '))
    .replace(/\s+/g, ' ')
    .trim();
  if (fullName.length < 2) fatal.push({ field: 'fullName', issue: 'REQUIRED' });
  else if (fullName.length > 200) fatal.push({ field: 'fullName', issue: 'TOO_LONG' });

  const mobileRaw = (got.mobile ?? '').replace(/[\s\-().]/g, '');
  if (!mobileRaw) fatal.push({ field: 'mobile', issue: 'REQUIRED' });
  else if (!/^\+?\d{10,15}$/.test(mobileRaw)) fatal.push({ field: 'mobile', issue: 'INVALID' });

  let productCategory = connector.productCategory;
  if (got.productCategory) {
    const p = productFromText(got.productCategory);
    if (p) productCategory = p;
    else
      errors.push({
        field: 'productCategory',
        issue: connector.productCategory ? 'UNKNOWN_USED_DEFAULT' : 'UNKNOWN',
      });
  }
  if (!productCategory) fatal.push({ field: 'productCategory', issue: 'REQUIRED' });

  if (got.consent !== undefined && NO_WORDS.test(got.consent.trim()))
    fatal.push({ field: 'consent', issue: 'CONSENT_NOT_GIVEN' });

  let email: string | null = null;
  if (got.email) {
    if (/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(got.email)) email = got.email.toLowerCase();
    else errors.push({ field: 'email', issue: 'INVALID_DROPPED' });
  }
  let pincode: string | null = null;
  if (got.pincode) {
    const digits = got.pincode.replace(/\s/g, '');
    if (/^[1-9][0-9]{5}$/.test(digits)) pincode = digits;
    else errors.push({ field: 'pincode', issue: 'INVALID_DROPPED' });
  }
  let amount: string | null = null;
  if (got.amount) {
    amount = amountFromText(got.amount);
    if (!amount) errors.push({ field: 'amount', issue: 'INVALID_DROPPED' });
  }
  let preferredLanguage: string | null = null;
  if (got.preferredLanguage) {
    preferredLanguage = languageFromText(got.preferredLanguage);
    if (!preferredLanguage) errors.push({ field: 'preferredLanguage', issue: 'UNKNOWN_DROPPED' });
  }
  let campaign = connector.campaign;
  if (got.campaign) {
    const c = got.campaign.slice(0, 100);
    if (freeTextNoS3(c)) errors.push({ field: 'campaign', issue: 'S3_DROPPED' });
    else campaign = c;
  }
  // utm_* fields travel on the lead as its UTM tags, when they are plain short text.
  const utm: Record<string, string> = {};
  for (const [k, v] of Object.entries(event.fields)) {
    if (/^utm_[a-z_]{1,30}$/i.test(k) && v.length <= 100 && !freeTextNoS3(v)) utm[k.toLowerCase()] = v;
  }

  if (fatal.length) return { input: null, errors: [...fatal, ...errors] };
  return {
    input: {
      fullName,
      mobile: mobileRaw,
      email,
      productCategory: productCategory as CreateLeadInput['productCategory'],
      indicativeAmount: amount ? { amount, currency: 'INR' } : null,
      pincode,
      branchId: connector.branchId,
      source: LEAD_SOURCE_FOR_PROVIDER[connector.provider] as CreateLeadInput['source'],
      subSource: connector.name,
      campaign,
      utm: Object.keys(utm).length ? utm : null,
      connectorId: null,
      priority: 'MEDIUM',
      tags: [],
      preferredLanguage: preferredLanguage as CreateLeadInput['preferredLanguage'],
      // The platform's form collected the consent: recorded as source-declared, with the notice that form shows.
      consent: {
        purpose: 'CONTACT',
        noticeVersion: connector.noticeVersion,
        channel: 'WEB_FORM',
        evidenceRef: `source-declared:${connector.provider}:${connector.id}:${event.eventId}`.slice(0, 300),
      },
    },
    errors,
  };
}

const maskName = (v: string) =>
  v
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0]}***`)
    .join(' ');
const maskMobile = (v: string) => {
  const d = v.replace(/\D/g, '');
  return d.length >= 4 ? `******${d.slice(-4)}` : '***';
};
const maskEmail = (v: string) => {
  const [user, domain] = v.split('@');
  return domain ? `${(user ?? '')[0] ?? ''}***@${domain}` : '***';
};

/** What is kept of an event: every field name; the value masked or plain only for a mapped field, never S3-shaped text. */
export function maskedFields(
  mapping: LeadFieldMappingEntry[],
  fields: Record<string, string>,
): Record<string, string> {
  const targetOf = new Map(mapping.map((m) => [m.sourceField.toLowerCase(), m.target]));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    const target = targetOf.get(k.toLowerCase());
    if (!target) out[k] = '[not kept]';
    else if (target === 'fullName' || target === 'firstName' || target === 'lastName') out[k] = maskName(v);
    else if (target === 'mobile') out[k] = maskMobile(v);
    else if (target === 'email') out[k] = maskEmail(v);
    else out[k] = freeTextNoS3(v) ? '[redacted]' : v.slice(0, 100);
  }
  return out;
}
