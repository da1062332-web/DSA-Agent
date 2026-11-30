// apps/api/src/modules/origination/connectors/hierarchy.ts — owner: Bhushan — P2-03 sub-DSA chain with split commission.
// The connector tree: who is whose parent, the rates on each edge, and the checks that keep the tree payable.
//   * createConnectorHierarchyPort: the sub-agent chain above a connector, for the finance module's commission split.
//   * validateConnectorTree: run before a parent or a rate is saved. Refuses (422) a parent in another tenant or unknown, a
//     connector as its own parent, a cycle, a chain deeper than 5 levels, and a configuration whose shares add up to more than 100%.
//   * listDownline: the connectors below one connector, with their level.
import {
  AppError,
  chainTotalRate,
  MAX_SPLIT_LEVEL,
  wouldCreateCycle,
  type ConnectorChainLink,
  type ConnectorHierarchyPort,
  type RequestContext,
  type SplitNode,
  type Tx,
} from '@dsa/contracts';
import { sql } from 'kysely';

/** The share assumed for a connector with none configured: the rate before P2-03, kept so the check matches the calculation. */
const DEFAULT_SHARE = 0.7;
/** A hard stop on any walk, so a damaged tree can never loop. The database trigger already keeps the tree acyclic. */
const WALK_LIMIT = 12;

interface NodeRow {
  id: string;
  parent_connector_id: string | null;
  split_share_rate: string | null;
  parent_override_rate: string | null;
}

const num = (v: string | null): number | null => (v === null ? null : Number(v));
const toNode = (r: NodeRow): SplitNode => ({
  id: r.id,
  parentId: r.parent_connector_id,
  shareRate: num(r.split_share_rate),
  overrideRate: num(r.parent_override_rate),
});

/** `startId` and every ancestor above it, nearest first. */
async function loadAncestors(tx: Tx, tenantId: string, startId: string): Promise<SplitNode[]> {
  const res = await sql<NodeRow & { depth: number }>`
    WITH RECURSIVE up AS (
      SELECT id, parent_connector_id, split_share_rate, parent_override_rate, 1 AS depth
        FROM app.connector WHERE tenant_id = ${tenantId} AND id = ${startId}
      UNION ALL
      SELECT c.id, c.parent_connector_id, c.split_share_rate, c.parent_override_rate, up.depth + 1
        FROM app.connector c JOIN up ON c.tenant_id = ${tenantId} AND c.id = up.parent_connector_id
       WHERE up.depth < ${WALK_LIMIT}
    )
    SELECT * FROM up ORDER BY depth`.execute(tx);
  return res.rows.map(toNode);
}

/** Every connector below `rootId`, with its level (1 = a direct child). */
async function loadDescendants(
  tx: Tx,
  tenantId: string,
  rootId: string,
): Promise<(SplitNode & { level: number })[]> {
  const res = await sql<NodeRow & { level: number }>`
    WITH RECURSIVE down AS (
      SELECT id, parent_connector_id, split_share_rate, parent_override_rate, 1 AS level
        FROM app.connector WHERE tenant_id = ${tenantId} AND parent_connector_id = ${rootId}
      UNION ALL
      SELECT c.id, c.parent_connector_id, c.split_share_rate, c.parent_override_rate, down.level + 1
        FROM app.connector c JOIN down ON c.tenant_id = ${tenantId} AND c.parent_connector_id = down.id
       WHERE down.level < ${WALK_LIMIT}
    )
    SELECT * FROM down ORDER BY level, id`.execute(tx);
  return res.rows.map((r) => ({ ...toNode(r), level: Number(r.level) }));
}

export function createConnectorHierarchyPort(): ConnectorHierarchyPort {
  return {
    async commissionChain(tx: Tx, ctx: RequestContext, connectorId: string): Promise<ConnectorChainLink[]> {
      const nodes = await loadAncestors(tx, ctx.principal.tenantId, connectorId);
      return nodes.map((n) => ({ connectorId: n.id, shareRate: n.shareRate, overrideRate: n.overrideRate }));
    },
  };
}

export interface ProposedTree {
  /** The connector being changed; null for a connector that is being created (it has no id in the tree yet). */
  id: string;
  parentId: string | null;
  shareRate: number | null;
  overrideRate: number | null;
}

const invalid = (message: string, field: string, issue: string): AppError =>
  AppError.of('VALIDATION_ERROR', message, [{ field, issue }]);

/**
 * Checks the tree as it would be after the change. `existing` is false for a connector being created: it has no row yet, and so no
 * descendants. Throws AppError VALIDATION_ERROR (422); returns nothing when the change is sound.
 */
export async function validateConnectorTree(
  tx: Tx,
  ctx: RequestContext,
  proposed: ProposedTree,
  existing: boolean,
): Promise<void> {
  const tenantId = ctx.principal.tenantId;
  const { id, parentId, shareRate, overrideRate } = proposed;

  if (shareRate !== null && (shareRate < 0 || shareRate > 1)) {
    throw invalid('The direct share must be between 0 and 1.', 'splitShareRate', 'OUT_OF_RANGE');
  }
  if (overrideRate !== null && (overrideRate < 0 || overrideRate > 1)) {
    throw invalid('The parent override must be between 0 and 1.', 'parentOverrideRate', 'OUT_OF_RANGE');
  }
  if (overrideRate !== null && overrideRate > 0 && !parentId) {
    throw invalid('A parent override needs a parent connector.', 'parentOverrideRate', 'NEEDS_PARENT');
  }
  if ((shareRate ?? 0) + (overrideRate ?? 0) > 1) {
    throw invalid(
      'The direct share and the parent override add up to more than 100%.',
      'splitShareRate',
      'SPLIT_EXCEEDS_100_PERCENT',
    );
  }
  if (parentId && parentId === id) {
    throw invalid('A connector cannot be its own parent.', 'parentConnectorId', 'PARENT_IS_SELF');
  }

  // The nodes the walk needs: the parent's ancestors, the connector's descendants, and the connector itself as proposed.
  const byId = new Map<string, SplitNode>();
  if (parentId) {
    const ancestors = await loadAncestors(tx, tenantId, parentId);
    // A parent in another tenant, or one that does not exist, is not in this tenant's tree.
    if (ancestors.length === 0 || ancestors[0]!.id !== parentId) {
      throw invalid(
        'The parent connector was not found in this organization.',
        'parentConnectorId',
        'PARENT_NOT_FOUND',
      );
    }
    for (const n of ancestors) byId.set(n.id, n);
  }
  const descendants = existing ? await loadDescendants(tx, tenantId, id) : [];
  for (const d of descendants) byId.set(d.id, d);
  byId.set(id, { id, parentId, shareRate, overrideRate });

  if (parentId && wouldCreateCycle(byId, id, parentId)) {
    throw invalid(
      'That parent would put the connector among its own ancestors.',
      'parentConnectorId',
      'PARENT_CYCLE',
    );
  }

  // Depth: the connector's own position below the top, plus the deepest of its descendants.
  const levelOf = (nodeId: string): number => {
    let level = 0;
    let cursor = byId.get(nodeId)?.parentId ?? null;
    while (cursor && level <= WALK_LIMIT) {
      level += 1;
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    return level;
  };
  const deepest = Math.max(levelOf(id), ...descendants.map((d) => levelOf(d.id)));
  if (deepest > MAX_SPLIT_LEVEL) {
    throw invalid(
      `A connector chain may be at most ${MAX_SPLIT_LEVEL} levels deep.`,
      'parentConnectorId',
      'CHAIN_TOO_DEEP',
    );
  }

  // Every connector whose payout path runs through the edited one must still add up to at most 100%.
  for (const leadId of [id, ...descendants.map((d) => d.id)]) {
    if (chainTotalRate(byId, leadId, DEFAULT_SHARE) > 1) {
      throw invalid(
        'With this share and override, a commission on this connector or one below it would pay out more than 100%.',
        'splitShareRate',
        'SPLIT_EXCEEDS_100_PERCENT',
      );
    }
  }
}

export interface DownlineItem {
  id: string;
  legalName: string;
  status: string;
  parentConnectorId: string;
  /** 1 = a direct sub-agent, 2 = a sub-agent's sub-agent, and so on. */
  level: number;
  splitShareRate: number | null;
  parentOverrideRate: number | null;
}

/** The connectors below `connectorId`. `scope` is the caller's visibility clause, so a branch manager sees only what they may see. */
export async function listDownline(
  tx: Tx,
  ctx: RequestContext,
  connectorId: string,
  scope: ReturnType<typeof sql>,
): Promise<DownlineItem[]> {
  const res = await sql<{
    id: string;
    legal_name: string;
    status: string;
    parent_connector_id: string;
    level: number;
    split_share_rate: string | null;
    parent_override_rate: string | null;
  }>`
    WITH RECURSIVE down AS (
      SELECT id, 1 AS level FROM app.connector
       WHERE tenant_id = ${ctx.principal.tenantId} AND parent_connector_id = ${connectorId}
      UNION ALL
      SELECT c.id, down.level + 1 FROM app.connector c
        JOIN down ON c.tenant_id = ${ctx.principal.tenantId} AND c.parent_connector_id = down.id
       WHERE down.level < ${WALK_LIMIT}
    )
    SELECT c.id, c.legal_name, c.status, c.parent_connector_id, down.level, c.split_share_rate, c.parent_override_rate
      FROM app.connector c JOIN down ON down.id = c.id
     WHERE c.tenant_id = ${ctx.principal.tenantId} ${scope}
     ORDER BY down.level, c.legal_name, c.id
     LIMIT 500`.execute(tx);
  return res.rows.map((r) => ({
    id: r.id,
    legalName: r.legal_name,
    status: r.status,
    parentConnectorId: r.parent_connector_id,
    level: Number(r.level),
    splitShareRate: num(r.split_share_rate),
    parentOverrideRate: num(r.parent_override_rate),
  }));
}
