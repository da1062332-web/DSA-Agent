// apps/api/test/post-sanction-job.spec.ts — owner: Devyani — P4-10 overdue sweep (migration 0144).
// A sweep that raises a task twice is worse than one that raises none, so the idempotency key is asserted
// literally rather than through its effect.
import type { ApplicationPort, RequestContext, Tx } from '@dsa/contracts';
import { FakeTaskPort } from '@dsa/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { InMemoryPostSanctionRepository } from '../src/modules/origination/sanctions/post-sanction-repository';
import { sweepOverduePostSanctionItems } from '../src/modules/origination/sanctions/post-sanction-job';
import type {
  OtcPddItemRow,
  SanctionConditionRow,
} from '../src/modules/origination/sanctions/post-sanction-types';

const TENANT = 'ten_01J00000000000000000000001';
const SANCTION = 'snc_01J00000000000000000000001';
const tx = {} as Tx;

/** 10 December, local. Items due on the 9th are late; items due on the 10th are not. */
const NOW = new Date(2026, 11, 10, 9, 0, 0);
const localDay = (y: number, m: number, d: number) => new Date(y, m - 1, d);

const applicationPort = {
  getApplicationSummary: async () => ({ id: 'app_1', branchId: 'brn_mum01' }),
} as unknown as ApplicationPort;

const condition = (over: Partial<SanctionConditionRow> & { id: string }): SanctionConditionRow => ({
  tenant_id: TENANT,
  sanction_id: SANCTION,
  text: 'PDC cheques within 15 days',
  status: 'OPEN',
  owner_user_id: null,
  due_date: localDay(2026, 12, 9),
  met_at: null,
  met_by: null,
  source: 'LETTER',
  lock_version: 0,
  created_at: NOW,
  created_by: 'usr_seed',
  updated_at: NOW,
  updated_by: 'usr_last_toucher',
  ...over,
});

const item = (over: Partial<OtcPddItemRow> & { id: string }): OtcPddItemRow => ({
  tenant_id: TENANT,
  sanction_id: SANCTION,
  kind: 'PDD',
  description: 'Registered sale deed',
  status: 'PENDING',
  due_date: localDay(2026, 12, 9),
  document_id: null,
  received_at: null,
  received_by: null,
  lock_version: 0,
  created_at: NOW,
  created_by: 'usr_seed',
  updated_at: NOW,
  updated_by: 'usr_last_toucher',
  ...over,
});

function build() {
  const repository = new InMemoryPostSanctionRepository();
  const taskPort = new FakeTaskPort();
  return { repository, taskPort, deps: { taskPort, applicationPort } };
}

describe('P4-10 overdue sweep', () => {
  it('TEST-SND-020 raises one task per overdue condition and per overdue document', async () => {
    const { repository, taskPort, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_1' }));
    repository.items.push(item({ id: 'opdd_1' }));

    const result = await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);

    expect(result.tasksRaised).toBe(2);
    expect(taskPort.commands).toHaveLength(2);
    expect(taskPort.commands[0]!.title).toContain('Sanction condition is past its due date');
    expect(taskPort.commands[1]!.title).toContain('Document is past its due date');
  });

  it('TEST-SND-021 an item due today is not late', async () => {
    const { repository, taskPort, deps } = build();
    repository.items.push(item({ id: 'opdd_1', due_date: localDay(2026, 12, 10) }));

    const result = await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);

    expect(result.tasksRaised).toBe(0);
    expect(taskPort.commands).toHaveLength(0);
  });

  it('TEST-SND-022 an undated item is never chased', async () => {
    const { repository, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_1', due_date: null }));
    repository.items.push(item({ id: 'opdd_1', due_date: null }));

    expect((await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW)).tasksRaised).toBe(0);
  });

  it('TEST-SND-023 a closed item is never chased, however old its due date', async () => {
    const { repository, deps } = build();
    repository.conditions.push(
      condition({
        id: 'scnd_1',
        status: 'MET',
        met_at: NOW,
        met_by: 'usr_1',
        due_date: localDay(2026, 1, 1),
      }),
    );
    repository.items.push(item({ id: 'opdd_1', status: 'WAIVED', due_date: localDay(2026, 1, 1) }));

    expect((await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW)).tasksRaised).toBe(0);
  });

  it('TEST-SND-024 the task goes to the owner when there is one, and to whoever last touched it otherwise', async () => {
    const { repository, taskPort, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_1', owner_user_id: 'usr_owner' }));
    repository.items.push(item({ id: 'opdd_1' }));

    await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);

    expect(taskPort.commands[0]!.owner).toEqual({ userId: 'usr_owner' });
    expect(taskPort.commands[1]!.owner).toEqual({ userId: 'usr_last_toucher' });
  });

  it('TEST-SND-025 the key is per item and per day, so a second run today repeats nothing', async () => {
    const { repository, taskPort, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_1' }));

    await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);
    await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);

    expect(taskPort.commands.map((c) => c.idempotencyKey)).toEqual([
      'psc_overdue_scnd_1_2026-12-10',
      'psc_overdue_scnd_1_2026-12-10',
    ]);
  });

  it('TEST-SND-026 still overdue tomorrow raises a fresh task, not a swallowed duplicate', async () => {
    const { repository, taskPort, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_1' }));

    await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);
    await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, new Date(2026, 11, 11, 9, 0, 0));

    expect(taskPort.commands.map((c) => c.idempotencyKey)).toEqual([
      'psc_overdue_scnd_1_2026-12-10',
      'psc_overdue_scnd_1_2026-12-11',
    ]);
  });

  it('TEST-SND-027 another tenant is never swept by this one', async () => {
    const { repository, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_1', tenant_id: 'ten_01J00000000000000000000002' }));

    expect((await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW)).tasksRaised).toBe(0);
  });

  it('TEST-SND-028 nothing is written back onto the item: overdue stays derived', async () => {
    const { repository, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_1' }));
    const before = { ...repository.conditions[0]! };

    await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);

    expect(repository.conditions[0]).toEqual(before);
  });

  // task.title is capped at 200 characters (migration 0030) and a condition is whatever the letter says, so a long
  // one used to make the INSERT fail. Every task in a sweep is raised in one transaction, so that took the night's
  // whole run for the tenant with it.
  it('TEST-SND-029 a condition too long for task.title is cut, and the sweep still runs', async () => {
    const { repository, taskPort, deps } = build();
    repository.conditions.push(condition({ id: 'scnd_long', text: 'Original property papers '.repeat(20) }));
    repository.items.push(item({ id: 'opdd_1' }));

    const result = await sweepOverduePostSanctionItems(tx, TENANT, repository, deps, NOW);

    expect(result.tasksRaised).toBe(2);
    const long = taskPort.commands[0]!.title;
    expect(long.length).toBe(200);
    expect(long.endsWith('\u2026')).toBe(true);
    expect(long.startsWith('Sanction condition is past its due date: Original property papers')).toBe(true);
    // The item behind it is still chased: one long label must not cost the rest of the sweep.
    expect(taskPort.commands[1]!.title).toContain('Document is past its due date');
  });
});
