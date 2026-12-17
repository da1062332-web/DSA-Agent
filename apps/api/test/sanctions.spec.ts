// apps/api/test/sanctions.spec.ts — owner: Dev 3 (MOD-SND Sanctions & Disbursement Unit Tests)
import type { RequestContext, Tx, TxRunner } from '@dsa/contracts';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeApplicationPort } from '@dsa/contracts/fakes';
import { InMemorySanctionRepository } from '../src/modules/origination/sanctions/repository';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

// Dates are relative to today, because the service checks validity against the real clock. Fixed calendar dates here
// (sanctioned 2026-10-01, valid until 2027-01-01) made this spec fail from 2027 on.
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const SANCTION_DATE = day(-30);
const VALID_UNTIL = day(150);
const EARLIER_THAN_SANCTION = day(-60);
const DISBURSED_ON = day(-25);
const DISBURSED_NEXT_DAY = day(-24);
const DISBURSED_LATER = day(-15);

const inMemoryTxRunner: TxRunner = {
  async withTenantTx<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    const tx = {} as any;
    tx.tenantId = ctx.principal.tenantId;
    return fn(tx as Tx);
  },
};

describe('Module 19 — Sanction and Disbursement (MOD-SND)', () => {
  let applicationPort: FakeApplicationPort;
  let repository: InMemorySanctionRepository;
  // Audit records the service writes (role audit 2026-12-09: sanction and disbursement changes had none).
  let audits: { action: string; entityType: string; entityId: string | null }[];
  const fakeAudit = {
    async record(
      _tx: Tx,
      _ctx: RequestContext,
      e: { action: string; entityType: string; entityId: string | null },
    ) {
      audits.push(e);
      return `aud_${audits.length}`;
    },
  };

  const tenantA = 'ten_01JTESTTENANTA0000000000000';
  const tenantB = 'ten_01JTESTTENANTB0000000000000';
  const branchA = 'br_01JTESTBRANCH00000000000001';

  // Loan Ops user (can record sanctions & tranches)
  const userOps = testPrincipal({
    tenantId: tenantA,
    id: 'usr_ops_01',
    primaryBranchId: branchA,
    grants: [
      { code: 'sanction.record', scope: 'TENANT', branchIds: [] },
      { code: 'disbursement.record', scope: 'TENANT', branchIds: [] },
      { code: 'application.read', scope: 'TENANT', branchIds: [] },
    ],
  });

  // Finance Executive / Branch Manager (can verify tranches & approve exceptions)
  const userVerifier = testPrincipal({
    tenantId: tenantA,
    id: 'usr_verifier_02',
    primaryBranchId: branchA,
    grants: [
      { code: 'disbursement.verify', scope: 'TENANT', branchIds: [] },
      { code: 'disbursement.exception_approve', scope: 'TENANT', branchIds: [] },
      { code: 'application.read', scope: 'TENANT', branchIds: [] },
    ],
  });

  // User from other tenant
  const userTenantB = testPrincipal({
    tenantId: tenantB,
    id: 'usr_other_tenant',
    grants: [
      { code: 'sanction.record', scope: 'TENANT', branchIds: [] },
      { code: 'disbursement.record', scope: 'TENANT', branchIds: [] },
      { code: 'disbursement.verify', scope: 'TENANT', branchIds: [] },
    ],
  });

  const appId = 'app_01JTESTAPP0000000000000001';
  const caseId = 'lcs_01JTESTCASE000000000000001';

  beforeEach(() => {
    audits = [];
    repository = new InMemorySanctionRepository();

    // Documents uploaded to this application, usable as payout proof.
    for (const id of ['doc_ev_tranche_01', 'doc_ev_01', 'doc_ev_admin']) {
      repository.proofDocuments.set(`${tenantA}:${id}`, appId);
    }

    // Seed eligible lender case
    repository.lenderCases.set(`${tenantA}:${caseId}`, {
      id: caseId,
      tenant_id: tenantA,
      application_id: appId,
      lender_id: 'lnd_hdfc_01',
      product_version_id: null,
      status: 'UNDER_PROCESSING',
      lock_version: 0,
    });

    // Seed application (owned by the applications module, rolled up through ApplicationPort)
    applicationPort = new FakeApplicationPort();
    applicationPort.seedApplication(tenantA, {
      id: appId,
      branchId: 'br_01',
      customerId: 'cust_01',
      productCategory: 'HL',
      status: 'SUBMITTED',
      subStatus: null,
      version: 0,
      connectorId: 'con_sanction_partner',
    });
  });

  function getApp(principal = userOps) {
    return createTestApp({
      auth: fakeAuth(principal),
      deps: {
        txRunner: inMemoryTxRunner,
        sanctionRepository: repository,
        applicationPort,
        audit: fakeAudit,
      } as any,
    });
  }

  const validSanctionPayload = {
    amount: 2500000,
    tenureMonths: 180,
    rateValue: 8.75,
    rateType: 'FLOATING',
    benchmarkText: 'Repo + 2.25%',
    feesText: '0.5% Processing Fee',
    conditions: ['Original property documents verification', 'CIBIL score check'],
    sanctionDate: SANCTION_DATE,
    validUntil: VALID_UNTIL,
    letterDocumentId: 'doc_sanction_letter_01',
    source: 'MANUAL',
  };

  describe('API-SND-001: Record & Revise Sanction', () => {
    it('records a new sanction version 1 and rolls up lender case and application to SANCTIONED', async () => {
      const app = getApp();
      const res = await request(app).post(`/v1/lender-cases/${caseId}/sanctions`).send(validSanctionPayload);

      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"0"');
      expect(res.body.id).toMatch(/^snc_/);
      expect(res.body.version).toBe(1);
      expect(res.body.amount).toBe(2500000);
      expect(res.body.status).toBe('ACTIVE');

      // Verify lender case was updated to SANCTIONED
      const updatedCase = await repository.findLenderCase({} as Tx, tenantA, caseId);
      expect(updatedCase?.status).toBe('SANCTIONED');

      // Verify application was updated to SANCTIONED (ROLLUP-4)
      const updatedApp = applicationPort.applications.get(`${tenantA}:${appId}`);
      expect(updatedApp?.status).toBe('SANCTIONED');
      expect(applicationPort.rollUps).toEqual([
        expect.objectContaining({
          applicationId: appId,
          transitionCode: 'ROLLUP-4',
          causedByLenderCaseId: caseId,
        }),
      ]);

      // Outbox event
      expect(repository.outboxEvents.some((e) => e.eventName === 'sanction.recorded')).toBe(true);
    });

    it('creates version 2 on revision and sets version 1 to REVISED without losing history', async () => {
      const app = getApp();

      // Version 1
      const v1Res = await request(app)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      expect(v1Res.status).toBe(201);
      expect(v1Res.body.version).toBe(1);

      // Version 2 revision
      const v2Res = await request(app)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send({
          ...validSanctionPayload,
          amount: 3000000,
          rateValue: 8.5,
        });

      expect(v2Res.status).toBe(201);
      expect(v2Res.body.version).toBe(2);
      expect(v2Res.body.amount).toBe(3000000);
      expect(v2Res.body.status).toBe('ACTIVE');

      // Check version 1 is REVISED
      const v1Check = await repository.findSanctionById({} as Tx, tenantA, v1Res.body.id);
      expect(v1Check?.status).toBe('REVISED');

      // Both versions preserved
      const listRes = await request(app).get(`/v1/lender-cases/${caseId}/sanctions`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(2);
    });

    it('rejects sanction recording when lender case is in ineligible status (e.g. DRAFT)', async () => {
      repository.lenderCases.set(`${tenantA}:${caseId}`, {
        id: caseId,
        tenant_id: tenantA,
        application_id: appId,
        lender_id: 'lnd_hdfc_01',
        product_version_id: null,
        status: 'DRAFT',
        lock_version: 0,
      });

      const app = getApp();
      const res = await request(app).post(`/v1/lender-cases/${caseId}/sanctions`).send(validSanctionPayload);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_CASE_STATUS');
    });

    it('rejects sanction when validUntil is earlier than sanctionDate with 422 VALIDATION_ERROR', async () => {
      const app = getApp();
      const res = await request(app)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send({
          ...validSanctionPayload,
          sanctionDate: SANCTION_DATE,
          validUntil: EARLIER_THAN_SANCTION, // earlier!
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('API-SND-005: Cancel Sanction', () => {
    it('cancels active sanction and transitions lender case to SANCTION_CANCELLED', async () => {
      const app = getApp();
      const createRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = createRes.body.id;

      const cancelRes = await request(app)
        .post(`/v1/sanctions/${sanctionId}/cancellation`)
        .send({ reason: 'Customer found better terms with competitor' });

      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.status).toBe('CANCELLED');
      expect(cancelRes.body.cancelReason).toBe('Customer found better terms with competitor');

      // Check lender case status
      const updatedCase = await repository.findLenderCase({} as Tx, tenantA, caseId);
      expect(updatedCase?.status).toBe('SANCTION_CANCELLED');

      // Outbox event
      expect(repository.outboxEvents.some((e) => e.eventName === 'sanction.cancelled')).toBe(true);
    });
  });

  describe('API-SND-002: Record Disbursement Tranche', () => {
    it('DEF-R11-01 refuses UTR and loan account number with 422 and stores neither (ADR-4D-10)', async () => {
      const app = getApp();
      const sRes = await request(app).post(`/v1/lender-cases/${caseId}/sanctions`).send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const refused = await request(app)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 1000000,
          disbursedOn: DISBURSED_ON,
          utr: 'SYNTHUTR0000000001',
          loanAccountNumber: '000000000001',
        });
      expect(refused.status).toBe(422);
      expect(refused.body.error.code).toBe('VALIDATION_ERROR');
      expect(refused.body.error.details.map((d: { field: string }) => d.field).sort()).toEqual([
        'loanAccountNumber',
        'utr',
      ]);
      expect(JSON.stringify(refused.body)).not.toContain('SYNTHUTR0000000001');
      expect(repository.tranches.size).toBe(0);
    });

    it('records tranche 1 without banking identifiers and calculates remaining limit', async () => {
      const app = getApp();
      const sRes = await request(app).post(`/v1/lender-cases/${caseId}/sanctions`).send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const tRes = await request(app)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 1000000,
          disbursedOn: DISBURSED_ON,
          evidenceDocumentId: 'doc_ev_tranche_01',
        });

      expect(tRes.status).toBe(201);
      expect(tRes.body.tranche.id).toMatch(/^trn_/);
      expect(tRes.body.tranche.trancheNo).toBe(1);
      expect(tRes.body.tranche.status).toBe('RECORDED');
      expect(tRes.body.tranche.utrMasked).toBeNull();
      expect(tRes.body.tranche.loanAccountMasked).toBeNull();
      expect(tRes.body.remainingSanctionAmount).toBe(1500000);

      // Lender case updated to PARTIALLY_DISBURSED
      const updatedCase = await repository.findLenderCase({} as Tx, tenantA, caseId);
      expect(updatedCase?.status).toBe('PARTIALLY_DISBURSED');

      // Outbox event
      expect(repository.outboxEvents.some((e) => e.eventName === 'disbursement.recorded')).toBe(true);
    });

    it('DEF-R11-02 replays the first tranche for a repeated Idempotency-Key instead of recording a second (AUD-025)', async () => {
      const app = getApp();
      const sRes = await request(app).post(`/v1/lender-cases/${caseId}/sanctions`).send(validSanctionPayload);
      const sanctionId = sRes.body.id;
      const key = `it-${randomUUID()}`;
      const body = { amount: 1000, disbursedOn: DISBURSED_ON };

      const first = await request(app)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', key)
        .send(body);
      const second = await request(app)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', key)
        .send(body);
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.tranche.id).toBe(first.body.tranche.id);
      expect(repository.tranches.size).toBe(1);

      const changed = await request(app)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', key)
        .send({ ...body, amount: 2000 });
      expect(changed.status).toBe(422);
      expect(changed.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

      const missing = await request(app).post(`/v1/sanctions/${sanctionId}/tranches`).send(body);
      expect(missing.status).toBe(400);
    });

    it('rejects tranche exceeding remaining sanctioned limit with 422 EXCEEDS_SANCTION', async () => {
      const app = getApp();
      const sRes = await request(app).post(`/v1/lender-cases/${caseId}/sanctions`).send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const tRes = await request(app)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 3000000, // Sanction is 2,500,000
          disbursedOn: DISBURSED_ON,
        });

      expect(tRes.status).toBe(422);
      expect(tRes.body.error.code).toBe('EXCEEDS_SANCTION');
    });
  });

  describe('API-SND-003: Verify or Return a Tranche (SOD-04)', () => {
    it('enforces SOD-04: blocks recorder from verifying own tranche with 403 SOD_VIOLATION', async () => {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const tRes = await request(opsApp)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 500000,
          disbursedOn: DISBURSED_ON,
          evidenceDocumentId: 'doc_ev_01',
        });
      const trancheId = tRes.body.tranche.id;

      // Ops user (who recorded) attempts verification
      const verifyAttempt = await request(opsApp)
        .post(`/v1/tranches/${trancheId}/verification`)
        .send({ decision: 'VERIFY' });

      // Must be rejected under SOD-04
      expect(verifyAttempt.status).toBe(403);
    });

    it('allows distinct authorized verifier to verify tranche and emits disbursement.verified', async () => {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const tRes = await request(opsApp)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 500000,
          disbursedOn: DISBURSED_ON,
          evidenceDocumentId: 'doc_ev_01',
        });
      const trancheId = tRes.body.tranche.id;

      // Distinct verifier verifies
      const verifierApp = getApp(userVerifier);
      const verifyRes = await request(verifierApp)
        .post(`/v1/tranches/${trancheId}/verification`)
        .send({ decision: 'VERIFY' });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.status).toBe('VERIFIED');
      expect(verifyRes.body.verifiedBy).toBe(userVerifier.id);

      // Verified event emitted (qualifying commission signal!)
      expect(repository.outboxEvents.some((e) => e.eventName === 'disbursement.verified')).toBe(true);
      // P2-03: the event names the partner whose lead this is, so commission can be split up that partner's chain.
      const verified = repository.outboxEvents.find((e) => e.eventName === 'disbursement.verified');
      expect(verified?.payload.connectorId).toBe('con_sanction_partner');
      // TEST-SND-AUDIT-01: each change is in the audit trail, in the same transaction as its outbox event.
      expect(audits.map((a) => a.action)).toEqual([
        'sanction.recorded',
        'disbursement.recorded',
        'disbursement.verified',
      ]);
      expect(audits[2]).toMatchObject({ entityType: 'DISBURSEMENT_TRANCHE', entityId: trancheId });
    });

    it('rejects verification with 422 EVIDENCE_MISSING when neither evidence document nor exception exists', async () => {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      // Tranche without evidence document
      const tRes = await request(opsApp)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 500000,
          disbursedOn: DISBURSED_ON,
        });
      const trancheId = tRes.body.tranche.id;

      const verifierApp = getApp(userVerifier);
      const verifyRes = await request(verifierApp)
        .post(`/v1/tranches/${trancheId}/verification`)
        .send({ decision: 'VERIFY' });

      expect(verifyRes.status).toBe(422);
      expect(verifyRes.body.error.code).toBe('EVIDENCE_MISSING');
    });

    it('returns a tranche with comment when verifier decides RETURN', async () => {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const tRes = await request(opsApp)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 500000,
          disbursedOn: DISBURSED_ON,
          evidenceDocumentId: 'doc_ev_01',
        });
      const trancheId = tRes.body.tranche.id;

      const verifierApp = getApp(userVerifier);
      const returnRes = await request(verifierApp).post(`/v1/tranches/${trancheId}/verification`).send({
        decision: 'RETURN',
        comment: 'UTR screenshot is blurred and unreadable',
      });

      expect(returnRes.status).toBe(200);
      expect(returnRes.body.status).toBe('RETURNED');
      expect(returnRes.body.verificationComment).toBe('UTR screenshot is blurred and unreadable');

      // disbursement.verified must NOT be emitted
      expect(repository.outboxEvents.some((e) => e.eventName === 'disbursement.verified')).toBe(false);
    });
  });

  describe('API-SND-004 & API-SND-006: Exception Approval & Void-and-Replace', () => {
    it('approves evidence exception and allows subsequent independent verification', async () => {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      // Tranche missing evidence document
      const tRes = await request(opsApp)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 500000,
          disbursedOn: DISBURSED_ON,
        });
      const trancheId = tRes.body.tranche.id;

      const verifierApp = getApp(userVerifier);

      // Approve exception
      const exRes = await request(verifierApp)
        .post(`/v1/tranches/${trancheId}/exception-approval`)
        .send({ reason: 'Bank confirmation received via verified corporate email' });

      expect(exRes.status).toBe(200);
      expect(exRes.body.exceptionApprovalId).toMatch(/^exa_/);

      // Now independent verification succeeds
      const vRes = await request(verifierApp)
        .post(`/v1/tranches/${trancheId}/verification`)
        .send({ decision: 'VERIFY' });

      expect(vRes.status).toBe(200);
      expect(vRes.body.status).toBe('VERIFIED');
    });

    /** A sanction with one tranche recorded by userOps, with the given extra fields on the request. */
    async function recordOne(extra: Record<string, unknown> = {}) {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      return request(opsApp)
        .post(`/v1/sanctions/${sRes.body.id}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({ amount: 500000, disbursedOn: DISBURSED_ON, ...extra });
    }

    it('TEST-SND-PROOF-01 refuses a proof that is not a document of this application', async () => {
      repository.proofDocuments.set(`${tenantA}:doc_other_file`, 'app_someone_else');
      for (const evidenceDocumentId of ['HDFC_!23', 'doc_other_file']) {
        const res = await recordOne({ evidenceDocumentId });
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      expect(repository.tranches.size).toBe(0);
    });

    it('TEST-SND-PROOF-02 does not verify an earlier payout recorded with free text as its proof', async () => {
      const tRes = await recordOne();
      const key = `${tenantA}:${tRes.body.tranche.id}`;
      repository.tranches.set(key, { ...repository.tranches.get(key)!, evidence_document_id: 'receipt 12' });

      const res = await request(getApp(userVerifier))
        .post(`/v1/tranches/${tRes.body.tranche.id}/verification`)
        .send({ decision: 'VERIFY' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('EVIDENCE_MISSING');
    });

    it('TEST-SND-PROOF-03 the person who recorded a payout cannot approve its missing-proof exception', async () => {
      const tRes = await recordOne();
      const recorderWithRight = {
        ...userOps,
        grants: [...userOps.grants, ...userVerifier.grants],
      };

      const res = await request(getApp(recorderWithRight))
        .post(`/v1/tranches/${tRes.body.tranche.id}/exception-approval`)
        .send({ reason: 'No receipt yet from the bank' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('SOD_VIOLATION');
    });

    it('voids tranche and creates linked replacement tranche', async () => {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const tRes = await request(opsApp)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 500000,
          disbursedOn: DISBURSED_ON,
        });
      const trancheId = tRes.body.tranche.id;

      // Void with replacement
      const voidRes = await request(opsApp)
        .post(`/v1/tranches/${trancheId}/void`)
        .send({
          reason: 'Erroneous account number entered by ops',
          createReplacement: true,
          replacement: {
            amount: 500000,
            disbursedOn: DISBURSED_NEXT_DAY,
          },
        });

      expect(voidRes.status).toBe(200);
      expect(voidRes.body.voidedTranche.status).toBe('VOIDED');
      expect(voidRes.body.voidedTranche.voidReason).toBe('Erroneous account number entered by ops');
      expect(voidRes.body.replacementTranche).toBeDefined();
      expect(voidRes.body.replacementTranche.trancheNo).toBe(2);
    });

    it('replaces a payout that used the whole approval, and still refuses a replacement above it', async () => {
      const opsApp = getApp(userOps);
      const sRes = await request(opsApp)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const tRes = await request(opsApp)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({ amount: validSanctionPayload.amount, disbursedOn: DISBURSED_ON });
      const trancheId = tRes.body.tranche.id;
      const voidWith = (amount: number) =>
        request(opsApp)
          .post(`/v1/tranches/${trancheId}/void`)
          .send({
            reason: 'Wrong payout date was entered',
            createReplacement: true,
            replacement: { amount, disbursedOn: DISBURSED_NEXT_DAY },
          });

      // More than the approval is refused, and the original stays as it was.
      const over = await voidWith(validSanctionPayload.amount + 1);
      expect(over.status).toBe(422);
      expect(over.body.error.code).toBe('EXCEEDS_SANCTION');
      expect((await request(opsApp).get(`/v1/tranches/${trancheId}`)).body.status).toBe('RECORDED');

      // The whole amount again: the payout being cancelled no longer counts against the limit.
      const res = await voidWith(validSanctionPayload.amount);
      expect(res.status).toBe(200);
      expect(res.body.voidedTranche.status).toBe('VOIDED');
      expect(res.body.replacementTranche.status).toBe('RECORDED');
      expect(res.body.replacementTranche.amount).toBe(validSanctionPayload.amount);
    });
  });

  describe('Multi-Tenant Isolation', () => {
    it('blocks Tenant B from accessing or updating Tenant A sanctions', async () => {
      const appA = getApp(userOps);
      const sRes = await request(appA)
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      const sanctionId = sRes.body.id;

      const appB = getApp(userTenantB);
      const getRes = await request(appB).get(`/v1/sanctions/${sanctionId}`);
      expect(getRes.status).toBe(404);
      expect(getRes.body.error.code).toBe('NOT_FOUND');

      // Tenant B cannot record tranche on Tenant A sanction -> 404
      const trancheRes = await request(appB)
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 200000,
          disbursedOn: DISBURSED_LATER,
          evidenceDocumentId: 'doc_ev_01',
        });
      expect(trancheRes.status).toBe(404);
      expect(trancheRes.body.error.code).toBe('NOT_FOUND');
    });

    it('verifies tenant admin (ROLE-TENANT-ADMIN / ROLE-ORG-OWNER) possesses full sanction and disbursement grants', async () => {
      const tenantAdmin = testPrincipal({
        tenantId: tenantA,
        id: 'usr_tenant_admin_alpha',
        primaryBranchId: branchA,
        grants: [
          { code: 'sanction.record', scope: 'TENANT', branchIds: [] },
          { code: 'disbursement.record', scope: 'TENANT', branchIds: [] },
          { code: 'disbursement.verify', scope: 'TENANT', branchIds: [] },
          { code: 'disbursement.exception_approve', scope: 'TENANT', branchIds: [] },
          { code: 'application.read', scope: 'TENANT', branchIds: [] },
        ],
      });

      const app = getApp(tenantAdmin);
      const sRes = await request(app).post(`/v1/lender-cases/${caseId}/sanctions`).send(validSanctionPayload);
      expect(sRes.status).toBe(201);
      expect(sRes.body.id).toMatch(/^snc_/);

      const tRes = await request(app)
        .post(`/v1/sanctions/${sRes.body.id}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({
          amount: 500000,
          disbursedOn: DISBURSED_LATER,
          evidenceDocumentId: 'doc_ev_admin',
        });
      expect(tRes.status).toBe(201);
      expect(tRes.body.tranche.id).toMatch(/^trn_/);
      expect(tRes.body.tranche.status).toBe('RECORDED');
    });
  });

  describe('A payout that stops counting moves the case and the application back', () => {
    const caseStatus = () => repository.lenderCases.get(`${tenantA}:${caseId}`)!.status;
    const appStatus = () => applicationPort.applications.get(`${tenantA}:${appId}`)!.status;
    const half = validSanctionPayload.amount / 2;

    const approve = async () => {
      const res = await request(getApp(userOps))
        .post(`/v1/lender-cases/${caseId}/sanctions`)
        .send(validSanctionPayload);
      return res.body.id as string;
    };
    const pay = async (sanctionId: string, amount: number) => {
      const res = await request(getApp(userOps))
        .post(`/v1/sanctions/${sanctionId}/tranches`)
        .set('Idempotency-Key', `it-${randomUUID()}`)
        .send({ amount, disbursedOn: DISBURSED_ON });
      return res.body.tranche.id as string;
    };
    const cancel = (trancheId: string, replacement?: number) =>
      request(getApp(userOps))
        .post(`/v1/tranches/${trancheId}/void`)
        .send({
          reason: 'Entered against the wrong file',
          createReplacement: replacement !== undefined,
          ...(replacement !== undefined && {
            replacement: { amount: replacement, disbursedOn: DISBURSED_NEXT_DAY },
          }),
        });

    it('TEST-SND-STEP-001 cancelling the only payout reads Sanctioned again', async () => {
      const trancheId = await pay(await approve(), validSanctionPayload.amount);
      expect([caseStatus(), appStatus()]).toEqual(['DISBURSED', 'DISBURSED']);

      expect((await cancel(trancheId)).status).toBe(200);
      expect([caseStatus(), appStatus()]).toEqual(['SANCTIONED', 'SANCTIONED']);
      // Announced for finance, without the free-text reason.
      const announced = repository.outboxEvents.filter((e) => e.eventName === 'disbursement.voided');
      expect(announced).toHaveLength(1);
      expect(announced[0]!.payload).toMatchObject({ trancheId, previousStatus: 'RECORDED' });
      expect(JSON.stringify(announced[0]!.payload)).not.toContain('wrong file');
      expect(applicationPort.rollUps.at(-1)).toMatchObject({
        transitionCode: 'ROLLUP-4',
        toStatus: 'SANCTIONED',
      });
    });

    it('TEST-SND-STEP-002 reads Partly disbursed while some money is still paid out, then moves forward again', async () => {
      const sanctionId = await approve();
      await pay(sanctionId, half);
      const second = await pay(sanctionId, half);
      expect(caseStatus()).toBe('DISBURSED');

      expect((await cancel(second)).status).toBe(200);
      expect([caseStatus(), appStatus()]).toEqual(['PARTIALLY_DISBURSED', 'PARTIALLY_DISBURSED']);

      await pay(sanctionId, half);
      expect([caseStatus(), appStatus()]).toEqual(['DISBURSED', 'DISBURSED']);
    });

    it('TEST-SND-STEP-003 a replacement for a smaller amount reads Partly disbursed', async () => {
      const trancheId = await pay(await approve(), validSanctionPayload.amount);
      expect((await cancel(trancheId, half)).status).toBe(200);
      expect([caseStatus(), appStatus()]).toEqual(['PARTIALLY_DISBURSED', 'PARTIALLY_DISBURSED']);
    });

    it('TEST-SND-STEP-004 a payout returned at verification moves them back too', async () => {
      const trancheId = await pay(await approve(), validSanctionPayload.amount);
      const res = await request(getApp(userVerifier))
        .post(`/v1/tranches/${trancheId}/verification`)
        .send({ decision: 'RETURN', comment: 'Payout date does not match the letter' });
      expect(res.status).toBe(200);
      expect([caseStatus(), appStatus()]).toEqual(['SANCTIONED', 'SANCTIONED']);
    });

    it('TEST-SND-STEP-005 another case that paid out keeps the application disbursed', async () => {
      const trancheId = await pay(await approve(), validSanctionPayload.amount);
      const thisCase = repository.lenderCases.get(`${tenantA}:${caseId}`)!;
      repository.lenderCases.set(`${tenantA}:lcs_other`, {
        ...thisCase,
        id: 'lcs_other',
        status: 'DISBURSED',
      });

      expect((await cancel(trancheId)).status).toBe(200);
      expect([caseStatus(), appStatus()]).toEqual(['SANCTIONED', 'DISBURSED']);
    });

    it('TEST-SND-STEP-006 leaves a closed case and application closed', async () => {
      const trancheId = await pay(await approve(), validSanctionPayload.amount);
      repository.lenderCases.get(`${tenantA}:${caseId}`)!.status = 'CLOSED';
      applicationPort.applications.get(`${tenantA}:${appId}`)!.status = 'CLOSED';

      expect((await cancel(trancheId)).status).toBe(200);
      expect([caseStatus(), appStatus()]).toEqual(['CLOSED', 'CLOSED']);
    });
  });
});
