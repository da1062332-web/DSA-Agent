// apps/api/src/modules/crm/leads/wf2-guards.spec.ts — Workflow 2 server guards on routing and calls (TC-LEAD-WF2-013, 020, 026, 029).
// The routes wrap these checks in a real transaction and idempotency record, which the unit tests cannot run, so the rules are tested here.
import type { AppError } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { assertRerouteAllowed, assertRoutedToPerson } from './lead-extras';
import { assertCallable } from './telecalling';

function refusalOf(check: () => void): AppError {
  try {
    check();
  } catch (err) {
    return err as AppError;
  }
  throw new Error('expected the guard to refuse, but it allowed the change');
}

describe('TC-LEAD-WF2 server guards on routing and calls', () => {
  it('TC-LEAD-WF2-013 / 029 re-running routing is refused on a lead a person holds, so the owner is never taken off', () => {
    const refusal = refusalOf(() => assertRerouteAllowed({ owner_user_id: 'usr_owner_01' }));
    expect(refusal.code).toBe('INVALID_STATE');
    expect(refusal.message).toMatch(/already has an owner/i);
    expect(refusal.message).toMatch(/Reassign/);
  });

  it('TC-LEAD-WF2-013 / 029 an unassigned lead may be routed', () => {
    expect(() => assertRerouteAllowed({ owner_user_id: null })).not.toThrow();
  });

  it('TC-LEAD-WF2-026 routing that names only a queue is refused with a reason, not reported as done', () => {
    const refusal = refusalOf(() => assertRoutedToPerson({ ownerUserId: null }));
    expect(refusal.code).toBe('INVALID_STATE');
    expect(refusal.message).toMatch(/could not pick a person/i);
    expect(refusal.message).toMatch(/Assign it manually/);
  });

  it('TC-LEAD-WF2-026 routing that names a person is accepted', () => {
    expect(() => assertRoutedToPerson({ ownerUserId: 'usr_01JROUTEDUSER000000000001' })).not.toThrow();
  });

  it('TC-LEAD-WF2-020 a call on an unassigned lead is refused, so the lead does not move to IN PROGRESS without an owner', () => {
    const refusal = refusalOf(() => assertCallable({ owner_user_id: null }));
    expect(refusal.code).toBe('INVALID_STATE');
    expect(refusal.message).toMatch(/Assign this lead to someone before logging a call/);
  });

  it('TC-LEAD-WF2-020 a call on a lead a person holds is accepted', () => {
    expect(() => assertCallable({ owner_user_id: 'usr_01JROUTEDUSER000000000001' })).not.toThrow();
  });
});
