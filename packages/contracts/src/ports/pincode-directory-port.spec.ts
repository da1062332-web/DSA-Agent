import { describe, expect, it } from 'vitest';
import type { Tx } from '../kernel';
import { assertKnownPincode, type PincodeDirectoryPort } from './pincode-directory-port';

const tx = {} as Tx;
const port = (answer: boolean | null): PincodeDirectoryPort => ({ isKnown: async () => answer });

describe('assertKnownPincode (real-pincode check)', () => {
  it('TEST-PIN-001 refuses a pincode the India Post list does not have, with 422 UNKNOWN_PINCODE on the field', async () => {
    await expect(assertKnownPincode(port(false), tx, '999999', 'address.pincode')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ field: 'address.pincode', issue: 'UNKNOWN_PINCODE' }],
    });
  });

  it('TEST-PIN-002 accepts a pincode on the list', async () => {
    await expect(assertKnownPincode(port(true), tx, '411001')).resolves.toBeUndefined();
  });

  it('TEST-PIN-003 never blocks when the list is not loaded, the port is absent, or the value is empty', async () => {
    await expect(assertKnownPincode(port(null), tx, '999999')).resolves.toBeUndefined();
    await expect(assertKnownPincode(undefined, tx, '999999')).resolves.toBeUndefined();
    await expect(assertKnownPincode(port(false), tx, null)).resolves.toBeUndefined();
    await expect(assertKnownPincode(port(false), tx, '  ')).resolves.toBeUndefined();
  });
});
