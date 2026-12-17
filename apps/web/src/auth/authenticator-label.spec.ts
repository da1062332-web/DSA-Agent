// The name an authenticator app shows for this sign-in: "DSA-<name>-<role>", in the list on the phone and in the barcode.
import { describe, expect, it } from 'vitest';
import { authenticatorLabel, otpauthQrSvg, relabelOtpauthUri } from './authenticator-label';

const base = { tenantId: 'ten_1', email: 'sneha@example.test', displayName: 'Sneha Pawar' };

describe('authenticatorLabel', () => {
  it('TEST-AUTHLABEL-01 reads DSA, the person and their role', () => {
    expect(authenticatorLabel({ ...base, roles: ['ROLE-FINANCE-EXEC'] })).toBe(
      'DSA-Sneha Pawar-Finance Executive',
    );
    expect(authenticatorLabel({ ...base, displayName: 'Aditya Finserv', roles: ['ROLE-ORG-OWNER'] })).toBe(
      'DSA-Aditya Finserv-Owner',
    );
  });

  it('TEST-AUTHLABEL-02 a person with several roles is labelled with the highest-priority one', () => {
    expect(authenticatorLabel({ ...base, roles: ['ROLE-ORG-OWNER', 'ROLE-FINANCE-EXEC'] })).toBe(
      'DSA-Sneha Pawar-Finance Executive',
    );
  });

  it('TEST-AUTHLABEL-03 without a display name the email name is used, and without a profile the sign-in email', () => {
    expect(authenticatorLabel({ ...base, displayName: '', roles: ['ROLE-RM'] })).toBe(
      'DSA-sneha-Relationship Manager',
    );
    expect(authenticatorLabel(null, 'rahul.k@example.test')).toBe('DSA-rahul.k');
  });

  it('TEST-AUTHLABEL-04 a part that is not known is left out, never printed as undefined or a trailing dash', () => {
    expect(authenticatorLabel({ ...base, roles: [] })).not.toMatch(/undefined|-$/);
    expect(authenticatorLabel(null, null)).toBe('DSA');
  });

  it('TEST-AUTHLABEL-05 a colon, slash or line break in a name cannot split the label', () => {
    const label = authenticatorLabel({ ...base, displayName: 'Sneha:\nPawar/Admin', roles: ['ROLE-RM'] });
    expect(label).toBe('DSA-Sneha Pawar Admin-Relationship Manager');
    expect(label).not.toMatch(/[:/\n]/);
  });
});

describe('relabelOtpauthUri', () => {
  const sent =
    'otpauth://totp/localhost%3A3000:sneha%40example.test?algorithm=SHA1&digits=6&issuer=localhost%3A3000&period=30&secret=JBSWY3DPEHPK3PXP';

  it('TEST-AUTHLABEL-06 puts the label in place of the site host, keeps the secret and code settings and drops the issuer', () => {
    const uri = relabelOtpauthUri(sent, 'DSA-Sneha Pawar-Finance Executive');
    expect(uri).toBe(
      'otpauth://totp/DSA-Sneha%20Pawar-Finance%20Executive?secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30',
    );
    expect(uri).not.toMatch(/localhost|issuer/);
  });

  it('TEST-AUTHLABEL-07 an address with no secret is not rewritten, so Supabase’s own barcode stays', () => {
    expect(relabelOtpauthUri('otpauth://totp/x?issuer=y', 'DSA-x')).toBeNull();
    expect(relabelOtpauthUri('', 'DSA-x')).toBeNull();
    expect(relabelOtpauthUri(undefined, 'DSA-x')).toBeNull();
  });

  it('TEST-AUTHLABEL-08 the barcode is drawn as SVG markup', async () => {
    const svg = await otpauthQrSvg('otpauth://totp/DSA-x?secret=JBSWY3DPEHPK3PXP');
    expect(svg).toMatch(/<svg[\s\S]*<\/svg>/);
  });
});
