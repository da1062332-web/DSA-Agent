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
