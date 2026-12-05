// TEST-SEC-001 cases for F-02 import of a DSA's existing data (IMP-POST-IMPORTS-BY-ID-VALIDATE, and undo through
// IMP-POST-IMPORTS-BY-ID-ROLLBACK). Tenant B holds every import permission and still finds tenant A's batch unknown, cannot preview
// or undo it, and an import in B never resolves a reference to a partner A imported.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const codes: PermissionCode[] = [...ALL_ADMIN, 'import.run', 'import.read', 'import.undo', 'connector.read'];
const csv = (rows: string[][]) => rows.map((r) => r.join(',')).join('\n') + '\n';
let batchA = '';

async function upload(tenant: IsolationEnv['A'], targetEntity: string, content: string) {
  const res = await request(env.appAs(tenant, codes))
    .post('/v1/imports')
    .send({
      targetEntity,
      fileFormat: 'CSV',
      filename: 'f.csv',
      contentBase64: Buffer.from(content).toString('base64'),
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

beforeAll(async () => {
  env = await startIsolationEnv();
  batchA = await upload(
    env.A,
    'CONNECTOR',
    csv([
      ['partnerCode', 'connectorType', 'legalName', 'contactPerson', 'mobile', 'email', 'pan'],
      [
        'P-ISO-1',
        'INDIVIDUAL',
        'Synthetic Iso Partner',
        'Synthetic Person',
        '9876500901',
        'iso1@example.com',
        'AAAPI1234A',
      ],
    ]),
  );
  const committed = await request(env.appAs(env.A, codes)).post(`/v1/imports/${batchA}/commit`).send({});
  expect(committed.body.importedRows).toBe(1);
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 import of existing data: tenants never cross', () => {
  it('IMP-POST-IMPORTS-BY-ID-VALIDATE: tenant B cannot preview tenant A’s batch', async () => {
    const res = await request(env.appAs(env.B, codes)).post(`/v1/imports/${batchA}/validate`).send({});
    expect(res.status).toBe(404);
  });

  it('IMP-POST-IMPORTS-BY-ID-ROLLBACK: tenant B cannot undo tenant A’s batch', async () => {
    const res = await request(env.appAs(env.B, codes))
      .post(`/v1/imports/${batchA}/rollback`)
      .send({ reason: 'cross-tenant probe' });
    expect(res.status).toBe(404);
    const links = await env.admin.query(
      `select count(*)::int n from app.import_record_link where batch_id = $1`,
      [batchA],
    );
    expect(links.rows[0].n).toBe(1);
  });

  it('TEST-SEC-001-F02-03 a partner code imported in tenant A means nothing in tenant B', async () => {
    const id = await upload(
      env.B,
      'OPENING_PAYABLE',
      csv([
        ['reference', 'partnerCode', 'lenderName', 'amount', 'asOfDate'],
        ['OB-ISO-1', 'P-ISO-1', 'Any Lender', '100.00', '2026-11-30'],
      ]),
    );
    const res = await request(env.appAs(env.B, codes)).post(`/v1/imports/${id}/validate`).send({});
    expect(res.status).toBe(200);
    expect(res.body.errors[0]).toMatchObject({ field: 'partnerCode', issue: 'PARTNER_NOT_FOUND' });
  });
});
