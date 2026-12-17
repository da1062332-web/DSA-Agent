// The four tenant settings that tax a partner payout (F-01; owner: Bhushan, project owner's request 2026-12-17).
// A payout request is refused until all four are saved at tenant level (apps/api .../platform/partner-tax-config-port.ts), so this screen
// reads and writes exactly those rows. The rates are stored in basis points (200 = 2%) and shown as percent; the threshold is rupees.
import { PARTNER_TAX_SETTING_KEYS } from '@dsa/contracts';

export type PartnerTaxField = 'tdsRateBps' | 'tdsThresholdRupees' | 'tdsNoPanRateBps' | 'gstRateBps';

export const PARTNER_TAX_FIELDS: readonly {
  field: PartnerTaxField;
  key: string;
  label: string;
  help: string;
  unit: 'percent' | 'rupees';
}[] = [
  {
    field: 'tdsRateBps',
    key: PARTNER_TAX_SETTING_KEYS.tdsRateBps,
    label: 'TDS rate (%)',
    help: 'Held back from a partner’s commission once the yearly threshold is crossed.',
    unit: 'percent',
  },
  {
    field: 'tdsThresholdRupees',
    key: PARTNER_TAX_SETTING_KEYS.tdsThresholdRupees,
    label: 'Yearly TDS threshold (₹)',
    help: 'Yearly commission for one partner, in rupees, above which TDS applies.',
    unit: 'rupees',
  },
  {
    field: 'tdsNoPanRateBps',
    key: PARTNER_TAX_SETTING_KEYS.tdsNoPanRateBps,
    label: 'TDS rate with no PAN (%)',
    help: 'Used instead of the TDS rate when the partner has no valid PAN.',
    unit: 'percent',
  },
  {
    field: 'gstRateBps',
    key: PARTNER_TAX_SETTING_KEYS.gstRateBps,
    label: 'Partner GST rate (%)',
    help: 'Added to the commission of a GST-registered partner who has invoiced.',
    unit: 'percent',
  },
];

/** One row of GET /v1/settings/effective, as far as this screen reads it. */
export interface EffectiveTaxSetting {
  key: string;
  value: unknown;
  origin?: { scopeType: string };
  /** The version of the tenant's own row for the key (0 when not set): sent as If-Match when saving. */
  tenantVersion?: number;
}

export interface SavedPartnerTax {
  /** What is saved at tenant level, as the text a field shows; empty when the key is not set. */
  text: Record<PartnerTaxField, string>;
  version: Record<PartnerTaxField, number>;
  /** True when all four are saved: only then does a payout request go through. */
  complete: boolean;
}

/** Basis points as the percent text a person writes: 200 → "2", 1800 → "18", 250 → "2.5". */
export const bpsToPercentText = (bps: number): string => String(bps / 100);

/**
 * What the screen shows for each key. Only the tenant's own row counts: the API reads the four at tenant level, so a value that comes
 * from a narrower scope does not make the payout go through and is shown as not set.
 */
export function savedPartnerTax(settings: readonly EffectiveTaxSetting[] | undefined): SavedPartnerTax {
  const text = {} as Record<PartnerTaxField, string>;
  const version = {} as Record<PartnerTaxField, number>;
  let complete = true;
  for (const f of PARTNER_TAX_FIELDS) {
    const s = settings?.find((x) => x.key === f.key);
    const own = s && s.origin?.scopeType === 'TENANT' && typeof s.value === 'number' ? s.value : null;
    if (own === null) {
      text[f.field] = '';
      complete = false;
    } else {
      text[f.field] = f.unit === 'percent' ? bpsToPercentText(own) : String(own);
    }
    version[f.field] = s?.tenantVersion ?? 0;
  }
  return { text, version, complete };
}

const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;
const RUPEES = /^\d{1,9}$/;
export const MAX_THRESHOLD_RUPEES = 100_000_000;

/** The value to store for what was typed (basis points for a percent), or null when it is not a valid entry. */
export function parsePartnerTaxInput(unit: 'percent' | 'rupees', raw: string): number | null {
  const text = raw.replace(/[,\s]/g, '');
  if (unit === 'percent') {
    if (!PERCENT.test(text)) return null;
    const bps = Math.round(Number(text) * 100);
    return bps <= 10_000 ? bps : null;
  }
  if (!RUPEES.test(text)) return null;
  const rupees = Number(text);
  return rupees <= MAX_THRESHOLD_RUPEES ? rupees : null;
}

export function partnerTaxFieldError(unit: 'percent' | 'rupees', raw: string): string | null {
  if (raw.trim() === '') return 'Enter a value.';
  if (parsePartnerTaxInput(unit, raw) !== null) return null;
  return unit === 'percent'
    ? 'Enter a percentage from 0 to 100, with at most two decimals.'
    : 'Enter a whole number of rupees, up to 10,00,00,000.';
}

export interface PartnerTaxChange {
  field: PartnerTaxField;
  key: string;
  value: number;
  version: number;
}

/** The values to save: every field whose typed value is valid and differs from what is saved, with the version to save against. */
export function partnerTaxChanges(
  saved: SavedPartnerTax,
  draft: Partial<Record<PartnerTaxField, string>>,
): PartnerTaxChange[] {
  const out: PartnerTaxChange[] = [];
  for (const f of PARTNER_TAX_FIELDS) {
    const typed = draft[f.field];
    if (typed === undefined) continue;
    const value = parsePartnerTaxInput(f.unit, typed);
    if (value === null) continue;
    const current = saved.text[f.field] === '' ? null : parsePartnerTaxInput(f.unit, saved.text[f.field]);
    if (value !== current) out.push({ field: f.field, key: f.key, value, version: saved.version[f.field] });
  }
  return out;
}

/** True when every field would hold a valid value once the draft is saved. */
export function partnerTaxReady(
  saved: SavedPartnerTax,
  draft: Partial<Record<PartnerTaxField, string>>,
): boolean {
  return PARTNER_TAX_FIELDS.every((f) => {
    const shown = draft[f.field] ?? saved.text[f.field];
    return partnerTaxFieldError(f.unit, shown) === null;
  });
}
