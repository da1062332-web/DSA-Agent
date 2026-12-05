// apps/api/src/modules/origination/connectors/tax-port.ts — lane owner: Bhushan; written for F-01 (tax on partner payouts).
// ConnectorTaxPort. Finance works out TDS and GST when a payable joins a payout and never reads the connector tables; it asks
// here for the partner's name, masked PAN, GSTIN and tax profile (connector_tax_profile, migration 0148). No profile row means
// the defaults: not GST registered, PAN operative, no lower-deduction certificate.
import {
  dateToDateOnly,
  type ConnectorTaxPort,
  type ConnectorTaxSubject,
  type RequestContext,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';

const day = (v: Date | string | null): string | null =>
  v === null ? null : v instanceof Date ? dateToDateOnly(v) : String(v).slice(0, 10);

export function createConnectorTaxPort(): ConnectorTaxPort {
  return {
    async getTaxSubject(
      tx: Tx,
      ctx: RequestContext,
      connectorId: string,
    ): Promise<ConnectorTaxSubject | null> {
      const res = await sql<{
        legal_name: string;
        pan_masked: string | null;
        gstin: string | null;
        gst_registered: boolean | null;
        pan_operative: boolean | null;
        ldc_rate_bps: number | null;
        ldc_valid_from: Date | string | null;
        ldc_valid_to: Date | string | null;
      }>`
        SELECT c.legal_name, c.pan_masked, c.gstin,
               p.gst_registered, p.pan_operative, p.ldc_rate_bps, p.ldc_valid_from, p.ldc_valid_to
          FROM app.connector c
          LEFT JOIN app.connector_tax_profile p ON p.tenant_id = c.tenant_id AND p.connector_id = c.id
         WHERE c.tenant_id = ${ctx.principal.tenantId} AND c.id = ${connectorId}`.execute(tx);
      const r = res.rows[0];
      if (!r) return null;
      return {
        legalName: r.legal_name,
        panMasked: r.pan_masked,
        hasOperativePan: Boolean(r.pan_masked) && r.pan_operative !== false,
        gstRegistered: r.gst_registered === true,
        gstin: r.gstin,
        ldcRateBps: r.ldc_rate_bps === null ? null : Number(r.ldc_rate_bps),
        ldcValidFrom: day(r.ldc_valid_from),
        ldcValidTo: day(r.ldc_valid_to),
      };
    },
  };
}
