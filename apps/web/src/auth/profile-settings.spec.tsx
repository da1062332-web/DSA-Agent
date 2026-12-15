import { describe, expect, it } from 'vitest';
import { connectorMayOpen } from '../shell/AppLayout';
import { portalTabOfPath } from '../features/connectors/ConnectorPortalPage';
import { emailProblem, passwordProblem } from './ProfileSettingsPage';

describe('TEST-PROFILE profile settings', () => {
  it('TEST-PROFILE-01 the e-mail form needs a real new address and the current password', () => {
    expect(emailProblem('a@x.com', 'nope', 'pw')).toMatch(/valid e-mail/);
    expect(emailProblem('a@x.com', 'A@X.com', 'pw')).toMatch(/already/);
    expect(emailProblem('a@x.com', 'b@x.com', '')).toMatch(/current password/);
    expect(emailProblem('a@x.com', 'b@x.com', 'pw')).toBeNull();
  });

  it('TEST-PROFILE-02 the password form needs the current one and a different new one of 12 characters, twice the same', () => {
    expect(passwordProblem('', 'a-new-password-1', 'a-new-password-1')).toMatch(/current password/);
    expect(passwordProblem('same-password-12', 'same-password-12', 'same-password-12')).toMatch(/different/);
    expect(passwordProblem('old-password-12', 'short', 'short')).toMatch(/at least 12/i);
    expect(passwordProblem('old-password-12', 'a-new-password-1', 'a-new-password-2')).toMatch(
      /do not match/,
    );
    expect(passwordProblem('old-password-12', 'a-new-password-1', 'a-new-password-1')).toBeNull();
  });

  it('TEST-PROFILE-03 a connector portal login may open the portal views and its own account pages, nothing else', () => {
    for (const p of [
      '/connector-portal',
      '/connector-portal/statements',
      '/connector-portal/disputes',
      '/account/profile',
      '/account/security',
    ])
      expect(connectorMayOpen(p), p).toBe(true);
    for (const p of ['/', '/leads', '/connector-portal/other', '/account'])
      expect(connectorMayOpen(p), p).toBe(false);
  });

  it('TEST-PROFILE-04 the portal tab follows the path the sidebar opened', () => {
    expect(portalTabOfPath('/connector-portal')).toBe(0);
    expect(portalTabOfPath('/connector-portal/statements')).toBe(1);
    expect(portalTabOfPath('/connector-portal/disputes/')).toBe(2);
    expect(portalTabOfPath('/connector-portal/unknown')).toBe(0);
  });
});
