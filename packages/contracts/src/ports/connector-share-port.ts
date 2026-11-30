// packages/contracts/src/ports/connector-share-port.ts — owner: Bhushan — added 2026-11-30 (P2-03, additive, Contracts §15).
//
// Consumer: the finance module, which pays a connector its share of a lender commission. Finance does not read the connector table;
// origination/connectors answers through this port.
import type { RequestContext, Tx } from '../kernel';

export interface ConnectorSharePort {
  /**
   * Inside the caller's transaction. The connector's own share of the lender commission as a fraction 0..1, or null when the
   * connector has none configured (or is unknown in the caller's tenant). The caller falls back to the standard share.
   */
  getShareRate(tx: Tx, ctx: RequestContext, connectorId: string): Promise<number | null>;
}
