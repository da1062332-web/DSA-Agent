// TEST-CUST-P102 field encryption for customer PAN and date of birth (task P1-02). Synthetic values only.
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { secretFromEnv } from '../../../secrets';
import { decryptIdentityField, encryptIdentityField, panHash, panHashCandidates } from './identity-crypto';

const T1 = 'ten_test_a';
const T2 = 'ten_test_b';

describe('TEST-CUST-P102 identity crypto', () => {
  it('TEST-CUST-P102-20 round-trips, and the ciphertext differs on every write and never contains the PAN', () => {
    const a = encryptIdentityField(T1, 'cust_1', 'PAN', 'ABCDE1234F');
    const b = encryptIdentityField(T1, 'cust_1', 'PAN', 'ABCDE1234F');
    expect(a.equals(b)).toBe(false);
    expect(a.toString('latin1')).not.toContain('ABCDE1234F');
    expect(decryptIdentityField(T1, 'cust_1', 'PAN', a)).toBe('ABCDE1234F');
  });

  it('TEST-CUST-P102-21 a ciphertext moved to another customer, tenant or field does not decrypt', () => {
    const c = encryptIdentityField(T1, 'cust_1', 'PAN', 'ABCDE1234F');
    expect(() => decryptIdentityField(T1, 'cust_2', 'PAN', c)).toThrow();
    expect(() => decryptIdentityField(T2, 'cust_1', 'PAN', c)).toThrow();
    expect(() => decryptIdentityField(T1, 'cust_1', 'DATE_OF_BIRTH', c)).toThrow();
  });

  it('TEST-CUST-P102-22 a tampered or truncated ciphertext does not decrypt', () => {
    const c = encryptIdentityField(T1, 'cust_1', 'DATE_OF_BIRTH', '1990-01-31');
    const tampered = Buffer.from(c);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
    expect(() => decryptIdentityField(T1, 'cust_1', 'DATE_OF_BIRTH', tampered)).toThrow();
    expect(() => decryptIdentityField(T1, 'cust_1', 'DATE_OF_BIRTH', c.subarray(0, 20))).toThrow();
  });

  it('TEST-CUST-P102-24 a new record is written in version 0x02', () => {
    const c = encryptIdentityField(T1, 'cust_1', 'PAN', 'ABCDE1234F');
    expect(c[0]).toBe(0x02);
  });

  it('TEST-CUST-P102-25 a version 0x01 record written under the old sha256 derivation still decrypts', () => {
    // Built the way the field was written before HKDF: key = sha256(ENCRYPTION_KEY), version byte 0x01, same AAD.
    // This is the guarantee that matters — existing PANs and dates of birth stay readable after the derivation changed.
    const legacy = (tenantId: string, customerId: string, field: string, plaintext: string): Buffer => {
      const key = createHash('sha256').update(secretFromEnv('ENCRYPTION_KEY')).digest();
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(`customer_identity:${tenantId}:${customerId}:${field}`, 'utf8'));
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from([0x01]), iv, cipher.getAuthTag(), body]);
    };

    const v1 = legacy(T1, 'cust_1', 'PAN', 'ABCDE1234F');
    expect(v1[0]).toBe(0x01);
    expect(decryptIdentityField(T1, 'cust_1', 'PAN', v1)).toBe('ABCDE1234F');

    // A v1 record is still bound to its tenant, customer and field.
    expect(() => decryptIdentityField(T2, 'cust_1', 'PAN', v1)).toThrow();
  });

  it('TEST-CUST-P102-26 an unknown version byte is refused', () => {
    const c = encryptIdentityField(T1, 'cust_1', 'PAN', 'ABCDE1234F');
    const future = Buffer.from(c);
    future[0] = 0x7f;
    expect(() => decryptIdentityField(T1, 'cust_1', 'PAN', future)).toThrow(/Unreadable identity ciphertext/);
  });

  it('TEST-CUST-P102-23 the PAN hash is stable within a tenant, differs across tenants, and the current hash is a candidate', () => {
    expect(panHash(T1, 'ABCDE1234F').equals(panHash(T1, 'ABCDE1234F'))).toBe(true);
    expect(panHash(T1, 'ABCDE1234F').equals(panHash(T2, 'ABCDE1234F'))).toBe(false);
    expect(panHashCandidates(T1, 'ABCDE1234F')[0]!.equals(panHash(T1, 'ABCDE1234F'))).toBe(true);
  });
});
