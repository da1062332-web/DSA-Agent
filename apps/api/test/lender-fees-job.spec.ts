// apps/api/test/lender-fees-job.spec.ts — owner: Devyani — P4-09 fee reminder sweep (migration 0143).
// A sweep that raises a task twice is worse than one that raises none, so the idempotency key is asserted literally
// rather than through its effect. The test that matters most here is TEST-LFEE-031: the sweep and the badge on the
// screen must call the same fees overdue, or the job chases rows the user cannot see as late.
import { todayDateOnly, type ApplicationPort, type Tx } from '@dsa/contracts';
import { FakeTaskPort } from '@dsa/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { chaseBeforeDay, sweepRemindableFees } from '../src/modules/origination/lender-cases/fees-job';
import { InMemoryLenderFeeRepository } from '../src/modules/origination/lender-cases/fees-repository';
import { toLenderFeeResponse, type LenderFeeRow } from '../src/modules/origination/lender-cases/fees-types';

const TENANT = 'ten_01J00000000000000000000001';
const CASE = 'lcs_01J00000000000000000000001';
const tx = {} as Tx;

/** 10 December, local. The window is 3 days, so a fee recorded on the 6th is late and one on the 7th is not. */
const NOW = new Date(2026, 11, 10, 9, 0, 0);
const localDay = (y: number, m: number, d: number) => new Date(y, m - 1, d, 9, 0, 0);

const applicationPort = {
  getApplicationSummary: async () => ({ id: 'app_1', branchId: 'brn_mum01' }),
} as unknown as ApplicationPort;

const fee = (over: Partial<LenderFeeRow> & { id: string }): LenderFeeRow => ({
  tenant_id: TENANT,
  lender_case_id: CASE,
  fee_type: 'IMD',
  amount: '2500.00',
  mode: null,
  receipt_ref: null,
  paid_on: null,
  status: 'EXPECTED',
  notes: null,
  lock_version: 0,
  created_at: localDay(2026, 12, 6),
  created_by: 'usr_seed',
  updated_at: localDay(2026, 12, 6),
  updated_by: 'usr_last_toucher',
  ...over,
});

function build() {
  const repository = new InMemoryLenderFeeRepository();
  repository.addCase(TENANT, CASE, 'app_1');
  const taskPort = new FakeTaskPort();
  return { repository, taskPort, deps: { taskPort, applicationPort } };
}

describe('P4-09 lender fee reminder sweep', () => {
  it('TEST-LFEE-030 raises one task per fee still unpaid past the window', async () => {
    const { repository, taskPort, deps } = build();
    repository.fees.set('lfee_1', fee({ id: 'lfee_1' }));
    repository.fees.set('lfee_2', fee({ id: 'lfee_2', fee_type: 'LOGIN', amount: '1500.00' }));

    const result = await sweepRemindableFees(tx, TENANT, repository, deps, NOW);

    expect(result.tasksRaised).toBe(2);
    expect(taskPort.commands).toHaveLength(2);
    expect(taskPort.commands[0]!.title).toContain('Lender fee still unpaid after 3 days');
    expect(taskPort.commands[0]!.title).toContain('IMD');
    expect(taskPort.commands[1]!.title).toContain('LOGIN');
  });

  it('TEST-LFEE-031 the sweep and the screen agree, day for day, on which fees are overdue', async () => {
    // The one bug this guards is drift: the badge is computed in fees-types from recorded + window < today, and the
    // sweep asks the database for rows recorded before today - window. Those are the same statement rearranged, and
    // if either side is ever edited alone this fails rather than quietly chasing the wrong rows.
    const on = todayDateOnly(NOW);

    for (let age = 0; age <= 6; age++) {
      const { repository, taskPort, deps } = build();
      const recorded = new Date(2026, 11, 10 - age, 9, 0, 0);
      const row = fee({ id: `lfee_age_${age}`, created_at: recorded });
      repository.fees.set(row.id, row);

      const badgeSaysOverdue = toLenderFeeResponse(row, on).overdue;
      const sweepRaised = (await sweepRemindableFees(tx, TENANT, repository, deps, NOW)).tasksRaised > 0;

      expect(sweepRaised, `age ${age} days: badge=${badgeSaysOverdue} sweep=${sweepRaised}`).toBe(
        badgeSaysOverdue,
      );
      expect(taskPort.commands.length).toBe(badgeSaysOverdue ? 1 : 0);
    }
  });

  it('TEST-LFEE-032 a fee recorded exactly at the window is not yet chased', async () => {
    const { repository, taskPort, deps } = build();
    // Recorded on the 7th, chased from the 10th: today is the 10th, so it is due today, not late.
    repository.fees.set('lfee_1', fee({ id: 'lfee_1', created_at: localDay(2026, 12, 7) }));

    expect((await sweepRemindableFees(tx, TENANT, repository, deps, NOW)).tasksRaised).toBe(0);
    expect(taskPort.commands).toHaveLength(0);
  });

  it('TEST-LFEE-033 a fee that is paid, refunded or waived is never chased', async () => {
    const { repository, deps } = build();
    repository.fees.set('lfee_1', fee({ id: 'lfee_1', status: 'PAID', paid_on: localDay(2026, 12, 7) }));
    repository.fees.set('lfee_2', fee({ id: 'lfee_2', status: 'WAIVED' }));
    repository.fees.set('lfee_3', fee({ id: 'lfee_3', status: 'REFUNDED', paid_on: localDay(2026, 12, 7) }));

    expect((await sweepRemindableFees(tx, TENANT, repository, deps, NOW)).tasksRaised).toBe(0);
  });

  it('TEST-LFEE-034 the idempotency key is per fee and per day', async () => {
    const { repository, taskPort, deps } = build();
    repository.fees.set('lfee_1', fee({ id: 'lfee_1' }));

    await sweepRemindableFees(tx, TENANT, repository, deps, NOW);
    // Running twice on the same day must raise nothing twice; the task port's own idempotency does the rest.
    await sweepRemindableFees(tx, TENANT, repository, deps, NOW);
    expect(taskPort.commands.map((c) => c.idempotencyKey)).toEqual([
      'lfee_due_lfee_1_2026-12-10',
      'lfee_due_lfee_1_2026-12-10',
    ]);

    // Tomorrow the same unpaid fee earns a fresh key, so it is chased again rather than swallowed by yesterday's.
    const tomorrow = new Date(2026, 11, 11, 9, 0, 0);
    await sweepRemindableFees(tx, TENANT, repository, deps, tomorrow);
    expect(taskPort.commands.at(-1)!.idempotencyKey).toBe('lfee_due_lfee_1_2026-12-11');
  });

  it('TEST-LFEE-035 the task goes to whoever last touched the fee, not to a queue', async () => {
    const { repository, taskPort, deps } = build();
    repository.fees.set('lfee_1', fee({ id: 'lfee_1', updated_by: 'usr_ops_priya' }));

    await sweepRemindableFees(tx, TENANT, repository, deps, NOW);
    expect(taskPort.commands[0]!.owner).toEqual({ userId: 'usr_ops_priya' });
    // Linked to the case, so the task opens where the work is.
    expect(taskPort.commands[0]!.linked).toMatchObject({
      type: 'LENDER_CASE',
      id: CASE,
      branchId: 'brn_mum01',
    });
  });

  it('TEST-LFEE-036 the title stays inside the task.title CHECK', async () => {
    const { repository, taskPort, deps } = build();
    repository.fees.set('lfee_1', fee({ id: 'lfee_1', amount: '9999999999999999.99' }));

    await sweepRemindableFees(tx, TENANT, repository, deps, NOW);
    // Migration 0030: char_length BETWEEN 3 AND 200. One over-long title would fail the INSERT and, because a
    // sweep raises every task in one transaction, would kill the whole night's run for the tenant.
    const title = taskPort.commands[0]!.title;
    expect(title.length).toBeGreaterThanOrEqual(3);
    expect(title.length).toBeLessThanOrEqual(200);
  });

  it('TEST-LFEE-037 without a task port the sweep does nothing rather than throwing', async () => {
    const { repository } = build();
    repository.fees.set('lfee_1', fee({ id: 'lfee_1' }));

    // The worker wires these ports; a deployment without them must not take the job queue down.
    const result = await sweepRemindableFees(tx, TENANT, repository, { applicationPort }, NOW);
    expect(result.tasksRaised).toBe(0);
  });

  it('TEST-LFEE-038 chaseBeforeDay is the calendar day the window starts from', async () => {
    // Stated as its own test because both the sweep and the badge are built on it.
    expect(chaseBeforeDay(NOW)).toBe('2026-12-07');
    expect(chaseBeforeDay(new Date(2027, 0, 2, 9, 0, 0))).toBe('2026-12-30');
  });
});
