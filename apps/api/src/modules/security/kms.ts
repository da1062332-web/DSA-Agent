// apps/api/src/modules/security/kms.ts — Module 39: Security (MOD-SEC)
// KMS & Envelope Encryption Port (TASK-421 Implementation)
import * as crypto from 'crypto';
import { SECRET_MIN_LENGTH } from '../../secrets';

/**
 * The key version written before KEK derivation became version-aware, and the exact HKDF info string it used. Both are frozen: every
 * data key wrapped before that change recorded 'kek-v1', and must keep unwrapping to the same bytes.
 */
const LEGACY_KEY_VERSION = 'kek-v1';
const LEGACY_KEK_INFO = 'dsa-crm-kms-kek-v1';

export interface EncryptedEnvelope {
  /** Base64-encoded encrypted data key (wrapped by KMS root KEK) */
  encryptedDataKey: string;
  /** Base64-encoded ciphertext */
  ciphertext: string;
  /** Hex-encoded 12-byte initialization vector */
  iv: string;
  /** Hex-encoded 16-byte GCM authentication tag */
  tag: string;
  /** Key version identifier used for key rotation tracking */
  keyVersion: string;
}

export interface KmsPort {
  /**
   * Generates a unique 256-bit Data Encryption Key (DEK) wrapped by the tenant's KMS Key Encryption Key (KEK).
   */
  generateDataKey(tenantId: string): Promise<{
    plaintextKey: Buffer;
    encryptedDataKey: Buffer;
    keyVersion: string;
  }>;

  /**
   * Unwraps the encrypted Data Encryption Key using the tenant's KMS Key Encryption Key.
   */
  decryptDataKey(tenantId: string, encryptedDataKey: Buffer, keyVersion: string): Promise<Buffer>;
}

/**
 * Standard Envelope Encryption Service using AES-256-GCM.
 * Compatible with AWS KMS, Google Cloud KMS, and HashiCorp Vault.
 */
export class EnvelopeEncryptionService {
  constructor(private readonly kms: KmsPort) {}

  /**
   * Encrypts plaintext using a per-operation or per-tenant Data Encryption Key (DEK).
   */
  async encrypt(tenantId: string, plaintext: string): Promise<EncryptedEnvelope> {
    const { plaintextKey, encryptedDataKey, keyVersion } = await this.kms.generateDataKey(tenantId);

    try {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', plaintextKey, iv);
      const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();

      return {
        encryptedDataKey: encryptedDataKey.toString('base64'),
        ciphertext: encrypted.toString('base64'),
        iv: iv.toString('hex'),
        tag: tag.toString('hex'),
        keyVersion,
      };
    } finally {
      // Zero the plaintext DEK whether or not the cipher succeeded. decrypt() already does this; without it a failed encrypt left a live
      // 256-bit key in the buffer for the garbage collector to release at its leisure.
      plaintextKey.fill(0);
    }
  }

  /**
   * Decrypts ciphertext using envelope unwrapping and verifies authentication tag integrity.
   */
  async decrypt(tenantId: string, envelope: EncryptedEnvelope): Promise<string> {
    const encryptedDataKey = Buffer.from(envelope.encryptedDataKey, 'base64');
    const plaintextKey = await this.kms.decryptDataKey(tenantId, encryptedDataKey, envelope.keyVersion);

    try {
      const iv = Buffer.from(envelope.iv, 'hex');
      const tag = Buffer.from(envelope.tag, 'hex');
      const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

      const decipher = crypto.createDecipheriv('aes-256-gcm', plaintextKey, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } finally {
      // Zero out sensitive plaintext key in memory
      plaintextKey.fill(0);
    }
  }
}

/**
 * Master Key Encryption Key (KEK) KMS Port implementation (TASK-421).
 * Uses a 256-bit Master Key (from Cloud KMS / HSM / Vault) and HKDF to derive tenant-isolated KEKs.
 * Securely wraps and unwraps per-record Data Encryption Keys (DEKs) using AES-256-GCM.
 */
export class MasterKeyKmsPort implements KmsPort {
  private readonly masterKey: Buffer;
  private readonly keyVersion: string;

  constructor(opts: { masterKey: Buffer | string; keyVersion?: string }) {
    if (typeof opts.masterKey === 'string') {
      // 64 hex characters are 32 bytes of raw key material and are used as given. Anything else is a passphrase, and SHA-256 stretches it
      // to a well-formed 32-byte key however weak it was, so it has to meet the same floor as every other production secret
      // (SECRET_MIN_LENGTH, src/secrets.ts). KMS_MASTER_KEY is deliberately absent from PRODUCTION_SECRET_VARIABLES, because listing it
      // there would make it required at startup and no environment provisions it yet; the floor is enforced here instead, where it applies
      // only once a master key is actually configured.
      if (/^[0-9a-fA-F]{64}$/.test(opts.masterKey)) {
        this.masterKey = Buffer.from(opts.masterKey, 'hex');
      } else {
        if (opts.masterKey.length < SECRET_MIN_LENGTH) {
          throw new Error(
            `Master KEK passphrase must be at least ${SECRET_MIN_LENGTH} characters, or 64 hex characters of raw key material`,
          );
        }
        this.masterKey = crypto.createHash('sha256').update(opts.masterKey).digest();
      }
    } else {
      this.masterKey = opts.masterKey;
    }

    if (this.masterKey.length !== 32) {
      throw new Error(
        `Master KEK must be exactly 256 bits (32 bytes), received ${this.masterKey.length} bytes`,
      );
    }

    this.keyVersion = opts.keyVersion ?? 'kek-v1';
  }

  /**
   * Derives the tenant KEK for one key version. The version is part of the HKDF info string, so each version produces different key
   * material from the same master key and an envelope wrapped under one version cannot be unwrapped under another. The tenant stays in the
   * HKDF salt, which is what keeps one tenant's wrapped keys unreadable in another tenant's context.
   *
   * 'kek-v1' maps to the original literal info string instead of a version-derived one, so data keys wrapped before this method took a
   * version still unwrap to the same bytes. That branch must not change.
   */
  private deriveTenantKek(tenantId: string, keyVersion: string): Buffer {
    const info = keyVersion === LEGACY_KEY_VERSION ? LEGACY_KEK_INFO : `dsa-crm-kms-kek-${keyVersion}`;
    return Buffer.from(
      crypto.hkdfSync('sha256', this.masterKey, Buffer.from(tenantId, 'utf8'), Buffer.from(info, 'utf8'), 32),
    );
  }

  async generateDataKey(tenantId: string): Promise<{
    plaintextKey: Buffer;
    encryptedDataKey: Buffer;
    keyVersion: string;
  }> {
    const plaintextKey = crypto.randomBytes(32);
    const tenantKek = this.deriveTenantKek(tenantId, this.keyVersion);

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', tenantKek, iv);
    const wrappedDek = Buffer.concat([cipher.update(plaintextKey), cipher.final()]);
    const tag = cipher.getAuthTag();

    // Packed wrapped key format: 12-byte IV + 16-byte GCM Tag + 32-byte Wrapped DEK (60 bytes)
    const encryptedDataKey = Buffer.concat([iv, tag, wrappedDek]);

    tenantKek.fill(0);

    return {
      plaintextKey,
      encryptedDataKey,
      keyVersion: this.keyVersion,
    };
  }

  async decryptDataKey(tenantId: string, encryptedDataKey: Buffer, keyVersion: string): Promise<Buffer> {
    if (encryptedDataKey.length < 28) {
      throw new Error('Invalid wrapped data key length');
    }

    // The version comes from the stored envelope rather than from this port's configuration. That is what makes rotation safe: after
    // KMS_KEY_VERSION moves on, new envelopes are wrapped under the new version while existing envelopes keep unwrapping under the version
    // they were written with.
    const tenantKek = this.deriveTenantKek(tenantId, keyVersion);
    try {
      const iv = encryptedDataKey.subarray(0, 12);
      const tag = encryptedDataKey.subarray(12, 28);
      const wrappedDek = encryptedDataKey.subarray(28);

      const decipher = crypto.createDecipheriv('aes-256-gcm', tenantKek, iv);
      decipher.setAuthTag(tag);
      const plaintextKey = Buffer.concat([decipher.update(wrappedDek), decipher.final()]);

      return plaintextKey;
    } finally {
      tenantKek.fill(0);
    }
  }
}

/**
 * Deferred KMS Port representing TASK-421 unprovisioned status.
 * Fails closed if production envelope encryption is requested prior to infrastructure provisioning.
 */
export class DeferredKmsPort implements KmsPort {
  async generateDataKey(_tenantId: string): Promise<never> {
    throw new Error(
      'KMS_NOT_PROVISIONED (TASK-421): Production Cloud KMS / HSM envelope encryption is deferred pending platform provisioning.',
    );
  }

  async decryptDataKey(_tenantId: string, _encryptedDataKey: Buffer, _keyVersion: string): Promise<never> {
    throw new Error(
      'KMS_NOT_PROVISIONED (TASK-421): Production Cloud KMS / HSM envelope encryption is deferred pending platform provisioning.',
    );
  }
}

/**
 * Auto-wires the active KmsPort from environment / Cloud KMS configuration (TASK-421).
 */
export function createKmsPortFromEnv(env: Record<string, string | undefined> = process.env): KmsPort {
  // Only KMS_MASTER_KEY activates a working port. AWS_KMS_KEY_ARN is named in docs/security-architecture-decisions.md but is not read
  // here and setting it alone leaves the fail-closed DeferredKmsPort in place: an AWS KMS adapter needs the AWS SDK, which is not a
  // dependency of this workspace, and a provisioned key, which no environment has. Neither is invented here.
  if (env.KMS_MASTER_KEY) {
    return new MasterKeyKmsPort({
      masterKey: env.KMS_MASTER_KEY,
      keyVersion: env.KMS_KEY_VERSION ?? 'kek-v1',
    });
  }

  // Fails closed by default per security architecture policy
  return new DeferredKmsPort();
}
