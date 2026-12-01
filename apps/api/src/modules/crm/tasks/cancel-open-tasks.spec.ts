// TEST-TASK-P301: TaskPort.cancelOpenTasks (task P3-01). A lead handover cancels the open tasks the previous owner holds on the lead,
// with the reason and one audit event each, and leaves everyone else's tasks and closed tasks alone. Synthetic data only.
import type { RequestContext, Tx } from '@dsa/contracts';
import { FakeDecisionPort, FakeUserDirectoryPort } from '@dsa/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { testPrincipal } from '../../../../test/support/fake-auth';
import { InMemoryTaskRepository } from './repository';
import { createTaskPort } from './task-port';

const tx = {} as Tx;
const tenantId = 'ten_01JTESTTENANTA0000000000000';
const ctx: RequestContext = {
  principal: testPrincipal({ id: 'usr_manager', tenantId }),
  correlationId: 'corr_p301',
  now: new Date('2026-12-01T06:00:00Z'),
} as RequestContext;

function setup() {
  const repository = new InMemoryTaskRepository();
  const directory = new FakeUserDirectoryPort();
  for (const userId of ['usr_sneha', 'usr_riya']) {
    directory.users.set(userId, {
      userId,
      status: 'ACTIVE',
      availability: 'AVAILABLE',
      primaryBranchId: 'br_a',
      branchIds: ['br_a'],
    });
  }
  const port = createTaskPort({
    repository,
    decisionPort: new FakeDecisionPort(),
    userDirectoryPort: directory,
  });
  const add = (key: string, owner: string, leadId = 'lead_p301') =>
    port.createTask(tx, ctx, {
      type: 'CALL',
      title: `Task ${key}`,
      owner: { userId: owner },
      linked: { type: 'LEAD', id: leadId, branchId: 'br_a' },
      dueAt: '2026-12-02T05:30:00Z',
      idempotencyKey: `p301_${key}`,
    });
  const status = async (taskId: string) => (await repository.findTaskById(tx, tenantId, taskId))!;
  return { repository, port, add, status };
}

describe('TEST-TASK-P301 cancel open tasks on handover', () => {
  it('TEST-TASK-P301-01 cancels only the previous owner’s open tasks on that lead, with the reason and an audit each', async () => {
    const { repository, port, add, status } = setup();
    const first = await add('first', 'usr_sneha');
    const callback = await add('callback', 'usr_sneha');
    const riyas = await add('riya', 'usr_riya');
    const otherLead = await add('other', 'usr_sneha', 'lead_other');

    const result = await port.cancelOpenTasks!(tx, ctx, {
      linked: { type: 'LEAD', id: 'lead_p301' },
      owners: { userIds: ['usr_sneha'] },
      reason: 'Lead handed over to the relationship manager',
    });

    expect(result.taskIds.sort()).toEqual([first.taskId, callback.taskId].sort());
    for (const id of result.taskIds) {
      const row = await status(id);
      expect(row.status).toBe('CANCELLED');
      expect(row.completion_note).toBe('Lead handed over to the relationship manager');
    }
    expect((await status(riyas.taskId)).status).toBe('OPEN');
    expect((await status(otherLead.taskId)).status).toBe('OPEN');
    const audits = repository.auditEvents.filter((a) => a.action === 'task.cancelled');
    expect(audits).toHaveLength(2);
  });

  it('TEST-TASK-P301-02 a second call changes nothing, and no owners means no change', async () => {
    const { port, add } = setup();
    await add('first', 'usr_sneha');
    const cmd = {
      linked: { type: 'LEAD' as const, id: 'lead_p301' },
      owners: { userIds: ['usr_sneha'] },
      reason: 'Lead handed over to the relationship manager',
    };
    expect((await port.cancelOpenTasks!(tx, ctx, cmd)).taskIds).toHaveLength(1);
    expect((await port.cancelOpenTasks!(tx, ctx, cmd)).taskIds).toEqual([]);
    expect((await port.cancelOpenTasks!(tx, ctx, { ...cmd, owners: {} })).taskIds).toEqual([]);
  });
});
