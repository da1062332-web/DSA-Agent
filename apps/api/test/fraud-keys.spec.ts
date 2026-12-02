// P4-16: the keyed hash and the masked form of a negative-list value. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { computeEmailHash, computeMobileHash } from '../src/modules/crm/customers/normalizer';
import { panHash } from '../src/modules/crm/customers/identity-crypto';
import { employerKey, maskPan, negativeListKey } from '../src/modules/integrations/fraud/keys';

const T = 'ten_demo_01';

describe('P4-16 negative-list keys', () => {
  it('TEST-FRD-031 a mobile number is hashed as the customer tables hash it, whatever its spelling, and shown masked', () => {
    const a = negativeListKey(T, 'MOBILE', '9876543210');
    const b = negativeListKey(T, 'MOBILE', '+91 98765 43210');
    const c = negativeListKey(T, 'MOBILE', '098765-43210');
    expect(a.key.length).toBe(32);
    expect(a.key.equals(computeMobileHash(T, '+919876543210'))).toBe(true);
    expect(b.key.equals(a.key)).toBe(true);
    expect(c.key.equals(a.key)).toBe(true);
    expect(a.hint).toBe('+91 ****** 3210');
    expect(a.hint).not.toMatch(/9876543210/);
  });

  it('TEST-FRD-032 an e-mail address is hashed in lower case as the customer tables hash it, and shown masked', () => {
    const a = negativeListKey(T, 'EMAIL', 'Jane.Doe@Example.test');
    expect(a.key.equals(computeEmailHash(T, 'jane.doe@example.test'))).toBe(true);
    expect(negativeListKey(T, 'EMAIL', 'jane.doe@example.test').key.equals(a.key)).toBe(true);
    expect(a.hint).toBe('j***e@example.test');
  });

  it('TEST-FRD-033 a PAN is hashed in capitals as the customer identity hashes it and shown as ABCDE****F, never in full', () => {
    const a = negativeListKey(T, 'PAN', 'abcde1234f');
    expect(a.key.equals(panHash(T, 'ABCDE1234F'))).toBe(true);
    expect(negativeListKey(T, 'PAN', ' ABCDE1234F ').key.equals(a.key)).toBe(true);
    expect(a.hint).toBe('ABCDE****F');
    expect(maskPan('ABCDE1234F')).toBe('ABCDE****F');
    expect(a.hint).not.toMatch(/1234/);
  });

  it('TEST-FRD-034 an employer is hashed from its normalised words, so order, case, punctuation and Pvt Ltd against Private Limited do not matter', () => {
    const a = employerKey(T, 'Acme Traders Private Limited')!;
    expect(employerKey(T, 'ACME TRADERS PVT. LTD.')!.equals(a)).toBe(true);
    expect(employerKey(T, 'traders acme private limited')!.equals(a)).toBe(true);
    expect(employerKey(T, 'Acme Traders LLP')!.equals(a)).toBe(false);
    expect(employerKey(T, '  ---  ')).toBeNull();
    expect(negativeListKey(T, 'EMPLOYER', '  Acme   Traders  ').hint).toBe('Acme Traders');
  });

  it("TEST-FRD-035 one tenant's key is never another tenant's, for every kind", () => {
    for (const [kind, value] of [
      ['MOBILE', '9876543210'],
      ['EMAIL', 'someone@example.test'],
      ['PAN', 'ABCDE1234F'],
      ['EMPLOYER', 'Acme Traders'],
    ] as const) {
      expect(
        negativeListKey('ten_a', kind, value).key.equals(negativeListKey('ten_b', kind, value).key),
        kind,
      ).toBe(false);
    }
  });

  it('TEST-FRD-036 a value that cannot be used is a 422 naming the value, and the message holds nothing that was typed', () => {
    for (const [kind, value] of [
      ['MOBILE', 'abc'],
      ['EMAIL', 'not-an-email'],
      ['PAN', 'ABCDE12345'],
      ['EMPLOYER', '...'],
    ] as const) {
      let error: { code?: string; message?: string } = {};
      try {
        negativeListKey(T, kind, value);
      } catch (e) {
        error = e as { code?: string; message?: string };
      }
      expect(error.code, kind).toBe('VALIDATION_ERROR');
      expect(error.message ?? '', kind).not.toContain(value);
    }
  });
});
