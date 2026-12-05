// apps/api/src/modules/invoices/gst-invoice-port.ts — F-01 (tax on partner payouts). PartnerGstInvoicePort: finance adds GST to
// a partner's payout line only when the partner has submitted its own invoice (direction FROM_CONNECTOR, not VOID) covering
// that commission calculation. Finance never reads the invoice table; it asks here.
import type { PartnerGstInvoicePort, RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';

export function createPartnerGstInvoicePort(): PartnerGstInvoicePort {
  return {
    async hasGstInvoice(
      tx: Tx,
      ctx: RequestContext,
      connectorId: string,
      calculationId: string,
    ): Promise<boolean> {
      const res = await sql<{ one: number }>`
        select 1 as one from invoice
         where tenant_id = ${ctx.principal.tenantId} and direction = 'FROM_CONNECTOR' and party_id = ${connectorId}
           and status <> 'VOID' and ${calculationId} = any(calculation_ids)
         limit 1`.execute(tx);
      return res.rows.length > 0;
    },
  };
}
