// apps/api/src/modules/origination/connectors/share-port.ts — owner: Bhushan — P2-03 commission split between the DSA and a connector.
// The finance module pays a connector its own share of a lender commission and never reads the connector table; it asks through
// ConnectorSharePort. The share is a fraction 0..1 stored on the connector (split_share_rate); null means the standard share applies.
import type { ConnectorSharePort, RequestContext, Tx } from '@dsa/contracts';
import { sql } from 'kysely';

export function createConnectorSharePort(): ConnectorSharePort {
  return {
    async getShareRate(tx: Tx, ctx: RequestContext, connectorId: string): Promise<number | null> {
      const res = await sql<{ split_share_rate: string | null }>`
        SELECT split_share_rate FROM app.connector
         WHERE tenant_id = ${ctx.principal.tenantId} AND id = ${connectorId}`.execute(tx);
      const rate = res.rows[0]?.split_share_rate;
      return rate === null || rate === undefined ? null : Number(rate);
    },
  };
}
