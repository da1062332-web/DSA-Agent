// TEST-ORG-P301-W: telecaller routing fields on a work queue (task P3-01).
import { describe, expect, it } from 'vitest';
import { parsePrefixes, routingError } from './TelecallerRoutingFields';

describe('TEST-ORG-P301-W queue telecaller routing fields', () => {
  it('TEST-ORG-P301-W01 prefixes are split on commas and spaces, deduplicated, and bad tokens reported', () => {
    expect(parsePrefixes('411, 4120 ,411\n560')).toEqual({ prefixes: ['411', '4120', '560'], invalid: [] });
    expect(parsePrefixes('0411, 4110450, 41a, 412')).toEqual({
      prefixes: ['412'],
      invalid: ['0411', '4110450', '41a'],
    });
    expect(parsePrefixes('  ')).toEqual({ prefixes: [], invalid: [] });
  });

  it('TEST-ORG-P301-W02 prefixes need a language; a language alone or nothing at all is fine', () => {
    expect(routingError([], '411')).toMatch(/language/);
    expect(routingError(['MR'], '411, 0411')).toMatch(/0411/);
    expect(routingError(['MR'], '')).toBeNull();
    expect(routingError(['MR', 'HI'], '411')).toBeNull();
    expect(routingError([], '')).toBeNull();
  });
});
