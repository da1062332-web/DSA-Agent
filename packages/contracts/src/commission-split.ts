// packages/contracts/src/commission-split.ts — owner: Bhushan — added 2026-11-30 (P2-03, additive, Contracts §15).
// Shared by finance (the split on a calculation) and origination/connectors (the check when a parent or rate is saved).
//
// Pure paise arithmetic, no I/O. A lender pays the DSA one commission. When the lead belongs to a sub-agent, that money is
// shared up the chain: the lead's own connector takes its direct share, each parent takes an override, and the DSA keeps
// the rest. Example: commission 10,000.00; Rao (share 60%) under Mehta (override 10%) -> Rao 6,000.00, Mehta 1,000.00,
// the DSA keeps 3,000.00.
//
// Rules:
//   * the rates of every level add up to at most 100% of the commission, else the split is refused (422);
//   * the lead connector's direct share is rounded half-up to the paise (as it was before P2-03, TC-COM-011); every override is
//     rounded down. If that ever makes the payables add up to more than the commission (only by a paise, only when the rates
//     add up to exactly 100%), the direct line gives the paise back. The paise lost to rounding stay with the DSA:
//     remainderPaise = gross - payables, never negative;
//   * a level whose amount is zero paise gets no payable.
import { AppError } from './kernel';

/** Rates are carried as parts per million (1_000_000 = 100%), so the sum check is exact integer arithmetic. */
const PPM = 1_000_000n;

/** The deepest chain a split may cover: the lead's connector plus five ancestors (matches commission_payable.split_level). */
export const MAX_SPLIT_LEVEL = 5;

/** One connector on the path from the lead's connector (level 0) up to the top of its chain. */
export interface SplitLink {
  connectorId: string;
  /** This connector's direct share of the commission on its own leads, as a fraction 0..1. null when none is set. */
  shareRate: number | null;
  /** What this connector's parent earns on this connector's leads, as a fraction 0..1. null or 0 means no override. */
  overrideRate: number | null;
}

export interface SplitLine {
  connectorId: string;
  /** The connector whose lead earned the commission. */
  sourceConnectorId: string;
  level: number;
  kind: 'DIRECT' | 'OVERRIDE';
  /** A fraction 0..1, six decimals. */
  rate: number;
  amountPaise: bigint;
}

export interface CommissionSplit {
  lines: SplitLine[];
  /** What the DSA keeps: the commission minus every payable. Never negative. */
  remainderPaise: bigint;
  totalRate: number;
}

const toPpm = (rate: number): bigint => BigInt(Math.round(rate * 1_000_000));

/**
 * `chain[0]` is the lead's connector and the rest are its ancestors, nearest first. `directRate` is a manual rate that wins
 * over chain[0].shareRate (the correction route); `defaultShareRate` is used when neither is set, so a connector with no
 * configured split behaves as before P2-03.
 */
export function computeCommissionSplit(
  grossPaise: bigint,
  chain: readonly SplitLink[],
  options: { directRate?: number | null; defaultShareRate: number },
): CommissionSplit {
  if (chain.length === 0) {
    throw AppError.of('VALIDATION_ERROR', 'A commission split needs at least the lead connector.');
  }
  if (chain.length > MAX_SPLIT_LEVEL + 1) {
    throw AppError.of(
      'VALIDATION_ERROR',
      `A connector chain may be at most ${MAX_SPLIT_LEVEL} levels deep.`,
      [{ field: 'connectorId', issue: 'CHAIN_TOO_DEEP' }],
    );
  }
  const seen = new Set<string>();
  for (const link of chain) {
    if (seen.has(link.connectorId)) {
      throw AppError.of('VALIDATION_ERROR', 'The connector chain loops back on itself.', [
        { field: 'connectorId', issue: 'PARENT_CYCLE' },
      ]);
    }
    seen.add(link.connectorId);
  }

  const source = chain[0]!;
  const rates: { link: SplitLink; level: number; kind: 'DIRECT' | 'OVERRIDE'; rate: number }[] = [
    {
      link: source,
      level: 0,
      kind: 'DIRECT',
      rate: options.directRate ?? source.shareRate ?? options.defaultShareRate,
    },
  ];
  for (let level = 1; level < chain.length; level++) {
    const child = chain[level - 1]!;
    const override = child.overrideRate ?? 0;
    if (override > 0) rates.push({ link: chain[level]!, level, kind: 'OVERRIDE', rate: override });
  }

  let totalPpm = 0n;
  for (const r of rates) {
    if (!(r.rate >= 0 && r.rate <= 1)) {
      throw AppError.of('VALIDATION_ERROR', 'A share rate must be between 0 and 1.', [
        { field: 'shareRate', issue: 'OUT_OF_RANGE' },
      ]);
    }
    totalPpm += toPpm(r.rate);
  }
  if (totalPpm > PPM) {
    throw AppError.of(
      'VALIDATION_ERROR',
      'The shares of this connector chain add up to more than 100% of the commission.',
      [{ field: 'shareRate', issue: 'SPLIT_EXCEEDS_100_PERCENT' }],
    );
  }

  const lines: SplitLine[] = [];
  let paid = 0n;
  for (const r of rates) {
    const scaled = grossPaise * toPpm(r.rate);
    const amountPaise = r.kind === 'DIRECT' ? (scaled + PPM / 2n) / PPM : scaled / PPM; // direct: half-up; override: down
    if (amountPaise <= 0n) continue;
    paid += amountPaise;
    lines.push({
      connectorId: r.link.connectorId,
      sourceConnectorId: source.connectorId,
      level: r.level,
      kind: r.kind,
      rate: Number(toPpm(r.rate)) / 1_000_000,
      amountPaise,
    });
  }
  if (paid > grossPaise && lines[0]?.kind === 'DIRECT') {
    const excess = paid - grossPaise;
    lines[0] = { ...lines[0], amountPaise: lines[0].amountPaise - excess };
    paid = grossPaise;
    if (lines[0].amountPaise <= 0n) lines.shift();
  }
  return { lines, remainderPaise: grossPaise - paid, totalRate: Number(totalPpm) / 1_000_000 };
}

/**
 * The same total check as the split, applied to a configuration instead of a commission: the lead connector's own share plus every
 * override above it, for each connector given as the lead. Used when an admin sets a parent or a rate, so a chain that could never
 * be paid out is refused when it is saved. `byId` holds every connector the check needs (the edited one, its ancestors and its
 * descendants); a missing parent ends the walk.
 */
export interface SplitNode {
  id: string;
  parentId: string | null;
  shareRate: number | null;
  overrideRate: number | null;
}

export function chainTotalRate(
  byId: ReadonlyMap<string, SplitNode>,
  leadId: string,
  defaultShareRate: number,
): number {
  const lead = byId.get(leadId);
  if (!lead) return 0;
  let total = toPpm(lead.shareRate ?? defaultShareRate);
  let child: SplitNode = lead;
  const visited = new Set<string>([lead.id]);
  while (child.parentId) {
    const parent = byId.get(child.parentId);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    total += toPpm(child.overrideRate ?? 0);
    child = parent;
  }
  return Number(total) / 1_000_000;
}

/** True when making `parentId` the parent of `id` would put `id` among its own ancestors. */
export function wouldCreateCycle(
  byId: ReadonlyMap<string, Pick<SplitNode, 'id' | 'parentId'>>,
  id: string,
  parentId: string,
): boolean {
  let cursor: string | null = parentId;
  const visited = new Set<string>();
  while (cursor) {
    if (cursor === id) return true;
    if (visited.has(cursor)) return true; // an existing loop above the parent is as bad
    visited.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}
