// apps/api/src/modules/crm/customers/identity-crypto.ts — owner: Bhushan (MOD-CUST, task P1-02).
// Field encryption for a customer's PAN and date of birth, and the keyed hash that finds a duplicate PAN without decrypting.
//
// Encryption: AES-256-GCM with a key derived from ENCRYPTION_KEY (src/secrets.ts; production requires it, no literal fallback). The
// additional authenticated data binds each ciphertext to its tenant, customer and field, so a ciphertext copied to another row or field
// fails to decrypt instead of revealing the wrong person's PAN. Stored layout: [version][12-byte IV][16-byte tag][ciphertext].
//
// Two versions exist, and the version byte is what tells them apart. 0x02 is written now: the key is derived with HKDF-SHA-256 under this
// field's own info string, so it is a proper key-derivation step and the bytes differ from every other purpose that shares the secret.
// 0x01 was derived as sha256(ENCRYPTION_KEY); it is still READ so that records written before this change stay readable, and is never
// written again. That is the whole reason the format carried a version byte from the start: the derivation can change without a migration
// and without a row becoming unreadable. A record is upgraded to 0x02 the next time its field is written.
// Hash: HMAC-SHA-256 keyed with "<HMAC_SECRET>:<tenantId>" (tenantBlindIndex), the same blind index connectors use for their PAN.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { blindIndexKeys, hkdfKey, secretFromEnv, tenantBlindIndex } from '../../../secrets';

export type IdentityField = 'PAN' | 'DATE_OF_BIRTH' | 'BANK_ACCOUNT_NUMBER';

/** The version a new record is written in. */
const VERSION_V2 = 0x02;
/** Records written before HKDF derivation. Read, never written. */
const VERSION_V1 = 0x01;

/** v2: HKDF-SHA-256 under this purpose's own info string. */
function keyV2(): Buffer {
  return hkdfKey(secretFromEnv('ENCRYPTION_KEY'), 'dsa:customer:identity:v2');
}

/** v1: sha256 of the secret, the derivation used before v2. Kept only so existing records stay readable. */
function keyV1(): Buffer {
  return createHash('sha256').update(secretFromEnv('ENCRYPTION_KEY')).digest();
}

function keyForVersion(version: number): Buffer {
  return version === VERSION_V2 ? keyV2() : keyV1();
}

function aad(tenantId: string, customerId: string, field: IdentityField): Buffer {
  return Buffer.from(`customer_identity:${tenantId}:${customerId}:${field}`, 'utf8');
}

export function encryptIdentityField(
  tenantId: string,
  customerId: string,
  field: IdentityField,
  plaintext: string,
): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyV2(), iv);
  cipher.setAAD(aad(tenantId, customerId, field));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION_V2]), iv, cipher.getAuthTag(), encrypted]);
}

export function decryptIdentityField(
  tenantId: string,
  customerId: string,
  field: IdentityField,
  stored: Buffer,
): string {
  const version = stored[0];
  if (stored.length < 1 + 12 + 16 + 1 || (version !== VERSION_V1 && version !== VERSION_V2)) {
    throw new Error('Unreadable identity ciphertext.');
  }
  const iv = stored.subarray(1, 13);
  const tag = stored.subarray(13, 29);
  const decipher = createDecipheriv('aes-256-gcm', keyForVersion(version), iv);
  decipher.setAAD(aad(tenantId, customerId, field));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(stored.subarray(29)), decipher.final()]).toString('utf8');
}

/** The PAN hash written with the current key. */
export function panHash(tenantId: string, pan: string): Buffer {
  return tenantBlindIndex('HMAC_SECRET', tenantId, pan);
}

/** Hashes a stored PAN may carry: the current key, and the previous one while HMAC_SECRET_PREVIOUS is set. */
export function panHashCandidates(tenantId: string, pan: string): Buffer[] {
  const keys = blindIndexKeys('HMAC_SECRET');
  const hashes = [tenantBlindIndex('HMAC_SECRET', tenantId, pan, keys.current)];
  if (keys.previous !== undefined) hashes.push(tenantBlindIndex('HMAC_SECRET', tenantId, pan, keys.previous));
  return hashes;
}
