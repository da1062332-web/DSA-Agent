// Re-test 2 of the manual test report (2026-12-03), AUTH-03: "Sign out other devices" must say it worked only when it did.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { OTHERS_SIGNED_OUT, OTHERS_SIGN_OUT_FAILED, signOutOtherDevices } from './sign-out-others';

describe('sign out other devices (AUTH-03)', () => {
  it('TEST-MTR2-AUTH-03a ends only the other sessions and confirms when Supabase does', async () => {
    const signOut = vi.fn(async () => ({ error: null }));
    expect(await signOutOtherDevices({ signOut })).toEqual({ ok: true, text: OTHERS_SIGNED_OUT });
    expect(signOut).toHaveBeenCalledWith({ scope: 'others' });
  });

  it('TEST-MTR2-AUTH-03b a refused or failed sign-out is reported as a failure, never as success', async () => {
    const refused = { signOut: async () => ({ error: { message: 'Session not found' } }) };
    const thrown = {
      signOut: async (): Promise<{ error: null }> => {
        throw new TypeError('Failed to fetch');
      },
    };
    for (const auth of [refused, thrown]) {
      expect(await signOutOtherDevices(auth)).toEqual({ ok: false, text: OTHERS_SIGN_OUT_FAILED });
    }
  });

  it('TEST-MTR2-AUTH-03c the Security page uses this check, and no failure on that page reads as success', () => {
    const page = readFileSync(path.join(import.meta.dirname, 'SecurityPage.tsx'), 'utf8');
    expect(page).toContain('signOutOtherDevices(');
    // A catch that reports { ok: true } turns an error into a success message.
    expect(page).not.toMatch(/catch[^{]*\{\s*setMessage\(\{\s*ok:\s*true/);
  });
});
