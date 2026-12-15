// Connector role gaps (owner decision 2026-12-08, migration 0170) against a real database, with the production wiring:
//  - a relationship manager (connector.read) sees only the connectors it owns, with mobile and e-mail masked;
//  - the compliance officer (connector.read + connector.read_all) sees every connector read-only, masked, and no bank data;
//  - the finance executive (connector.read + connector.bank_change_approve) lists the tenant's connectors, reads bank accounts and approves
//    an account another user added, never its own.
// TEST-CRG. Synthetic data only.
import crypto from 'node:crypto';
import type { PermissionCode, Principal } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const userId = (suffix: string) => `usr_${'0'.repeat(23)}${suffix}`;
const RM_ONE = userId('RG1'); // owns CON_ONE
const RM_TWO = userId('RG2'); // owns CON_TWO
const COMPLIANCE = userId('RG3');
const FINANCE = userId('RG4');
const MANAGER = userId('RG5'); // adds bank accounts
const CON_ONE = 'con_crg_one';
const CON_TWO = 'con_crg_two';
const BRANCH_OTHER = `br_${'0'.repeat(23)}RG1`;
const CON_OTHER_BRANCH = 'con_crg_other_branch'; // owned by RM_ONE, in another branch

const h = (s: string) => crypto.createHash('sha256').update(s).digest();
let seq = 0;
const key = (label: string) => `crg_${label}_${Math.random().toString(36).slice(2, 10)}_${seq++}`;
const grant = (code: PermissionCode) => ({ code, scope: 'TENANT' as const, branchIds: [] });

const as = (overrides: Partial<Principal>) =>
  createApp({
    deps: createProductionDeps(createTxRunner(env.db)),
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        ...overrides,
      }),
    ),
  });

// The three roles, exactly as migration 0170 and the demo seed grant them.
const relationshipManager = (id = RM_ONE) => as({ id, grants: [grant('connector.read')] });
const complianceOfficer = () =>
  as({ id: COMPLIANCE, grants: [grant('connector.read'), grant('connector.read_all')] });
const financeExecutive = () =>
  as({ id: FINANCE, grants: [grant('connector.read'), grant('connector.bank_change_approve')] });
const manager = () =>
  as({
    id: MANAGER,
    grants: [grant('connector.manage'), grant('connector.read'), grant('connector.bank_account_manage')],
  });
const ids = (body: { items: Array<{ id: string }> }) => body.items.map((c) => c.id);

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, primary_branch_id, created_by, updated_by)
     values ($1, $2, 'sub-crg-rm-1', 'rm1@crg.example.com', 'RM One', $3, 'iso', 'iso'),
            ($4, $2, 'sub-crg-rm-2', 'rm2@crg.example.com', 'RM Two', $3, 'iso', 'iso')`,
    [RM_ONE, a.tenantId, a.branchId, RM_TWO],
  );
  await q(
    `insert into app.branch (id, tenant_id, organisation_id, code, name, created_by, updated_by)
     values ($1, $2, $3, 'CRG01', 'Other Branch', 'iso', 'iso')`,
    [BRANCH_OTHER, a.tenantId, a.orgId],
  );
  const connector = (id: string, owner: string, branchId: string, n: number) =>
    q(
      `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                  encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                  created_by, updated_by)
       values ($1, $2, 'INDIVIDUAL', $3, 'Synthetic Contact', $4, $5, $6, $7, $8, $9, 'XXXXX1234X', $10, $11, 'ACTIVE', 'iso', 'iso')`,
      [
        id,
        a.tenantId,
        `Synthetic Role Gap Partner ${n}`,
        `+91987650090${n}`,
        h(`m-${id}`),
        `${id}@crg.example.com`,
        h(`e-${id}`),
        Buffer.from('synthetic'),
        h(`p-${id}`),
        branchId,
        owner,
      ],
    );
  await connector(CON_ONE, RM_ONE, a.branchId, 1);
  await connector(CON_TWO, RM_TWO, a.branchId, 2);
  await connector(CON_OTHER_BRANCH, RM_ONE, BRANCH_OTHER, 3);
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('relationship manager: own connectors only (TEST-CRG-RM)', () => {
  it('TEST-CRG-RM-01 it lists and opens only the connectors it owns, and another manager’s is not found', async () => {
    const list = await request(relationshipManager()).get('/v1/connectors?limit=100');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(ids(list.body)).toEqual(expect.arrayContaining([CON_ONE, CON_OTHER_BRANCH]));
    expect(ids(list.body)).not.toContain(CON_TWO);
    expect((await request(relationshipManager()).get(`/v1/connectors/${CON_ONE}`)).status).toBe(200);
    expect((await request(relationshipManager()).get(`/v1/connectors/${CON_TWO}`)).status).toBe(404);
  });

  it('TEST-CRG-RM-02 it reads the mobile and e-mail masked, and no bank, agreement or edit route opens', async () => {
    const rm = relationshipManager();
    const one = await request(rm).get(`/v1/connectors/${CON_ONE}`);
    expect(one.body.mobileE164).not.toContain('9876500901');
    expect(one.body.email).toMatch(/^.\*\*\*@/);
    expect((await request(rm).get(`/v1/connectors/${CON_ONE}/bank-accounts`)).status).toBe(403);
    expect((await request(rm).get(`/v1/connectors/${CON_ONE}/agreements`)).status).toBe(403);
    expect((await request(rm).get('/v1/attribution-change-requests')).status).toBe(403);
    expect((await request(rm).get(`/v1/connectors/${CON_ONE}/users`)).status).toBe(403);
  });
});

describe('compliance officer: read-only, tenant-wide (TEST-CRG-COMP)', () => {
  it('TEST-CRG-COMP-01 it lists and opens every connector of the tenant, whoever owns it and in whichever branch', async () => {
    const list = await request(complianceOfficer()).get('/v1/connectors?limit=100');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(ids(list.body)).toEqual(expect.arrayContaining([CON_ONE, CON_TWO, CON_OTHER_BRANCH]));
    expect((await request(complianceOfficer()).get(`/v1/connectors/${CON_TWO}`)).status).toBe(200);
    expect((await request(complianceOfficer()).get(`/v1/connectors/${CON_OTHER_BRANCH}`)).status).toBe(200);
  });

  it('TEST-CRG-COMP-02 contacts stay masked, and PAN is the masked form only', async () => {
    const res = await request(complianceOfficer()).get(`/v1/connectors/${CON_TWO}`);
    expect(res.body.mobileE164).not.toContain('9876500902');
    expect(res.body.email).toMatch(/^.\*\*\*@/);
    expect(res.body.panMasked).toBe('XXXXX1234X');
    expect(JSON.stringify(res.body)).not.toMatch(/encryptedPan|panHash/);
  });

  it('TEST-CRG-COMP-03 it has no bank accounts, agreements or portal users, and changes nothing', async () => {
    const c = complianceOfficer();
    expect((await request(c).get(`/v1/connectors/${CON_TWO}/bank-accounts`)).status).toBe(403);
    expect((await request(c).get(`/v1/connectors/${CON_TWO}/agreements`)).status).toBe(403);
    expect((await request(c).get(`/v1/connectors/${CON_TWO}/users`)).status).toBe(403);
    const patch = await request(c)
      .patch(`/v1/connectors/${CON_TWO}`)
      .set('If-Match', '"0"')
      .send({ legalName: 'Renamed By Compliance' });
    expect(patch.status).toBe(403);
    const bank = await request(c)
      .post(`/v1/connectors/${CON_TWO}/bank-accounts`)
      .set('Idempotency-Key', key('comp-bank'))
      .send({
        accountHolderName: 'Synthetic Holder',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      });
    expect(bank.status).toBe(403);
  });

  it('TEST-CRG-COMP-04 read_all at branch scope reaches the branch only', async () => {
    const branchReader = as({
      id: COMPLIANCE,
      grants: [
        { code: 'connector.read', scope: 'BRANCH', branchIds: [env.A.branchId] },
        { code: 'connector.read_all', scope: 'BRANCH', branchIds: [env.A.branchId] },
      ],
    });
    const list = await request(branchReader).get('/v1/connectors?limit=100');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(ids(list.body)).toEqual(expect.arrayContaining([CON_ONE, CON_TWO]));
    // CON_OTHER_BRANCH is outside the branch, and RM_ONE (its owner) is not this caller.
    expect(ids(list.body)).not.toContain(CON_OTHER_BRANCH);
    expect((await request(branchReader).get(`/v1/connectors/${CON_OTHER_BRANCH}`)).status).toBe(404);
  });
});

describe('finance executive: reads connectors and approves bank accounts (TEST-CRG-FIN)', () => {
  const addAccount = async (connectorId: string, as_: ReturnType<typeof manager>, number: string) => {
    const res = await request(as_)
      .post(`/v1/connectors/${connectorId}/bank-accounts`)
      .set('Idempotency-Key', key('bank'))
      .send({ accountHolderName: 'Synthetic Holder', accountNumber: number, ifscCode: 'HDFC0001234' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  };

  it('TEST-CRG-FIN-01 it lists the tenant’s connectors and reads the bank accounts of any, with the number masked', async () => {
    const accountId = await addAccount(CON_TWO, manager(), '210987654321');
    const f = financeExecutive();
    const list = await request(f).get('/v1/connectors?limit=100');
    expect(ids(list.body)).toEqual(expect.arrayContaining([CON_ONE, CON_TWO, CON_OTHER_BRANCH]));
    const accounts = await request(f).get(`/v1/connectors/${CON_TWO}/bank-accounts`);
    expect(accounts.status, JSON.stringify(accounts.body)).toBe(200);
    const row = accounts.body.items.find((a: { id: string }) => a.id === accountId);
    expect(row.status).toBe('PENDING_APPROVAL');
    expect(JSON.stringify(accounts.body)).not.toContain('210987654321');
  });

  it('TEST-CRG-FIN-02 it approves an account another user added, and the connector can then be paid', async () => {
    const accountId = await addAccount(CON_ONE, manager(), '210987654322');
    const res = await request(financeExecutive())
      .post(`/v1/connectors/${CON_ONE}/bank-accounts/${accountId}/approval`)
      .send({ remarks: 'Cancelled cheque matches' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('ACTIVE');
    const row = await env.admin.query(`select approved_by from app.connector_bank_account where id = $1`, [
      accountId,
    ]);
    expect(row.rows[0].approved_by).toBe(FINANCE);
  });

  it('TEST-CRG-FIN-03 it cannot approve an account it added itself (segregation of duties)', async () => {
    // The finance executive can approve but not add: it adds through a login that also holds bank_account_manage.
    const both = as({
      id: FINANCE,
      grants: [
        grant('connector.read'),
        grant('connector.bank_change_approve'),
        grant('connector.bank_account_manage'),
      ],
    });
    const accountId = await addAccount(CON_TWO, both, '210987654323');
    const res = await request(financeExecutive())
      .post(`/v1/connectors/${CON_TWO}/bank-accounts/${accountId}/approval`)
      .send({});
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error.code).toBe('SOD_VIOLATION');
  });

  it('TEST-CRG-FIN-04 it adds no account, edits no connector and reads no agreements', async () => {
    const f = financeExecutive();
    const bank = await request(f)
      .post(`/v1/connectors/${CON_ONE}/bank-accounts`)
      .set('Idempotency-Key', key('fin-bank'))
      .send({
        accountHolderName: 'Synthetic Holder',
        accountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      });
    expect(bank.status).toBe(403);
    expect((await request(f).get(`/v1/connectors/${CON_ONE}/agreements`)).status).toBe(403);
    const patch = await request(f)
      .patch(`/v1/connectors/${CON_ONE}`)
      .set('If-Match', '"0"')
      .send({ legalName: 'Renamed By Finance' });
    expect(patch.status).toBe(403);
  });
});

describe('names on the connector overview (TEST-CRG-NAME)', () => {
  it('TEST-CRG-NAME-02 roleCode lists only the users who hold that role', async () => {
    const list = async (query: string) => {
      const res = await request(relationshipManager()).get(`/v1/users?limit=100${query}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return ((res.body.items ?? res.body.data) as { id: string }[]).map((u) => u.id);
    };
    const held = await env.admin.query(
      `select distinct a.user_id from app.user_role_assignment a join app.role r on r.id = a.role_id
        where a.tenant_id = $1 and r.code = 'ROLE-RM' and a.effective_range @> now()`,
      [env.A.tenantId],
    );
    const rms = held.rows.map((r) => r.user_id as string);
    expect((await list('&roleCode=ROLE-RM')).sort()).toEqual(rms.sort());
    expect((await list('')).length).toBeGreaterThan(rms.length);
    expect(await list('&roleCode=ROLE-NOBODY')).toEqual([]);
  });

  it('TEST-CRG-NAME-01 the relationship manager, finance and compliance logins resolve the branch and the owner to names, with no e-mail or mobile', async () => {
    for (const app of [relationshipManager(), financeExecutive(), complianceOfficer()]) {
      const users = await request(app).get('/v1/users?limit=100');
      expect(users.status, JSON.stringify(users.body)).toBe(200);
      const owner = (users.body.items ?? users.body.data).find((u: { id: string }) => u.id === RM_ONE);
      expect(owner.displayName).toBe('RM One');
      expect(JSON.stringify(owner)).not.toMatch(/@|\+91/);
      const branches = await request(app).get('/v1/branches?limit=100');
      expect(branches.status, JSON.stringify(branches.body)).toBe(200);
      const list = branches.body.items ?? branches.body.data;
      expect(list.some((b: { id: string; name: string }) => b.id === env.A.branchId && b.name)).toBe(true);
    }
  });
});
