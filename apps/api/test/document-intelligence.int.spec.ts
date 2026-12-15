// P4-07 document intelligence against a real database and the production routes: the malware scan (a fake clamd that answers like the real one,
// including the EICAR test string), the covering of an Aadhaar picture before it is stored, the reading of masked fields from a PAN card and a bank
// statement (the vendor is a scripted fetch behind the real adapter, port and registry), re-scan, and what a run leaves behind. Synthetic data only.
import crypto from 'node:crypto';
import request from 'supertest';
import type { DomainEventEnvelope, PermissionCode, RequestContext } from '@dsa/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { createDigiLockerPort } from '../src/modules/integrations/digilocker-port';
import { createDocumentOcrPort } from '../src/modules/integrations/document-ocr-port';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { DigiLockerAdapter, type GetFetch } from '../src/modules/integrations/providers/digilocker-adapter';
import { GoogleVisionAdapter } from '../src/modules/integrations/providers/google-vision-adapter';
import type { FetchLike } from '../src/modules/integrations/providers/vendor-http';
import { DevelopmentVaultAdapter } from '../src/modules/integrations/vault-port';
import { globalJobQueue } from '../src/modules/platform/job-queue';
import {
  createAadhaarMaskingPort,
  type LocalOcrEngine,
} from '../src/modules/origination/applications/aadhaar-mask';
import { DocumentSharingService } from '../src/modules/origination/document-sharing/document-sharing-service';
import { ClamAvFileScanner } from '../src/modules/origination/applications/document-backends';
import {
  DOCUMENT_EXTRACT_JOB,
  createExtractionJobHandler,
  createExtractionSubscriber,
} from '../src/modules/origination/document-jobs/extraction-jobs';
import { MemoryObjectStore } from './support/document-doubles';
import { EICAR, startFakeClamd, type FakeClamd } from './support/fake-clamd';
import { testPrincipal } from './support/fake-auth';
import {
  blind,
  boxHasWhite,
  boxIsBlack,
  decodeImage,
  drawLines,
  encodeJpeg,
  encodePng,
  readsWhatIsNotPainted,
} from './support/synthetic-card';

let env: IsolationEnv;
let clamd: FakeClamd;
const store = new MemoryObjectStore(); // clean files: what the document routes serve
const quarantine = new MemoryObjectStore(); // bytes waiting for their verdict
const APP = 'app_di_1';
const CUST = 'cust_di_1';
const PARTY = 'pty_di_1';
const KEY = 'vision-key-synthetic-live-0001';
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const key = (l: string) => `di_${l}_${Math.random().toString(36).slice(2, 10)}`;
const STAFF: PermissionCode[] = [
  'document.upload',
  'document.view',
  'document.download',
  'document.review',
  'application.read',
];

// The scripted text-reading vendor.
interface VisionCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}
const vision: {
  calls: VisionCall[];
  replies: Array<{ status: number; body?: string } | Error>;
  text: string;
} = { calls: [], replies: [], text: '' };
const NL = String.fromCharCode(10);
const PAN_TEXT = [
  'INCOME TAX DEPARTMENT',
  'Permanent Account Number Card',
  'ABCDE1234F',
  'Name',
  'ASHA RAO',
  "Father's Name",
  'RAMESH RAO',
  'Date of Birth',
  '01/01/1990',
].join(NL);
const fetchImpl: FetchLike = async (url, init) => {
  vision.calls.push({ url, headers: init.headers, body: init.body });
  const next = vision.replies.shift();
  if (next instanceof Error) throw next;
  if (next) return { status: next.status, text: async () => next.body ?? '{}' };
  return {
    status: 200,
    text: async () => JSON.stringify({ responses: [{ fullTextAnnotation: { text: vision.text } }] }),
  };
};

// The scripted DigiLocker: a test sets what the next call answers with.
const DL_TOKEN = 'dl-access-token-synthetic-live-0001';
const DL_URI = 'in.gov.pan-PANCR-synthetic0001';
const digi: {
  calls: Array<{ url: string; headers: Record<string, string> }>;
  reply: { status: number; type?: string; bytes?: Buffer } | Error;
} = {
  calls: [],
  reply: { status: 200 },
};
const digiFetch: GetFetch = async (url, init) => {
  digi.calls.push({ url, headers: init.headers });
  if (digi.reply instanceof Error) throw digi.reply;
  const reply = digi.reply;
  const bytes = reply.bytes ?? Buffer.from('%PDF-1.4 synthetic pan card from digilocker');
  return {
    status: reply.status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? (reply.type ?? 'application/pdf') : null,
    },
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
};

// The local engine behind the Aadhaar covering: a test sets what it reads.
let engine: LocalOcrEngine = blind;

const PNG = encodePng(drawLines([['1234']]).raster);
let counter = 0;
const logged: string[] = [];
const logSpies: Array<ReturnType<typeof vi.spyOn>> = [];

beforeAll(async () => {
  clamd = await startFakeClamd('EICAR');
  env = await startIsolationEnv({
    documentStore: store,
    documentQuarantineStore: quarantine,
    documentScanner: new ClamAvFileScanner('127.0.0.1', clamd.port, undefined, 5_000),
  });
  const vault = new DevelopmentVaultAdapter();
  for (const t of [env.A, env.B])
    vault.setSecret(`vault://tenants/${t.tenantId}/sandbox/vision/credentials`, { apiKey: KEY });
  vault.setSecret(`vault://tenants/${env.A.tenantId}/sandbox/digilocker/credentials`, {
    apiKey: 'synthetic-digilocker-credential-0001',
  });
  const registry = new IntegrationRegistry(vault, { nodeEnv: () => 'test' });
  registry.registerAdapter(new GoogleVisionAdapter({ fetchImpl }));
  registry.registerAdapter(new DigiLockerAdapter({ fetchImpl: digiFetch }));
  env.deps.digiLockerPort = createDigiLockerPort({ registry });
  env.deps.documentOcrPort = createDocumentOcrPort({ registry });
  env.deps.aadhaarMasker = createAadhaarMaskingPort({ words: (image) => engine.words(image) });
  globalJobQueue.registerHandler(DOCUMENT_EXTRACT_JOB, createExtractionJobHandler(env.deps));

  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by) values ($1, $2, 'INDIVIDUAL', 'Intelligence Customer', $3, $4, $4)`,
    [CUST, a.tenantId, a.branchId, a.userIds[0]],
  );
  await q(
    `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
     values ($1, $2, $3, $4, 'PL', 300000, 'SALARIED', 'DRAFT', $5, $5, $5)`,
    [APP, a.tenantId, a.branchId, CUST, a.userIds[0]],
  );
  await q(
    `insert into app.application_party (id, tenant_id, application_id, customer_id, role, party_type, created_by) values ($1, $2, $3, $4, 'PRIMARY', 'INDIVIDUAL', $5)`,
    [PARTY, a.tenantId, APP, CUST, a.userIds[0]],
  );
  // The tenant's text-reading connection (tenant B has none).
  const configured = await request(env.appAs(a, ['integration.manage', 'integration.read']))
    .put('/v1/integrations/GOOGLE_VISION')
    .send({
      capability: 'STORAGE.DOC_OCR',
      environment: 'SANDBOX',
      credentialRef: `vault://tenants/${a.tenantId}/sandbox/vision/credentials`,
      config: {},
      status: 'ACTIVE',
    });
  expect([200, 201], JSON.stringify(configured.body)).toContain(configured.status);
  const digiConfigured = await request(env.appAs(a, ['integration.manage', 'integration.read']))
    .put('/v1/integrations/DIGILOCKER')
    .send({
      capability: 'VERIFICATION.DIGILOCKER',
      environment: 'SANDBOX',
      credentialRef: `vault://tenants/${a.tenantId}/sandbox/digilocker/credentials`,
      config: { apiEndpoint: 'https://digilocker.example.test' },
      status: 'ACTIVE',
    });
  expect([200, 201], JSON.stringify(digiConfigured.body)).toContain(digiConfigured.status);
}, 300_000);

afterAll(async () => {
  await env?.stop();
  await clamd?.stop();
});

beforeEach(() => {
  vision.calls = [];
  vision.replies = [];
  vision.text = PAN_TEXT;
  digi.calls = [];
  digi.reply = { status: 200 };
  engine = blind;
  clamd.mode = 'EICAR';
  logged.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    logSpies.push(
      vi
        .spyOn(console, method)
        .mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' '))),
    );
  }
});
afterEach(() => {
  for (const spy of logSpies.splice(0)) spy.mockRestore();
});

const staff = (perms: PermissionCode[] = STAFF, tenant = env.A) => env.appAs(tenant, perms);

/** A fresh checklist item of a document type: one per scenario, so no two scenarios share a document. */
async function item(type: string): Promise<string> {
  counter += 1;
  const id = `chk_di_${counter}`;
  await env.admin.query(
    `insert into app.checklist_item (id, tenant_id, application_id, party_id, document_type_code, ordinal, mandatory, source_decision_id, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, true, 'dr_di', $7, $7)`,
    [id, env.A.tenantId, APP, PARTY, type, counter, env.A.userIds[0]],
  );
  return id;
}
const issue = (checklistItemId: string, bytes: Buffer, mimeType: string, fileName = 'file') =>
  request(staff())
    .post('/v1/documents/upload-intents')
    .set('Idempotency-Key', key('intent'))
    .send({ checklistItemId, fileName, sizeBytes: bytes.length, mimeType, sha256: sha(bytes) });
const put = (url: string, bytes: Buffer, mime: string) =>
  request(env.anonymousApp()).put(url).set('Content-Type', mime).send(bytes);

/** The whole upload of one file: intent, bytes, completion. */
async function upload(type: string, bytes: Buffer, mime = 'image/png') {
  const checklistItem = await item(type);
  const intent = await issue(checklistItem, bytes, mime);
  expect(intent.status, JSON.stringify(intent.body)).toBe(201);
  const stored = await put(intent.body.url, bytes, mime);
  expect(stored.status, JSON.stringify(stored.body)).toBe(204);
  const done = await request(staff())
    .post(`/v1/upload-intents/${intent.body.uploadIntentId}/completion`)
    .send({});
  expect(done.status, JSON.stringify(done.body)).toBe(202);
  return {
    checklistItem,
    intentId: intent.body.uploadIntentId as string,
    versionId: done.body.versionId as string,
    documentId: done.body.documentId as string,
    scanStatus: done.body.scanStatus as string,
  };
}
const versionRow = async (id: string) =>
  (await env.admin.query('select * from app.document_version where id = $1', [id])).rows[0]!;
const itemStatus = async (id: string) =>
  (await env.admin.query('select status, reject_reason from app.checklist_item where id = $1', [id]))
    .rows[0]!;
const audit = async (action: string, entityId: string) =>
  (
    await env.admin.query(
      'select after from app.audit_event where action = $1 and entity_id = $2 order by occurred_at, id',
      [action, entityId],
    )
  ).rows.map((r) => r.after as Record<string, unknown>);
const extract = (versionId: string, k = key('extract'), perms: PermissionCode[] = STAFF) =>
  request(staff(perms))
    .post(`/v1/document-versions/${versionId}/extraction`)
    .set('Idempotency-Key', k)
    .send({});
const rescan = (versionId: string, k = key('rescan'), perms: PermissionCode[] = STAFF) =>
  request(staff(perms)).post(`/v1/document-versions/${versionId}/rescan`).set('Idempotency-Key', k).send({});
const ctxOf = (): RequestContext => ({
  principal: testPrincipal({ tenantId: env.A.tenantId, id: env.A.userIds[0], grants: [] }),
  correlationId: 'corr_di',
  now: new Date(),
});

describe('P4-07 the malware scan (a fake clamd that speaks the real protocol)', () => {
  it('TEST-DOC-060 a file that contains the EICAR test string is INFECTED: kept only in quarantine, never served, never submitted; a clean file beside it is fine', async () => {
    const infected = await upload('OTHER', Buffer.concat([PNG, Buffer.from(EICAR)]));
    expect(infected.scanStatus).toBe('INFECTED');
    const v = await versionRow(infected.versionId);
    expect(v.scan_status).toBe('INFECTED');
    expect(quarantine.files.has(v.object_key)).toBe(true);
    expect(store.files.has(v.object_key)).toBe(false);
    expect((await itemStatus(infected.checklistItem)).status).toBe('PENDING');
    for (const route of ['view-url', 'download-url']) {
      const res = await request(staff())
        .post(`/v1/document-versions/${infected.versionId}/${route}`)
        .send({});
      expect(res.status, route).toBe(409);
      expect(res.body.error.code).toBe('DOCUMENT_QUARANTINED');
    }
    const review = await request(staff())
      .post(`/v1/document-versions/${infected.versionId}/reviews`)
      .set('Idempotency-Key', key('review'))
      .send({ decision: 'ACCEPT' });
    expect(review.status).toBe(409);
    // The threat's name is not echoed to the client.
    expect(JSON.stringify(infected)).not.toMatch(/eicar/i);
    const clean = await upload('OTHER', PNG);
    expect(clean.scanStatus).toBe('CLEAN');
  });
});

describe('P4-07 reading the masked fields of a PAN card', () => {
  it('TEST-DOC-061 a clean PAN card is read through the real adapter: only the masked PAN and the holder are kept, and the answer, the audit and the outbox hold nothing else', async () => {
    const file = await upload('PAN_CARD', PNG);
    expect(file.scanStatus).toBe('CLEAN');
    const res = await extract(file.versionId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.extracted).toEqual({ kind: 'PAN_CARD', panMasked: 'ABCDE****F', holderName: 'ASHA RAO' });
    expect(res.body.extractedAt).toMatch(/Z$/);
    const row = await versionRow(file.versionId);
    expect(row.extracted).toEqual(res.body.extracted);

    // The vendor was asked once, with the key in a header, the file in the body, and the key nowhere in the URL.
    expect(vision.calls).toHaveLength(1);
    expect(vision.calls[0]!.url).toBe('https://vision.googleapis.com/v1/images:annotate');
    expect(vision.calls[0]!.headers['x-goog-api-key']).toBe(KEY);
    expect(JSON.parse(vision.calls[0]!.body).requests[0].image.content).toBe(PNG.toString('base64'));

    // The resource carries it, and what was written down names fields, never values.
    const doc = await request(staff()).get(`/v1/documents/${file.documentId}`);
    expect(doc.body.versions[0].extracted).toEqual(res.body.extracted);
    const [event] = await audit('document.extracted', file.versionId);
    expect(event).toEqual({
      kind: 'PAN_CARD',
      found: ['panMasked', 'holderName'],
      provider: 'GOOGLE_VISION',
    });
    const outbox = JSON.stringify(
      (
        await env.admin.query(
          `select payload from outbox_event where event_type = 'document.extracted' and payload->>'versionId' = $1`,
          [file.versionId],
        )
      ).rows,
    );
    const stored = JSON.stringify(row.extracted) + JSON.stringify(event) + outbox;
    for (const never of ['ABCDE1234F', '1234', 'RAMESH', '1990', 'Date of Birth', 'INCOME TAX'])
      expect(stored, never).not.toContain(never);
  });

  it('TEST-DOC-062 the same request twice reads once; and a bank statement gives its bank, holder and period', async () => {
    const file = await upload('PAN_CARD', PNG);
    const k = key('same');
    const first = await extract(file.versionId, k);
    const again = await extract(file.versionId, k);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);
    expect(vision.calls).toHaveLength(1);

    vision.text = [
      'HDFC BANK LTD',
      'Account Holder Name: ASHA RAO',
      'Account Number: 50100123456789',
      'Statement Period: 01/04/2026 to 30/09/2026',
      'Opening Balance 12,345.00',
    ].join(NL);
    const statement = await upload('BANK_STATEMENT', PNG);
    const res = await extract(statement.versionId);
    expect(res.body.extracted).toEqual({
      kind: 'BANK_STATEMENT',
      bankName: 'HDFC BANK LTD',
      holderName: 'ASHA RAO',
      periodFrom: '2026-04-01',
      periodTo: '2026-09-30',
    });
    expect(JSON.stringify((await versionRow(statement.versionId)).extracted)).not.toContain('50100123456789');
  });

  it('TEST-DOC-063 a vendor that fails, is busy, cannot read the file or finds nothing leaves the version exactly as it was, with the right answer each time', async () => {
    const file = await upload('PAN_CARD', PNG);
    const cases: Array<[string, Array<{ status: number; body?: string } | Error>, number, string]> = [
      ['gateway error', [{ status: 503 }, { status: 503 }], 503, 'DEPENDENCY_UNAVAILABLE'],
      [
        'timeout',
        [
          Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
          Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
        ],
        503,
        'DEPENDENCY_UNAVAILABLE',
      ],
      ['busy', [{ status: 429 }], 429, 'RATE_LIMITED'],
      ['bad key', [{ status: 403 }], 503, 'DEPENDENCY_UNAVAILABLE'],
      ['cannot read the file', [{ status: 400 }], 422, 'VALIDATION_ERROR'],
      [
        'nothing in the file',
        [{ status: 200, body: JSON.stringify({ responses: [{}] }) }],
        422,
        'VALIDATION_ERROR',
      ],
      [
        'text with nothing to keep',
        [
          {
            status: 200,
            body: JSON.stringify({ responses: [{ fullTextAnnotation: { text: 'INCOME TAX DEPARTMENT' } }] }),
          },
        ],
        422,
        'VALIDATION_ERROR',
      ],
    ];
    for (const [name, replies, status, code] of cases) {
      vision.replies = [...replies];
      const res = await extract(file.versionId);
      expect(res.status, name).toBe(status);
      expect(res.body.error.code, name).toBe(code);
      const row = await versionRow(file.versionId);
      expect(row.extracted, name).toBeNull();
      expect(row.extracted_at, name).toBeNull();
      expect(JSON.stringify(res.body), name).not.toContain(KEY);
    }
    expect(await audit('document.extracted', file.versionId)).toEqual([]);
  });

  it('TEST-DOC-064 only a clean PAN card or bank statement is read: a held file, another document type and an Aadhaar card never reach the vendor', async () => {
    const infected = await upload('PAN_CARD', Buffer.concat([PNG, Buffer.from(EICAR)]));
    expect((await extract(infected.versionId)).status).toBe(409);
    const other = await upload('OTHER', PNG);
    const wrongType = await extract(other.versionId);
    expect(wrongType.status).toBe(422);
    expect(wrongType.body.error.details[0]).toMatchObject({ issue: 'NOT_EXTRACTABLE' });
    engine = readsWhatIsNotPainted(drawLines([['1234', '5678', '9012']]).words);
    const aadhaar = await upload('AADHAAR_MASKED', encodePng(drawLines([['1234', '5678', '9012']]).raster));
    expect((await extract(aadhaar.versionId)).status).toBe(422);
    expect(vision.calls).toHaveLength(0);
  });

  it("TEST-DOC-065 a tenant with no text-reading connection gets a 503 and nothing is sent; another tenant's version is a 404", async () => {
    const file = await upload('PAN_CARD', PNG);
    // Tenant B has the permission and no connection; the version is tenant A's, so for B it does not exist.
    const theirs = await request(staff(STAFF, env.B))
      .post(`/v1/document-versions/${file.versionId}/extraction`)
      .set('Idempotency-Key', key('b'))
      .send({});
    expect(theirs.status).toBe(404);
    expect(vision.calls).toHaveLength(0);
    // Without the permission it is a 403.
    expect((await extract(file.versionId, key('noperm'), ['document.view'])).status).toBe(403);
    expect((await versionRow(file.versionId)).extracted).toBeNull();
    // Without a connection of its own: switch tenant A's connection off for a moment.
    await env.admin.query(
      `update app.integration_connection set status = 'INACTIVE' where tenant_id = $1 and capability = 'STORAGE.DOC_OCR'`,
      [env.A.tenantId],
    );
    try {
      const res = await extract(file.versionId);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    } finally {
      await env.admin.query(
        `update app.integration_connection set status = 'ACTIVE' where tenant_id = $1 and capability = 'STORAGE.DOC_OCR'`,
        [env.A.tenantId],
      );
    }
    expect(vision.calls).toHaveLength(0);
  });

  it('TEST-DOC-066 a file that has just been scanned clean is read by itself: the event books one job (even if delivered twice), the job reads it, and a file that cannot be read is recorded once and finished', async () => {
    const file = await upload('PAN_CARD', PNG);
    const event = (
      await env.admin.query(
        `select id, payload from outbox_event where event_type = 'document.scanned' and payload->>'versionId' = $1`,
        [file.versionId],
      )
    ).rows[0]!;
    const envelope = {
      id: event.id,
      type: 'document.scanned',
      data: event.payload,
      subject: { type: 'DOCUMENT', id: file.documentId },
    } as unknown as DomainEventEnvelope;
    const subscriber = createExtractionSubscriber(env.deps);
    await subscriber(ctxOf(), envelope);
    await subscriber(ctxOf(), envelope); // the outbox is at-least-once
    const jobs = (
      await env.admin.query(
        `select id, status from job_queue where job_type = $1 and payload->>'versionId' = $2`,
        [DOCUMENT_EXTRACT_JOB, file.versionId],
      )
    ).rows;
    expect(jobs).toHaveLength(1);
    await env.deps.txRunner.withTenantTx(ctxOf(), (tx) => globalJobQueue.processJob(tx, jobs[0].id));
    expect((await versionRow(file.versionId)).extracted).toEqual({
      kind: 'PAN_CARD',
      panMasked: 'ABCDE****F',
      holderName: 'ASHA RAO',
    });
    expect(vision.calls).toHaveLength(1);

    // An infected file, and a type that is not read, book nothing.
    const infected = await upload('PAN_CARD', Buffer.concat([PNG, Buffer.from(EICAR)]));
    const other = await upload('OTHER', PNG);
    for (const f of [infected, other]) {
      const row = (
        await env.admin.query(
          `select id, payload from outbox_event where event_type = 'document.scanned' and payload->>'versionId' = $1`,
          [f.versionId],
        )
      ).rows[0]!;
      await subscriber(ctxOf(), {
        id: row.id,
        type: 'document.scanned',
        data: row.payload,
        subject: { type: 'DOCUMENT', id: f.documentId },
      } as unknown as DomainEventEnvelope);
      expect(
        (
          await env.admin.query(`select count(*)::int as n from job_queue where payload->>'versionId' = $1`, [
            f.versionId,
          ])
        ).rows[0].n,
      ).toBe(0);
    }

    // A file the vendor cannot read: the job finishes, with one audit line and no extraction.
    const unreadable = await upload('PAN_CARD', PNG);
    vision.replies = [{ status: 400 }];
    const row = (
      await env.admin.query(
        `select id, payload from outbox_event where event_type = 'document.scanned' and payload->>'versionId' = $1`,
        [unreadable.versionId],
      )
    ).rows[0]!;
    await subscriber(ctxOf(), {
      id: row.id,
      type: 'document.scanned',
      data: row.payload,
      subject: { type: 'DOCUMENT', id: unreadable.documentId },
    } as unknown as DomainEventEnvelope);
    const job = (
      await env.admin.query(`select id from job_queue where payload->>'versionId' = $1`, [
        unreadable.versionId,
      ])
    ).rows[0]!;
    await env.deps.txRunner.withTenantTx(ctxOf(), (tx) => globalJobQueue.processJob(tx, job.id));
    expect(
      (await env.admin.query(`select status from job_queue where id = $1`, [job.id])).rows[0].status,
    ).toBe('COMPLETED');
    expect((await versionRow(unreadable.versionId)).extracted).toBeNull();
    expect(await audit('document.extraction_failed', unreadable.versionId)).toEqual([
      { reason: 'UNREADABLE' },
    ]);

    // A provider that does not answer fails the job so the queue tries again.
    const slow = await upload('PAN_CARD', PNG);
    vision.replies = [{ status: 503 }, { status: 503 }];
    const slowRow = (
      await env.admin.query(
        `select id, payload from outbox_event where event_type = 'document.scanned' and payload->>'versionId' = $1`,
        [slow.versionId],
      )
    ).rows[0]!;
    await subscriber(ctxOf(), {
      id: slowRow.id,
      type: 'document.scanned',
      data: slowRow.payload,
      subject: { type: 'DOCUMENT', id: slow.documentId },
    } as unknown as DomainEventEnvelope);
    const slowJob = (
      await env.admin.query(`select id from job_queue where payload->>'versionId' = $1`, [slow.versionId])
    ).rows[0]!;
    await env.deps.txRunner.withTenantTx(ctxOf(), (tx) => globalJobQueue.processJob(tx, slowJob.id));
    const after = (
      await env.admin.query(`select status, attempts from job_queue where id = $1`, [slowJob.id])
    ).rows[0]!;
    expect(after.status).toBe('FAILED');
    expect((await versionRow(slow.versionId)).extracted).toBeNull();
  });
});

describe('P4-07 an Aadhaar card is covered before it is stored', () => {
  const card = drawLines([['1234', '5678', '9012']]);
  const original = encodeJpeg(card.raster);

  it('TEST-DOC-070 a JPEG Aadhaar card is stored only with its first 8 digits painted out: the original bytes are in no store, the hash and size are those of the covered picture, and it is then an ordinary clean document', async () => {
    engine = readsWhatIsNotPainted(card.words);
    const file = await upload('AADHAAR_MASKED', original, 'image/jpeg');
    expect(file.scanStatus).toBe('CLEAN');
    // Nothing that was ever written to either store equals the original upload.
    for (const bytes of [...quarantine.files.values(), ...store.files.values()])
      expect(bytes.equals(original)).toBe(false);
    const v = await versionRow(file.versionId);
    const kept = store.files.get(v.object_key)!;
    expect(sha(kept)).toBe(v.sha256);
    expect(Number(v.size_bytes)).toBe(kept.length);
    expect(v.sha256).not.toBe(sha(original));
    const picture = decodeImage(kept);
    expect(boxIsBlack(picture, card.words[0]!.box)).toBe(true);
    expect(boxIsBlack(picture, card.words[1]!.box)).toBe(true);
    expect(boxHasWhite(picture, card.words[2]!.box)).toBe(true);
    // The intent declares what was stored, and it is served like any clean file.
    const intent = (
      await env.admin.query('select sha256, size_bytes, status from app.upload_intent where id = $1', [
        file.intentId,
      ])
    ).rows[0]!;
    expect(intent).toMatchObject({ sha256: v.sha256, status: 'COMPLETED' });
    expect(
      (await request(staff()).post(`/v1/document-versions/${file.versionId}/view-url`).send({})).status,
    ).toBe(200);
    expect(vision.calls).toHaveLength(0);
  });

  it('TEST-DOC-071 a PDF Aadhaar card is refused when the intent is asked for, before any byte is sent; the answer says why, and no intent exists', async () => {
    const checklistItem = await item('AADHAAR_MASKED');
    const pdf = Buffer.from('%PDF-1.4 synthetic aadhaar card pdf');
    const res = await issue(checklistItem, pdf, 'application/pdf');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0]).toMatchObject({ field: 'mimeType', issue: 'AADHAAR_PDF_NOT_ACCEPTED' });
    expect(
      (
        await env.admin.query(
          'select count(*)::int as n from app.upload_intent where checklist_item_id = $1',
          [checklistItem],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('TEST-DOC-072 a card whose number cannot be found is refused with AADHAAR_MASKING_FAILED, nothing is stored anywhere, and the same link takes a better photo', async () => {
    const before = [quarantine.files.size, store.files.size];
    engine = blind;
    const checklistItem = await item('AADHAAR_MASKED');
    const intent = await issue(checklistItem, original, 'image/jpeg');
    const refused = await put(intent.body.url, original, 'image/jpeg');
    expect(refused.status).toBe(422);
    expect(refused.body.error.details[0]).toMatchObject({
      field: 'file',
      issue: 'AADHAAR_MASKING_FAILED',
      meta: { reason: 'NUMBER_NOT_FOUND' },
    });
    expect(JSON.stringify(refused.body)).not.toMatch(/\d{4}/);
    expect([quarantine.files.size, store.files.size]).toEqual(before);
    const row = (
      await env.admin.query('select status, object_key from app.upload_intent where id = $1', [
        intent.body.uploadIntentId,
      ])
    ).rows[0]!;
    expect(row).toMatchObject({ status: 'PENDING', object_key: null });
    // A clearer photo through the same link is covered and accepted.
    engine = readsWhatIsNotPainted(card.words);
    expect((await put(intent.body.url, original, 'image/jpeg')).status).toBe(204);
  });

  it('TEST-DOC-073 an infected Aadhaar upload is refused outright and kept nowhere, because a held copy would be unmasked; a masker that is down refuses too', async () => {
    const before = [quarantine.files.size, store.files.size];
    engine = readsWhatIsNotPainted(card.words);
    const dirty = Buffer.concat([original, Buffer.from(EICAR)]);
    const checklistItem = await item('AADHAAR_MASKED');
    const intent = await issue(checklistItem, dirty, 'image/jpeg');
    const refused = await put(intent.body.url, dirty, 'image/jpeg');
    expect(refused.status).toBe(422);
    expect(refused.body.error.details[0]).toMatchObject({ field: 'file', issue: 'SCAN_FAILED' });
    expect([quarantine.files.size, store.files.size]).toEqual(before);
    engine = {
      words: async () => {
        throw new Error('engine down 123456789012');
      },
    };
    const second = await issue(await item('AADHAAR_MASKED'), original, 'image/jpeg');
    const down = await put(second.body.url, original, 'image/jpeg');
    expect(down.status).toBe(422);
    expect(down.body.error.details[0]).toMatchObject({
      issue: 'AADHAAR_MASKING_FAILED',
      meta: { reason: 'ENGINE_UNAVAILABLE' },
    });
    expect(JSON.stringify(down.body)).not.toContain('123456789012');
    expect([quarantine.files.size, store.files.size]).toEqual(before);
  });
});

describe('P4-07 scanning a stored file again', () => {
  it('TEST-DOC-080 a clean file found infected becomes unusable at once (and loses what was read from it), and the item is asked for again; passing the next scan makes it usable again, on a new key, with both moves in the audit trail', async () => {
    const file = await upload('PAN_CARD', PNG);
    expect((await extract(file.versionId)).status).toBe(200);
    const first = await versionRow(file.versionId);
    // A staff upload that scans clean is accepted by rule (2026-12-15).
    expect((await itemStatus(file.checklistItem)).status).toBe('ACCEPTED');
    expect((await versionRow(file.versionId)).review_status).toBe('ACCEPTED');

    clamd.mode = 'FOUND';
    const infected = await rescan(file.versionId);
    expect(infected.status, JSON.stringify(infected.body)).toBe(200);
    expect(infected.body.scanStatus).toBe('INFECTED');
    expect(infected.body.extracted).toBeNull();
    expect(await itemStatus(file.checklistItem)).toMatchObject({
      status: 'REJECTED',
      reject_reason: 'OTHER',
    });
    expect((await versionRow(file.versionId)).object_key).toBe(first.object_key);
    // The acceptance goes with the file's standing: a file that passes again waits for a person.
    expect((await versionRow(file.versionId)).review_status).toBe('PENDING');
    expect(
      (await request(staff()).post(`/v1/document-versions/${file.versionId}/download-url`).send({})).status,
    ).toBe(409);
    expect((await extract(file.versionId)).status).toBe(409);

    clamd.mode = 'EICAR';
    const clean = await rescan(file.versionId);
    expect(clean.body.scanStatus).toBe('CLEAN');
    const second = await versionRow(file.versionId);
    expect(second.object_key).not.toBe(first.object_key);
    expect(store.files.has(second.object_key)).toBe(true);
    expect(sha(store.files.get(second.object_key)!)).toBe(second.sha256);
    expect(await itemStatus(file.checklistItem)).toMatchObject({ status: 'SUBMITTED', reject_reason: null });
    expect(
      (await request(staff()).post(`/v1/document-versions/${file.versionId}/view-url`).send({})).status,
    ).toBe(200);
    expect(await audit('document.rescanned', file.versionId)).toEqual([
      { from: 'CLEAN', to: 'INFECTED', changed: true },
      { from: 'INFECTED', to: 'CLEAN', changed: true },
    ]);
    const events = (
      await env.admin.query(
        `select payload->>'scanStatus' as s from outbox_event where event_type = 'document.scanned' and payload->>'versionId' = $1 order by created_at, id`,
        [file.versionId],
      )
    ).rows.map((r) => r.s);
    expect(events).toEqual(['CLEAN', 'INFECTED', 'CLEAN']);
  });

  it('TEST-DOC-081 a file that is still infected stays where it was, with the scan recorded; a scanner that does not answer changes nothing and says so; the same request twice scans once', async () => {
    const infected = await upload('OTHER', Buffer.concat([PNG, Buffer.from(EICAR)]));
    const before = await versionRow(infected.versionId);
    const k = key('twice');
    const first = await rescan(infected.versionId, k);
    const again = await rescan(infected.versionId, k);
    expect(first.body.scanStatus).toBe('INFECTED');
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await audit('document.rescanned', infected.versionId)).toEqual([
      { from: 'INFECTED', to: 'INFECTED', changed: false },
    ]);
    expect((await versionRow(infected.versionId)).object_key).toBe(before.object_key);

    clamd.mode = 'DOWN';
    const down = await rescan(infected.versionId);
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    clamd.mode = 'EICAR';
    expect((await versionRow(infected.versionId)).scan_status).toBe('INFECTED');
    expect(await audit('document.rescanned', infected.versionId)).toHaveLength(1);
  });

  it("TEST-DOC-082 a re-scan needs document.upload and the application in scope; another tenant's version is a 404; a purged or altered file is not scanned", async () => {
    const file = await upload('OTHER', PNG);
    expect((await rescan(file.versionId, key('v'), ['document.view'])).status).toBe(403);
    expect(
      (
        await request(staff(STAFF, env.B))
          .post(`/v1/document-versions/${file.versionId}/rescan`)
          .set('Idempotency-Key', key('b'))
          .send({})
      ).status,
    ).toBe(404);
    expect(
      (
        await request(staff())
          .post('/v1/document-versions/dvr_does_not_exist/rescan')
          .set('Idempotency-Key', key('x'))
          .send({})
      ).status,
    ).toBe(404);
    expect(
      (await request(staff()).post(`/v1/document-versions/${file.versionId}/rescan`).send({})).status,
    ).toBe(400);
    expect(await audit('document.rescanned', file.versionId)).toEqual([]);
    // Altered bytes (the stored file no longer matches its hash) are refused rather than judged.
    const row = await versionRow(file.versionId);
    store.files.set(row.object_key, Buffer.concat([PNG, Buffer.from('tampered')]));
    const altered = await rescan(file.versionId);
    expect(altered.status).toBe(409);
    expect(altered.body.error.code).toBe('INVALID_STATE');
    store.files.set(row.object_key, PNG);
    await env.admin.query('update app.document_version set purged_at = now() where id = $1', [
      file.versionId,
    ]);
    expect((await rescan(file.versionId)).status).toBe(409);
  });
});

describe('P4-07 nothing sensitive is left behind', () => {
  it('TEST-DOC-090 over everything this run wrote (logs, audit, outbox, jobs, extracted fields), no full PAN, date of birth, Aadhaar digits, OCR text or key appears', async () => {
    const card = drawLines([['1234', '5678', '9012']]);
    engine = readsWhatIsNotPainted(card.words);
    const aadhaar = await upload('AADHAAR_MASKED', encodeJpeg(card.raster), 'image/jpeg');
    const pan = await upload('PAN_CARD', PNG);
    await extract(pan.versionId);
    await rescan(pan.versionId);
    await rescan(aadhaar.versionId);
    const rows = JSON.stringify({
      audit: (
        await env.admin.query(
          `select action, entity_id, before, after from app.audit_event where action like 'document.%'`,
        )
      ).rows,
      outbox: (
        await env.admin.query(
          `select event_type, payload from outbox_event where event_type like 'document.%'`,
        )
      ).rows,
      jobs: (
        await env.admin.query(`select payload from job_queue where job_type = $1`, [DOCUMENT_EXTRACT_JOB])
      ).rows,
      versions: (
        await env.admin.query(`select extracted from app.document_version where extracted is not null`)
      ).rows,
      intents: (await env.admin.query(`select file_name, object_key from app.upload_intent`)).rows,
    });
    const forbidden = [
      'ABCDE1234F',
      '01/01/1990',
      'Date of Birth',
      'RAMESH',
      'INCOME TAX',
      '123456789012',
      '1234 5678 9012',
      KEY,
    ];
    for (const text of forbidden) {
      expect(rows, `stored: ${text}`).not.toContain(text);
      for (const line of logged) expect(line, `logged: ${text}`).not.toContain(text);
    }
  });
});

describe('P4-07 the customer upload link covers an Aadhaar card too', () => {
  const card = drawLines([['1234', '5678', '9012']]);
  const original = encodeJpeg(card.raster);
  const saved = new Map<string, Buffer>();
  const storage = {
    save: async (tenantId: string, docId: string, buffer: Buffer) => {
      saved.set(`${tenantId}/${docId}`, buffer);
      return { storagePath: `${tenantId}/${docId}`, sha256Hash: sha(buffer), fileSizeBytes: buffer.length };
    },
    get: async (tenantId: string, storagePath: string) => saved.get(storagePath) ?? null,
    delete: async (tenantId: string, storagePath: string) => saved.delete(storagePath),
  };
  const sharing = () =>
    new DocumentSharingService(
      env.deps,
      storage,
      new ClamAvFileScanner('127.0.0.1', clamd.port, undefined, 5_000),
    );
  const sessionFor = (linkId: string, tenantId: string) =>
    (sharing() as unknown as { generateSessionToken(l: string, t: string): string }).generateSessionToken(
      linkId,
      tenantId,
    );

  async function link(checklistItemId: string): Promise<string> {
    const id = `upl_di_${Math.random().toString(36).slice(2, 10)}`;
    await env.admin.query(
      `insert into app.upload_link (id, tenant_id, application_id, token_hash, items, expires_at, otp_required, max_uses, uses, created_by, updated_by)
       values ($1, $2, $3, $4, $5, now() + interval '2 days', false, 5, 0, $6, $6)`,
      [id, env.A.tenantId, APP, `hash_${id}`, [checklistItemId], env.A.userIds[0]],
    );
    return id;
  }

  it('TEST-DOC-074 a customer who sends an Aadhaar photo through an upload link has it covered before it is saved: the original is never written, and the saved copy is the covered one', async () => {
    engine = readsWhatIsNotPainted(card.words);
    const checklistItem = await item('AADHAAR_MASKED');
    const linkId = await link(checklistItem);
    const res = await sharing().uploadPublicFile(
      'token',
      sessionFor(linkId, env.A.tenantId),
      checklistItem,
      original,
      'aadhaar.jpg',
      'image/jpeg',
    );
    expect(res.status).toBe('SUBMITTED');
    expect([...saved.values()].some((b) => b.equals(original))).toBe(false);
    const kept = saved.get(`${env.A.tenantId}/${res.documentId}`)!;
    const picture = decodeImage(kept);
    expect(boxIsBlack(picture, card.words[0]!.box)).toBe(true);
    expect(boxIsBlack(picture, card.words[1]!.box)).toBe(true);
    expect(boxHasWhite(picture, card.words[2]!.box)).toBe(true);
    const row = (
      await env.admin.query('select sha256_hash, file_size_bytes from app.uploaded_document where id = $1', [
        res.documentId,
      ])
    ).rows[0]!;
    expect(row.sha256_hash).toBe(sha(kept));
    expect(Number(row.file_size_bytes)).toBe(kept.length);
    expect(vision.calls).toHaveLength(0);
  });

  it('TEST-DOC-075 through an upload link a PDF, a photo whose number cannot be found, an infected file and a down engine are all refused, and nothing is saved or counted', async () => {
    const checklistItem = await item('AADHAAR_MASKED');
    const linkId = await link(checklistItem);
    const session = sessionFor(linkId, env.A.tenantId);
    const attempt = (bytes: Buffer, mime: string) =>
      sharing().uploadPublicFile('token', session, checklistItem, bytes, 'aadhaar', mime);
    const before = saved.size;
    await expect(
      attempt(Buffer.from('%PDF-1.4 synthetic aadhaar card pdf'), 'application/pdf'),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ issue: 'AADHAAR_MASKING_FAILED', meta: { reason: 'NOT_AN_IMAGE' } }],
    });
    engine = blind;
    await expect(attempt(original, 'image/jpeg')).rejects.toMatchObject({
      details: [{ issue: 'AADHAAR_MASKING_FAILED', meta: { reason: 'NUMBER_NOT_FOUND' } }],
    });
    engine = readsWhatIsNotPainted(card.words);
    await expect(attempt(Buffer.concat([original, Buffer.from(EICAR)]), 'image/jpeg')).rejects.toMatchObject({
      details: [{ issue: 'SCAN_FAILED' }],
    });
    engine = {
      words: async () => {
        throw new Error('engine down');
      },
    };
    await expect(attempt(original, 'image/jpeg')).rejects.toMatchObject({
      details: [{ issue: 'AADHAAR_MASKING_FAILED', meta: { reason: 'ENGINE_UNAVAILABLE' } }],
    });
    expect(saved.size).toBe(before);
    expect(
      (await env.admin.query('select uses from app.upload_link where id = $1', [linkId])).rows[0].uses,
    ).toBe(0);
    expect(
      (
        await env.admin.query(
          'select count(*)::int as n from app.uploaded_document where upload_link_id = $1',
          [linkId],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('TEST-DOC-076 a document that is not an Aadhaar card goes through an upload link as before (control), and without a masking port every Aadhaar upload by link is refused', async () => {
    const pan = await item('PAN_CARD');
    const panBytes = encodePng(drawLines([['ABCDE']]).raster);
    const ok = await sharing().uploadPublicFile(
      'token',
      sessionFor(await link(pan), env.A.tenantId),
      pan,
      panBytes,
      'pan.png',
      'image/png',
    );
    expect(saved.get(`${env.A.tenantId}/${ok.documentId}`)!.equals(panBytes)).toBe(true);
    const aadhaar = await item('AADHAAR_MASKED');
    const without = new DocumentSharingService(
      { ...env.deps, aadhaarMasker: undefined },
      storage,
      new ClamAvFileScanner('127.0.0.1', clamd.port, undefined, 5_000),
    );
    const token = (
      without as unknown as { generateSessionToken(l: string, t: string): string }
    ).generateSessionToken(await link(aadhaar), env.A.tenantId);
    await expect(
      without.uploadPublicFile('token', token, aadhaar, original, 'aadhaar.jpg', 'image/jpeg'),
    ).rejects.toMatchObject({ details: [{ meta: { reason: 'ENGINE_UNAVAILABLE' } }] });
  });
});

describe('P4-07 a document pulled from DigiLocker', () => {
  const DL_PDF = Buffer.from('%PDF-1.4 synthetic pan card issued through digilocker');
  const grantConsent = () =>
    env.admin.query(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, purpose_target, notice_version, channel, captured_by, captured_at)
       values ('cns_di_dl', $1, 'CUSTOMER', $2, 'VERIFICATION_CHECK', 'DIGILOCKER', 'N-2026.1', 'IN_PERSON', $3, now())`,
      [env.A.tenantId, CUST, env.A.userIds[0]],
    );
  const pull = (
    checklistItemId: string,
    over: Record<string, unknown> = {},
    perms: PermissionCode[] = STAFF,
    idempotency = key('pull'),
  ) =>
    request(staff(perms))
      .post(`/v1/applications/${APP}/documents/digilocker-pulls`)
      .set('Idempotency-Key', idempotency)
      .send({
        checklistItemId,
        documentTypeCode: 'PAN_CARD',
        documentUri: DL_URI,
        authorizationRef: DL_TOKEN,
        ...over,
      });
  const versionsOf = async (checklistItemId: string) =>
    (
      await env.admin.query(
        `select v.* from app.document_version v join app.document d on d.id = v.document_id where d.checklist_item_id = $1 order by v.version_no`,
        [checklistItemId],
      )
    ).rows;
  const statusOf = async (checklistItemId: string) =>
    (await env.admin.query('select status from app.checklist_item where id = $1', [checklistItemId])).rows[0]
      .status;
  const storesSize = () => [quarantine.files.size, store.files.size];

  it('TEST-DOC-121 nothing is fetched while a rule is not met: an Aadhaar card, a type that does not match the item, an item that is not on the application, a customer who has not agreed, and a caller without the permission', async () => {
    digi.reply = { status: 200, bytes: DL_PDF };
    const before = storesSize();
    const aadhaar = await item('AADHAAR_MASKED');
    const refusedAadhaar = await pull(aadhaar, { documentTypeCode: 'AADHAAR_MASKED' });
    expect(refusedAadhaar.status).toBe(422);
    expect(refusedAadhaar.body.error.details[0]).toMatchObject({
      field: 'documentTypeCode',
      issue: 'AADHAAR_NOT_PULLED',
    });
    // An Aadhaar item is refused even when the caller names another type for it.
    expect((await pull(aadhaar)).body.error.details[0]).toMatchObject({ issue: 'AADHAAR_NOT_PULLED' });
    const pan = await item('PAN_CARD');
    const mismatch = await pull(pan, { documentTypeCode: 'BANK_STATEMENT' });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.details[0]).toMatchObject({ issue: 'DOES_NOT_MATCH_ITEM' });
    expect((await pull('chk_does_not_exist')).status).toBe(404);
    // No live consent yet.
    const noConsent = await pull(pan);
    expect(noConsent.status).toBe(422);
    expect(noConsent.body.error.code).toBe('CONSENT_REQUIRED');
    // Without document.upload.
    await grantConsent();
    const forbidden = await pull(pan, {}, ['document.view', 'application.read']);
    expect(forbidden.status).toBe(403);
    // Without an Idempotency-Key.
    const noKey = await request(staff()).post(`/v1/applications/${APP}/documents/digilocker-pulls`).send({
      checklistItemId: pan,
      documentTypeCode: 'PAN_CARD',
      documentUri: DL_URI,
      authorizationRef: DL_TOKEN,
    });
    expect(noKey.status).toBe(400);
    // A body that is not well formed: the reference is checked before anything is sent.
    expect((await pull(pan, { documentUri: '../../x' })).status).toBe(422);
    expect((await pull(pan, { authorizationRef: 'short' })).status).toBe(422);
    expect(digi.calls).toHaveLength(0);
    expect(storesSize()).toEqual(before);
    expect(await versionsOf(pan)).toHaveLength(0);
    expect(await statusOf(pan)).toBe('PENDING');
    for (const res of [refusedAadhaar, mismatch, noConsent, forbidden]) {
      expect(JSON.stringify(res.body)).not.toContain(DL_TOKEN);
      expect(JSON.stringify(res.body)).not.toContain(DL_URI);
    }
  });

  it('TEST-DOC-122 a clean document is stored like an upload: scanned, kept, served, and it submits the checklist item; the token went to DigiLocker once, in a header', async () => {
    digi.reply = { status: 200, bytes: DL_PDF };
    const pan = await item('PAN_CARD');
    const res = await pull(pan);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ scanStatus: 'CLEAN', extracted: null });
    const rows = await versionsOf(pan);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: res.body.id,
      scan_status: 'CLEAN',
      uploaded_via: 'STAFF',
      sha256: sha(DL_PDF),
      detected_mime: 'application/pdf',
    });
    expect(Number(rows[0].size_bytes)).toBe(DL_PDF.length);
    expect(store.files.get(rows[0].object_key)!.equals(DL_PDF)).toBe(true);
    expect(await statusOf(pan)).toBe('SUBMITTED');
    // It is an ordinary clean document from here: it can be viewed.
    expect(
      (await request(staff()).post(`/v1/document-versions/${res.body.id}/view-url`).send({})).status,
    ).toBe(200);
    // One GET to DigiLocker, the token in a header only.
    expect(digi.calls).toHaveLength(1);
    expect(digi.calls[0]!.url).toBe(`https://digilocker.example.test/public/oauth2/1/file/${DL_URI}`);
    expect(digi.calls[0]!.url).not.toContain(DL_TOKEN);
    expect(digi.calls[0]!.headers.authorization).toBe(`Bearer ${DL_TOKEN}`);
    // The trail says where it came from, with the provider and without the reference.
    const trail = (
      await env.admin.query(
        `select action, after from app.audit_event where entity_type = 'DOCUMENT' and entity_id = $1`,
        [rows[0].document_id],
      )
    ).rows;
    expect(trail.find((r) => r.action === 'document.uploaded')?.after).toMatchObject({
      origin: 'DIGILOCKER',
      scanStatus: 'CLEAN',
    });
    expect(trail.find((r) => r.action === 'document.digilocker_pulled')?.after).toMatchObject({
      provider: 'DIGILOCKER',
      documentTypeCode: 'PAN_CARD',
      scanStatus: 'CLEAN',
    });
    const events = (
      await env.admin.query('select event_type from app.outbox_event where subject_id = $1', [
        rows[0].document_id,
      ])
    ).rows.map((r) => r.event_type);
    expect(events).toEqual(expect.arrayContaining(['document.uploaded', 'document.scanned']));
  });

  it('TEST-DOC-123 a file that is not clean is held exactly like an infected upload: kept only in quarantine, never served, and it does not submit the item', async () => {
    digi.reply = { status: 200, bytes: Buffer.concat([DL_PDF, Buffer.from(EICAR)]) };
    const pan = await item('PAN_CARD');
    const quarantineBefore = quarantine.files.size;
    const storeBefore = store.files.size;
    const res = await pull(pan);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.scanStatus).toBe('INFECTED');
    const [row] = await versionsOf(pan);
    expect(row.scan_status).toBe('INFECTED');
    expect(quarantine.files.size).toBe(quarantineBefore + 1);
    expect(store.files.size).toBe(storeBefore);
    expect(quarantine.files.has(row.object_key)).toBe(true);
    expect(await statusOf(pan)).toBe('PENDING');
    expect(
      (await request(staff()).post(`/v1/document-versions/${res.body.id}/view-url`).send({})).status,
    ).toBe(409);
  });

  it('TEST-DOC-124 every answer of DigiLocker that is not a usable file stores nothing, leaves the item as it was, and says why without echoing the token or the reference', async () => {
    type Reply = typeof digi.reply;
    const cases: Array<[Reply, number, string, string | null]> = [
      [{ status: 401 }, 422, 'VALIDATION_ERROR', 'AUTHORISATION_REJECTED'],
      [{ status: 404 }, 422, 'VALIDATION_ERROR', 'DOCUMENT_NOT_FOUND'],
      [{ status: 429 }, 429, 'RATE_LIMITED', null],
      [{ status: 503 }, 503, 'DEPENDENCY_UNAVAILABLE', null],
      [{ status: 200, type: 'application/xml' }, 503, 'DEPENDENCY_UNAVAILABLE', null],
      [new Error(`socket closed ${DL_TOKEN}`), 503, 'DEPENDENCY_UNAVAILABLE', null],
    ];
    const before = storesSize();
    for (const [reply, status, code, issue] of cases) {
      digi.reply = reply;
      digi.calls = [];
      const pan = await item('PAN_CARD');
      const res = await pull(pan);
      expect(res.status, JSON.stringify(res.body)).toBe(status);
      expect(res.body.error.code).toBe(code);
      if (issue) expect(res.body.error.details[0].issue).toBe(issue);
      expect(JSON.stringify(res.body)).not.toContain(DL_TOKEN);
      expect(JSON.stringify(res.body)).not.toContain(DL_URI);
      expect(await versionsOf(pan)).toHaveLength(0);
      expect(await statusOf(pan)).toBe('PENDING');
      expect(storesSize()).toEqual(before);
    }
  });

  it('TEST-DOC-125 it fails closed: without an active DigiLocker connection, or with a malware scanner that does not answer, nothing is fetched', async () => {
    digi.reply = { status: 200, bytes: DL_PDF };
    const pan = await item('PAN_CARD');
    const connection = (status: string) =>
      env.admin.query(
        `update app.integration_connection set status = $2 where tenant_id = $1 and provider = 'DIGILOCKER'`,
        [env.A.tenantId, status],
      );
    await connection('INACTIVE');
    const off = await pull(pan);
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    await connection('ACTIVE');
    clamd.mode = 'DOWN';
    const noScanner = await pull(pan);
    expect(noScanner.status).toBe(503);
    expect(noScanner.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    clamd.mode = 'EICAR';
    expect(digi.calls).toHaveLength(0);
    expect(await versionsOf(pan)).toHaveLength(0);
    // Both restored: the same request now works.
    expect((await pull(pan)).status).toBe(201);
  });

  it('TEST-DOC-126 the same request twice fetches once; the same key for another request is refused; a second pull becomes version 2 and supersedes the first', async () => {
    digi.reply = { status: 200, bytes: DL_PDF };
    const pan = await item('PAN_CARD');
    const idempotency = key('pull-twice');
    const first = await pull(pan, {}, STAFF, idempotency);
    const again = await pull(pan, {}, STAFF, idempotency);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(first.body.id);
    expect(digi.calls).toHaveLength(1);
    expect(await versionsOf(pan)).toHaveLength(1);
    const other = await pull(pan, { documentUri: 'in.gov.pan-PANCR-another0002' }, STAFF, idempotency);
    expect(other.status).toBe(422);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(digi.calls).toHaveLength(1);
    const second = await pull(pan);
    expect(second.status).toBe(201);
    const versions = await versionsOf(pan);
    expect(versions.map((v) => v.version_no)).toEqual([1, 2]);
    expect(versions[0].review_status).toBe('SUPERSEDED');
  });

  it("TEST-DOC-127 another tenant's call is a 404 and DigiLocker is never asked", async () => {
    digi.reply = { status: 200, bytes: DL_PDF };
    const pan = await item('PAN_CARD');
    const res = await request(staff(STAFF, env.B))
      .post(`/v1/applications/${APP}/documents/digilocker-pulls`)
      .set('Idempotency-Key', key('pull-b'))
      .send({
        checklistItemId: pan,
        documentTypeCode: 'PAN_CARD',
        documentUri: DL_URI,
        authorizationRef: DL_TOKEN,
      });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(digi.calls).toHaveLength(0);
    expect(await versionsOf(pan)).toHaveLength(0);
  });

  it("TEST-DOC-128 the customer's authorisation and the document reference are in no log, audit event, outbox event, job or idempotency record", async () => {
    const dumps: string[] = [];
    for (const table of ['app.audit_event', 'app.outbox_event', 'app.idempotency_key', 'app.job_queue']) {
      const found = await env.admin.query(`select to_jsonb(t)::text as t from ${table} t`);
      dumps.push(...found.rows.map((r) => String(r.t)));
    }
    expect(dumps.length).toBeGreaterThan(0);
    for (const text of [...dumps, ...logged]) {
      expect(text).not.toContain(DL_TOKEN);
      expect(text).not.toContain(DL_URI);
    }
  });
});
