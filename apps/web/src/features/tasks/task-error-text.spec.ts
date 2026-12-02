// Re-test 2026-12-02, TASK-01: a task refused for a PAN in its title only said "Request validation failed", not why.
import { describe, expect, it } from 'vitest';
import { ApiError, taskErrorText } from './api';

describe('task error text (re-test TASK-01)', () => {
  it('TEST-UI-TASK-ERR-01 each refused field is named with its reason', () => {
    const err = new ApiError('VALIDATION_ERROR', 'Request validation failed', 422, [
      { field: 'title', issue: 'must not contain a PAN, Aadhaar or account number, or a date of birth' },
      {
        field: 'nextAction.followUpTitle',
        issue: 'must not contain a PAN, Aadhaar or account number, or a date of birth',
      },
    ]);
    expect(taskErrorText(err)).toBe(
      'Title: must not contain a PAN, Aadhaar or account number, or a date of birth; Follow-up title: must not contain a PAN, Aadhaar or account number, or a date of birth',
    );
  });

  it('TEST-UI-TASK-ERR-02 other errors read as the shared client words them', () => {
    expect(
      taskErrorText(
        new ApiError('VERSION_CONFLICT', 'Task update conflicted with another change (ETag mismatch).', 409),
      ),
    ).toMatch(/^Someone else changed this record/);
    expect(taskErrorText(new ApiError('VALIDATION_ERROR', 'Request validation failed', 422, []))).toBe(
      'Request validation failed',
    );
  });
});
