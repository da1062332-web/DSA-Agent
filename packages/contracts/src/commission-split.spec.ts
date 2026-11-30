// TEST-SPLIT-xx: the sub-DSA commission split (P2-03). Pure arithmetic, synthetic ids.
import { describe, expect, it } from 'vitest';
import { chainTotalRate, computeCommissionSplit, wouldCreateCycle, type SplitNode } from './commission-split';

const rao = { connectorId: 'con_rao', shareRate: 0.6, overrideRate: 0.1 };
const mehta = { connectorId: 'con_mehta', shareRate: null, overrideRate: null };

describe('TEST-SPLIT computeCommissionSplit', () => {
  it('TEST-SPLIT-01 Rao 60% under Mehta 10% on 10,000.00 pays 6,000.00 and 1,000.00; the DSA keeps 3,000.00', () => {
    const split = computeCommissionSplit(1_000_000n, [rao, mehta], { defaultShareRate: 0.7 });
    expect(split.lines.map((l) => [l.connectorId, l.kind, l.level, l.amountPaise])).toEqual([
      ['con_rao', 'DIRECT', 0, 600_000n],
      ['con_mehta', 'OVERRIDE', 1, 100_000n],
    ]);
    expect(split.remainderPaise).toBe(300_000n);
    expect(split.lines.every((l) => l.sourceConnectorId === 'con_rao')).toBe(true);
  });

  it('TEST-SPLIT-02 a connector with no parent and no configured share keeps the 70% it had before the split existed', () => {
    const split = computeCommissionSplit(
      1_000_000n,
      [{ connectorId: 'con_a', shareRate: null, overrideRate: null }],
      {
        defaultShareRate: 0.7,
      },
    );
    expect(split.lines).toHaveLength(1);
    expect(split.lines[0]!.amountPaise).toBe(700_000n);
    expect(split.remainderPaise).toBe(300_000n);
  });

  it('TEST-SPLIT-03 a manual rate wins over the configured share', () => {
    const split = computeCommissionSplit(1_000_000n, [rao, mehta], {
      directRate: 0.5,
      defaultShareRate: 0.7,
    });
    expect(split.lines[0]!.amountPaise).toBe(500_000n);
    expect(split.lines[1]!.amountPaise).toBe(100_000n);
  });

  it('TEST-SPLIT-04 shares that add up to more than 100% are refused with a 422', () => {
    const greedy = { connectorId: 'con_rao', shareRate: 0.95, overrideRate: 0.1 };
    expect(() => computeCommissionSplit(1_000_000n, [greedy, mehta], { defaultShareRate: 0.7 })).toThrowError(
      /more than 100%/,
    );
    try {
      computeCommissionSplit(1_000_000n, [greedy, mehta], { defaultShareRate: 0.7 });
    } catch (e) {
      expect((e as { httpStatus?: number }).httpStatus).toBe(422);
    }
  });

  it('TEST-SPLIT-05 exactly 100% is allowed and the DSA keeps nothing', () => {
    const full = { connectorId: 'con_rao', shareRate: 0.9, overrideRate: 0.1 };
    const split = computeCommissionSplit(1_000_000n, [full, mehta], { defaultShareRate: 0.7 });
    expect(split.remainderPaise).toBe(0n);
    expect(split.lines.reduce((a, l) => a + l.amountPaise, 0n)).toBe(1_000_000n);
  });

  it('TEST-SPLIT-06 payables never add up to more than the commission, whatever the paise', () => {
    // 3 paise at 50% + 50%: half-up on the direct line would give 2 + 1 = 3 (fine), 1 paise at 50% + 50% gives 1 + 0.
    for (const gross of [1n, 2n, 3n, 7n, 99n, 100_001n, 1_234_567n]) {
      for (const [d, o] of [
        [0.5, 0.5],
        [0.333333, 0.666667],
        [0.6, 0.4],
        [0.7, 0.3],
      ] as const) {
        const split = computeCommissionSplit(
          gross,
          [{ connectorId: 'a', shareRate: d, overrideRate: o }, mehta],
          { defaultShareRate: 0.7 },
        );
        const paid = split.lines.reduce((a, l) => a + l.amountPaise, 0n);
        expect(paid <= gross).toBe(true);
        expect(split.remainderPaise).toBe(gross - paid);
        expect(split.remainderPaise >= 0n).toBe(true);
      }
    }
  });

  it('TEST-SPLIT-07 the override rounds down to the paise and the remainder goes to the DSA', () => {
    // 100.01 at a 10% override: 1000.1 paise -> 1000; the direct 60% of 10001 paise is 6000.6 -> 6001 (half-up).
    const split = computeCommissionSplit(10_001n, [rao, mehta], { defaultShareRate: 0.7 });
    expect(split.lines[1]!.amountPaise).toBe(1_000n);
    expect(split.lines[0]!.amountPaise).toBe(6_001n);
    expect(split.remainderPaise).toBe(10_001n - 6_001n - 1_000n);
  });

  it('TEST-SPLIT-08 a three-level chain pays one line per level', () => {
    const chain = [
      { connectorId: 'c0', shareRate: 0.5, overrideRate: 0.1 },
      { connectorId: 'c1', shareRate: null, overrideRate: 0.05 },
      { connectorId: 'c2', shareRate: null, overrideRate: null },
    ];
    const split = computeCommissionSplit(1_000_000n, chain, { defaultShareRate: 0.7 });
    expect(split.lines.map((l) => [l.connectorId, l.amountPaise])).toEqual([
      ['c0', 500_000n],
      ['c1', 100_000n],
      ['c2', 50_000n],
    ]);
    expect(split.remainderPaise).toBe(350_000n);
  });

  it('TEST-SPLIT-09 a parent with a zero override gets no payable', () => {
    const split = computeCommissionSplit(
      1_000_000n,
      [{ connectorId: 'a', shareRate: 0.6, overrideRate: 0 }, mehta],
      { defaultShareRate: 0.7 },
    );
    expect(split.lines).toHaveLength(1);
  });

  it('TEST-SPLIT-10 a looping or too-deep chain is refused', () => {
    expect(() =>
      computeCommissionSplit(100n, [rao, { ...mehta, connectorId: 'con_rao' }], { defaultShareRate: 0.7 }),
    ).toThrowError(/loops/);
    const deep = Array.from({ length: 7 }, (_, i) => ({
      connectorId: `c${i}`,
      shareRate: null,
      overrideRate: null,
    }));
    expect(() => computeCommissionSplit(100n, deep, { defaultShareRate: 0.7 })).toThrowError(/levels deep/);
  });
});

const tree = (rows: [string, string | null, number | null, number | null][]): Map<string, SplitNode> =>
  new Map(
    rows.map(([id, parentId, shareRate, overrideRate]) => [id, { id, parentId, shareRate, overrideRate }]),
  );

describe('TEST-SPLIT the saved tree', () => {
  it('TEST-SPLIT-11 wouldCreateCycle sees a parent among the connector’s own descendants and itself', () => {
    const t = tree([
      ['a', null, null, null],
      ['b', 'a', 0.6, 0.1],
      ['c', 'b', 0.6, 0.1],
    ]);
    expect(wouldCreateCycle(t, 'a', 'c')).toBe(true); // a under its grandchild
    expect(wouldCreateCycle(t, 'a', 'b')).toBe(true);
    expect(wouldCreateCycle(t, 'a', 'a')).toBe(true);
    expect(wouldCreateCycle(t, 'c', 'a')).toBe(false); // c directly under a: no loop
  });

  it('TEST-SPLIT-12 chainTotalRate adds the lead share and each override above it', () => {
    const t = tree([
      ['mehta', 'boss', 0.7, 0.05],
      ['rao', 'mehta', 0.6, 0.1],
      ['boss', null, null, null],
    ]);
    expect(chainTotalRate(t, 'rao', 0.7)).toBeCloseTo(0.6 + 0.1 + 0.05, 6);
    expect(chainTotalRate(t, 'mehta', 0.7)).toBeCloseTo(0.75, 6);
    expect(chainTotalRate(t, 'boss', 0.7)).toBeCloseTo(0.7, 6);
  });
});
