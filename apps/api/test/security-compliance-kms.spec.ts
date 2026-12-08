// apps/api/test/security-compliance-kms.spec.ts — Tests for the envelope encryption (TASK-421). SIEM and CERT-In tests were removed with those features.
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DeferredKmsPort,
  EnvelopeEncryptionService,
  MasterKeyKmsPort,
  createKmsPortFromEnv,
} from '../src/modules/security/kms';
import { SECRET_MIN_LENGTH } from '../src/secrets';

describe('Module 39 — Security Enhancements (TASK-421)', () => {
  const tenantA = 'ten_01J00000000000000000000000';
  const tenantB = 'ten_01J99999999999999999999999';

  // ==========================================================================
  // TASK-421: KMS & Master Key Envelope Encryption
  // ==========================================================================
  describe('TASK-421: Master Key KEK & Envelope Encryption', () => {
    const rawMasterKey = crypto.randomBytes(32).toString('hex');

    it('MasterKeyKmsPort generates valid 256-bit DEK and unwrap matches', async () => {
      const kms = new MasterKeyKmsPort({ masterKey: rawMasterKey });
      const { plaintextKey, encryptedDataKey, keyVersion } = await kms.generateDataKey(tenantA);

      expect(plaintextKey.length).toBe(32);
      expect(encryptedDataKey.length).toBeGreaterThanOrEqual(60);
      expect(keyVersion).toBe('kek-v1');

      const unwrappedKey = await kms.decryptDataKey(tenantA, encryptedDataKey, keyVersion);
      expect(unwrappedKey).toEqual(plaintextKey);
    });

    it('MasterKeyKmsPort enforces tenant isolation in key unwrapping', async () => {
      const kms = new MasterKeyKmsPort({ masterKey: rawMasterKey });
      const { encryptedDataKey, keyVersion } = await kms.generateDataKey(tenantA);

      // Attempting to unwrap tenantA's key in tenantB context must fail
      await expect(kms.decryptDataKey(tenantB, encryptedDataKey, keyVersion)).rejects.toThrow(
        /Unsupported state or unable to authenticate data/,
      );
    });

    it('EnvelopeEncryptionService completes end-to-end encrypt/decrypt with MasterKeyKmsPort', async () => {
      const kms = new MasterKeyKmsPort({ masterKey: rawMasterKey });
      const envelopeService = new EnvelopeEncryptionService(kms);
      const secretPii = 'CUSTOMER_PAN:ABCDE1234F_AADHAAR:123456789012';

      const envelope = await envelopeService.encrypt(tenantA, secretPii);
      expect(envelope.ciphertext).not.toBe(secretPii);

      const decrypted = await envelopeService.decrypt(tenantA, envelope);
      expect(decrypted).toBe(secretPii);
    });

    it('createKmsPortFromEnv selects MasterKeyKmsPort when env var is present and DeferredKmsPort when absent', async () => {
      const activeKms = createKmsPortFromEnv({ KMS_MASTER_KEY: rawMasterKey });
      expect(activeKms).toBeInstanceOf(MasterKeyKmsPort);

      const deferredKms = createKmsPortFromEnv({});
      expect(deferredKms).toBeInstanceOf(DeferredKmsPort);
      await expect(deferredKms.generateDataKey(tenantA)).rejects.toThrow(/KMS_NOT_PROVISIONED/);
    });
  });

  // ==========================================================================
  // TASK-421: Key version handling and master key strength
  // ==========================================================================
  describe('TASK-421: Versioned KEK derivation and rotation', () => {
    const rawMasterKey = crypto.randomBytes(32).toString('hex');
    const masterKeyBytes = Buffer.from(rawMasterKey, 'hex');

    /** Unwraps a packed data key with a KEK derived in the test, independently of MasterKeyKmsPort. */
    function unwrapWith(kek: Buffer, encryptedDataKey: Buffer): Buffer {
      const decipher = crypto.createDecipheriv('aes-256-gcm', kek, encryptedDataKey.subarray(0, 12));
      decipher.setAuthTag(encryptedDataKey.subarray(12, 28));
      return Buffer.concat([decipher.update(encryptedDataKey.subarray(28)), decipher.final()]);
    }

    it("derivation for 'kek-v1' is unchanged, so data keys wrapped before versioning still unwrap", async () => {
      const kms = new MasterKeyKmsPort({ masterKey: rawMasterKey });
      const { plaintextKey, encryptedDataKey, keyVersion } = await kms.generateDataKey(tenantA);
      expect(keyVersion).toBe('kek-v1');

      // The exact HKDF inputs used before deriveTenantKek took a key version. If this ever stops matching, every stored envelope
      // written under 'kek-v1' has become unreadable.
      const legacyKek = Buffer.from(
        crypto.hkdfSync(
          'sha256',
          masterKeyBytes,
          Buffer.from(tenantA, 'utf8'),
          Buffer.from('dsa-crm-kms-kek-v1', 'utf8'),
          32,
        ),
      );

      expect(unwrapWith(legacyKek, encryptedDataKey)).toEqual(plaintextKey);
    });

    it('a rotated version derives different key material and stamps the new version on new envelopes', async () => {
      const rotated = new MasterKeyKmsPort({ masterKey: rawMasterKey, keyVersion: 'kek-v2' });
      const { plaintextKey, encryptedDataKey, keyVersion } = await rotated.generateDataKey(tenantA);

      expect(keyVersion).toBe('kek-v2');

      // Same master key, same tenant, different version: the v1 KEK must not open a v2 envelope.
      const legacyKek = Buffer.from(
        crypto.hkdfSync(
          'sha256',
          masterKeyBytes,
          Buffer.from(tenantA, 'utf8'),
          Buffer.from('dsa-crm-kms-kek-v1', 'utf8'),
          32,
        ),
      );
      expect(() => unwrapWith(legacyKek, encryptedDataKey)).toThrow();

      // And the port unwraps its own version correctly.
      expect(await rotated.decryptDataKey(tenantA, encryptedDataKey, keyVersion)).toEqual(plaintextKey);
    });

    it('unwrapping honours the version recorded on the envelope, not the port configuration', async () => {
      const beforeRotation = new MasterKeyKmsPort({ masterKey: rawMasterKey });
      const { plaintextKey, encryptedDataKey, keyVersion } = await beforeRotation.generateDataKey(tenantA);

      // The deployment has since rotated to kek-v2. The old envelope still records kek-v1 and must keep opening.
      const afterRotation = new MasterKeyKmsPort({ masterKey: rawMasterKey, keyVersion: 'kek-v2' });
      expect(await afterRotation.decryptDataKey(tenantA, encryptedDataKey, keyVersion)).toEqual(plaintextKey);

      // Claiming the wrong version for that envelope fails closed rather than returning wrong key bytes.
      await expect(afterRotation.decryptDataKey(tenantA, encryptedDataKey, 'kek-v2')).rejects.toThrow(
        /Unsupported state or unable to authenticate data/,
      );
    });

    it('EnvelopeEncryptionService reads an envelope written before a rotation', async () => {
      const secret = 'payout reference 55512345';

      const envelope = await new EnvelopeEncryptionService(
        new MasterKeyKmsPort({ masterKey: rawMasterKey }),
      ).encrypt(tenantA, secret);
      expect(envelope.keyVersion).toBe('kek-v1');

      const afterRotation = new EnvelopeEncryptionService(
        new MasterKeyKmsPort({ masterKey: rawMasterKey, keyVersion: 'kek-v2' }),
      );
      expect(await afterRotation.decrypt(tenantA, envelope)).toBe(secret);
    });

    it('createKmsPortFromEnv applies KMS_KEY_VERSION to newly wrapped data keys', async () => {
      const port = createKmsPortFromEnv({ KMS_MASTER_KEY: rawMasterKey, KMS_KEY_VERSION: 'kek-2027q1' });
      const { keyVersion } = await port.generateDataKey(tenantA);
      expect(keyVersion).toBe('kek-2027q1');
    });

    it('a tampered or truncated wrapped data key is refused', async () => {
      const kms = new MasterKeyKmsPort({ masterKey: rawMasterKey });
      const { encryptedDataKey, keyVersion } = await kms.generateDataKey(tenantA);

      const tampered = Buffer.from(encryptedDataKey);
      const last = tampered.length - 1;
      tampered[last] = (tampered[last] ?? 0) ^ 0xff;
      await expect(kms.decryptDataKey(tenantA, tampered, keyVersion)).rejects.toThrow(
        /Unsupported state or unable to authenticate data/,
      );

      await expect(kms.decryptDataKey(tenantA, encryptedDataKey.subarray(0, 20), keyVersion)).rejects.toThrow(
        /Invalid wrapped data key length/,
      );
    });

    it('a master key weaker than the production secret floor is refused', () => {
      expect(() => new MasterKeyKmsPort({ masterKey: 'x'.repeat(SECRET_MIN_LENGTH - 1) })).toThrow(
        new RegExp(`at least ${SECRET_MIN_LENGTH} characters`),
      );

      // A passphrase at the floor is accepted, and so is 64 hex characters of raw key material.
      expect(() => new MasterKeyKmsPort({ masterKey: 'x'.repeat(SECRET_MIN_LENGTH) })).not.toThrow();
      expect(() => new MasterKeyKmsPort({ masterKey: rawMasterKey })).not.toThrow();

      // A raw buffer must be exactly 256 bits.
      expect(() => new MasterKeyKmsPort({ masterKey: crypto.randomBytes(16) })).toThrow(/exactly 256 bits/);
    });
  });
});
