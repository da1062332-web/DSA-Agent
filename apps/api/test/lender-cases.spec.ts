// apps/api/test/lender-cases.spec.ts — owner: Dev 4 (MOD-LCS Test Suite)
import type { RequestContext, Tx, TxRunner } from '@dsa/contracts';
import { FakeApplicationPort, FakeConsentPort, FakeTaskPort } from '@dsa/contracts/fakes';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryLenderCaseRepository } from '../src/modules/origination/lender-cases/repository';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const inMemoryTxRunner: TxRunner = {
  async withTenantTx<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    const tx = {} as any;
    tx.tenantId = ctx.principal.tenantId;
    return fn(tx as Tx);
  },
};

describe('Module 18 — Lender Cases (MOD-LCS)', () => {
  let repository: InMemoryLenderCaseRepository;
  let consentPort: FakeConsentPort;
  let applicationPort: FakeApplicationPort;
  let taskPort: FakeTaskPort;

  const tenantA = 'ten_01JTESTTENANTA0000000000000';
  const tenantB = 'ten_01JTESTTENANTB0000000000000';
  const branchA = 'br_01JTESTBRANCH00000000000001';
  const branchOther = 'br_01JTESTBRANCH00000000000002';

  const principalA = testPrincipal({
    tenantId: tenantA,
    primaryBranchId: branchA,
    grants: [
      { code: 'lender_case.submit', scope: 'TENANT', branchIds: [] },
      { code: 'lender_case.update_status', scope: 'TENANT', branchIds: [] },
      { code: 'application.read', scope: 'TENANT', branchIds: [] },
    ],
  });

  const branchUser = testPrincipal({
    tenantId: tenantA,
    id: 'usr_branch_user',
    primaryBranchId: branchA,
    grants: [
      { code: 'lender_case.submit', scope: 'BRANCH', branchIds: [branchA] },
      { code: 'lender_case.update_status', scope: 'BRANCH', branchIds: [branchA] },
      { code: 'application.read', scope: 'BRANCH', branchIds: [branchA] },
    ],
  });

  const otherBranchUser = testPrincipal({
    tenantId: tenantA,
    id: 'usr_other_branch_user',
    primaryBranchId: branchOther,
    grants: [
      { code: 'lender_case.submit', scope: 'BRANCH', branchIds: [branchOther] },
      { code: 'lender_case.update_status', scope: 'BRANCH', branchIds: [branchOther] },
      { code: 'application.read', scope: 'BRANCH', branchIds: [branchOther] },
    ],
  });

  const principalB = testPrincipal({
    tenantId: tenantB,
    grants: [
      { code: 'lender_case.submit', scope: 'TENANT', branchIds: [] },
      { code: 'lender_case.update_status', scope: 'TENANT', branchIds: [] },
      { code: 'application.read', scope: 'TENANT', branchIds: [] },
    ],
  });

  const appId = 'app_01JTESTAPPLICATION00000001';
  const customerId = 'cust_01JTESTCUSTOMER000000001';
  const lenderId1 = 'lnd_01JHDFC0000000000000000001';
  const lenderId2 = 'lnd_01JICICI0000000000000000002';
  const pausedLenderId = 'lnd_01JPAUSED00000000000000003';
  const productVersionId = 'lpv_01JPRODUCTVER0000000000001';
  const empanelmentId1 = 'emp_01JHDFCEMP0000000000000001';
  const empanelmentId2 = 'emp_01JICICIEMP0000000000000002';
  const inactiveEmpId = 'emp_01JINACTIVEEMP000000000003';

  beforeEach(() => {
    repository = new InMemoryLenderCaseRepository();
    consentPort = new FakeConsentPort();
    taskPort = new FakeTaskPort();

    // Seed active SHARE_WITH_LENDER consent for the customer, one per lender (purpose_target is the lender id)
    for (const [n, lender] of [lenderId1, lenderId2, pausedLenderId].entries()) {
      consentPort.consents.set(`cnst_01JTESTCONSENT0000000000${n}`, {
        consentId: `cnst_01JTESTCONSENT0000000000${n}`,
        customerId,
        purpose: 'SHARE_WITH_LENDER',
        purposeTarget: lender,
        status: 'ACTIVE',
      });
    }

    // Seed a complete checklist with one accepted, uploaded document
    applicationPort = new FakeApplicationPort();
    applicationPort.submissionDocuments.set(appId, {
      complete: true,
      documents: [
        {
          checklistItemId: 'chk_01JTESTCHK0000000000001',
          partyId: 'pty_01JTESTPARTY000000000001',
          documentTypeCode: 'PAN_CARD',
          mandatory: true,
          status: 'ACCEPTED',
          documentId: 'doc_01JTESTDOC00000000000001',
          sha256: 'a'.repeat(64),
        },
      ],
    });

    // Seed application (owned by the applications module, read through ApplicationPort)
    applicationPort.seedApplication(tenantA, {
      id: appId,
      branchId: branchA,
      customerId,
      productCategory: 'HL',
      status: 'READY_FOR_SUBMISSION',
      subStatus: null,
      version: 0,
    });

    // Seed lenders
    repository.lenders.set(`${tenantA}:${lenderId1}`, {
      id: lenderId1,
      tenant_id: tenantA,
      name: 'HDFC Bank',
      status: 'ACTIVE',
    });
    repository.lenders.set(`${tenantA}:${lenderId2}`, {
      id: lenderId2,
      tenant_id: tenantA,
      name: 'ICICI Bank',
      status: 'ACTIVE',
    });
    repository.lenders.set(`${tenantA}:${pausedLenderId}`, {
      id: pausedLenderId,
      tenant_id: tenantA,
      name: 'Paused Finance',
      status: 'PAUSED',
    });

    // Seed empanelments
    repository.empanelments.set(`${tenantA}:${empanelmentId1}`, {
      id: empanelmentId1,
      tenant_id: tenantA,
      lender_id: lenderId1,
      dsa_code: 'DSA-HDFC-01',
      status: 'ACTIVE',
      permitted_categories: ['HL', 'LAP'],
    });
    repository.empanelments.set(`${tenantA}:${empanelmentId2}`, {
      id: empanelmentId2,
      tenant_id: tenantA,
      lender_id: lenderId2,
      dsa_code: 'DSA-ICICI-01',
      status: 'ACTIVE',
      permitted_categories: ['HL'],
    });
    repository.empanelments.set(`${tenantA}:${inactiveEmpId}`, {
      id: inactiveEmpId,
      tenant_id: tenantA,
      lender_id: lenderId1,
      dsa_code: 'DSA-HDFC-OLD',
      status: 'SUSPENDED',
      permitted_categories: ['HL'],
    });

    // Seed product versions
    repository.productVersions.set(`${tenantA}:${productVersionId}`, {
      id: productVersionId,
      tenant_id: tenantA,
      product_id: 'prd_01JHOMEPRD0000000000000001',
      version_no: 1,
      status: 'ACTIVE',
    });
  });

  function getApp(principal = principalA) {
    return createTestApp({
      auth: fakeAuth(principal),
      deps: {
        txRunner: inMemoryTxRunner,
        consentPort,
        applicationPort,
        taskPort,
        lenderCaseRepository: repository,
      } as any,
    });
  }

  const validPayload = {
    lenderId: lenderId1,
    productVersionId,
    empanelmentId: empanelmentId1,
    tags: ['first-placement'],
  };

  describe('API-LCS-001: Create Lender Case', () => {
    it('creates a new lender case draft with attempt_no 1 and returns 201 with ETag', async () => {
      const app = getApp();
      const res = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);

      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"0"');
      expect(res.body.id).toMatch(/^lcs_/);
      expect(res.body.status).toBe('DRAFT');
      expect(res.body.attemptNo).toBe(1);
      expect(res.body.applicationId).toBe(appId);
      expect(res.body.lenderId).toBe(lenderId1);
      expect(repository.outboxEvents.length).toBe(1);
      expect(repository.auditEvents.length).toBe(1);
    });

    it('rejects attempt when lender is paused with 422 LENDER_PAUSED', async () => {
      const app = getApp();
      const res = await request(app)
        .post(`/v1/applications/${appId}/lender-cases`)
        .send({
          ...validPayload,
          lenderId: pausedLenderId,
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('LENDER_PAUSED');
    });

    it('rejects attempt when empanelment is suspended with 422 EMPANELMENT_INACTIVE', async () => {
      const app = getApp();
      const res = await request(app)
        .post(`/v1/applications/${appId}/lender-cases`)
        .send({
          ...validPayload,
          empanelmentId: inactiveEmpId,
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('EMPANELMENT_INACTIVE');
    });

    it('TEST-EMPEXP-011 F-03 refuses an ACTIVE empanelment whose end date has passed with 422 EMPANELMENT_INACTIVE and says when it ended', async () => {
      // The nightly job has not run yet, so the status still says ACTIVE: the dates alone must stop the case.
      repository.empanelments.set(`${tenantA}:${empanelmentId1}`, {
        ...repository.empanelments.get(`${tenantA}:${empanelmentId1}`)!,
        valid_from: '2020-02-01',
        valid_to: '2021-01-31',
      });
      const res = await request(getApp()).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('EMPANELMENT_INACTIVE');
      expect(res.body.error.message).toContain('ended on 2021-01-31');
      expect(res.body.error.details[0]).toMatchObject({ field: 'empanelmentId', issue: 'AGREEMENT_ENDED' });
    });

    it('blocks duplicate active case for the same lender with 409 ACTIVE_CASE_EXISTS', async () => {
      const app = getApp();
      const first = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      expect(first.status).toBe(201);

      const second = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('ACTIVE_CASE_EXISTS');
    });

    it('blocks parallel attempts with different lenders when parallel attempts not enabled', async () => {
      const app = getApp();
      const first = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      expect(first.status).toBe(201);

      // Second lender attempt without parallel permission
      const second = await request(app)
        .post(`/v1/applications/${appId}/lender-cases`)
        .send({
          ...validPayload,
          lenderId: lenderId2,
          empanelmentId: empanelmentId2,
        });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('ACTIVE_CASE_EXISTS');
    });

    it('permits parallel attempts when allow_parallel_lender_attempts is enabled in tenant', async () => {
      const tenantSettings = new Map<string, boolean>();
      tenantSettings.set('allow_parallel_lender_attempts', true);
      repository.tenantSettings.set(tenantA, tenantSettings);

      const app = getApp();
      const first = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      expect(first.status).toBe(201);
      expect(first.body.attemptNo).toBe(1);

      const second = await request(app)
        .post(`/v1/applications/${appId}/lender-cases`)
        .send({
          ...validPayload,
          lenderId: lenderId2,
          empanelmentId: empanelmentId2,
        });
      expect(second.status).toBe(201);
      expect(second.body.attemptNo).toBe(2);
      expect(second.body.lenderId).toBe(lenderId2);
    });

    it('enforces branch scope authorization when user has BRANCH scope', async () => {
      const authorizedBranchApp = getApp(branchUser);
      const res1 = await request(authorizedBranchApp)
        .post(`/v1/applications/${appId}/lender-cases`)
        .send(validPayload);
      expect(res1.status).toBe(201);

      const unauthorizedBranchApp = getApp(otherBranchUser);
      const res2 = await request(unauthorizedBranchApp)
        .post(`/v1/applications/${appId}/lender-cases`)
        .send(validPayload);
      expect(res2.status).toBe(403);
      expect(res2.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('API-LCS-002: Retrieve Lender Case & Listing', () => {
    it('retrieves single lender case by ID with ETag', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      const getRes = await request(app).get(`/v1/lender-cases/${caseId}`);
      expect(getRes.status).toBe(200);
      expect(getRes.headers.etag).toBe('"0"');
      expect(getRes.body.id).toBe(caseId);
      expect(getRes.body.applicationId).toBe(appId);
    });

    it('returns 404 NOT_FOUND for non-existent or other-tenant case (fail-closed)', async () => {
      const otherTenantApp = getApp(principalB);
      const res = await request(otherTenantApp).get('/v1/lender-cases/lcs_non_existent');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('lists lender cases for an application ordered by attempt number', async () => {
      const tenantSettings = new Map<string, boolean>();
      tenantSettings.set('allow_parallel_lender_attempts', true);
      repository.tenantSettings.set(tenantA, tenantSettings);

      const app = getApp();
      await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      await request(app)
        .post(`/v1/applications/${appId}/lender-cases`)
        .send({
          ...validPayload,
          lenderId: lenderId2,
          empanelmentId: empanelmentId2,
        });

      const listRes = await request(app).get(`/v1/applications/${appId}/lender-cases`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(2);
      expect(listRes.body.data[0].attemptNo).toBe(1);
      expect(listRes.body.data[1].attemptNo).toBe(2);
    });

    it('lists all lender cases in tenant scope with optional status filter', async () => {
      const app = getApp();
      await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);

      const allRes = await request(app).get('/v1/lender-cases');
      expect(allRes.status).toBe(200);
      expect(Array.isArray(allRes.body.data)).toBe(true);
      expect(allRes.body.data.length).toBeGreaterThanOrEqual(1);

      const filteredRes = await request(app).get('/v1/lender-cases?status=DRAFT');
      expect(filteredRes.status).toBe(200);
      expect(filteredRes.body.data.every((c: any) => c.status === 'DRAFT')).toBe(true);
    });
  });

  describe('API-LCS-003: Build Submission Package', () => {
    it('builds frozen package with deterministic sha256 manifest and transitions case to PACKAGE_READY', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      const pkgRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/package`)
        .set('If-Match', '"0"')
        .send({ freeze: true, waivers: ['W-SALARY-SLIP-RELAX'] });

      expect(pkgRes.status).toBe(200);
      expect(pkgRes.body.package.id).toMatch(/^pkg_/);
      expect(pkgRes.body.package.manifestSha256).toHaveLength(64);
      expect(pkgRes.body.package.frozenAt).not.toBeNull();
      expect(pkgRes.body.case.status).toBe('PACKAGE_READY');
      expect(pkgRes.body.case.lockVersion).toBe(1);
    });

    it('rejects package build when SHARE_WITH_LENDER consent is missing with 422 CONSENT_REQUIRED', async () => {
      consentPort.consents.clear(); // remove consent

      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      const pkgRes = await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });

      expect(pkgRes.status).toBe(422);
      expect(pkgRes.body.error.code).toBe('CONSENT_REQUIRED');
    });
  });

  describe('API-LCS-004: Submit Lender Case', () => {
    it('submits case, rolls up application status to SUBMITTED, and records ENT-100 data sharing record', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });

      const submitRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/submission`)
        .set('Idempotency-Key', 'idem_submit_001')
        .send({
          channel: 'PORTAL',
          lenderReference: 'HDFC-REF-2026-001',
        });

      expect(submitRes.status).toBe(200);
      expect(submitRes.body.status).toBe('SUBMITTED');
      expect(submitRes.body.applicationStatus).toBe('SUBMITTED');
      expect(submitRes.body.dataSharingRecordId).toMatch(/^dsr_/);
      expect(repository.dataSharingRecords.size).toBe(1);

      // Verify application status roll-up
      const updatedApp = applicationPort.applications.get(`${tenantA}:${appId}`);
      expect(updatedApp?.status).toBe('SUBMITTED');
    });

    it('revalidates consent at submission time and blocks when consent was revoked after package build', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });

      // Consent revoked after packaging!
      consentPort.consents.clear();

      const submitRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/submission`)
        .send({ channel: 'PORTAL' });

      expect(submitRes.status).toBe(422);
      expect(submitRes.body.error.code).toBe('CONSENT_REQUIRED');
    });

    it('TEST-FDC-001 refuses submission until the customer was shown this lender’s rate and fees (RBI 101N), and changes nothing', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      applicationPort.feeDisclosures.set(`${appId}:${validPayload.lenderId}`, null);

      const submitRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/submission`)
        .send({ channel: 'PORTAL' });

      expect(submitRes.status).toBe(409);
      expect(submitRes.body.error.code).toBe('INVALID_STATE');
      expect(submitRes.body.error.details).toEqual([
        { field: 'feeDisclosure', issue: 'FEE_DISCLOSURE_MISSING' },
      ]);
      expect(repository.dataSharingRecords.size).toBe(0);
      expect(applicationPort.applications.get(`${tenantA}:${appId}`)?.status).not.toBe('SUBMITTED');
    });

    it('rejects submission when caller lacks lender_case.submit permission with 403 FORBIDDEN', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });

      const unauthorizedUser = testPrincipal({
        tenantId: tenantA,
        grants: [
          { code: 'application.read', scope: 'TENANT', branchIds: [] },
          { code: 'lender_case.update_status', scope: 'TENANT', branchIds: [] },
        ],
      });
      const unauthApp = getApp(unauthorizedUser);

      const submitRes = await request(unauthApp)
        .post(`/v1/lender-cases/${caseId}/submission`)
        .send({ channel: 'PORTAL' });

      expect(submitRes.status).toBe(403);
      expect(submitRes.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('API-LCS-005: Status Updates & Application Roll-up', () => {
    it('updates status to UNDER_PROCESSING with valid If-Match', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });

      const getRes = await request(app).get(`/v1/lender-cases/${caseId}`);
      const lockVersion = getRes.body.lockVersion;

      const updateRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/status-updates`)
        .set('If-Match', `"${lockVersion}"`)
        .send({
          toStatus: 'UNDER_PROCESSING',
          statusSource: 'MANUAL',
        });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.status).toBe('UNDER_PROCESSING');
    });

    it('rejects stale version update with 409 VERSION_CONFLICT', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });

      const updateRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/status-updates`)
        .set('If-Match', '"999"')
        .send({ toStatus: 'UNDER_PROCESSING' });

      expect(updateRes.status).toBe(409);
      expect(updateRes.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('rejects invalid state transition with 409 INVALID_TRANSITION', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      // Draft cannot jump directly to SANCTIONED
      const updateRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/status-updates`)
        .set('If-Match', '"0"')
        .send({ toStatus: 'SANCTIONED' });

      expect(updateRes.status).toBe(409);
      expect(updateRes.body.error.code).toBe('INVALID_TRANSITION');
    });

    it('requires declineReasonCode when status is REJECTED', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });

      const getRes = await request(app).get(`/v1/lender-cases/${caseId}`);
      const lockVersion = getRes.body.lockVersion;

      // Missing reason code
      const failRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/status-updates`)
        .set('If-Match', `"${lockVersion}"`)
        .send({ toStatus: 'REJECTED' });

      expect(failRes.status).toBe(422);
      expect(failRes.body.error.code).toBe('VALIDATION_ERROR');

      // Valid reason code
      const successRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/status-updates`)
        .set('If-Match', `"${lockVersion}"`)
        .send({
          toStatus: 'REJECTED',
          declineReasonCode: 'POLICY',
          reasonText: 'Applicant age exceeds policy limit',
        });

      expect(successRes.status).toBe(200);
      expect(successRes.body.status).toBe('REJECTED');
      expect(successRes.body.declineReasonCode).toBe('POLICY');
    });

    it('rolls up application status to SANCTIONED when a lender case is sanctioned', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });

      const getRes = await request(app).get(`/v1/lender-cases/${caseId}`);
      const lockVersion = getRes.body.lockVersion;

      await request(app)
        .post(`/v1/lender-cases/${caseId}/status-updates`)
        .set('If-Match', `"${lockVersion}"`)
        .send({ toStatus: 'SANCTIONED' });

      const updatedApp = applicationPort.applications.get(`${tenantA}:${appId}`);
      expect(updatedApp?.status).toBe('SANCTIONED');
    });
  });

  describe('API-LCS-006 & API-LCS-007: Queries & Responses Lifecycle', () => {
    it('records lender query, sets sub_status QUERY_PENDING, and responds with QUERY_RESPONSE package', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });

      // Raise Query
      const queryRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/queries`)
        .send({
          text: 'Please provide latest 3 months bank statements',
          requestedItems: ['BANK_STATEMENTS'],
        });

      expect(queryRes.status).toBe(201);
      expect(queryRes.body.query.text).toBe('Please provide latest 3 months bank statements');
      expect(queryRes.body.case.status).toBe('QUERY_RAISED');

      const appAfterQuery = applicationPort.applications.get(`${tenantA}:${appId}`);
      expect(appAfterQuery?.subStatus).toBe('QUERY_PENDING');

      // Respond to Query
      const queryId = queryRes.body.query.id;
      const respRes = await request(app)
        .post(`/v1/lender-queries/${queryId}/responses`)
        .send({
          text: 'Uploaded 3 months bank statements successfully',
          documentReferences: ['doc_01JTESTDOC00000000000001'],
        });

      expect(respRes.status).toBe(200);
      expect(respRes.body.case.status).toBe('QUERY_RESPONDED');
      expect(respRes.body.query.respondedAt).not.toBeNull();

      const appAfterResp = applicationPort.applications.get(`${tenantA}:${appId}`);
      expect(appAfterResp?.subStatus).toBeNull();
    });
  });

  describe('TEST-LCS-AUD-2026-10-19: consent, completeness and the package manifest', () => {
    async function newCase(app: ReturnType<typeof getApp>) {
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      return createRes.body.id as string;
    }

    it('TEST-LCS-AUD-01 fails closed with 503 when no ConsentPort is wired, and builds nothing', async () => {
      const app = createTestApp({
        auth: fakeAuth(principalA),
        deps: {
          txRunner: inMemoryTxRunner,
          applicationPort,
          taskPort,
          lenderCaseRepository: repository,
        } as any,
      });
      const caseId = await newCase(app);
      const pkgRes = await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      expect(pkgRes.status).toBe(503);
      expect(pkgRes.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
      expect(repository.packages.size).toBe(0);
    });

    it('TEST-LCS-AUD-02 a consent for another lender does not allow sharing with this one', async () => {
      for (const [key, c] of consentPort.consents)
        if (c.purposeTarget === lenderId1) consentPort.consents.delete(key);
      const app = getApp();
      const caseId = await newCase(app);
      const pkgRes = await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      expect(pkgRes.status).toBe(422);
      expect(pkgRes.body.error.code).toBe('CONSENT_REQUIRED');
    });

    it('TEST-LCS-AUD-03 refuses a package while a mandatory document is outstanding (422 COMPLETENESS_FAILED)', async () => {
      applicationPort.submissionDocuments.set(appId, {
        complete: false,
        documents: [
          {
            checklistItemId: 'chk_01JTESTCHK0000000000002',
            partyId: 'pty_01JTESTPARTY000000000001',
            documentTypeCode: 'BANK_STATEMENT',
            mandatory: true,
            status: 'PENDING',
            documentId: null,
            sha256: null,
          },
        ],
      });
      const app = getApp();
      const caseId = await newCase(app);
      const pkgRes = await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      expect(pkgRes.status).toBe(422);
      expect(pkgRes.body.error.code).toBe('COMPLETENESS_FAILED');
      expect(pkgRes.body.error.details[0].meta.checklistItemId).toBe('chk_01JTESTCHK0000000000002');
    });

    it('TEST-LCS-AUD-04 the manifest carries the real document hashes, and no S3 field is recorded as shared', async () => {
      const app = getApp();
      const caseId = await newCase(app);
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      const pkg = [...repository.packages.values()][0]!;
      const manifest = pkg.manifest as { documents: { sha256: string; checklistItemId: string }[] };
      expect(manifest.documents).toEqual([
        expect.objectContaining({ checklistItemId: 'chk_01JTESTCHK0000000000001', sha256: 'a'.repeat(64) }),
      ]);
      expect(JSON.stringify(pkg.manifest)).not.toContain('dummy');
      expect(pkg.consent_ids).toEqual(['cnst_01JTESTCONSENT00000000000']);

      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });
      const dsr = [...repository.dataSharingRecords.values()][0]!;
      expect(dsr.items.fields).not.toContain('pan');
      expect(dsr.items.checklistItemIds).toEqual(['chk_01JTESTCHK0000000000001']);
      expect(dsr.consent_ids).toEqual(['cnst_01JTESTCONSENT00000000000']);
    });

    it('TEST-LCS-AUD-05 a lender query can be answered once; the response package uses the real consent', async () => {
      const app = getApp();
      const caseId = await newCase(app);
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });
      const queryRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/queries`)
        .send({ text: 'Latest salary slip please', requestedItems: ['SALARY_SLIP'] });
      const queryId = queryRes.body.query.id;
      const answer = { text: 'Uploaded', documentReferences: ['doc_01JTESTDOC00000000000001'] };

      const first = await request(app).post(`/v1/lender-queries/${queryId}/responses`).send(answer);
      expect(first.status).toBe(200);
      const responsePkg = [...repository.packages.values()].find((p) => p.kind === 'QUERY_RESPONSE')!;
      expect(responsePkg.consent_ids).toEqual(['cnst_01JTESTCONSENT00000000000']);

      const second = await request(app).post(`/v1/lender-queries/${queryId}/responses`).send(answer);
      expect(second.status).toBe(409);
    });
  });

  describe('API-LCS-008..010: queries, status history and the submission package', () => {
    async function newCase(app: ReturnType<typeof getApp>) {
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      return createRes.body.id as string;
    }

    it('API-LCS-010 returns 404 before a package is built, then the frozen package', async () => {
      const app = getApp();
      const caseId = await newCase(app);

      const before = await request(app).get(`/v1/lender-cases/${caseId}/package`);
      expect(before.status).toBe(404);
      expect(before.body.error.code).toBe('NOT_FOUND');

      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      const after = await request(app).get(`/v1/lender-cases/${caseId}/package`);
      expect(after.status).toBe(200);
      expect(after.body.kind).toBe('SUBMISSION');
      expect(after.body.frozenAt).not.toBeNull();
      expect(after.body.manifestSha256).toHaveLength(64);
      expect(after.body.lenderCaseId).toBe(caseId);
    });

    it('API-LCS-009 lists every status transition, oldest first', async () => {
      const app = getApp();
      const caseId = await newCase(app);
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });
      await request(app)
        .post(`/v1/lender-cases/${caseId}/queries`)
        .send({ text: 'Latest salary slip please', requestedItems: ['SALARY_SLIP'] });

      const res = await request(app).get(`/v1/lender-cases/${caseId}/history`);
      expect(res.status).toBe(200);
      const transitions = res.body.data.map((h: { toStatus: string }) => h.toStatus);
      expect(transitions).toEqual(['DRAFT', 'PACKAGE_READY', 'SUBMITTED', 'QUERY_RAISED']);
      expect(res.body.data[0].fromStatus).toBeNull();
      expect(res.body.data[3].fromStatus).toBe('SUBMITTED');
      expect(res.body.data[3].reasonText).toContain('Latest salary slip please');
      for (const h of res.body.data) {
        expect(h.lenderCaseId).toBe(caseId);
        expect(h.occurredAt).toMatch(/Z$/);
      }
    });

    it('API-LCS-008 lists queries, and shows the lender answer once it is recorded', async () => {
      const app = getApp();
      const caseId = await newCase(app);
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });
      const queryRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/queries`)
        .send({ text: 'Latest salary slip please', requestedItems: ['SALARY_SLIP'] });
      const queryId = queryRes.body.query.id;

      const open = await request(app).get(`/v1/lender-cases/${caseId}/queries`);
      expect(open.status).toBe(200);
      expect(open.body.data).toHaveLength(1);
      expect(open.body.data[0].id).toBe(queryId);
      expect(open.body.data[0].text).toBe('Latest salary slip please');
      expect(open.body.data[0].requestedItems).toEqual(['SALARY_SLIP']);
      expect(open.body.data[0].respondedAt).toBeNull();
      expect(open.body.data[0].responseText).toBeNull();

      await request(app)
        .post(`/v1/lender-queries/${queryId}/responses`)
        .send({ text: 'Uploaded', documentReferences: ['doc_01JTESTDOC00000000000001'] });

      const answered = await request(app).get(`/v1/lender-cases/${caseId}/queries`);
      expect(answered.body.data[0].respondedAt).not.toBeNull();
      expect(answered.body.data[0].responseText).toBe('Uploaded');
      expect(answered.body.data[0].responseDocumentReferences).toEqual(['doc_01JTESTDOC00000000000001']);
    });

    it('requires application.read to read queries, history or the package (403 without it)', async () => {
      const app = getApp();
      const caseId = await newCase(app);
      const noRead = testPrincipal({ tenantId: tenantA, grants: [] });
      const other = getApp(noRead);
      for (const path of ['queries', 'history', 'package']) {
        const res = await request(other).get(`/v1/lender-cases/${caseId}/${path}`);
        expect(res.status).toBe(403);
      }
    });

    it('keeps the new reads inside the tenant: tenant B gets 404 for tenant A cases', async () => {
      const caseId = await newCase(getApp(principalA));
      const appB = getApp(principalB);
      for (const path of ['queries', 'history', 'package']) {
        const res = await request(appB).get(`/v1/lender-cases/${caseId}/${path}`);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
    });
  });

  describe('Lender case query responses cite only documents of the same application', () => {
    async function answerable(app: ReturnType<typeof getApp>) {
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id as string;
      await request(app).post(`/v1/lender-cases/${caseId}/package`).send({ freeze: true });
      await request(app).post(`/v1/lender-cases/${caseId}/submission`).send({ channel: 'PORTAL' });
      const queryRes = await request(app)
        .post(`/v1/lender-cases/${caseId}/queries`)
        .send({ text: 'Latest salary slip please', requestedItems: ['SALARY_SLIP'] });
      return queryRes.body.query.id as string;
    }

    it('rejects a document that is not on this application with 422 and records no response', async () => {
      const app = getApp();
      const queryId = await answerable(app);
      const before = repository.packages.size;

      const res = await request(app)
        .post(`/v1/lender-queries/${queryId}/responses`)
        .send({ text: 'Attaching a stranger', documentReferences: ['doc_01JOTHERTENANT000000000001'] });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(repository.packages.size).toBe(before);
      expect(repository.queries.get(queryId)?.responded_at).toBeFalsy();
    });

    it('records the hash of every cited document in the response manifest, and de-duplicates references', async () => {
      const app = getApp();
      const queryId = await answerable(app);

      const res = await request(app)
        .post(`/v1/lender-queries/${queryId}/responses`)
        .send({
          text: 'Uploaded',
          documentReferences: ['doc_01JTESTDOC00000000000001', 'doc_01JTESTDOC00000000000001'],
        });

      expect(res.status).toBe(200);
      const responsePkg = [...repository.packages.values()].find((p) => p.kind === 'QUERY_RESPONSE')!;
      expect(responsePkg.manifest.documentReferences).toEqual(['doc_01JTESTDOC00000000000001']);
      expect(responsePkg.manifest.documents).toEqual([
        { documentId: 'doc_01JTESTDOC00000000000001', documentTypeCode: 'PAN_CARD', sha256: 'a'.repeat(64) },
      ]);
    });
  });

  describe('GET /v1/lender-cases pages newest first with a cursor', () => {
    it('walks every page, newest first, with no case repeated and the last page without a cursor', async () => {
      const app = getApp();
      const createRes = await request(app).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const template = repository.cases.get(`${tenantA}:${createRes.body.id}`)!;
      // Seeded in 2030 so they sort newer than the case created just now.
      for (let i = 0; i < 4; i++) {
        repository.cases.set(`${tenantA}:lcs_page_${i}`, {
          ...template,
          id: `lcs_page_${i}`,
          created_at: new Date(Date.UTC(2030, 0, 1, 0, 0, i)),
        });
      }

      const first = await request(app).get('/v1/lender-cases?limit=2');
      expect(first.status).toBe(200);
      expect(first.body.meta.limit).toBe(2);
      expect(first.body.data.map((c: { id: string }) => c.id)).toEqual(['lcs_page_3', 'lcs_page_2']);
      expect(first.body.meta.nextCursor).toEqual(expect.any(String));

      const second = await request(app).get(`/v1/lender-cases?limit=2&cursor=${first.body.meta.nextCursor}`);
      expect(second.body.data.map((c: { id: string }) => c.id)).toEqual(['lcs_page_1', 'lcs_page_0']);
      expect(second.body.meta.nextCursor).toEqual(expect.any(String));

      const third = await request(app).get(`/v1/lender-cases?limit=2&cursor=${second.body.meta.nextCursor}`);
      expect(third.body.data.map((c: { id: string }) => c.id)).toEqual([createRes.body.id]);
      expect(third.body.meta.nextCursor).toBeNull();
    });

    it('rejects a limit outside 1..200 and a cursor it did not issue, with 422', async () => {
      const app = getApp();
      for (const q of ['limit=0', 'limit=201', 'limit=abc', 'cursor=not-a-cursor']) {
        const res = await request(app).get(`/v1/lender-cases?${q}`);
        expect(res.status, q).toBe(422);
        expect(res.body.error.code, q).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('Multi-Tenant Isolation', () => {
    it('strictly isolates cases between tenants (Tenant B cannot access Tenant A case)', async () => {
      const appA = getApp(principalA);
      const createRes = await request(appA).post(`/v1/applications/${appId}/lender-cases`).send(validPayload);
      const caseId = createRes.body.id;

      const appB = getApp(principalB);
      const res = await request(appB).get(`/v1/lender-cases/${caseId}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');

      // Tenant B cannot submit Tenant A case -> 404
      const submitRes = await request(appB)
        .post(`/v1/lender-cases/${caseId}/submission`)
        .send({ channel: 'PORTAL' });
      expect(submitRes.status).toBe(404);

      // Tenant B cannot update status of Tenant A case -> 404
      const statusRes = await request(appB)
        .post(`/v1/lender-cases/${caseId}/status-updates`)
        .set('If-Match', '"0"')
        .send({ toStatus: 'UNDER_PROCESSING' });
      expect(statusRes.status).toBe(404);

      // Tenant B cannot list lender cases for Tenant A application -> 404 NOT_FOUND
      const listRes = await request(appB).get(`/v1/applications/${appId}/lender-cases`);
      expect(listRes.status).toBe(404);
      expect(listRes.body.error.code).toBe('NOT_FOUND');
    });
  });
});
