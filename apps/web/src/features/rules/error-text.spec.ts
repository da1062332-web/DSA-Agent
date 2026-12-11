// apps/web/src/features/rules/error-text.spec.ts — owner: Developer 6
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import { ruleErrorText } from './error-text';

const refused = (field: string) =>
  new ApiError('VALIDATION_ERROR', 422, 'Request validation failed.', undefined, [
    { field, issue: 'CUSTOM' },
  ]);

describe('Rule screen error text', () => {
  it('TEST-UI-BRE-007 says why free text was refused', () => {
    for (const field of [
      'name',
      'changeReason',
      'comment',
      'definition.rules.0.explanation',
      'definition.rules.0.output',
      'definition.rules.0.conditions.0.value',
      'definition.defaultOutput',
      'definition.rules.0.uid',
      'definition.rules.0.conditions.0.field',
      'input',
      'expectedOutput',
      'scope',
      'facts',
    ]) {
      expect(ruleErrorText(refused(field))).toBe(
        'Leave out PAN, Aadhaar, account numbers and dates of birth.',
      );
    }
  });

  it('TEST-UI-BRE-008 keeps the usual text for any other error', () => {
    expect(ruleErrorText(refused('scopeRef'))).toContain('Request validation failed.');
    expect(ruleErrorText(new Error('Invalid JSON'))).toBe('Invalid JSON');
  });
});
