// P2-04 lender document packs against a real database (owner: Dipanshu). A throwaway PostgreSQL 16 container with every migration
// applied, connected as dsa_api with the production dependencies, and in-memory file stores. The package is built and frozen by the
// real lender-case API (buildPackage), so the download's manifest check is proven against the builder's own hash. Two documents: a
// staff upload (MOD-DOC document_version, no hash in the manifest) and a customer upload-link file (uploaded_document, hash in the
// manifest). Synthetic data only.
import { LenderPackProfileSchema, type PermissionCode } from '@dsa/contracts';
import { createIdGenerator } from '@dsa/kernel';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createPushSubscriber } from '../src/modules/crm/notifications/push/push-subscriber';
import { OutboxRelay } from '../src/modules/platform/outbox-relay';

const ids = createIdGenerator();
const sha = (b: Buffer | Uint8Array) => createHash('sha256').update(b).digest('hex');

/** In-memory object store keyed by tenant and key (the DocumentObjectStore and customer-upload store shapes). */
class MemoryStore {
  readonly files = new Map<string, Buffer>();
  async put(tenantId: string, name: string, bytes: Buffer): Promise<string> {
    const key = `${tenantId}/${name}`;
    this.files.set(key, bytes);
    return key;
  }
  async get(_tenantId: string, key: string): Promise<Buffer | null> {
    return this.files.get(key) ?? null;
  }
}
const staffStore = new MemoryStore();
const customerStore = new MemoryStore();

let env: IsolationEnv;
const OPS: PermissionCode[] = ['lender_case.submit', 'application.read'];
const ADMIN: PermissionCode[] = ['lender.manage'];
const S = {
  lenderId: '',
  versionId: '',
  empanelmentId: '',
  appId: '',
  customerId: '',
  caseId: '',
  panItem: '',
  bankItem: '',
  panDoc: '',
  panVersion: '',
};
// Real one-page and two-page PDFs, made in beforeAll, so the merged pack can read them.
let PAN: Buffer;
let BANK: Buffer;
async function syntheticPdf(width: number, pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([width, 400]);
  return Buffer.from(await doc.save());
}
const ops = () => env.appAs(env.A, OPS);
const pack = (app = ops()) =>
  request(app)
    .get(`/v1/lender-cases/${S.caseId}/pack`)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
const entries = (body: Buffer) => unzipSync(new Uint8Array(body));

beforeAll(async () => {
  PAN = await syntheticPdf(200, 1);
  BANK = await syntheticPdf(300, 2);
  env = await startIsolationEnv({ documentStore: staffStore });
  env.deps.customerUploadStore = customerStore;
  const t = env.A;
  const u = t.userIds[0];
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  S.lenderId = ids.next('lnd');
  const productId = ids.next('prd');
  S.versionId = ids.next('prv');
  S.empanelmentId = ids.next('emp');
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Pack Bank', 'BANK', $3, $3)`,
    [S.lenderId, t.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, created_by, updated_by)
     values ($1, $2, $3, 'Pack PL', 'PL', '{SALARIED}', false, $4, $4)`,
    [productId, t.tenantId, S.lenderId, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max, currency,
                                           tenure_min_months, tenure_max_months, created_by)
     values ($1, $2, $3, 1, '2026-01-01T00:00:00Z', 50000, 1500000, 'INR', 12, 60, $4)`,
    [S.versionId, t.tenantId, productId, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories, status,
                                  created_by, updated_by)
     values ($1, $2, $3, $4, 'DSA-PACK', daterange(current_date - 30, current_date + 365), '{PL}', 'ACTIVE', $5, $5)`,
    [S.empanelmentId, t.tenantId, t.orgId, S.lenderId, u],
  );
  S.customerId = ids.next('cust');
  S.appId = ids.next('app');
  const party = ids.next('pty');
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Pack Customer', $3, $4, $4)`,
    [S.customerId, t.tenantId, t.branchId, u],
  );
  await q(
    `insert into app.customer_bank_account (tenant_id, customer_id, account_holder_name, bank_name, account_number_ciphertext, account_number_masked, ifsc_code, account_type, lock_version, created_by, updated_by)
     values ($1, $2, 'Pack Customer', 'HDFC Bank', '\\x0201', '********9012', 'HDFC0001234', 'SAVINGS', 1, $3, $3)`,
    [t.tenantId, S.customerId, u],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, tenure_months,
                                       applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', 500000.00, 36, 'SALARIED', 'DRAFT', $5, $5, $5)`,
    [S.appId, t.tenantId, t.branchId, S.customerId, u],
  );
  await q(
    `insert into app.application_party (id, tenant_id, application_id, customer_id, role, party_type, created_by)
     values ($1, $2, $3, $4, 'PRIMARY', 'INDIVIDUAL', $5)`,
    [party, t.tenantId, S.appId, S.customerId, u],
  );
  S.panItem = ids.next('chk');
  S.bankItem = ids.next('chk');
  for (const [id, type] of [
    [S.panItem, 'PAN'],
    [S.bankItem, 'BANK_STATEMENT'],
  ] as const) {
    await q(
      `insert into app.checklist_item (id, tenant_id, application_id, party_id, document_type_code, mandatory, status,
                                       source_decision_id, reviewed_by, reviewed_at, created_by, updated_by)
       values ($1, $2, $3, $4, $5, true, 'ACCEPTED', 'dec_pack_int', $6, now(), $6, $6)`,
      [id, t.tenantId, S.appId, party, type, u],
    );
  }
  // PAN: a staff upload through MOD-DOC (document + version), file kept in the staff store.
  S.panDoc = ids.next('doc');
  S.panVersion = ids.next('dvr');
  const panKey = await staffStore.put(t.tenantId, `${S.panVersion}.pdf`, PAN);
  await q(
    `insert into app.document (id, tenant_id, owner_type, owner_id, application_id, checklist_item_id, document_type_code,
                               created_by, updated_by)
     values ($1, $2, 'PARTY', $3, $4, $5, 'PAN', $6, $6)`,
    [S.panDoc, t.tenantId, party, S.appId, S.panItem, u],
  );
  await q(
    `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes,
                                       detected_mime, scan_status, review_status, uploaded_by, uploaded_via, created_at)
     values ($1, $2, $3, 1, $4, 'my pan scan.pdf', $5, $6, 'application/pdf', 'CLEAN', 'ACCEPTED', $7, 'STAFF',
             now() - interval '1 hour')`,
    [S.panVersion, t.tenantId, S.panDoc, panKey, sha(PAN), PAN.length, u],
  );
  await q(`update app.document set current_version_id = $2 where id = $1`, [S.panDoc, S.panVersion]);
  await q(`update app.checklist_item set document_id = $2 where id = $1`, [S.panItem, S.panDoc]);
  // Bank statement: uploaded by the customer through an upload link, file kept in the customer store.
  const bankDoc = ids.next('doc');
  const bankPath = await customerStore.put(t.tenantId, `${bankDoc}.pdf`, BANK);
  await q(
    `insert into app.uploaded_document (id, tenant_id, application_id, checklist_item_id, file_name, file_size_bytes, mime_type,
                                        storage_path, sha256_hash, created_by, updated_by)
     values ($1, $2, $3, $4, 'statement.pdf', $5, 'application/pdf', $6, $7, $8, $8)`,
    [bankDoc, t.tenantId, S.appId, S.bankItem, BANK.length, bankPath, sha(BANK), u],
  );
  await q(`update app.checklist_item set document_id = $2 where id = $1`, [S.bankItem, bankDoc]);
  await q(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel,
                                     captured_by, captured_at)
     values ($1, $2, 'CUSTOMER', $3, 'SHARE_WITH_LENDER', $4, 'V1.0', 'IN_PERSON', $5, now())`,
    [ids.next('cnst'), t.tenantId, S.customerId, S.lenderId, u],
  );
  const created = await request(ops())
    .post(`/v1/applications/${S.appId}/lender-cases`)
    .send({ lenderId: S.lenderId, productVersionId: S.versionId, empanelmentId: S.empanelmentId });
  if (created.status !== 201) throw new Error(`lender case: ${JSON.stringify(created.body)}`);
  S.caseId = created.body.id;
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('P2-04 lender document packs against PostgreSQL', () => {
  it('TEST-PACK-INT-001 a lender without a profile gets the default; a case with no package cannot be downloaded (409)', async () => {
    const res = await request(ops()).get(`/v1/lenders/${S.lenderId}/pack-profile`);
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe('"0"');
    expect(LenderPackProfileSchema.parse(res.body)).toMatchObject({
      isDefault: true,
      documentOrder: [],
      filenamePattern: '{seq}_{docType}',
    });
    const none = await pack();
    expect(none.status).toBe(409);
    expect(JSON.parse(none.body.toString()).error.details[0].issue).toBe('NO_PACKAGE');
  });

  it('TEST-PACK-INT-002 an unfrozen package is refused; once frozen, the ZIP holds exactly its documents and the manifest hash checks out', async () => {
    const draft = await request(ops()).post(`/v1/lender-cases/${S.caseId}/package`).send({ freeze: false });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const unfrozen = await pack();
    expect(unfrozen.status).toBe(409);
    expect(JSON.parse(unfrozen.body.toString()).error.details[0].issue).toBe('PACKAGE_NOT_FROZEN');

    const built = await request(ops()).post(`/v1/lender-cases/${S.caseId}/package`).send({ freeze: true });
    expect(built.status, JSON.stringify(built.body)).toBe(200);
    const res = await pack();
    expect(res.status, res.body.toString()).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="lender-pack-${S.caseId}.zip"`);
    const stored = await env.admin.query(
      `select id, manifest_sha256 from app.submission_package where id = $1`,
      [built.body.package.id],
    );
    expect(res.headers['x-package-id']).toBe(stored.rows[0].id);
    expect(res.headers['x-manifest-sha256']).toBe(String(stored.rows[0].manifest_sha256).trim());
    const files = entries(res.body);
    // Default profile: the manifest's order (party, then type code), named {seq}_{docType}.
    expect(Object.keys(files)).toEqual(['1_BANK_STATEMENT.pdf', '2_PAN.pdf']);
    expect(sha(files['1_BANK_STATEMENT.pdf']!)).toBe(sha(BANK));
    expect(sha(files['2_PAN.pdf']!)).toBe(sha(PAN));
  });

  it("TEST-PACK-INT-003 the lender's profile sets the order and the names; a stale If-Match is a 409", async () => {
    const admin = env.appAs(env.A, ADMIN);
    const saved = await request(admin)
      .put(`/v1/lenders/${S.lenderId}/pack-profile`)
      .set('If-Match', '"0"')
      .send({ documentOrder: ['PAN', 'BANK_STATEMENT'], filenamePattern: '{seq}_{docType}_{party}' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ isDefault: false, version: 1 });
    expect(saved.headers.etag).toBe('"1"');
    const stale = await request(admin)
      .put(`/v1/lenders/${S.lenderId}/pack-profile`)
      .set('If-Match', '"0"')
      .send({ documentOrder: [], filenamePattern: '{seq}' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const files = entries((await pack()).body);
    expect(Object.keys(files)).toEqual(['1_PAN_Applicant.pdf', '2_BANK_STATEMENT_Applicant.pdf']);

    const again = await request(admin)
      .put(`/v1/lenders/${S.lenderId}/pack-profile`)
      .set('If-Match', '"1"')
      .send({ documentOrder: ['PAN'], filenamePattern: '{seq}-{original}' });
    expect(again.status).toBe(200);
    expect(again.body.version).toBe(2);
    expect(Object.keys(entries((await pack()).body))).toEqual(['1-my-pan-scan.pdf', '2-statement.pdf']);
  });

  it('TEST-PACK-INT-004 each download is audited without file names, and each staff document version gets an access-log row', async () => {
    const before = await env.admin.query(
      `select count(*)::int as n from app.document_access_log where version_id = $1`,
      [S.panVersion],
    );
    expect((await pack()).status).toBe(200);
    const after = await env.admin.query(
      `select action, principal_id, purpose from app.document_access_log where version_id = $1 order by at desc`,
      [S.panVersion],
    );
    expect(after.rows.length).toBe(before.rows[0].n + 1);
    expect(after.rows[0]).toMatchObject({
      action: 'DOWNLOAD',
      principal_id: env.A.userIds[0],
      purpose: `lender pack ${S.caseId}`,
    });
    const audit = await env.admin.query(
      `select after from app.audit_event where action = 'lender_case.pack_downloaded' and entity_id = $1 order by occurred_at desc limit 1`,
      [S.caseId],
    );
    expect(audit.rows[0].after).toMatchObject({ fileCount: 2, defaultProfile: false });
    expect(JSON.stringify(audit.rows[0].after)).not.toMatch(/statement|pan scan|Pack Customer/i);
  });

  it('TEST-PACK-INT-005 the pack is the frozen manifest, never the live documents: a version uploaded after the freeze is not used', async () => {
    const newer = Buffer.from('%PDF-1.4 a newer PAN scan, uploaded after the freeze');
    const v2 = ids.next('dvr');
    const key = await staffStore.put(env.A.tenantId, `${v2}.pdf`, newer);
    await env.admin.query(
      `insert into app.document_version (id, tenant_id, document_id, version_no, object_key, file_name, sha256, size_bytes,
                                         detected_mime, scan_status, review_status, uploaded_by, uploaded_via, created_at)
       values ($1, $2, $3, 2, $4, 'new pan.pdf', $5, $6, 'application/pdf', 'CLEAN', 'ACCEPTED', $7, 'STAFF', now() + interval '1 minute')`,
      [v2, env.A.tenantId, S.panDoc, key, sha(newer), newer.length, env.A.userIds[0]],
    );
    await env.admin.query(`update app.document set current_version_id = $2 where id = $1`, [S.panDoc, v2]);
    const files = entries((await pack()).body);
    expect(sha(files['1-my-pan-scan.pdf']!)).toBe(sha(PAN));
  });

  it('TEST-PACK-INT-006 a stored file whose bytes changed is refused (409 CONTENT_HASH_MISMATCH); a missing one is 409 INVALID_STATE', async () => {
    const [bankKey] = [...customerStore.files.keys()];
    const original = customerStore.files.get(bankKey!)!;
    customerStore.files.set(bankKey!, Buffer.from('tampered'));
    const altered = await pack();
    expect(altered.status).toBe(409);
    const a = JSON.parse(altered.body.toString()).error;
    expect(a.code).toBe('CONTENT_HASH_MISMATCH');
    expect(a.details[0]).toMatchObject({ issue: 'FILE_ALTERED', meta: { checklistItemId: S.bankItem } });

    customerStore.files.delete(bankKey!);
    const gone = await pack();
    expect(gone.status).toBe(409);
    const g = JSON.parse(gone.body.toString()).error;
    expect(g.code).toBe('INVALID_STATE');
    expect(g.details[0]).toMatchObject({
      issue: 'DOCUMENT_UNAVAILABLE',
      meta: { checklistItemId: S.bankItem },
    });
    customerStore.files.set(bankKey!, original);
    expect((await pack()).status).toBe(200);
  });

  it('TEST-PACK-INT-007 another tenant gets 404 for the case and the lender; the permissions are enforced', async () => {
    expect((await pack(env.appAs(env.B, OPS))).status).toBe(404);
    expect(
      (await request(env.appAs(env.B, ADMIN)).get(`/v1/lenders/${S.lenderId}/pack-profile`)).status,
    ).toBe(404);
    expect(
      (
        await request(env.appAs(env.B, ADMIN))
          .put(`/v1/lenders/${S.lenderId}/pack-profile`)
          .set('If-Match', '"0"')
          .send({ documentOrder: [], filenamePattern: '{seq}_{docType}' })
      ).status,
    ).toBe(404);
    expect((await pack(env.appAs(env.A, ['application.read', 'document.download']))).status).toBe(403);
    expect(
      (
        await request(env.appAs(env.A, OPS))
          .put(`/v1/lenders/${S.lenderId}/pack-profile`)
          .set('If-Match', '"2"')
          .send({ documentOrder: [], filenamePattern: '{seq}_{docType}' })
      ).status,
    ).toBe(403);
  });

  it('TEST-PACK-INT-009 a profile that asks for it gets one merged PDF in its order; switching it off gets the ZIP again', async () => {
    const admin = env.appAs(env.A, ADMIN);
    const save = async (mergePdf: boolean) => {
      const current = await request(admin).get(`/v1/lenders/${S.lenderId}/pack-profile`);
      return request(admin)
        .put(`/v1/lenders/${S.lenderId}/pack-profile`)
        .set('If-Match', String(current.headers.etag))
        .send({ documentOrder: ['BANK_STATEMENT', 'PAN'], filenamePattern: '{seq}_{docType}', mergePdf });
    };
    const on = await save(true);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.mergePdf).toBe(true);
    const res = await pack();
    expect(res.status, res.body.toString()).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="lender-pack-${S.caseId}.pdf"`);
    const pages = (await PDFDocument.load(res.body)).getPages().map((p) => Math.round(p.getWidth()));
    expect(pages).toEqual([300, 300, 200]);
    const audit = await env.admin.query(
      `select after from app.audit_event where action = 'lender_case.pack_downloaded' and entity_id = $1 order by occurred_at desc limit 1`,
      [S.caseId],
    );
    expect(audit.rows[0].after).toMatchObject({ format: 'PDF', fileCount: 2 });

    // The lender API connector's port still gets the ZIP.
    expect((await save(false)).body.mergePdf).toBe(false);
    expect((await pack()).headers['content-type']).toBe('application/zip');
  });

  it('TEST-PACK-INT-008 row-level security keeps profiles per tenant and the API role cannot delete one', async () => {
    const api = await import('pg').then(
      (m) => new m.default.Client({ connectionString: env.apiDatabaseUrl }),
    );
    await api.connect();
    try {
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [env.B.tenantId]);
      expect((await api.query(`select id from app.lender_pack_profile`)).rows).toEqual([]);
      await api.query('ROLLBACK');
      await api.query('BEGIN');
      await api.query(`SELECT set_config('app.tenant_id', $1, true)`, [env.A.tenantId]);
      await expect(api.query(`delete from app.lender_pack_profile`)).rejects.toThrow(/permission denied/);
      await api.query('ROLLBACK');
    } finally {
      await api.end();
    }
  });
});

// P3-02: lives here because this file already has a real frozen lender case to submit.
describe('P3-02 push from the real lender-case API', () => {
  it("TEST-PUSH-INT-010 submitting a case and a later status change each push to the application's sales owner", async () => {
    const sent: { deepLink: string; body?: string }[] = [];
    const subscriber = createPushSubscriber(env.deps, {
      send: async (_target, payload) => {
        sent.push(payload);
        return 'SENT';
      },
    });
    const drain = () =>
      new OutboxRelay({ txRunner: env.deps.txRunner, subscribers: [subscriber] }).drain(200);
    await drain(); // whatever the earlier tests queued
    const subscribed = await request(env.appAs(env.A))
      .post('/v1/me/push-subscriptions')
      .set('Idempotency-Key', 'idem-pack-push-1')
      .send({
        endpoint: 'https://push.example.test/sales-owner',
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
      });
    expect(subscribed.status, JSON.stringify(subscribed.body)).toBe(201);
    sent.length = 0;

    const version = async () =>
      (await env.admin.query(`select lock_version from app.lender_case where id = $1`, [S.caseId])).rows[0]
        .lock_version;
    // RBI 101N (migration 0174): no submission until the customer was shown this lender's rate and fees (TEST-FDC-INT-01).
    const undisclosed = await request(ops())
      .post(`/v1/lender-cases/${S.caseId}/submission`)
      .set('Idempotency-Key', 'idem-pack-submit-0')
      .set('If-Match', `"${await version()}"`)
      .send({ channel: 'PORTAL', lenderReference: 'REF-SYNTHETIC-1' });
    expect(undisclosed.status, JSON.stringify(undisclosed.body)).toBe(409);
    expect(undisclosed.body.error.details).toEqual([
      { field: 'feeDisclosure', issue: 'FEE_DISCLOSURE_MISSING' },
    ]);
    expect(undisclosed.body.error.message).toMatch(/RBI 101N/);
    // There is no lender match on this file, so the figures the lender quoted are typed in.
    const noTerms = await request(ops())
      .post(`/v1/applications/${S.appId}/fee-disclosures`)
      .set('Idempotency-Key', 'idem-pack-fdc-0')
      .send({ lenderId: S.lenderId, channel: 'IN_PERSON', evidenceRef: 'synthetic-signed-fee-sheet' });
    expect(noTerms.status).toBe(422);
    expect(noTerms.body.error.details?.[0]).toMatchObject({ field: 'terms', issue: 'TERMS_REQUIRED' });
    const disclosed = await request(ops())
      .post(`/v1/applications/${S.appId}/fee-disclosures`)
      .set('Idempotency-Key', 'idem-pack-fdc-1')
      .send({
        lenderId: S.lenderId,
        channel: 'IN_PERSON',
        evidenceRef: 'synthetic-signed-fee-sheet',
        otherCharges: 'Stamp duty as per state law',
        terms: {
          rateMinBps: 1050,
          rateMaxBps: 1400,
          processingFeeBps: 150,
          processingFee: { amount: '4500.00', currency: 'INR' },
        },
      });
    expect(disclosed.status, JSON.stringify(disclosed.body)).toBe(201);
    expect(disclosed.body).toMatchObject({
      applicationId: S.appId,
      lenderId: S.lenderId,
      matchRunId: null,
      rateMinBps: 1050,
      rateMaxBps: 1400,
      processingFeeBps: 150,
      processingFee: { amount: '4500.00', currency: 'INR' },
      channel: 'IN_PERSON',
    });
    const listed = await request(ops()).get(`/v1/applications/${S.appId}/fee-disclosures`);
    expect(listed.body.data.map((d: { id: string }) => d.id)).toEqual([disclosed.body.id]);
    const audited = await env.admin.query(
      `select after from app.audit_event where entity_id = $1 and action = 'application.fee_disclosed'`,
      [S.appId],
    );
    expect(audited.rows[0].after).toMatchObject({ disclosureId: disclosed.body.id, fromMatch: false });
    expect(JSON.stringify(audited.rows[0].after)).not.toMatch(/Stamp duty|synthetic-signed/);
    await expect(
      env.admin.query(`update app.fee_disclosure set rate_min_bps = 1 where id = $1`, [disclosed.body.id]),
    ).rejects.toThrow();

    const submitted = await request(ops())
      .post(`/v1/lender-cases/${S.caseId}/submission`)
      .set('Idempotency-Key', 'idem-pack-submit-1')
      .set('If-Match', `"${await version()}"`)
      .send({ channel: 'PORTAL', lenderReference: 'REF-SYNTHETIC-1' });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    await drain();
    expect(sent.map((p) => [p.deepLink, p.body])).toEqual([
      [`/applications/${S.appId}`, 'A lender case moved to submitted.'],
    ]);

    sent.length = 0;
    const moved = await request(env.appAs(env.A, ['lender_case.update_status', 'application.read']))
      .post(`/v1/lender-cases/${S.caseId}/status-updates`)
      .set('Idempotency-Key', 'idem-pack-status-1')
      .set('If-Match', `"${await version()}"`)
      .send({ toStatus: 'UNDER_PROCESSING' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    await drain();
    expect(sent.map((p) => p.body)).toEqual(['A lender case moved to under processing.']);
  });
});

// The bank application form's identity details (TEST-FRM-ID-INT): the case above has a locked package and the primary applicant's
// SHARE_WITH_LENDER consent. A co-applicant is added without that consent. Synthetic values only.
describe('TEST-FRM-ID-INT identity details for the bank form, against PostgreSQL', () => {
  const FORM_PAN = 'ZZZPZ9999Z';
  const FORM_DOB = '1988-03-14';
  const FORM_MOBILE = '9876543210';
  const FORM_EMAIL = 'asha.synthetic@example.com';
  const REASON = 'Submission to the banking partner';
  const BOTH: PermissionCode[] = ['lender_case.submit', 'customer.reveal_sensitive'];
  let coCustomerId = '';
  const form = (app = env.appAs(env.A, BOTH)) =>
    request(app).post(`/v1/lender-cases/${S.caseId}/form-identity`).send({ reason: REASON });

  beforeAll(async () => {
    const t = env.A;
    const u = t.userIds[0];
    coCustomerId = ids.next('cust');
    await env.admin.query(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', 'Pack Co-applicant', $3, $4, $4)`,
      [coCustomerId, t.tenantId, t.branchId, u],
    );
    await env.admin.query(
      `insert into app.application_party (id, tenant_id, application_id, customer_id, role, party_type, relationship_to_primary, created_by)
       values ($1, $2, $3, $4, 'CO_APPLICANT', 'INDIVIDUAL', 'SPOUSE', $5)`,
      [ids.next('pty'), t.tenantId, S.appId, coCustomerId, u],
    );
    for (const id of [S.customerId, coCustomerId]) {
      const saved = await request(env.appAs(t, ['customer.update']))
        .put(`/v1/customers/${id}/identity`)
        .set('If-Match', '"0"')
        .send({ pan: FORM_PAN, dateOfBirth: FORM_DOB });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
    await env.admin.query(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by)
       values ($1, $2, $3, 'MOBILE', $4, decode(md5($4), 'hex'), true, $6),
              ($5, $2, $3, 'EMAIL', $7, decode(md5($7), 'hex'), true, $6)`,
      [ids.next('ccp'), t.tenantId, S.customerId, FORM_MOBILE, ids.next('ccp'), u, FORM_EMAIL],
    );
  });

  it('TEST-FRM-ID-INT-01 returns the clear values of the person who consented and withholds the co-applicant who did not, no-store', async () => {
    const res = await form();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.people).toHaveLength(2);
    expect(res.body.people[0]).toMatchObject({
      customerId: S.customerId,
      role: 'PRIMARY',
      withheld: null,
      pan: FORM_PAN,
      dateOfBirth: FORM_DOB,
      mobile: FORM_MOBILE,
      email: FORM_EMAIL,
    });
    expect(res.body.people[1]).toMatchObject({
      customerId: coCustomerId,
      role: 'CO_APPLICANT',
      withheld: 'NO_CONSENT',
      pan: null,
      dateOfBirth: null,
      mobile: null,
      email: null,
    });
  });

  it('TEST-FRM-ID-INT-02 once the co-applicant consents the values come back, and each read is audited by field name with the reason and no value', async () => {
    const t = env.A;
    await env.admin.query(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel,
                                       captured_by, captured_at)
       values ($1, $2, 'CUSTOMER', $3, 'SHARE_WITH_LENDER', $4, 'V1.0', 'IN_PERSON', $5, now())`,
      [ids.next('cnst'), t.tenantId, coCustomerId, S.lenderId, t.userIds[0]],
    );
    const res = await form();
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.people[1]).toMatchObject({
      withheld: null,
      pan: FORM_PAN,
      dateOfBirth: FORM_DOB,
      mobile: null,
    });
    const rows = await env.admin.query(
      `select action, entity_id, reason, after from app.audit_event
        where action in ('lender_case.form_identity_read', 'customer.sensitive_revealed')
          and (entity_id = $1 or entity_id = $2 or entity_id = $3)
        order by seq`,
      [S.caseId, S.customerId, coCustomerId],
    );
    const forms = rows.rows.filter((r: { action: string }) => r.action === 'lender_case.form_identity_read');
    expect(forms.length).toBe(2);
    expect(forms[1].after).toMatchObject({ people: 2, read: 2, withheld: 0 });
    const reveals = rows.rows.filter(
      (r: { action: string; after: { via?: string } }) =>
        r.action === 'customer.sensitive_revealed' && r.after?.via === 'BANK_FORM',
    );
    expect(reveals.length).toBe(3);
    expect(reveals.every((r: { reason: string }) => r.reason === REASON)).toBe(true);
    const text = JSON.stringify(rows.rows);
    for (const value of [FORM_PAN, FORM_DOB, FORM_MOBILE, FORM_EMAIL]) expect(text).not.toContain(value);
    const outbox = await env.admin.query(
      `select count(*)::int as n from app.outbox_event where payload::text like $1`,
      [`%${FORM_PAN}%`],
    );
    expect(outbox.rows[0].n).toBe(0);
  });

  it('TEST-FRM-ID-INT-03 lender_case.submit alone is 403, and the idempotency store keeps no copy of the response', async () => {
    const only = await form(env.appAs(env.A, ['lender_case.submit']));
    expect(only.status).toBe(403);
    const kept = await env.admin.query(
      `select count(*)::int as n from app.idempotency_key where response_body::text like $1`,
      [`%${FORM_PAN}%`],
    );
    expect(kept.rows[0].n).toBe(0);
  });
});
