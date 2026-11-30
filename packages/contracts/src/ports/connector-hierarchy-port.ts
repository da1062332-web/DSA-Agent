// packages/contracts/src/ports/connector-hierarchy-port.ts — owner: Bhushan — added 2026-11-30 (P2-03, additive, Contracts §15).
//
// Consumer: the finance module, which splits one lender commission across a sub-agent chain. Finance does not read the
// connector table; origination/connectors answers through this port.
import type { RequestContext, Tx } from '../kernel';

/** One connector on the path from a lead's connector up to the top of its chain. */
export interface ConnectorChainLink {
  connectorId: string;
  /** The connector's direct share of the commission on its own leads, a fraction 0..1; null when none is configured. */
  shareRate: number | null;
  /** What this connector's parent earns on this connector's leads, a fraction 0..1; null when none is configured. */
  overrideRate: number | null;
}

export interface ConnectorHierarchyPort {
  /**
   * Inside the caller's transaction. The connector itself first, then its parent, grandparent and so on, all in the caller's
   * tenant. An unknown connector yields an empty list. Reads nothing beyond ids and rates.
   */
  commissionChain(tx: Tx, ctx: RequestContext, connectorId: string): Promise<ConnectorChainLink[]>;
}
