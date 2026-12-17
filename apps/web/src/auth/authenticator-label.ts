// What an authenticator app calls this sign-in: "DSA-<name>-<role>" (owner: Dev 1, SUB-AUTH.02). Supabase labels a new authenticator with
// the host of the site URL (localhost:3000 locally), so several accounts look the same in the phone's list. The set-up screen therefore
// writes its own label into the barcode and the secret-key link, and uses the same text as the factor's friendly name.
import QRCode from 'qrcode';
import { resolveUserRoles, ROLE_LABELS } from '../features/dashboard/role-routing';
import type { Me } from '../api/useMe';

export const AUTHENTICATOR_BRAND = 'DSA';
const MAX_PART = 48;

/** One part of the label: no ":" (it separates an issuer from an account in an otpauth label), no control characters, one line. */
function cleanPart(value: string | null | undefined): string {
  return Array.from(value ?? '')
    .map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 || ':/\\'.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PART)
    .trim();
}

/** The part of an email before the "@", for a person with no display name. */
function emailName(email: string | null | undefined): string {
  return cleanPart((email ?? '').split('@')[0]);
}

/**
 * "DSA-Sneha Pawar-Finance Executive". The role is the person's highest-priority role. A part that is not known is left out
 * ("DSA-Sneha Pawar"), so the label never says "undefined" or ends in a dash.
 */
export function authenticatorLabel(
  me: Pick<Me, 'displayName' | 'email' | 'roles' | 'tenantId'> | null | undefined,
  fallbackEmail?: string | null,
): string {
  const name = cleanPart(me?.displayName) || emailName(me?.email) || emailName(fallbackEmail);
  const topRole = me ? resolveUserRoles(me as Me)[0] : undefined;
  return [AUTHENTICATOR_BRAND, name, topRole ? cleanPart(ROLE_LABELS[topRole]) : '']
    .filter(Boolean)
    .join('-');
}

/**
 * The otpauth address that the authenticator app reads from the barcode, with the label above and no separate issuer (an issuer would
 * make some apps show the brand twice). The secret and the code settings (algorithm, digits, period) are kept as Supabase sent them.
 * Returns null when the address has no secret, and the caller then keeps Supabase's own barcode.
 */
export function relabelOtpauthUri(uri: string | null | undefined, label: string): string | null {
  const query = (uri ?? '').split('?')[1];
  if (!query) return null;
  const given = new URLSearchParams(query);
  const secret = given.get('secret');
  if (!secret) return null;
  const params = new URLSearchParams({ secret });
  for (const key of ['algorithm', 'digits', 'period']) {
    const value = given.get(key);
    if (value) params.set(key, value);
  }
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}

/** The barcode for an otpauth address, as SVG markup (the set-up screen shows it through qrImageSource). */
export function otpauthQrSvg(uri: string): Promise<string> {
  return QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
}
