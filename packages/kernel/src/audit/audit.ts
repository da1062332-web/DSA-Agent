// packages/kernel/src/audit/audit.ts — owner: Dev 1 — TASK-105 / Module 37 (MOD-AUD)
// Written in the caller's transaction, so the audit row commits or rolls back with the state change.
import { AADHAAR_IN_TEXT, DOB_IN_TEXT, PAN_IN_TEXT, type AuditPort, type IdGenerator } from '@dsa/contracts';
import { sql } from 'kysely';

/**
 * AUD-017 / DEF-R11-09: a key is sensitive when one of its WORDS is, not when a sensitive string appears inside it. The old substring
 * pattern turned `pincode` into [REDACTED] (it contains "pin") and `authorizedBy` too (it contains "auth"). Keys are split into words at
 * camelCase humps and at any non-alphanumeric character: `refresh_token` -> [refresh, token], `pinHash` -> [pin, hash].
 */
const SENSITIVE_KEY_WORDS: ReadonlySet<string> = new Set([
  'password',
  'passwd',
  'pwd',
  'secret',
  'token',
  'auth',
  'authorization',
  'apikey',
  'accesstoken',
  'refreshtoken',
  'privatekey',
  'otp',
  'pin',
  'mpin',
  'cvv',
  'pan',
  'aadhaar',
  'accountnumber',
  'cardnumber',
]);

/** Two adjacent words that are sensitive together: `api_key`, `private_key`, `account_number`, `card_number`. */
const SENSITIVE_KEY_PAIRS: ReadonlySet<string> = new Set([
  'api key',
  'private key',
  'account number',
  'card number',
]);

export function isSensitiveKey(key: string): boolean {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.some((w) => SENSITIVE_KEY_WORDS.has(w))) return true;
  for (let i = 0; i + 1 < words.length; i++)
    if (SENSITIVE_KEY_PAIRS.has(`${words[i]} ${words[i + 1]}`)) return true;
  return false;
}

export const REDACTED = '[REDACTED]';

/**
 * A credential anywhere in the value replaces the WHOLE value: what matches is the label ("Bearer "), not the secret after it, so
 * replacing only the match would leave the token in place.
 */
const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /Bearer\s+\S+/i, // Authorization header or bearer token
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/, // JWT
];

/**
 * S3 identity data. The patterns are the ones in packages/contracts/src/s3-text.ts, made global here only so every occurrence is
 * replaced. This file holds no copy of a pattern (TEST-SECRETS-06): `source` and `flags` are read from the one definition.
 *
 * They are deliberately not anchored. The rule they enforce, ADR-4D-10, is that a PAN, an Aadhaar number or a date of birth is masked
 * in an audit payload. Anchored patterns matched only when the sensitive value was the entire field, so a note reading
 * "Verified PAN ABCDE1234F against bureau" was written to audit_event in clear — an append-only table kept 365 days.
 *
 * ACCOUNT_IN_TEXT, the fourth pattern in S3_FREE_TEXT_PATTERNS, is deliberately NOT used here. It is \b\d{9,18}\b, written to catch an
 * account number hidden in a free-text box where no number belongs. An audit payload is not that: it is structured, and nine to eighteen
 * digits there is as likely to be a mobile number, an epoch or an identifier. Applied to every value it redacted the phone numbers in a
 * customer.updated event, which is the one thing that record exists to show. Account-shaped FIELDS are still covered, by isSensitiveKey
 * above (accountnumber, cardnumber, and the pairs). CLAUDE.md and ADR-4D-10 name PAN, Aadhaar and date of birth for audit payloads, and
 * those three have shapes specific enough to match without guessing.
 */
const S3_GLOBAL_PATTERNS: readonly RegExp[] = [PAN_IN_TEXT, AADHAAR_IN_TEXT, DOB_IN_TEXT].map(
  (pattern) => new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`),
);

/**
 * A record ID on its own (prefix and ULID). Its random part can happen to spell five letters, four digits and a letter, which the
 * PAN pattern would then cut out of the audit entry, leaving a record that no longer says what it was about.
 */
const RECORD_ID = /^[a-z]{2,8}_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Redacts credentials, tokens, secrets, OTPs and sensitive identity patterns
 * from audit payloads before persistence.
 */
export function redactSensitivePayload(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') {
    if (CREDENTIAL_PATTERNS.some((pattern) => pattern.test(val))) return REDACTED;
    if (RECORD_ID.test(val)) return val;
    // Each occurrence is replaced in place, so the rest of the sentence survives and the audit entry stays readable.
    return S3_GLOBAL_PATTERNS.reduce<string>((text, pattern) => text.replace(pattern, REDACTED), val);
  }
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (Array.isArray(val)) {
    return val.map(redactSensitivePayload);
  }
  if (typeof val === 'object') {
    const res: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (isSensitiveKey(k)) {
        res[k] = REDACTED;
      } else {
        res[k] = redactSensitivePayload(v);
      }
    }
    return res;
  }
  return val;
}

export function createAuditPort(ids: IdGenerator): AuditPort {
  return {
    async record(tx, ctx, e) {
      const id = ids.next('aud');
      const p = ctx.principal;
      const actorType = p?.kind === 'SERVICE' ? 'SERVICE' : 'USER';
      const actorId = p?.id ?? 'system';
      const tenantId = p?.tenantId ?? 'system';

      const sanitizedBefore = e.before ? redactSensitivePayload(e.before) : null;
      const sanitizedAfter = e.after ? redactSensitivePayload(e.after) : null;

      await sql`
        insert into audit_event (id, tenant_id, actor_type, actor_id, action, entity_type, entity_id,
          permission_used, approval_ref, reason, decision_record_id, before, after, external_side_effect,
          correlation_id, ip, user_agent)
        values (${id}, ${tenantId}, ${actorType}, ${actorId}, ${e.action}, ${e.entityType}, ${e.entityId},
          ${e.permissionUsed ?? null}, ${e.approvalRef ?? null}, ${e.reason ?? null}, ${e.decisionRecordId ?? null},
          ${sanitizedBefore ? JSON.stringify(sanitizedBefore) : null}::jsonb,
          ${sanitizedAfter ? JSON.stringify(sanitizedAfter) : null}::jsonb,
          ${e.externalSideEffect ?? false}, ${ctx.correlationId}, ${ctx.ip ?? null}::inet, ${ctx.userAgent ?? null})`.execute(
        tx,
      );
      return id;
    },
  };
}
