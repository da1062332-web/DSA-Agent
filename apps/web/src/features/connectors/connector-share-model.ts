// The commission-share form rules (P2-03), kept free of rendering so they are tested directly. A connector's share is what it earns of
// the lender's commission; the DSA keeps the rest. The API decides in the end (0 to 1); this only catches what the form can see.

/** "60" or "12.5" (a percentage) to the fraction the API takes, 0.6 or 0.125. Empty text is "not set" (null); anything else invalid is NaN. */
export function percentToFraction(text: string): number | null {
  const t = text.trim();
  if (t === '') return null;
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(t)) return Number.NaN;
  const pct = Number(t);
  if (pct > 100) return Number.NaN;
  // Four decimals of a percent is six decimals of a fraction: the API's precision.
  return Math.round(pct * 10_000) / 1_000_000;
}

/** 0.6 to "60", 0.125 to "12.5"; null to "". */
export function fractionToPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return '';
  return String(Math.round(rate * 1_000_000) / 10_000);
}

/** The message under the share field, or null when the text is fine (empty is fine: the standard share applies). */
export function shareError(text: string): string | null {
  const share = percentToFraction(text);
  return share !== null && Number.isNaN(share) ? 'Enter a percentage from 0 to 100.' : null;
}

/** The value for create or update. null clears it on update; on create null is simply "not set". */
export function sharePayload(text: string): { splitShareRate: number | null } {
  const share = percentToFraction(text);
  return { splitShareRate: share === null || Number.isNaN(share) ? null : share };
}

/** What a partner earns and what the DSA keeps, as text, for the connector's page. */
export function shareSummary(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return 'Standard share (70%). The DSA keeps 30%.';
  const keeps = Math.round((1 - rate) * 1_000_000) / 10_000;
  return `Earns ${fractionToPercent(rate)}% of the banking partner commission. The DSA keeps ${keeps}%.`;
}
