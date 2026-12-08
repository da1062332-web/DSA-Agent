// apps/api/src/modules/finance/crypto.ts — Cryptographic utilities for MOD-PAY
import crypto from 'node:crypto';
import { financeEncryptionKeySource, hkdfKey } from '../../secrets';

const ALGORITHM = 'aes-256-gcm';

// The secret comes from FINANCE_ENCRYPTION_KEY, or ENCRYPTION_KEY when that is unset (src/secrets.ts); production refuses to start without
// one. The KEY is derived from it with HKDF-SHA-256 under this module's own info string, so even when the secret is shared with customer
// identity the bytes differ, and a ciphertext written here cannot be read with that module's key.
//
// Changing the info string changes the key. Existing payment_ref_ciphertext rows were written under the previous derivation and are not
// readable after this change; that is safe only because nothing in the application decrypts them (decryptPaymentRef has no production
// caller). Add a version marker before that stops being true.
function resolveKey(keySource?: string): Buffer {
  return hkdfKey(keySource ?? financeEncryptionKeySource(), 'dsa:finance:payment-ref:v1');
}

/**
 * Additional authenticated data. It binds a ciphertext to the tenant and the payout it belongs to, so a value copied into another row or
 * another tenant fails to decrypt instead of returning the wrong payout's reference. The same idea as customer identity encryption.
 */
export interface PaymentRefScope {
  tenantId: string;
  payoutId: string;
}

function aad(scope: PaymentRefScope): Buffer {
  return Buffer.from(`payout_payment_ref:${scope.tenantId}:${scope.payoutId}`, 'utf8');
}

/**
 * Encrypts sensitive financial identifiers (e.g. payment UTR, bank account number) using AES-256-GCM.
 * Formats output as: "aes256gcm:<iv_hex>:<tag_hex>:<ciphertext_hex>"
 */
export function encryptPaymentRef(plaintext: string, scope: PaymentRefScope, secretKey?: string): string {
  const key = resolveKey(secretKey);
  const iv = crypto.randomBytes(12); // 96-bit IV recommended for GCM
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(aad(scope));

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `aes256gcm:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts sensitive financial identifiers previously encrypted with AES-256-GCM.
 */
export function decryptPaymentRef(ciphertext: string, scope: PaymentRefScope, secretKey?: string): string {
  // A value that is not in the authenticated format is refused. It used to be base64-decoded and returned as though it had been decrypted,
  // which accepted any unauthenticated string as plaintext and silently kept the pre-encryption rows readable.
  if (!ciphertext.startsWith('aes256gcm:')) {
    throw new Error('Payment reference is not in the authenticated AES-256-GCM format.');
  }

  const parts = ciphertext.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid ciphertext format for payment reference.');
  }

  const [, ivHex, tagHex, dataHex] = parts;
  const key = resolveKey(secretKey);
  const iv = Buffer.from(ivHex!, 'hex');
  const tag = Buffer.from(tagHex!, 'hex');
  const encrypted = Buffer.from(dataHex!, 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(aad(scope));
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Masks a financial reference retaining only the last 4 characters for safe display and logging.
 */
export function maskPaymentRef(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const trimmed = ref.trim();
  if (trimmed.length <= 4) return '******';
  return `******${trimmed.slice(-4)}`;
}
