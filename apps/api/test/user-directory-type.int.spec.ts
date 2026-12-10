// The user directory tells a staff account from a partner portal login, so no module lets a portal login own work.
// Real database, synthetic data only.
import crypto from 'node:crypto';
import { createUserDirectory } from '@dsa/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
const CON = 'con_dirtype_1';
const PORTAL_USER = 'usr_dirtype_portal';

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const h = (s: string) => crypto.createHash('sha256').update(s).digest();
  await env.admin.query(
    `insert into app.connector (id, tenant_id, connector_type, legal_name, contact_person, mobile_e164, mobile_hash, email, email_hash,
                                encrypted_pan, pan_hash, pan_masked, primary_branch_id, relationship_owner_user_id, status,
                                created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Directory Partner', 'Synthetic Contact', '+919876500941', $3, 'dirtype@doc.example.com', $4,
             $5, $6, 'XXXXX1234X', $7, $8, 'ACTIVE', 'iso', 'iso')`,
    [CON, a.tenantId, h('m-dt'), h('e-dt'), Buffer.from('synthetic'), h('p-dt'), a.branchId, a.userIds[0]],
  );
  await env.admin.query(
    `insert into app.app_user (id, tenant_id, idp_subject, email, display_name, user_type, primary_branch_id, connector_id,
                               created_by, updated_by)
     values ($1, $2, 'sub-dirtype-1', 'dirtype-portal@doc.example.com', 'Directory Partner Login', 'CONNECTOR', $3, $4, 'iso', 'iso')`,
    [PORTAL_USER, a.tenantId, a.branchId, CON],
  );
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('user directory user type (TEST-LEAD-OWNER-003)', () => {
  it('TEST-LEAD-OWNER-003 getUser returns STAFF for a staff account and CONNECTOR for a partner portal login', async () => {
    const dir = createUserDirectory();
    const ctx = {
      principal: testPrincipal({
        id: env.A.userIds[0],
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
      }),
      correlationId: 'c-dirtype-1',
      now: new Date(),
    };
    const txRunner = createTxRunner(env.db);
    const staff = await txRunner.withTenantTx(ctx, (tx) => dir.getUser(tx, env.A.userIds[0]!));
    const portal = await txRunner.withTenantTx(ctx, (tx) => dir.getUser(tx, PORTAL_USER));
    expect(staff?.userType).toBe('STAFF');
    expect(portal?.userType).toBe('CONNECTOR');
  });
});
