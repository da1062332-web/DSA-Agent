// apps/api/src/modules/integrations/fraud/keys.ts — owner: Prathamesh (P4-16). The keyed hash and the masked form of what goes on the negative list.
//
// A negative-list entry never holds a mobile number, an e-mail address or a PAN: it holds the same keyed hash the customer and lead tables hold
// (HMAC-SHA-256, keyed with the tenant's own key), so that an application is matched without anything being decrypted, plus a masked form to show on
// screen. The functions are the customers module's own (the normalisation and the keyed hash), so an entry and a customer are always hashed alike;
// the finance module imports the lead normaliser the same way. An employer is a company name, not a person's identifier: it is hashed from its
// normalised tokens (so word order, case, punctuation and "Pvt Ltd" against "Private Limited" do not matter) and shown in clear.
import { AppError, type NegativeListKind } from '@dsa/contracts';
import { tenantBlindIndex } from '../../../secrets';
import { panHash } from '../../crm/customers/identity-crypto';
import {
  computeEmailHash,
  computeMobileHash,
  maskEmail,
  maskMobile,
  normalizeEmail,
  normalizeMobile,
} from '../../crm/customers/normalizer';
import { nameTokens } from '../name-match';

export interface NegativeListKey {
  /** The 32-byte keyed hash. */
  key: Buffer;
  /** What a person sees: a masked mobile, e-mail or PAN, or the employer's name. */
  hint: string;
}

/** The hash of an employer's name, from its normalised tokens in a fixed order. Null when the name has no letters or digits. */
export function employerKey(tenantId: string, name: string): Buffer | null {
  const tokens = nameTokens(name).sort();
  if (tokens.length === 0) return null;
  return tenantBlindIndex('HMAC_SECRET', tenantId, `employer:${tokens.join(' ')}`);
}

/** `ABCDE1234F` becomes `ABCDE****F`. */
export const maskPan = (pan: string): string => `${pan.slice(0, 5)}****${pan.slice(9)}`;

/**
 * The key and the masked form of one negative-list value. Throws a 422 for a value that cannot be normalised (a mobile number that is not an Indian
 * or E.164 number). The value is used here and nowhere else: it is not returned, stored, logged or audited.
 */
export function negativeListKey(tenantId: string, kind: NegativeListKind, value: string): NegativeListKey {
  const invalid = (issue: string) =>
    AppError.of('VALIDATION_ERROR', 'The value cannot be used for this kind of entry.', [
      { field: 'value', issue },
    ]);
  switch (kind) {
    case 'MOBILE': {
      const e164 = normalizeMobile(value);
      return { key: computeMobileHash(tenantId, e164), hint: maskMobile(e164) ?? '******' };
    }
    case 'EMAIL': {
      const email = normalizeEmail(value);
      if (!email) throw invalid('INVALID_EMAIL');
      return { key: computeEmailHash(tenantId, email), hint: maskEmail(email) ?? '******' };
    }
    case 'PAN': {
      const pan = value.trim().toUpperCase();
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) throw invalid('INVALID_PAN');
      return { key: panHash(tenantId, pan), hint: maskPan(pan) };
    }
    case 'EMPLOYER': {
      const key = employerKey(tenantId, value);
      if (!key) throw invalid('INVALID_EMPLOYER');
      return { key, hint: value.trim().replace(/\s+/g, ' ').slice(0, 120) };
    }
  }
}
