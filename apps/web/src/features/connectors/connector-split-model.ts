// The rules of the parent-and-split form (P2-03), kept free of rendering so they are tested directly. The API decides in the end
// (cycle, depth and the 100% limit across the whole chain); this only catches what can be seen from the form alone.
import type { ConnectorDownlineItem } from '@dsa/contracts';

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

export interface SplitFormValue {
  parentConnectorId: string | null;
  /** Percent text as typed. */
  shareText: string;
  overrideText: string;
}

export interface SplitFormErrors {
  share?: string;
  override?: string;
}

export function splitFormErrors(v: SplitFormValue): SplitFormErrors {
  const errors: SplitFormErrors = {};
  const share = percentToFraction(v.shareText);
  const override = percentToFraction(v.overrideText);
  if (share !== null && Number.isNaN(share)) errors.share = 'Enter a percentage from 0 to 100.';
  if (override !== null && Number.isNaN(override)) errors.override = 'Enter a percentage from 0 to 100.';
  if (!errors.override && override !== null && override > 0 && !v.parentConnectorId) {
    errors.override = 'An override needs a parent connector.';
  }
  if (!errors.share && !errors.override && (share ?? 0) + (override ?? 0) > 1) {
    errors.share = 'The direct share and the parent override add up to more than 100%.';
  }
  return errors;
}

/** The body fields for create or update. null clears a value on update; on create null is simply "not set". */
export function splitPayload(v: SplitFormValue): {
  parentConnectorId: string | null;
  splitShareRate: number | null;
  parentOverrideRate: number | null;
} {
  const share = percentToFraction(v.shareText);
  const override = percentToFraction(v.overrideText);
  return {
    parentConnectorId: v.parentConnectorId,
    splitShareRate: share === null || Number.isNaN(share) ? null : share,
    parentOverrideRate: !v.parentConnectorId || override === null || Number.isNaN(override) ? null : override,
  };
}

/** What the parent picker must not offer: the connector itself and everything below it (a parent among its own descendants is a cycle). */
export function excludedParentIds(
  connectorId: string | null,
  downline: readonly ConnectorDownlineItem[],
): string[] {
  return [...(connectorId ? [connectorId] : []), ...downline.map((d) => d.id)];
}

export const downlineLevelLabel = (level: number): string =>
  level === 1 ? 'Direct sub-agent' : `Level ${level} below`;
