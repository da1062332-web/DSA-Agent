// Manual test report 2026-12-02, TASK-03 / DEF-08: a completion note holding a PAN was accepted and stored. Free text on a task now goes
// through the one S3 guard (freeTextNoS3, TEST-SECRETS-06). Synthetic values only.
import { describe, expect, it } from 'vitest';
import { CompleteTaskInputSchema, CreateTaskInputSchema } from './types';

const base = {
  type: 'FOLLOW_UP',
  ownerUserId: 'usr_a',
  linkedType: 'LEAD',
  linkedId: 'lead_a',
  branchId: 'br_a',
  dueAt: '2026-12-03T04:30:00Z',
};

describe('task free text refuses identity and account numbers (DEF-08)', () => {
  it('TEST-TASK-S3-01 a completion note with a PAN, an Aadhaar or an account number is refused', () => {
    for (const note of [
      'Customer PAN ABCDE1234F checked',
      'Aadhaar 2345 6789 0123 seen',
      'Account 123456789012 verified',
    ]) {
      expect(CompleteTaskInputSchema.safeParse({ outcomeCode: 'DONE', completionNote: note }).success).toBe(
        false,
      );
    }
  });

  it('TEST-TASK-S3-02 an ordinary note and no note are accepted', () => {
    expect(
      CompleteTaskInputSchema.safeParse({
        outcomeCode: 'DONE',
        completionNote: 'Spoke to the customer, call back Monday.',
      }).success,
    ).toBe(true);
    expect(CompleteTaskInputSchema.safeParse({ outcomeCode: 'DONE' }).success).toBe(true);
  });

  it('TEST-TASK-S3-03 a title or a follow-up title with a PAN is refused', () => {
    expect(CreateTaskInputSchema.safeParse({ ...base, title: 'Collect PAN ABCDE1234F' }).success).toBe(false);
    expect(CreateTaskInputSchema.safeParse({ ...base, title: 'Collect salary slips' }).success).toBe(true);
    expect(
      CompleteTaskInputSchema.safeParse({
        outcomeCode: 'DONE',
        nextAction: {
          createFollowUp: true,
          followUpDueAt: '2026-12-04T04:30:00Z',
          followUpTitle: 'Verify PAN ABCDE1234F',
        },
      }).success,
    ).toBe(false);
  });
});
