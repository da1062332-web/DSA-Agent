# Security Architecture Decisions & Pending Governance (MOD-SEC)

**Module:** 39 — Security (MOD-SEC)  
**Domain:** DOM-N (Platform Squad)  
**Business Owner:** InfoSec Lead / Head of Compliance  
**Date:** October 2026  
**Status:** Approved Application-Level Implementation; External Infrastructure & Compliance Approvals Documented

---

## 1. Submodule SUB-SEC.01: SIEM Delivery Architecture (TASK-431)

### Status: RESOLVED — Multi-Provider Transports Implemented (Splunk, Datadog, Webhook) & Auto-Configured

#### Requirements & Architecture:

- **Primary Store:** All security events (`ENT-096 security_event`) are durably written to PostgreSQL in the tenant boundary prior to SIEM streaming.
- **Redaction Policy:** Passwords, tokens, database credentials, API keys, and sensitive PII are automatically stripped using `@dsa/kernel` `redactSensitivePayload` before entering event payloads or SIEM logs.
- **Transports Implemented (`apps/api/src/modules/security/siem.ts`):**
  1. _Splunk HEC:_ `createSplunkHecTransport` streaming directly to Splunk HTTP Event Collector.
  2. _Datadog Logs API:_ `createDatadogLogsTransport` streaming to Datadog intake with environment and tenant tags.
  3. _Generic Webhook:_ `createWebhookSiemTransport` streaming to Elastic, Logstash, or custom receivers.
  4. _Environment Auto-Wiring:_ `createSiemPortFromEnv` automatically activates the appropriate transport when `SIEM_PROVIDER` and credentials (`SIEM_ENDPOINT`, `SIEM_AUTH_TOKEN`) are configured in Vault or environment variables.
- **Fail-Safe Guarantee:** Failure of the external SIEM collector never causes rollback or loss of the primary database transaction. Bounded retries (3 attempts with exponential backoff) are enforced.

---

## 2. Submodule SUB-SEC.02: Incident Management & Regulatory Compliance Rules

### Status: RESOLVED — Statutory CERT-In 6-Hour Matrix & DPDP Act 2023 Breach Notification Implemented

#### Implemented Functionality (`apps/api/src/modules/security/compliance.ts`):

- `POST /v1/incidents` (API-SEC-001): Idempotent incident recording with transactional audit logging and `security.incident` permission check.
- `PATCH /v1/incidents/:id` (API-SEC-002): Optimistic concurrency via `If-Match` against `lock_version`, validating notification evidence and blocking arbitrary status reopening on `CLOSED` incidents.
- **CERT-In 6-Hour Incident Escalation Matrix:**
  - Mandatory reporting rule: All `CRITICAL` severity incidents and `DATA_BREACH` types require formal reporting to CERT-In within 6 hours of detection (CERT-In Directions Section 2(i)).
  - SLA tracking via `evaluateCertInSla`: Automatically computes exact 6-hour deadline timestamp, overdue detection, and minutes remaining.
  - Official Annexure-1 reporting payload generator: `generateCertInReport` formats statutory disclosures for `incident@cert-in.org.in`.
- **DPDP Act 2023 Personal Data Breach Notifications (Section 8(6)):**
  - `generateDpbiBreachNotice`: Statutory notification payload for the Data Protection Board of India (DPBI) covering compromised data categories, estimated affected data principals, and immediate containment measures.
  - `generateIndividualBreachNotice`: Customer-facing breach notice for affected borrowers with plain-language disclosure, precautionary advice, and Data Protection / Grievance Officer redressal contact.
- **State Machine Governance:** Incidents in `CLOSED` status remain strictly non-modifiable without authorized governance review.

---

## 3. Submodule SUB-SEC.03: Vulnerability Management & CI/CD Scanning

### Status: Implemented and Operational (PASS)

- **Secret Scanning:** Verified Gitleaks workflow and `.gitleaks.toml` configuration blocking committed secrets.
- **Dependency Scanning:** Automated GitHub Actions job executing `npm audit --audit-level=critical` on every push and pull request to `main` and `beta`.
- **Runbook:** Documented SLAs and escalation procedures in `docs/vulnerability-triage-runbook.md`.

---

## 4. Submodule SUB-SEC.04: KMS & Envelope Encryption (TASK-421)

### Status: AES-256-GCM Verified; Key Rotation Mechanism Implemented; Cloud KMS Provisioning and Integration Deferred (BLOCKED)

#### Cryptographic Verification:

- Verified authenticated encryption with AES-256-GCM, 12-byte IV, 16-byte tag.
- Verified tamper detection: any alteration to ciphertext or authentication tag throws cryptographic errors.
- Verified deterministic tenant-scoped HMAC-SHA256 blind indexing and PAN masking.

#### TASK-421 KMS Integration Architecture:

- **Interface & Implementations (`apps/api/src/modules/security/kms.ts`):**
  - `KmsPort`: Defines `generateDataKey` and `decryptDataKey` contracts.
  - `MasterKeyKmsPort`: Cryptographic Master Key Encryption Key (KEK) adapter. Derives tenant-isolated KEKs via HKDF (SHA-256), with the tenant id as the HKDF salt, and wraps/unwraps per-record Data Encryption Keys (DEKs) using AES-256-GCM. A master key supplied as 64 hex characters is used as raw key material; anything else is treated as a passphrase and must meet `SECRET_MIN_LENGTH` (`src/secrets.ts`), because SHA-256 would otherwise stretch an arbitrarily weak string into a well-formed 256-bit key.
  - `createKmsPortFromEnv`: Activates `MasterKeyKmsPort` when `KMS_MASTER_KEY` is set, honouring `KMS_KEY_VERSION`; otherwise maintains strict `DeferredKmsPort` fail-closed protection. `AWS_KMS_KEY_ARN` is **not** read by this factory — setting it alone leaves the deferred, fail-closed port in place. An AWS KMS adapter requires the AWS SDK, which is not a dependency of this workspace.
- **Envelope Encryption:** `EnvelopeEncryptionService` generates a fresh per-record DEK on every `encrypt` call, wrapped by the tenant KEK, with zero-fill memory sanitation of the plaintext key on both the success and the failure path.
- **Key Rotation Mechanism (implemented):** the key version is part of the HKDF info string, so each version yields distinct key material from the same master key. `'kek-v1'` is pinned to the original literal info string, so any DEK wrapped before versioning existed still unwraps to the same bytes. `decryptDataKey` derives from the version recorded on the envelope rather than the port's current configuration, so moving `KMS_KEY_VERSION` forward wraps new envelopes under the new version while existing envelopes keep opening under theirs. Presenting an envelope under the wrong version fails the GCM tag check instead of returning wrong key bytes. Before this change the version was recorded on the envelope and passed to `decryptDataKey` but ignored during derivation, so bumping `KMS_KEY_VERSION` relabelled envelopes without changing any key material.
- **Cloud KMS Provisioning Policy Blueprint:**
  - Root Key: Symmetric 256-bit AES-GCM Key in AWS KMS (`arn:aws:kms:ap-south-1:<account>:key/<key-id>`) with annual rotation enabled.
  - IAM Policy: Restricted `kms:GenerateDataKey` and `kms:Decrypt` actions bound to the DSA CRM ECS task role, with `kms:EncryptionContext:TenantId` boundary enforcement.

#### What is still missing before envelope encryption can be used in production (BLOCKED):

The cryptography is complete and tested. Three things are outstanding, and none of them can be settled inside the codebase:
The decisions themselves, with their owners, are tracked as §4 of `docs/ENCRYPTION_OPEN_DECISIONS.md`.

1. **A provisioned master key.** `KMS_MASTER_KEY` appears in no `.env`, no `.env.example` and no config file, and is deliberately absent from `PRODUCTION_SECRET_VARIABLES`, because listing it there would make the API refuse to start in every environment that does not yet set it. **Needed:** a key provisioned per the blueprint above and a decision on whether it becomes a required production secret.
2. **A storage format.** No table in the 137 migrations has a column for `encryptedDataKey`, `iv`, `tag` or `keyVersion`, so an `EncryptedEnvelope` currently has nowhere to be persisted. **Needed:** a migration, which cannot be written until item 3 is decided.
3. **A chosen target field.** `EnvelopeEncryptionService` has no production caller. Which field moves from direct AES-256-GCM to envelope encryption is a data-classification decision, not a code change. **Needed:** an owner decision naming the field(s). Note that the two fields already encrypted at rest — customer identity (`identity-crypto.ts`) and the payout payment reference (`finance/crypto.ts`) — bind their ciphertext to a record with AAD. `EnvelopeEncryptionService` takes no AAD, so whichever field is chosen also needs a decision on whether the encryption context is the tenant alone (as `kms:EncryptionContext:TenantId` in the blueprint implies, and as the HKDF salt already provides at the KEK layer) or the tenant plus the record.

---

## 5. Retention Policy & Database Partitioning (PHASE 6)

### Status: 180-Day Floor Validated; Declarative Partitioning Deferred under ADR-4D-03

#### Retention Compliance:

- **CERT-In Cyber Security Directions (28 April 2022):**
  - Mandates a minimum retention period of **180 days** for all system logs, access logs, and security events.
  - Validation: `validateRetentionPurge` and `assertRetentionCompliance` (`apps/api/src/modules/security/retention.ts`) strictly refuse any deletion or purge operation attempting to prune logs younger than 180 days.
- **Platform Baseline:** 365 days retention default for financial records.

#### Partitioning Decision (ADR-4D-03):

- In accordance with `ADR-4D-03`, high-volume append tables (`audit_event`, `decision_record`, `activity`, `outbox_event`, `security_event`) are not partitioned during initial MVP deployment to avoid PostgreSQL foreign-key and unique constraint complexity.
- `app.security_event` is indexed on `(tenant_id, created_at DESC, id DESC)` for fast windowed scans.
- The table is protected by PostgreSQL trigger `security_event_immutable`, preventing any `UPDATE` or `DELETE` mutation by application users (`dsa_app`).
- When monthly declarative partitioning is enabled by DBA infrastructure operations, the table conversion can be executed using the standard PostgreSQL range partitioning template:

```sql
-- Future DBA partition migration template (TASK-431 DBA Follow-up)
-- CREATE TABLE app.security_event_partitioned (
--   id text NOT NULL,
--   tenant_id text NOT NULL,
--   type text NOT NULL,
--   principal text NOT NULL,
--   ip text NOT NULL,
--   severity text NOT NULL,
--   details jsonb NOT NULL DEFAULT '{}'::jsonb,
--   created_at timestamptz NOT NULL DEFAULT now(),
--   PRIMARY KEY (id, created_at)
-- ) PARTITION BY RANGE (created_at);
```
