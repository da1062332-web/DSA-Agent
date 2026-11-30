// TEST-CON-SPLIT-UI: the parent-and-split form rules (P2-03). The API decides the chain-wide limits; these cover what the form can see.
import { describe, expect, it } from 'vitest';
import type { ConnectorDownlineItem } from '@dsa/contracts';
import {
  downlineLevelLabel,
  excludedParentIds,
  fractionToPercent,
  percentToFraction,
  splitFormErrors,
  splitPayload,
} from './connector-split-model';
import { statementKindLabel } from './portal-model';

describe('TEST-CON-SPLIT-UI connector split form', () => {
  it('TEST-CON-SPLIT-UI-01 percentages become fractions and back', () => {
    expect(percentToFraction('60')).toBe(0.6);
    expect(percentToFraction('12.5')).toBe(0.125);
    expect(percentToFraction('')).toBeNull();
    expect(percentToFraction('101')).toBeNaN();
    expect(percentToFraction('abc')).toBeNaN();
    expect(fractionToPercent(0.6)).toBe('60');
    expect(fractionToPercent(0.125)).toBe('12.5');
    expect(fractionToPercent(null)).toBe('');
  });

  it('TEST-CON-SPLIT-UI-02 an override needs a parent, and share plus override cannot pass 100%', () => {
    expect(
      splitFormErrors({ parentConnectorId: null, shareText: '60', overrideText: '10' }).override,
    ).toMatch(/needs a parent/);
    expect(
      splitFormErrors({ parentConnectorId: 'con_1', shareText: '95', overrideText: '10' }).share,
    ).toMatch(/more than 100%/);
    expect(splitFormErrors({ parentConnectorId: 'con_1', shareText: '60', overrideText: '10' })).toEqual({});
    expect(splitFormErrors({ parentConnectorId: null, shareText: '', overrideText: '' })).toEqual({});
  });

  it('TEST-CON-SPLIT-UI-03 the payload clears the override when there is no parent and leaves empty rates null', () => {
    expect(splitPayload({ parentConnectorId: 'con_1', shareText: '60', overrideText: '10' })).toEqual({
      parentConnectorId: 'con_1',
      splitShareRate: 0.6,
      parentOverrideRate: 0.1,
    });
    expect(splitPayload({ parentConnectorId: null, shareText: '', overrideText: '10' })).toEqual({
      parentConnectorId: null,
      splitShareRate: null,
      parentOverrideRate: null,
    });
  });

  it('TEST-CON-SPLIT-UI-04 the parent picker leaves out the connector and its whole downline', () => {
    const downline = [{ id: 'con_b' }, { id: 'con_c' }] as ConnectorDownlineItem[];
    expect(excludedParentIds('con_a', downline)).toEqual(['con_a', 'con_b', 'con_c']);
    expect(excludedParentIds(null, [])).toEqual([]);
    expect(downlineLevelLabel(1)).toBe('Direct sub-agent');
    expect(downlineLevelLabel(3)).toBe('Level 3 below');
  });

  it('TEST-CON-SPLIT-UI-05 a partner statement line says whether it is a direct share or an override', () => {
    expect(statementKindLabel('OVERRIDE')).toBe('Override on sub-agents');
    expect(statementKindLabel('DIRECT')).toBe('Direct share');
    expect(statementKindLabel(undefined)).toBe('Direct share');
  });
});
