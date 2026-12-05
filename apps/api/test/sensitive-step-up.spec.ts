// DEF-R11-05 (manual test round R11, 2026-12-05): role edits and rule approve/publish/suspend fail closed, like payouts, when the project's
// second factor is off (SUPABASE_MFA_ENABLED=false), instead of running on a password alone.
import type { RequestContext } from '@dsa/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_SECOND_FACTOR_OFF, requireSensitiveStepUp } from '../src/http/financial-step-up';
import { testPrincipal } from './support/fake-auth';

const saved = process.env.SUPABASE_MFA_ENABLED;
const ctx = { principal: testPrincipal(), correlationId: 'c', now: new Date() } as unknown as RequestContext;

describe('requireSensitiveStepUp', () => {
  afterEach(() => {
    if (saved === undefined) delete process.env.SUPABASE_MFA_ENABLED;
    else process.env.SUPABASE_MFA_ENABLED = saved;
  });

  it('TEST-SSU-01 refuses with PROJECT_SECOND_FACTOR_OFF and names the action when the project has no second factor', () => {
    process.env.SUPABASE_MFA_ENABLED = 'false';
    const authz = { requireStepUp: vi.fn() };
    let caught: unknown;
    try {
      requireSensitiveStepUp(authz, ctx, 'Changing a role');
    } catch (err) {
      caught = err;
    }
    const thrown = caught as { code?: string; message?: string; details?: { issue?: string }[] } | undefined;
    expect(thrown?.code).toBe('FORBIDDEN');
    expect(thrown?.message).toMatch(/^Changing a role is unavailable/);
    expect(thrown?.details?.[0]?.issue).toBe(PROJECT_SECOND_FACTOR_OFF);
    expect(authz.requireStepUp).not.toHaveBeenCalled();
  });

  it('TEST-SSU-02 with the second factor on (or unset) it falls through to the normal step-up check', () => {
    delete process.env.SUPABASE_MFA_ENABLED;
    const authz = { requireStepUp: vi.fn() };
    requireSensitiveStepUp(authz, ctx, 'Changing a role');
    expect(authz.requireStepUp).toHaveBeenCalledTimes(1);
  });
});
