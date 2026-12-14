// Temporary-password accounts (owner decision 2026-12-10), web side: the screen gate that makes a person choose their own password,
// and the one-time notice shown to the administrator who created the account.
import type { Session } from '@supabase/supabase-js';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MIN_NEW_PASSWORD, mustChangePassword, newPasswordProblem } from './ForcePasswordChange';
import { TemporaryPasswordNotice } from './TemporaryPasswordNotice';

const session = (metadata: Record<string, unknown> | undefined): Session =>
  ({ user: { id: 'u1', user_metadata: metadata } }) as unknown as Session;

describe('temporary password: the forced change', () => {
  it('TEST-TEMPPW-WEB-01 the gate is up only while the account carries must_change_password = true', () => {
    expect(mustChangePassword(session({ must_change_password: true }))).toBe(true);
    expect(mustChangePassword(session({ must_change_password: false }))).toBe(false);
    expect(mustChangePassword(session({ display_name: 'Asha' }))).toBe(false);
    expect(mustChangePassword(session(undefined))).toBe(false);
    expect(mustChangePassword(null)).toBe(false);
    expect(mustChangePassword(undefined)).toBe(false);
    // Only the real boolean opens it: a string from a stray edit does not lock a person out.
    expect(mustChangePassword(session({ must_change_password: 'true' }))).toBe(false);
  });

  it('TEST-TEMPPW-WEB-02 the new password needs 12 characters and a matching confirmation', () => {
    expect(MIN_NEW_PASSWORD).toBe(12);
    expect(newPasswordProblem('short', 'short')).toMatch(/at least 12/);
    expect(newPasswordProblem('a-long-enough-one', 'a-different-one!')).toMatch(/do not match/);
    expect(newPasswordProblem('a-long-enough-one', 'a-long-enough-one')).toBeNull();
  });
});

describe('temporary password: the one-time notice', () => {
  it('TEST-TEMPPW-WEB-03 shows who it is for, the password, a copy button and that it is shown once', () => {
    const html = renderToString(
      <TemporaryPasswordNotice email="asha@example.com" password="synthetic-e2e-password" />,
    );
    expect(html).toContain('asha@example.com');
    expect(html).toContain('synthetic-e2e-password');
    expect(html).toContain('auth.tempPassword.copy');
    expect(html).toMatch(/only now/i);
  });
});
