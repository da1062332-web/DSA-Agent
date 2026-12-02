// apps/api/src/modules/integrations/adapter.ts
// Module 28: Integration Management (MOD-INT) — Base Adapter Specification

import {
  maskAccountNumber,
  type AdapterResult,
  type HealthCheckResult,
  type IntegrationEnvironment,
} from '@dsa/contracts';
import { maskPanText } from '../../http/redact';
import type { ResolvedCredentials } from './vault-port';

/** What the registry tells an adapter about the call it is making. */
export interface AdapterCallContext {
  correlationId: string;
  tenantId: string;
  /** The environment of the connection being called. Optional so adapters written before it existed keep compiling. */
  environment?: IntegrationEnvironment;
}

/**
 * Base Adapter Contract required for all external providers.
 */
export interface BaseAdapter<TConfig = Record<string, unknown>> {
  readonly providerId: string;
  readonly supportedCapabilities: readonly string[];
  readonly supportedEnvironments: readonly IntegrationEnvironment[];
  /** True for an adapter that invents its results (the MOCK provider). The registry refuses it in production. */
  readonly simulated?: boolean;

  validateConfig(config: unknown): { valid: boolean; errors?: string[] };

  checkHealth(config: TConfig, credentials: ResolvedCredentials): Promise<HealthCheckResult>;

  execute<TInput = unknown, TOutput = unknown>(
    capability: string,
    input: TInput,
    config: TConfig,
    credentials: ResolvedCredentials,
    metadata: AdapterCallContext,
  ): Promise<AdapterResult<TOutput>>;
}

/**
 * Normalizes external HTTP/network errors into canonical DSA error codes.
 */
export function normalizeExternalError(err: unknown): {
  code: string;
  message: string;
  retryable: boolean;
  httpStatus: number;
} {
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (
      msg.includes('timeout') ||
      msg.includes('econnrefused') ||
      msg.includes('enotfound') ||
      msg.includes('etimedout')
    ) {
      return {
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'External provider network connection timed out or is unavailable.',
        retryable: true,
        httpStatus: 503,
      };
    }
    if (msg.includes('429') || msg.includes('rate limit') || msg.includes('too many requests')) {
      return {
        code: 'RATE_LIMITED',
        message: 'External provider rate limit exceeded.',
        retryable: true,
        httpStatus: 429,
      };
    }
    if (
      msg.includes('401') ||
      msg.includes('403') ||
      msg.includes('unauthorized') ||
      msg.includes('forbidden')
    ) {
      return {
        code: 'INTERNAL_ERROR',
        message: 'External provider authentication or authorization failed.',
        retryable: false,
        httpStatus: 500,
      };
    }
    if (msg.includes('404') || msg.includes('not found')) {
      return {
        code: 'NOT_FOUND',
        message: 'Requested resource not found on external provider.',
        retryable: false,
        httpStatus: 404,
      };
    }
    if (
      msg.includes('400') ||
      msg.includes('422') ||
      msg.includes('validation') ||
      msg.includes('bad request')
    ) {
      return {
        code: 'VALIDATION_ERROR',
        // A fixed sentence: the text of the thrown error is the vendor's or the network's, and may repeat what was sent.
        message: 'External provider rejected the request as invalid.',
        retryable: false,
        httpStatus: 422,
      };
    }
  }
  return {
    code: 'DEPENDENCY_UNAVAILABLE',
    message: 'External provider returned an unexpected failure condition.',
    retryable: true,
    httpStatus: 503,
  };
}

/** Keys whose value is a bank account number whatever it looks like: accountNumber, account_no, acctNum, bankAccount. */
const ACCOUNT_KEY = /(?:account|acct)(?:number|no|num)$|^(?:bank)?account$/;
/** Keys whose value is an Aadhaar number. */
const AADHAAR_KEY = /aadhaar|aadhar/;
/** Keys whose value is a date of birth (P1-05: the bureau pull sends one): dateOfBirth, date_of_birth, dob, birthDate. */
const DOB_KEY = /^(?:dateofbirth|dob|birthdate|birthday)$/;
/** Keys whose value is a person's name: name, fullName, customerName, applicantName, holderName, beneficiaryName, nameOnPan. A company name is not one. */
const NAME_KEY =
  /^(?:name|nameonpan|nameonrecord|(?:full|first|middle|last|sur|given|customer|applicant|coapplicant|borrower|holder|accountholder|beneficiary|payee|father|mother|spouse|nominee|registered|legal|person)name)$/;
/** Keys whose value is an e-mail address: email, emailAddress, customerEmail, primaryEmail, mailId. */
const EMAIL_KEY = /^(?:e?mail|emailaddress|emailid|mailid|[a-z]+email)$/;
/** Keys whose value is a mobile or phone number: mobile, mobileNo, phoneNumber, msisdn, customerMobile. */
const MOBILE_KEY =
  /^(?:mobile|mobileno|mobilenumber|phone|phoneno|phonenumber|msisdn|contactnumber|[a-z]+(?:mobile|phone))$/;
/** Keys whose value is a street address (a pincode, a city and a state are not identifying alone and are left): address, addressLine1, line2, street, landmark. */
const ADDRESS_KEY = /^(?:address|addressline\d?|line\d|street|landmark|locality|[a-z]+address)$/;
/** Keys whose value is the text of a message or a document (an SMS or e-mail body, a subject): kept out of the summary, which says only how long it was. */
const CONTENT_KEY = /^(?:body|textbody|htmlbody|html|messagebody|messagetext|content|text|subject)$/;
/** A string longer than this is a file, a document or a package, not a field: the summary says how long it was and keeps none of it. */
const MAX_TEXT = 500;

const E_MAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\b/g;

/** `Sharma Ravi` becomes `S*** R***`: enough to tell two people apart in a log, not enough to name one. */
const maskPersonName = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .map((word) => `${word.charAt(0)}***`)
    .join(' ');

/** Only the last four digits of a mobile or phone number are ever shown. */
const maskPhone = (value: string | number): string => {
  const digits = String(value).replace(/\D/g, '');
  return digits.length >= 4
    ? `${'*'.repeat(Math.max(digits.length - 4, 4))}${digits.slice(-4)}`
    : '[REDACTED]';
};

function redactText(text: string): string {
  if (text.length > MAX_TEXT) return `[${text.length} characters omitted]`;
  return (
    maskPanText(text)
      // an e-mail address, wherever it is written: a***@example.test
      .replace(E_MAIL, '$1***@$2')
      // 12-digit Aadhaar: only the last four digits are ever shown
      .replace(/(?<![\w.])\d{8}(\d{4})(?!\w|\.\d)/g, 'XXXXXXXX$1')
      // any other run of 9 to 18 digits (a bank account or a mobile number): ********1234. A decimal amount is left alone.
      .replace(/(?<![\w.])\d{9,18}(?!\w|\.\d)/g, (digits) => maskAccountNumber(digits))
      // Bearer / Token
      .replace(/Bearer\s+[a-zA-Z0-9_.-]+/gi, 'Bearer [REDACTED]')
      .replace(/(api[-_]?key|secret|password|auth[-_]?token)\s*[:=]\s*["']?[^"'\s,]+/gi, '$1=[REDACTED]')
  );
}

/**
 * Sensitive Data Redactor for Provider Call Logs (ENT-104 & audit logs).
 * Masks PAN (ABCDE****F), the PAN inside a GSTIN, Aadhaar (last four digits only), bank account numbers (last four digits only), a date of
 * birth (by its key), a person's name (by its key: `S*** R***`), an e-mail address (by its key and wherever it is written in text: `a***@host`),
 * a mobile or phone number (by its key: last four digits only), a street address (by its key), the text of a message (by its key: only its length),
 * passwords, tokens and authorization values. A string over 500
 * characters (a file or a package sent as text) is replaced by its length. The result is safe to store in a call log; the original payload
 * is never changed. Masking by key is the first line; a payload with an identifying value under a key this list does not know is a reason to add the key.
 */
export function sanitizeProviderPayload(payload: unknown): unknown {
  if (payload === null || payload === undefined) return payload;

  if (typeof payload === 'string') return redactText(payload);

  if (Array.isArray(payload)) {
    return payload.map((item) => sanitizeProviderPayload(item));
  }

  if (typeof payload === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      const plain = lower.replace(/[^a-z0-9]/g, '');
      if (
        lower.includes('secret') ||
        lower.includes('password') ||
        lower.includes('token') ||
        lower.includes('apikey') ||
        lower.includes('authorization') ||
        lower === 'cookie'
      ) {
        cleaned[k] = '[REDACTED]';
      } else if ((typeof v === 'string' || typeof v === 'number') && ACCOUNT_KEY.test(plain)) {
        cleaned[k] = maskAccountNumber(String(v));
      } else if (typeof v === 'string' && DOB_KEY.test(plain)) {
        cleaned[k] = '[REDACTED]';
      } else if (typeof v === 'string' && CONTENT_KEY.test(plain)) {
        cleaned[k] = `[${v.length} characters omitted]`;
      } else if (typeof v === 'string' && NAME_KEY.test(plain)) {
        cleaned[k] = maskPersonName(v);
      } else if (typeof v === 'string' && EMAIL_KEY.test(plain)) {
        cleaned[k] = redactText(v).includes('@') ? redactText(v) : '[REDACTED]';
      } else if ((typeof v === 'string' || typeof v === 'number') && MOBILE_KEY.test(plain)) {
        cleaned[k] = maskPhone(v);
      } else if (typeof v === 'string' && ADDRESS_KEY.test(plain)) {
        cleaned[k] = '[ADDRESS]';
      } else if ((typeof v === 'string' || typeof v === 'number') && AADHAAR_KEY.test(plain)) {
        const digits = String(v).replace(/\D/g, '');
        cleaned[k] = digits.length >= 4 ? `XXXXXXXX${digits.slice(-4)}` : 'XXXXXXXX';
      } else {
        cleaned[k] = sanitizeProviderPayload(v);
      }
    }
    return cleaned;
  }

  return payload;
}
