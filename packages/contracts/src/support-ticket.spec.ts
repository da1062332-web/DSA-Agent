// P4-12 support desk contract (owner: Dipanshu): what a report must carry, the moves a ticket may make, the root cause a resolve needs,
// the SLA from the priority, and no identity numbers in the free text.
import { describe, expect, it } from 'vitest';
import {
  SupportSlaSettingsSchema,
  SupportTicketCreateSchema,
  SupportTicketPatchSchema,
  SupportTicketTransitionSchema,
  supportDueAt,
  supportTransitionProblem,
} from './support-ticket';

const report = {
  referenceType: 'LOAN_APPLICATION',
  referenceId: 'app_01JSYNTHETIC0000000000000',
  stageAtReport: 'SUBMITTED',
  issueType: 'LENDER_INTEGRATION',
  priority: 'P2',
  title: 'Lender case will not submit',
  description: 'The submit button spins and nothing happens.',
};

describe('P4-12 support desk contract', () => {
  it('TEST-SUP-C-001 a report names a record (or GENERAL with none), a stage code and plain text; priority defaults to P3', () => {
    expect(SupportTicketCreateSchema.safeParse(report).success).toBe(true);
    const general = SupportTicketCreateSchema.parse({
      ...report,
      referenceType: 'GENERAL',
      referenceId: null,
      priority: undefined,
    });
    expect(general.priority).toBe('P3');
    expect(SupportTicketCreateSchema.safeParse({ ...report, referenceId: null }).success).toBe(false);
    expect(SupportTicketCreateSchema.safeParse({ ...report, referenceType: 'GENERAL' }).success).toBe(false);
    expect(SupportTicketCreateSchema.safeParse({ ...report, stageAtReport: 'submitted; drop' }).success).toBe(
      false,
    );
    expect(SupportTicketCreateSchema.safeParse({ ...report, reporterId: 'usr_x' }).success).toBe(false); // strict
  });

  it('TEST-SUP-C-002 title, description and root cause refuse a PAN, an Aadhaar or an account number', () => {
    expect(
      SupportTicketCreateSchema.safeParse({ ...report, description: 'Customer PAN ABCDE1234F fails' })
        .success,
    ).toBe(false);
    expect(
      SupportTicketCreateSchema.safeParse({ ...report, title: 'Aadhaar 2345 6789 0123 wrong' }).success,
    ).toBe(false);
    expect(
      SupportTicketTransitionSchema.safeParse({
        toStatus: 'RESOLVED',
        rootCause: 'Account 004512345678 was blocked',
      }).success,
    ).toBe(false);
  });

  it('TEST-SUP-C-003 OPEN → IN_PROGRESS → RESOLVED → CLOSED, a resolved ticket can be reopened, a closed one cannot move; resolving needs a root cause', () => {
    expect(supportTransitionProblem('OPEN', 'IN_PROGRESS', undefined)).toBeNull();
    expect(supportTransitionProblem('IN_PROGRESS', 'RESOLVED', 'Missing empanelment')).toBeNull();
    expect(supportTransitionProblem('RESOLVED', 'CLOSED', undefined)).toBeNull();
    expect(supportTransitionProblem('RESOLVED', 'IN_PROGRESS', undefined)).toBeNull();
    expect(supportTransitionProblem('IN_PROGRESS', 'RESOLVED', undefined)).toMatchObject({
      code: 'VALIDATION_ERROR',
      field: 'rootCause',
    });
    expect(supportTransitionProblem('IN_PROGRESS', 'RESOLVED', '   ')?.code).toBe('VALIDATION_ERROR');
    expect(supportTransitionProblem('CLOSED', 'IN_PROGRESS', undefined)?.code).toBe('INVALID_STATE');
    expect(supportTransitionProblem('OPEN', 'CLOSED', undefined)?.code).toBe('INVALID_STATE');
    // The refusal is written in plain words, with the right article, never the enum names.
    expect(supportTransitionProblem('IN_PROGRESS', 'CLOSED', undefined)?.message).toBe(
      'An in-progress ticket cannot move to closed.',
    );
    expect(supportTransitionProblem('OPEN', 'CLOSED', undefined)?.message).toBe(
      'An open ticket cannot move to closed.',
    );
    expect(supportTransitionProblem('CLOSED', 'OPEN', undefined)?.message).toBe(
      'A closed ticket cannot move to open.',
    );
  });

  it('TEST-SUP-C-004 the due time is the priority hours after reporting: defaults 4 h, 24 h, 72 h, or the tenant setting', () => {
    const at = new Date('2026-12-02T10:00:00Z');
    expect(supportDueAt(at, 'P1').toISOString()).toBe('2026-12-02T14:00:00.000Z');
    expect(supportDueAt(at, 'P2').toISOString()).toBe('2026-12-03T10:00:00.000Z');
    expect(supportDueAt(at, 'P3').toISOString()).toBe('2026-12-05T10:00:00.000Z');
    expect(supportDueAt(at, 'P1', { P1: 2 }).toISOString()).toBe('2026-12-02T12:00:00.000Z');
    expect(SupportSlaSettingsSchema.safeParse({ hours: { P1: 0, P2: 24, P3: 72 } }).success).toBe(false);
    expect(SupportTicketPatchSchema.safeParse({}).success).toBe(false);
  });
});
