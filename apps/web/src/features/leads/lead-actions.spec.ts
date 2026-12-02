import { describe, expect, it } from 'vitest';
import { leadActions } from './lead-actions';

describe('leadActions: reopen capability (LEAD-09)', () => {
  it('offers reopen for DISQUALIFIED lead when user has lead.reopen permission', () => {
    const actions = leadActions('DISQUALIFIED', (code) => code === 'lead.reopen');
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(true);
  });

  it('offers reopen for NOT_CONTACTABLE lead when user has lead.reopen permission', () => {
    const actions = leadActions('NOT_CONTACTABLE', (code) => code === 'lead.reopen');
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(true);
  });

  it('offers reopen with lead.update alone, as the API accepts it (manual test report 2026-12-02, LEAD-09)', () => {
    const actions = leadActions('DISQUALIFIED', (code) => code === 'lead.update');
    expect(actions.reopen).toBe(true);
  });

  it('denies reopen if user lacks lead.reopen and lead.update', () => {
    const actions = leadActions('DISQUALIFIED', () => false);
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(false);
  });

  it('denies reopen if lead is in open state (e.g. NEW or IN_PROGRESS)', () => {
    const actions = leadActions('NEW', () => true);
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(false);
  });
});
