// F-01 a partner's tax profile: the form's text fields and what the API takes. Pure, so it is unit tested without rendering.
import type { ConnectorTaxProfile, PutConnectorTaxProfileInput } from '@dsa/contracts';

export interface TaxProfileForm {
  gstRegistered: boolean;
  panOperative: boolean;
  hasCertificate: boolean;
  /** Percent as typed, e.g. "0.5". */
  ldcRatePercent: string;
  ldcValidFrom: string;
  ldcValidTo: string;
}

export function toForm(p: ConnectorTaxProfile): TaxProfileForm {
  return {
    gstRegistered: p.gstRegistered,
    panOperative: p.panOperative,
    hasCertificate: p.ldcRateBps !== null,
    ldcRatePercent: p.ldcRateBps === null ? '' : String(p.ldcRateBps / 100),
    ldcValidFrom: p.ldcValidFrom ?? '',
    ldcValidTo: p.ldcValidTo ?? '',
  };
}

/** The first problem with the form, or null. */
export function formError(f: TaxProfileForm): string | null {
  if (!f.hasCertificate) return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(f.ldcRatePercent.trim()) || Number(f.ldcRatePercent) > 100) {
    return 'Enter the certificate rate as a percent, for example 0.5.';
  }
  if (!f.ldcValidFrom || !f.ldcValidTo) return 'Enter both certificate dates.';
  if (f.ldcValidFrom > f.ldcValidTo) return 'Valid to must not be before valid from.';
  return null;
}

export function toPayload(f: TaxProfileForm): PutConnectorTaxProfileInput {
  return {
    gstRegistered: f.gstRegistered,
    panOperative: f.panOperative,
    ldcRateBps: f.hasCertificate ? Math.round(Number(f.ldcRatePercent) * 100) : null,
    ldcValidFrom: f.hasCertificate ? f.ldcValidFrom : null,
    ldcValidTo: f.hasCertificate ? f.ldcValidTo : null,
  };
}

/** One line for the overview. */
export function taxSummary(p: ConnectorTaxProfile): string {
  const parts = [p.gstRegistered ? 'GST registered' : 'Not GST registered'];
  parts.push(p.panOperative ? 'PAN operative' : 'PAN inoperative: TDS at the no-PAN rate');
  if (p.ldcRateBps !== null) {
    parts.push(
      `Lower-deduction certificate ${p.ldcRateBps / 100}% from ${p.ldcValidFrom} to ${p.ldcValidTo}`,
    );
  }
  return parts.join(' · ');
}
