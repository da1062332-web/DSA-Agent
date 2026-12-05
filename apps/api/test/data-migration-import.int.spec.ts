// F-02 import of a DSA's existing data, against a real database (migration 0149) with the production wiring. Synthetic data only.
//
// Workflow: partners from the template → applications for customers already in the CRM → lender cases on those applications → opening
// balances owed to the partners. Each is previewed (error per row, nothing written) and committed; the same file again changes nothing;
// nothing is sent; the DSA owner can undo within 24 hours, and undo keeps whatever somebody has changed or built on since.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeMobileHash } from '../src/modules/crm/customers/normalizer';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

let env: IsolationEnv;
const RUN: PermissionCode[] = ['import.run', 'connector.read'];
const OWNER: PermissionCode[] = [...RUN, 'import.undo'];

const csv = (rows: string[][]) => rows.map((r) => r.join(',')).join('\n') + '\n';
const PARTNER_HEAD = [
  'partnerCode',
  'connectorType',
  'legalName',
  'contactPerson',
  'mobile',
  'email',
  'pan',
  'gstin',
];
const partnerRow = (n: number, pan: string) => [
  `P-${n}`,
  'INDIVIDUAL',
  `Synthetic Partner ${n}`,
  'Synthetic Person',
  `98765${String(n).padStart(5, '0')}`,
  `partner${n}@example.com`,
  pan,
  '',
];

async function upload(codes: PermissionCode[], targetEntity: string, content: string) {
  const res = await request(env.appAs(env.A, codes))
    .post('/v1/imports')
    .set('Idempotency-Key', `idem-${Math.random()}`)
    .send({
      targetEntity,
      fileFormat: 'CSV',
      filename: `${targetEntity}.csv`,
      contentBase64: Buffer.from(content).toString('base64'),
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}
const preview = (codes: PermissionCode[], id: string) =>
  request(env.appAs(env.A, codes)).post(`/v1/imports/${id}/validate`).send({});
const commit = (codes: PermissionCode[], id: string) =>
  request(env.appAs(env.A, codes)).post(`/v1/imports/${id}/commit`).send({});
const undo = (codes: PermissionCode[], id: string) =>
  request(env.appAs(env.A, codes)).post(`/v1/imports/${id}/rollback`).send({ reason: 'Synthetic test undo' });
const count = async (sql: string, args: unknown[] = []) =>
  Number((await env.admin.query(sql, args)).rows[0].n);

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const u = a.userIds[0];
  const q = (text: string, args: unknown[]) => env.admin.query(text, args);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ('cust_mig_a1', $1, 'INDIVIDUAL', 'Synthetic Borrower', $2, $3, $3)`,
    [a.tenantId, a.branchId, u],
  );
  await q(
    `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by)
     values ('ccp_mig_a1', $1, 'cust_mig_a1', 'MOBILE', '+919876509101', $2, true, $3)`,
    [a.tenantId, computeMobileHash(a.tenantId, '+919876509101'), u],
  );
  await q(
    `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ('lnd_mig_a1', $1, 'Synthetic Bank', 'BANK', $2, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.loan_product (id, tenant_id, lender_id, name, category, applicant_types, secured, status, created_by, updated_by)
     values ('prd_mig_a1', $1, 'lnd_mig_a1', 'Synthetic PL', 'PL', '{SALARIED}', false, 'ACTIVE', $2, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.loan_product_version (id, tenant_id, product_id, version_no, effective_from, amount_min, amount_max,
                                           currency, tenure_min_months, tenure_max_months, created_by)
     values ('prv_mig_a1', $1, 'prd_mig_a1', 1, '2026-01-01T00:00:00Z', 50000, 1000000, 'INR', 12, 60, $2)`,
    [a.tenantId, u],
  );
  await q(
    `insert into app.empanelment (id, tenant_id, organisation_id, lender_id, dsa_code, valid_range, permitted_categories,
                                  status, created_by, updated_by)
     values ('emp_mig_a1', $1, $2, 'lnd_mig_a1', 'DSA-SB-01', daterange(current_date - 30, current_date + 365), array['PL'],
             'ACTIVE', $3, $3)`,
    [a.tenantId, a.orgId, u],
  );
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('F-02 import of a DSA existing data', () => {
  let partnerBatch = '';

  it('TEST-F02-INT-01 partners: the preview shows an error per row and writes nothing; the commit creates only the valid rows', async () => {
    const file = csv([
      PARTNER_HEAD,
      partnerRow(1, 'AAAPA1234A'),
      partnerRow(2, 'AAAPA1234B'),
      [
        'P-3',
        'INDIVIDUAL',
        'Synthetic Partner 3',
        'Synthetic Person',
        '12345',
        'p3@example.com',
        'AAAPA1234C',
        '',
      ],
      // A PAN typed into the name column is refused and never echoed back.
      [
        'P-4',
        'INDIVIDUAL',
        'Partner ABCPE1234F',
        'Synthetic Person',
        '9876500004',
        'p4@example.com',
        'AAAPA1234D',
        '',
      ],
    ]);
    partnerBatch = await upload(RUN, 'CONNECTOR', file);
    const before = await count(`select count(*) n from app.connector where tenant_id = $1`, [env.A.tenantId]);

    const p = await preview(RUN, partnerBatch);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body, JSON.stringify(p.body).slice(0, 1500)).toMatchObject({
      totalRows: 4,
      validRows: 2,
      invalidRows: 2,
      alreadyImportedRows: 0,
    });
    expect(p.body.errors.map((e: { rowNumber: number; field: string }) => [e.rowNumber, e.field])).toEqual([
      [4, 'mobile'],
      [5, 'legalName'],
    ]);
    expect(JSON.stringify(p.body)).not.toContain('ABCPE1234F');
    expect(await count(`select count(*) n from app.connector where tenant_id = $1`, [env.A.tenantId])).toBe(
      before,
    );

    const c = await commit(RUN, partnerBatch);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({ status: 'COMPLETED', importedRows: 2, invalidRows: 2 });
    const made = await env.admin.query(
      `select c.status, c.pan_masked, l.source_key from app.import_record_link l join app.connector c on c.id = l.record_id
        where l.batch_id = $1 order by l.source_key`,
      [partnerBatch],
    );
    expect(made.rows.map((r) => r.source_key)).toEqual(['P-1', 'P-2']);
    expect(made.rows.every((r) => r.status === 'DRAFT' && !String(r.pan_masked).includes('1234A'))).toBe(
      true,
    );
  });

  it('TEST-F02-INT-02 the same file imported twice changes nothing', async () => {
    const file = csv([PARTNER_HEAD, partnerRow(1, 'AAAPA1234A'), partnerRow(2, 'AAAPA1234B')]);
    const before = await count(`select count(*) n from app.connector where tenant_id = $1`, [env.A.tenantId]);
    const again = await upload(RUN, 'CONNECTOR', file);
    const p = await preview(RUN, again);
    expect(p.body).toMatchObject({ validRows: 0, invalidRows: 0, alreadyImportedRows: 2 });
    const c = await commit(RUN, again);
    expect(c.body).toMatchObject({ status: 'COMPLETED', importedRows: 0, invalidRows: 0 });
    expect(await count(`select count(*) n from app.connector where tenant_id = $1`, [env.A.tenantId])).toBe(
      before,
    );
  });

  it('TEST-F02-INT-03 applications, lender cases and opening balances resolve their references and send nothing', async () => {
    const outboxBefore = await count(`select count(*) n from app.outbox_event where tenant_id = $1`, [
      env.A.tenantId,
    ]);

    const apps = await upload(
      RUN,
      'APPLICATION',
      csv([
        [
          'applicationRef',
          'customerMobile',
          'productCategory',
          'requestedAmount',
          'applicantType',
          'lenderName',
          'productName',
          'status',
        ],
        ['APP-1', '9876509101', 'PL', '500000', 'SALARIED', 'Synthetic Bank', 'Synthetic PL', 'SUBMITTED'],
        ['APP-2', '9876509999', 'PL', '500000', 'SALARIED', '', '', 'DRAFT'],
      ]),
    );
    const ac = await commit(RUN, apps);
    expect(ac.body).toMatchObject({ status: 'COMPLETED', importedRows: 1, invalidRows: 1 });
    expect(ac.body.errorSummary[0]).toMatchObject({ rowNumber: 3, issue: 'CUSTOMER_NOT_FOUND' });

    const cases = await upload(
      RUN,
      'LENDER_CASE',
      csv([
        ['applicationRef', 'lenderName', 'dsaCode', 'lenderReference', 'status', 'submittedOn'],
        ['APP-1', 'Synthetic Bank', 'DSA-SB-01', 'SB-LN-000001', 'SANCTIONED', '2026-10-01'],
        ['APP-9', 'Synthetic Bank', 'DSA-SB-01', 'SB-LN-000002', 'SUBMITTED', '2026-10-01'],
      ]),
    );
    const cc = await commit(RUN, cases);
    expect(cc.body).toMatchObject({ status: 'COMPLETED', importedRows: 1, invalidRows: 1 });
    const lc = await env.admin.query(
      `select c.status, c.lender_reference, h.status_source, h.reason_text, h.from_status
         from app.lender_case c join app.lender_case_status_history h on h.lender_case_id = c.id
        where c.tenant_id = $1 and c.lender_reference = 'SB-LN-000001'`,
      [env.A.tenantId],
    );
    expect(lc.rows).toEqual([
      {
        status: 'SANCTIONED',
        lender_reference: 'SB-LN-000001',
        status_source: 'SYSTEM',
        reason_text: 'imported',
        from_status: null,
      },
    ]);

    const balances = await upload(
      RUN,
      'OPENING_PAYABLE',
      csv([
        ['reference', 'partnerCode', 'lenderName', 'amount', 'asOfDate'],
        ['OB-1', 'P-1', 'Synthetic Bank', '12500.00', '2026-11-30'],
        ['OB-2', 'P-404', 'Synthetic Bank', '100.00', '2026-11-30'],
      ]),
    );
    const bc = await commit(RUN, balances);
    expect(bc.body).toMatchObject({ status: 'COMPLETED', importedRows: 1, invalidRows: 1 });
    const pay = await env.admin.query(
      `select p.state, p.amount, c.status as calc_status, c.inputs_hash from app.commission_payable p
         join app.commission_calculation c on c.id = p.calculation_id
         join app.import_record_link l on l.record_id = p.id where l.batch_id = $1`,
      [balances],
    );
    expect(pay.rows).toEqual([
      { state: 'ELIGIBLE', amount: '12500.00', calc_status: 'CLOSED', inputs_hash: 'OPENING_BALANCE' },
    ]);

    // Migrated history: no customer message, no routing, no commission run. Nothing was put on the outbox at all.
    expect(
      await count(`select count(*) n from app.outbox_event where tenant_id = $1`, [env.A.tenantId]),
    ).toBe(outboxBefore);
  });

  it('TEST-F02-INT-04 undo is the owner’s, and removes only the records nobody has changed or built on since', async () => {
    expect((await undo(RUN, partnerBatch)).status).toBe(403);

    // Somebody edits partner P-2 after the import: its version moves, so undo keeps it.
    await env.admin.query(
      `update app.connector set contact_person = 'Edited Person'
        where id = (select record_id from app.import_record_link where batch_id = $1 and source_key = 'P-2')`,
      [partnerBatch],
    );
    // Partner P-1 has an opening balance on it now (another batch), so undo cannot remove it either.
    const res = await undo(OWNER, partnerBatch);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      status: 'ROLLED_BACK',
      undoResult: { deleted: 0, changed: 1, inUse: 1, gone: 0 },
    });

    // The lender case batch is untouched: undo deletes the case and its append-only history row.
    const caseBatch = (
      await env.admin.query(
        `select id from app.import_batch where tenant_id = $1 and target_entity = 'LENDER_CASE'`,
        [env.A.tenantId],
      )
    ).rows[0].id as string;
    const u2 = await undo(OWNER, caseBatch);
    expect(u2.body.undoResult).toEqual({ deleted: 1, changed: 0, inUse: 0, gone: 0 });
    expect(
      await count(`select count(*) n from app.lender_case where lender_reference = 'SB-LN-000001'`),
    ).toBe(0);
    expect(
      await count(`select count(*) n from app.import_record_link where batch_id = $1`, [caseBatch]),
    ).toBe(0);

    // A co-applicant on the imported application can still be marked removed (API-APP-006, M-072), and nothing but undo deletes a
    // party (M-164: 0149 had stacked a second guard on application_party that refused the removal).
    const appId = (
      await env.admin.query(
        `select record_id from app.import_record_link where tenant_id = $1 and entity = 'APPLICATION' and source_key = 'APP-1'`,
        [env.A.tenantId],
      )
    ).rows[0].record_id as string;
    const u = env.A.userIds[0];
    await env.admin.query(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ('cust_mig_a2', $1, 'INDIVIDUAL', 'Synthetic Co-applicant', $2, $3, $3)`,
      [env.A.tenantId, env.A.branchId, u],
    );
    await env.admin.query(
      `insert into app.application_party (id, tenant_id, application_id, customer_id, role, party_type, created_by)
       values ('apty_mig_co', $1, $2, 'cust_mig_a2', 'CO_APPLICANT', 'INDIVIDUAL', $3)`,
      [env.A.tenantId, appId, u],
    );
    await env.admin.query(
      `update app.application_party set removed_at = now(), removed_by = $1 where id = 'apty_mig_co'`,
      [u],
    );
    await expect(
      env.admin.query(`delete from app.application_party where id = 'apty_mig_co'`),
    ).rejects.toThrow(/never deleted/);

    // The history tables are still append-only for everything but undo.
    await expect(
      env.admin.query(`delete from app.application_status_history where tenant_id = $1`, [env.A.tenantId]),
    ).rejects.toThrow(/append-only/);

    // Undo of the application batch removes the application with its parties and its status history.
    const appBatch = (
      await env.admin.query(
        `select id from app.import_batch where tenant_id = $1 and target_entity = 'APPLICATION'`,
        [env.A.tenantId],
      )
    ).rows[0].id as string;
    const u3 = await undo(OWNER, appBatch);
    expect(u3.status, JSON.stringify(u3.body)).toBe(200);
    expect(u3.body.undoResult).toEqual({ deleted: 1, changed: 0, inUse: 0, gone: 0 });
    for (const table of ['loan_application', 'application_party', 'application_status_history']) {
      const column = table === 'loan_application' ? 'id' : 'application_id';
      expect(await count(`select count(*) n from app.${table} where ${column} = $1`, [appId])).toBe(0);
    }
  });

  it('TEST-F02-INT-05 a 5,000-row partner preview takes under 15 seconds', async () => {
    const rows = [PARTNER_HEAD];
    for (let i = 0; i < 5000; i++) {
      const n = 10_000 + i;
      const pan = `AAAP${String.fromCharCode(65 + (i % 26))}${String(i).padStart(4, '0')}${String.fromCharCode(65 + (Math.floor(i / 26) % 26))}`;
      rows.push(partnerRow(n, pan));
    }
    const id = await upload(RUN, 'CONNECTOR', csv(rows));
    const started = Date.now();
    const p = await preview(RUN, id);
    const took = Date.now() - started;
    expect(p.status, JSON.stringify(p.body).slice(0, 500)).toBe(200);
    expect(p.body.totalRows).toBe(5000);
    expect(p.body.validRows).toBe(5000);
    expect(took).toBeLessThan(15_000);
  }, 60_000);

  it('TEST-F02-INT-06 migration 0149 verify passes on the migrated database', async () => {
    const verify = readFileSync(
      path.resolve(import.meta.dirname, '../../../tools/sql/0149/verify.sql'),
      'utf8',
    );
    const res = (await env.admin.query(verify)) as unknown as
      | { rows: { check_name: string; result: string }[] }[]
      | { rows: { check_name: string; result: string }[] };
    const rows = Array.isArray(res) ? res[res.length - 1]!.rows : res.rows;
    expect(rows.filter((r) => r.result !== 'PASS')).toEqual([]);
    expect(rows.length).toBe(14);
  });

  it('TEST-F02-INT-07 migration 0164 verify passes: application_party keeps one guard, aware of undo', async () => {
    const verify = readFileSync(
      path.resolve(import.meta.dirname, '../../../tools/sql/0164/verify.sql'),
      'utf8',
    );
    const res = (await env.admin.query(verify)) as unknown as
      | { rows: { check_name: string; result: string }[] }[]
      | { rows: { check_name: string; result: string }[] };
    const rows = Array.isArray(res) ? res[res.length - 1]!.rows : res.rows;
    expect(rows.filter((r) => r.result !== 'PASS')).toEqual([]);
    expect(rows.length).toBe(3);
  });
});
