// Task list status filter (owner: Dev 6; change made 2026-12-01). The filter offers exactly the statuses the API accepts.
import { describe, expect, it } from 'vitest';
import { TASK_STATUS_FILTERS } from './TaskList';

describe('task list status filter', () => {
  it('TEST-TASK-FILTER-01 offers every status the API accepts, plus All Statuses', () => {
    const values = TASK_STATUS_FILTERS.map((f) => f.value);
    expect(values).toEqual(['', 'OPEN', 'IN_PROGRESS', 'SNOOZED', 'COMPLETED', 'CANCELLED']);
    // TaskStatusEnum in apps/api/src/modules/crm/tasks/types.ts
    for (const s of ['OPEN', 'IN_PROGRESS', 'SNOOZED', 'COMPLETED', 'CANCELLED']) expect(values).toContain(s);
  });
});
