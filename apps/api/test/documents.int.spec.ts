// MOD-DOC documents against a real database (M-071), with the production wiring. Synthetic data only.
import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { testPrincipal } from './support/fake-auth';
import { MemoryObjectStore, ReadyTestScanner } from './support/document-doubles';
import type { PermissionCode } from '@dsa/contracts';

let env: IsolationEnv;
// Uploads are scanned by a ready test double and kept in memory: the production default refuses uploads (2026-11-04 containment).
const documentStore = new MemoryObjectStore();
const documentQuarantineStore = new MemoryObjectStore();
const APP = 'app_doc_int_1';
const CUST = 'cust_doc_int_1';
const PARTY = 'pty_doc_int_1';
const ITEM = 'chk_doc_int_pan';
const ITEM_2 = 'chk_doc_int_bank';
const ITEM_3 = 'chk_doc_int_pan_2'; // not mandatory: used for a file that waits for review
const ITEM_4 = 'chk_doc_int_pan_3'; // not mandatory: uploaded while auto-accept is switched off
const ITEM_5 = 'chk_doc_int_pan_4'; // not mandatory: uploaded once it is switched back on
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n');
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

beforeAll(async () => {
  env = await startIsolationEnv({
    documentStore,
    documentQuarantineStore,
    documentScanner: new ReadyTestScanner(),
  });
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Document Customer', $3, $4, $4)`,
    [CUST, a.tenantId, a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount,
                                       applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', 300000, 'SALARIED', 'DRAFT', $5, $5, $5)`,
    [APP, a.tenantId, a.branchId, CUST, a.userIds[0]],
  );
  await q(
    `insert into app.application_party (id, tenant_id, application_id, customer_id, role, party_type, created_by)
     values ($1, $2, $3, $4, 'PRIMARY', 'INDIVIDUAL', $5)`,
    [PARTY, a.tenantId, APP, CUST, a.userIds[0]],
  );
  for (const [id, code] of [
    [ITEM, 'PAN_CARD'],
    [ITEM_2, 'BANK_STATEMENT'],
  ]) {
    await q(
      `insert into app.checklist_item (id, tenant_id, application_id, party_id, document_type_code, mandatory, source_decision_id,
                                       created_by, updated_by)
       values ($1, $2, $3, $4, $5, true, 'dr_doc_int', $6, $6)`,
      [id, a.tenantId, APP, PARTY, code, a.userIds[0]],
    );
  }
  await q(
    `insert into app.checklist_item (id, tenant_id, application_id, party_id, document_type_code, ordinal, mandatory,
                                     source_decision_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PAN_CARD', 2, false, 'dr_doc_int', $5, $5)`,
    [ITEM_3, a.tenantId, APP, PARTY, a.userIds[0]],
  );
  for (const [id, ordinal] of [
    [ITEM_4, 3],
    [ITEM_5, 4],
  ] as const) {
    await q(
      `insert into app.checklist_item (id, tenant_id, application_id, party_id, document_type_code, ordinal, mandatory,
                                       source_decision_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'PAN_CARD', $5, false, 'dr_doc_int', $6, $6)`,
      [id, a.tenantId, APP, PARTY, ordinal, a.userIds[0]],
    );
  }
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

const STAFF: PermissionCode[] = [
  'document.upload',
  'document.view',
  'document.download',
  'document.review',
  'document.waive',
  'application.read',
  'privacy.manage',
  'config.manage',
];
const key = (l: string) => `doc_${l}_${Math.random().toString(36).slice(2, 10)}`;

/** Uploads a small PDF to a checklist item the way staff do: intent, bytes, completion. */
async function uploadAsStaff(app: ReturnType<IsolationEnv['appAs']>, itemId: string, tag: string) {
  const bytes = Buffer.concat([PDF, Buffer.from(`% ${tag}\n`)]);
  const intent = await request(app)
    .post('/v1/documents/upload-intents')
    .set('Idempotency-Key', key(`intent-${tag}`))
    .send({
      checklistItemId: itemId,
      fileName: `${tag}.pdf`,
      sizeBytes: bytes.length,
      mimeType: 'application/pdf',
      sha256: sha(bytes),
    });
  expect(intent.status, JSON.stringify(intent.body)).toBe(201);
  const put = await request(app).put(intent.body.url).set('Content-Type', 'application/pdf').send(bytes);
  expect(put.status, JSON.stringify(put.body)).toBe(204);
  const done = await request(app)
    .post(`/v1/upload-intents/${intent.body.uploadIntentId}/completion`)
    .send({});
  expect(done.status, JSON.stringify(done.body)).toBe(202);
  return { documentId: done.body.documentId as string, versionId: done.body.versionId as string };
}

describe('TEST-DOC-INT documents', () => {
  let documentId = '';
  let versionId = '';

  it('TEST-DOC-INT-01 upload intent → signed PUT → completion registers a clean version, and a staff upload is accepted by rule', async () => {
    const app = env.appAs(env.A, STAFF);
    const intent = await request(app)
      .post('/v1/documents/upload-intents')
      .set('Idempotency-Key', key('intent'))
      .send({
        checklistItemId: ITEM,
        fileName: 'pan.pdf',
        sizeBytes: PDF.length,
        mimeType: 'application/pdf',
        sha256: sha(PDF),
      });
    expect(intent.status, JSON.stringify(intent.body)).toBe(201);
    expect(intent.body.method).toBe('PUT');

    // Completing before the bytes arrive is refused.
    expect(
      (await request(app).post(`/v1/upload-intents/${intent.body.uploadIntentId}/completion`).send({}))
        .status,
    ).toBe(409);

    // A different file at the link is refused; the declared one is accepted.
    const wrong = await request(app)
      .put(intent.body.url)
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from('%PDF-1.4 other'));
    expect(wrong.status).toBe(422);
    const put = await request(app).put(intent.body.url).set('Content-Type', 'application/pdf').send(PDF);
    expect(put.status, JSON.stringify(put.body)).toBe(204);
    expect(
      (await request(app).put(intent.body.url).set('Content-Type', 'application/pdf').send(PDF)).status,
    ).toBe(409);

    const done = await request(app)
      .post(`/v1/upload-intents/${intent.body.uploadIntentId}/completion`)
      .send({});
    expect(done.status, JSON.stringify(done.body)).toBe(202);
    expect(done.body.scanStatus).toBe('CLEAN');
    documentId = done.body.documentId;
    versionId = done.body.versionId;

    const item = await env.admin.query(`select status, document_id from app.checklist_item where id = $1`, [
      ITEM,
    ]);
    // 2026-12-15: a staff upload that scans clean is accepted at once, by the system, with no second person.
    expect(item.rows[0]).toEqual({ status: 'ACCEPTED', document_id: documentId });
    const doc = await request(app).get(`/v1/documents/${documentId}`);
    expect(doc.status).toBe(200);
    expect(doc.body.versions[0]).toMatchObject({
      id: versionId,
      versionNo: 1,
      sha256: sha(PDF),
      scanStatus: 'CLEAN',
      reviewStatus: 'ACCEPTED',
    });
    const reviewer = await env.admin.query(`select reviewed_by from app.checklist_item where id = $1`, [
      ITEM,
    ]);
    expect(reviewer.rows[0].reviewed_by).toBe('SYSTEM:auto-accept-staff-upload');
    // No person's review row; the audit trail says the rule accepted it.
    expect(
      (await env.admin.query(`select 1 from app.document_review where version_id = $1`, [versionId])).rows,
    ).toEqual([]);
    const audited = await env.admin.query(
      `select actor_id, after from app.audit_event where action = 'document.auto_accepted' and entity_id = $1`,
      [versionId],
    );
    expect(audited.rows).toHaveLength(1);
    expect(audited.rows[0].after).toMatchObject({ decision: 'ACCEPT', rule: 'STAFF_UPLOAD' });
  });

  it('TEST-DOC-INT-02 a file whose bytes are not what its type claims is quarantined and cannot be opened', async () => {
    const app = env.appAs(env.A, STAFF);
    const fake = Buffer.from('this is not really a pdf file at all');
    const intent = await request(app)
      .post('/v1/documents/upload-intents')
      .set('Idempotency-Key', key('quarantine'))
      .send({
        checklistItemId: ITEM_2,
        fileName: 'bank.pdf',
        sizeBytes: fake.length,
        mimeType: 'application/pdf',
        sha256: sha(fake),
      });
    await request(app).put(intent.body.url).set('Content-Type', 'application/pdf').send(fake);
    const done = await request(app)
      .post(`/v1/upload-intents/${intent.body.uploadIntentId}/completion`)
      .send({});
    expect(done.body.scanStatus).toBe('QUARANTINED');
    const link = await request(app).post(`/v1/document-versions/${done.body.versionId}/view-url`).send({});
    expect(link.status).toBe(409);
    expect(link.body.error.code).toBe('DOCUMENT_QUARANTINED');
    const item = await env.admin.query(`select status from app.checklist_item where id = $1`, [ITEM_2]);
    expect(item.rows[0].status).toBe('PENDING');
  });

  it('TEST-DOC-INT-03 a staff upload needs no review; a file that waits for review still needs a second person, and a second review is refused', async () => {
    // INT-01's file was uploaded by staff and accepted by rule: nothing waits for review.
    const settled = await request(env.appAs(env.A, STAFF, 1))
      .post(`/v1/document-versions/${versionId}/reviews`)
      .set('Idempotency-Key', key('review-settled'))
      .send({ decision: 'ACCEPT', validUntil: '2030-12-31' });
    expect(settled.status, JSON.stringify(settled.body)).toBe(409);

    // A file that is not a staff upload (a connector's, a DigiLocker pull, a re-scanned file) waits for review. Here one is put in that
    // state directly, uploaded by user 0.
    const waiting = await uploadAsStaff(env.appAs(env.A, STAFF), ITEM_3, 'waiting');
    await env.admin.query(`update app.document_version set review_status = 'PENDING' where id = $1`, [
      waiting.versionId,
    ]);
    await env.admin.query(
      `update app.checklist_item set status = 'SUBMITTED', reviewed_by = null, reviewed_at = null where id = $1`,
      [ITEM_3],
    );

    // Maker-checker: the uploader (user 0) cannot accept its own upload; nothing changes.
    const own = await request(env.appAs(env.A, STAFF))
      .post(`/v1/document-versions/${waiting.versionId}/reviews`)
      .set('Idempotency-Key', key('review-own'))
      .send({ decision: 'ACCEPT', validUntil: '2030-12-31' });
    expect(own.status, JSON.stringify(own.body)).toBe(403);
    expect(own.body.error.code).toBe('SOD_VIOLATION');
    expect(own.body.error.details).toEqual([{ field: 'decision', issue: 'UPLOADER_CANNOT_ACCEPT' }]);
    const untouched = await env.admin.query(`select status from app.checklist_item where id = $1`, [ITEM_3]);
    expect(untouched.rows[0].status).toBe('SUBMITTED');

    // A second person (user 1) accepts it.
    const app = env.appAs(env.A, STAFF, 1);
    const review = await request(app)
      .post(`/v1/document-versions/${waiting.versionId}/reviews`)
      .set('Idempotency-Key', key('review'))
      .send({ decision: 'ACCEPT', validUntil: '2030-12-31' });
    expect(review.status, JSON.stringify(review.body)).toBe(200);
    expect(review.body.reviewStatus).toBe('ACCEPTED');
    const item = await env.admin.query(`select status, reviewed_by from app.checklist_item where id = $1`, [
      ITEM_3,
    ]);
    expect(item.rows[0]).toEqual({ status: 'ACCEPTED', reviewed_by: env.A.userIds[1] });
    const again = await request(app)
      .post(`/v1/document-versions/${waiting.versionId}/reviews`)
      .set('Idempotency-Key', key('review2'))
      .send({ decision: 'REJECT', reasonCode: 'ILLEGIBLE' });
    expect(again.status).toBe(409);
  });

  it('TEST-DOC-INT-04 view and download links serve the file, are logged, and a tampered link is refused', async () => {
    const app = env.appAs(env.A, STAFF);
    const view = await request(app)
      .post(`/v1/document-versions/${versionId}/view-url`)
      .send({ purpose: 'credit review' });
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    const file = await request(app)
      .get(view.body.url)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toMatch(/^inline/);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);

    const download = await request(app).post(`/v1/document-versions/${versionId}/download-url`).send({});
    expect(download.status).toBe(200);
    const tampered = download.body.url.replace(/.$/, (c: string) => (c === 'A' ? 'B' : 'A'));
    expect((await request(app).get(tampered)).status).toBe(410);

    const log = await env.admin.query(
      `select action, purpose from app.document_access_log where version_id = $1 order by at`,
      [versionId],
    );
    expect(log.rows.map((r) => r.action)).toEqual(['VIEW', 'DOWNLOAD']);
    expect(log.rows[0].purpose).toBe('credit review');
  });

  it('TEST-DOC-INT-05 downloading an S3 document needs a recent step-up', async () => {
    const deps = createProductionDeps(createTxRunner(env.db));
    const { createApp } = await import('../src/app');
    const { fakeAuth } = await import('./support/fake-auth');
    const noStepUp = createApp({
      deps,
      corsAllowedOrigins: [],
      auth: fakeAuth(
        testPrincipal({
          id: env.A.userIds[0],
          tenantId: env.A.tenantId,
          grants: STAFF.map((code) => ({ code, scope: 'TENANT', branchIds: [] })),
          authTime: null,
        }),
      ),
    });
    const res = await request(noStepUp).post(`/v1/document-versions/${versionId}/download-url`).send({});
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('STEP_UP_REQUIRED');
  });

  it('TEST-DOC-INT-07 a waiver completes the checklist; the completeness check records the result', async () => {
    const app = env.appAs(env.A, STAFF);
    const before = await request(app).post(`/v1/applications/${APP}/completeness-checks`).send({});
    expect(before.body.result).toBe('INCOMPLETE');
    const waived = await request(app)
      .post(`/v1/applications/${APP}/waivers`)
      .set('Idempotency-Key', key('waive'))
      .send({
        checklistItemId: ITEM_2,
        status: 'WAIVED',
        reason: 'Salary credited to an account already verified',
      });
    expect(waived.status, JSON.stringify(waived.body)).toBe(200);
    const after = await request(app).post(`/v1/applications/${APP}/completeness-checks`).send({});
    expect(after.body).toEqual({ result: 'COMPLETE', reasons: [] });
  });

  it('TEST-DOC-INT-09 tenant B, with every document permission, can see or open none of it', async () => {
    const b = env.appAs(env.B, STAFF);
    expect((await request(b).get(`/v1/documents/${documentId}`)).status).toBe(404);
    expect((await request(b).post(`/v1/document-versions/${versionId}/view-url`).send({})).status).toBe(404);
    expect(
      (
        await request(b)
          .post(`/v1/document-versions/${versionId}/reviews`)
          .set('Idempotency-Key', key('b'))
          .send({ decision: 'ACCEPT' })
      ).status,
    ).toBe(404);
    const types = await request(b).get('/v1/document-types');
    expect(types.status).toBe(200);
  });

  it('TEST-DOC-INT-10 an item accepted by rule takes a replacement upload: the first version is superseded and the new one is accepted the same way; a person-accepted item takes none', async () => {
    const app = env.appAs(env.A, STAFF);
    const second = await uploadAsStaff(app, ITEM, 'replacement');
    const versions = await env.admin.query(
      `select version_no, review_status from app.document_version where document_id = $1 order by version_no`,
      [documentId],
    );
    expect(versions.rows).toEqual([
      { version_no: 1, review_status: 'SUPERSEDED' },
      { version_no: 2, review_status: 'ACCEPTED' },
    ]);
    const item = await env.admin.query(`select status, reviewed_by from app.checklist_item where id = $1`, [
      ITEM,
    ]);
    expect(item.rows[0]).toEqual({ status: 'ACCEPTED', reviewed_by: 'SYSTEM:auto-accept-staff-upload' });
    expect(second.documentId).toBe(documentId);

    // ITEM_3 was accepted by a person (user 1): it takes no more files.
    const refused = await request(app)
      .post('/v1/documents/upload-intents')
      .set('Idempotency-Key', key('intent-closed'))
      .send({
        checklistItemId: ITEM_3,
        fileName: 'again.pdf',
        sizeBytes: PDF.length,
        mimeType: 'application/pdf',
        sha256: sha(PDF),
      });
    expect(refused.status).toBe(409);
  });

  it('TEST-DOC-INT-11 the tenant can switch auto-accept off: a staff upload then waits for a second person; switched back on, it is accepted again', async () => {
    const app = env.appAs(env.A, STAFF);
    const setting = (value: boolean, version: number) =>
      request(app)
        .put('/v1/settings/TENANT/document.autoAcceptStaffUploads')
        .set('If-Match', `"${version}"`)
        .send({ value });
    const effective = async () =>
      (await request(app).get('/v1/settings/effective')).body.data.find(
        (s: { key: string }) => s.key === 'document.autoAcceptStaffUploads',
      );

    // Not set: on by default, nothing saved yet.
    expect(await effective()).toMatchObject({ value: true, tenantVersion: 0 });

    const off = await setting(false, 0);
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(await effective()).toMatchObject({ value: false, tenantVersion: off.body.version });

    // Off: the upload waits for review, the audit trail has no automatic acceptance, and the uploader cannot accept it.
    const waiting = await uploadAsStaff(app, ITEM_4, 'switched-off');
    const item = await env.admin.query(`select status, reviewed_by from app.checklist_item where id = $1`, [
      ITEM_4,
    ]);
    expect(item.rows[0]).toEqual({ status: 'SUBMITTED', reviewed_by: null });
    const version = await env.admin.query(`select review_status from app.document_version where id = $1`, [
      waiting.versionId,
    ]);
    expect(version.rows[0].review_status).toBe('PENDING');
    expect(
      (
        await env.admin.query(
          `select 1 from app.audit_event where action = 'document.auto_accepted' and entity_id = $1`,
          [waiting.versionId],
        )
      ).rows,
    ).toEqual([]);
    const own = await request(app)
      .post(`/v1/document-versions/${waiting.versionId}/reviews`)
      .set('Idempotency-Key', key('review-off-own'))
      .send({ decision: 'ACCEPT', validUntil: '2030-12-31' });
    expect(own.status, JSON.stringify(own.body)).toBe(403);
    expect(own.body.error.code).toBe('SOD_VIOLATION');
    const second = await request(env.appAs(env.A, STAFF, 1))
      .post(`/v1/document-versions/${waiting.versionId}/reviews`)
      .set('Idempotency-Key', key('review-off-other'))
      .send({ decision: 'ACCEPT', validUntil: '2030-12-31' });
    expect(second.status, JSON.stringify(second.body)).toBe(200);

    // A stale version is refused; the current one switches it back on.
    expect((await setting(true, 0)).status).toBe(409);
    const on = await setting(true, off.body.version);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    const again = await uploadAsStaff(app, ITEM_5, 'switched-on');
    const accepted = await env.admin.query(`select review_status from app.document_version where id = $1`, [
      again.versionId,
    ]);
    expect(accepted.rows[0].review_status).toBe('ACCEPTED');
    expect(
      (await env.admin.query(`select reviewed_by from app.checklist_item where id = $1`, [ITEM_5])).rows[0],
    ).toEqual({ reviewed_by: 'SYSTEM:auto-accept-staff-upload' });
  });
});
