// apps/web/src/features/rules/test-case-status.spec.ts — owner: Developer 6
import { CreateTestCaseRequestSchema } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { TEST_CASE_STATUSES } from './types';

describe('Add Test Case form statuses', () => {
  it('TEST-UI-BRE-006 offers exactly the expected statuses the API accepts', () => {
    expect(TEST_CASE_STATUSES.map((s) => s.value)).toEqual(['OK', 'NO_MATCH', 'UNKNOWN']);
    for (const { value } of TEST_CASE_STATUSES) {
      const body = { name: 'case', input: {}, expectedStatus: value, expectedOutput: {} };
      expect(CreateTestCaseRequestSchema.safeParse(body).success).toBe(true);
    }
  });
});
