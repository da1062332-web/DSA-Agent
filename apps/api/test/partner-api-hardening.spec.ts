// P4-13 AUD-012 and AUD-031: partner API hardening (owner: Vaibhav). No database.
import { describe, expect, it } from 'vitest';
import { ipAllowed } from '../src/modules/partner-api/auth-middleware';
import { echoableHeaders } from '../src/modules/partner-api/router';

describe('P4-13 partner API hardening', () => {
  it('TEST-AUD-012-01 an allow-listed IP matches exactly, never as a substring', () => {
    expect(ipAllowed('10.0.0.1', ['10.0.0.1'])).toBe(true);
    expect(ipAllowed('110.0.0.12', ['10.0.0.1'])).toBe(false);
    expect(ipAllowed('10.0.0.10', ['10.0.0.1'])).toBe(false);
    expect(ipAllowed('::ffff:10.0.0.1', ['10.0.0.1'])).toBe(true);
    expect(ipAllowed('', ['10.0.0.1'])).toBe(false);
    expect(ipAllowed('2001:DB8::1', ['2001:db8::1'])).toBe(true);
  });

  it('TEST-AUD-031-01 the sandbox echo returns ordinary headers and never credentials', () => {
    const out = echoableHeaders({
      authorization: 'Bearer secret-token',
      cookie: 'sid=1',
      'x-api-key': 'dsa_live_secret',
      'content-type': 'application/json',
      'user-agent': 'partner-sdk/1.0',
      'x-correlation-id': 'abc12345-test',
    });
    expect(out).toEqual({
      'content-type': 'application/json',
      'user-agent': 'partner-sdk/1.0',
      'x-correlation-id': 'abc12345-test',
    });
    expect(JSON.stringify(out)).not.toMatch(/secret|sid=/);
  });
});
