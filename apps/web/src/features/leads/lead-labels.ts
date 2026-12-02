// Readable names for the lead page's codes (owner: Bhushan). The page showed the API's codes as they are ("PL", "WALK_IN",
// "MEDIUM", "MANUAL"); these give the names the create form uses, and fall back to the code in sentence case.
import { LEAD_SOURCES, PRODUCT_CATEGORIES } from './validation';

/** "WALK_IN" → "Walk in"; "" or null → "". */
export function sentenceCase(code: string | null | undefined): string {
  if (!code) return '';
  const words = code.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "PL" → "Personal loan (PL)"; an unknown code in sentence case. */
export function productLabel(code: string | null | undefined): string {
  return PRODUCT_CATEGORIES.find((c) => c.value === code)?.label ?? sentenceCase(code);
}

/** "WALK_IN" → "Walk-in"; an unknown code in sentence case. */
export function sourceLabel(code: string | null | undefined): string {
  return LEAD_SOURCES.find((s) => s.value === code)?.label ?? sentenceCase(code);
}

/** "300000.00" INR → "₹3,00,000" (paise only when not zero); another currency keeps its code. Null when missing or malformed. */
export function moneyLabel(value: { amount: string; currency: string } | null | undefined): string | null {
  if (!value || !/^\d+(\.\d+)?$/.test(value.amount)) return null;
  const [whole = '0', fraction = ''] = value.amount.split('.');
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = rest ? `${rest},${last3}` : last3;
  const paise = fraction.padEnd(2, '0').slice(0, 2);
  const amount = `${grouped}${paise === '00' ? '' : `.${paise}`}`;
  return value.currency === 'INR' ? `₹${amount}` : `${value.currency} ${amount}`;
}

/** The lead's duplicate flag as words: "POSSIBLE" → "Possible duplicate", "ATTRIBUTION_CONFLICT" → "Attribution conflict". */
export function duplicateFlagLabel(flag: string | null | undefined): string {
  if (!flag || flag === 'NONE') return '';
  if (flag === 'ATTRIBUTION_CONFLICT') return 'Attribution conflict';
  return `${sentenceCase(flag)} duplicate`;
}
