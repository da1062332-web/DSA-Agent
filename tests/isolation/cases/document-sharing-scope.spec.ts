// TEST-DSH-SCOPE-001..004 (owner: Dev 3, MOD-DSH). Record scope inside one tenant: an owner-scoped user (an RM) lists, revokes and
// creates document shares and upload links only for applications they own. Found by the role-wise audit of 2026-12-09: the lists and
// revocations read every application of the tenant.
import {
  CreateUploadLinkSchema,
  type PermissionCode,
  type PermissionGrant,
  type RequestContext,
} from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../apps/api/src/app';
import { DocumentSharingService } from '../../../apps/api/src/modules/origination/document-sharing/document-sharing-service';
import { PUBLIC_UPLOAD_OPEN } from '../../../apps/api/src/modules/origination/document-sharing/router';
import { fakeAuth, testPrincipal } from '../../../apps/api/test/support/fake-auth';
import { startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CUST = 'cust_iso_dshs_a1';
const MINE = 'app_01JDSHSC0PE00000000000M1NE';
const THEIRS = 'app_01JDSHSC0PE0000000000THE1R';
const LINK_MINE = 'upl_01JDSHSC0PE00000000000M1NE';
const LINK_THEIRS = 'upl_01JDSHSC0PE0000000000THE1R';
const SHARE_MINE = 'shr_01JDSHSC0PE00000000000M1NE';
const SHARE_THEIRS = 'shr_01JDSHSC0PE0000000000THE1R';
const CODES: PermissionCode[] = ['document.upload', 'share.create', 'application.read'];
let seq = 0;

// The route needs an Idempotency-Key of 8 to 128 characters ('dshs-2' is too short and answers 422 before any scope check).
const nextKey = () => `dshs-scope-${seq++}`;

const principalWith = (scope: PermissionGrant['scope']) =>
  testPrincipal({
    id: env.A.userIds[0],
    tenantId: env.A.tenantId,
    primaryBranchId: env.A.branchId,
    authTime: new Date().toISOString(),
    grants: CODES.map((code) => ({ code, scope, branchIds: [] })),
  });

const appWith = (scope: PermissionGrant['scope']) =>
  createApp({ deps: env.deps, corsAllowedOrigins: [], auth: fakeAuth(principalWith(scope)) });

beforeAll(async () => {
  env = await startIsolationEnv();
  const a = env.A;
  const q = (text: string, values: unknown[]) => env.admin.query(text, values);
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Scope Test Customer', $3, $4, $4)`,
    [CUST, a.tenantId, a.branchId, a.userIds[0]],
  );
  for (const [id, owner] of [
    [MINE, a.userIds[0]],
    [THEIRS, a.userIds[1]],
  ]) {
    await q(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, requested_amount,
                                         applicant_type, status, sales_owner_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'PL', 300000, 'SALARIED', 'DRAFT', $5, $5, $5)`,
      [id, a.tenantId, a.branchId, CUST, owner],
    );
  }
  for (const [id, app] of [
    [LINK_MINE, MINE],
    [LINK_THEIRS, THEIRS],
  ]) {
    await q(
      `insert into app.upload_link (id, tenant_id, application_id, token_hash, items, expires_at, otp_required, max_uses, uses,
                                    created_by, updated_by)
       values ($1, $2, $3, $4, array['chk_x'], now() + interval '2 days', false, 5, 0, $5, $5)`,
      [id, a.tenantId, app, `hash_${id}`, a.userIds[0]],
    );
  }
  for (const [id, app] of [
    [SHARE_MINE, MINE],
    [SHARE_THEIRS, THEIRS],
  ]) {
    await q(
      `insert into app.external_share (id, tenant_id, application_id, recipient_type, recipient_id, recipient_contact, purpose,
                                       consent_ids, manifest, expires_at, created_by, updated_by)
       values ($1, $2, $3, 'LENDER', 'lnd_x', '{}'::jsonb, 'LENDER_SUBMISSION', array['cns_x'], '{}'::jsonb,
               now() + interval '2 days', $4, $4)`,
      [id, a.tenantId, app, a.userIds[0]],
    );
  }
}, 240_000);

afterAll(async () => {
  await env?.stop();
});

describe('document sharing record scope (role audit 2026-12-09)', () => {
  it('TEST-DSH-SCOPE-001 an owner-scoped user lists only the upload links and shares of their own applications', async () => {
    const own = appWith('OWN');
    const links = await request(own).get('/v1/upload-links');
    expect(links.status).toBe(200);
    expect(links.body.data.map((l: { id: string }) => l.id)).toEqual([LINK_MINE]);
    const shares = await request(own).get('/v1/shares');
    expect(shares.status).toBe(200);
    expect(shares.body.data.map((s: { id: string }) => s.id)).toEqual([SHARE_MINE]);
    // Naming another user's application in the filter finds nothing either.
    const probe = await request(own).get(`/v1/upload-links?applicationId=${THEIRS}`);
    expect(probe.body.data).toEqual([]);
  });

  it('TEST-DSH-SCOPE-002 a tenant-scoped user still lists both', async () => {
    const all = appWith('TENANT');
    const links = await request(all).get('/v1/upload-links');
    expect(links.body.data.map((l: { id: string }) => l.id).sort()).toEqual([LINK_MINE, LINK_THEIRS].sort());
    const shares = await request(all).get('/v1/shares');
    expect(shares.body.data.map((s: { id: string }) => s.id).sort()).toEqual(
      [SHARE_MINE, SHARE_THEIRS].sort(),
    );
  });

  it("TEST-DSH-SCOPE-003 an owner-scoped user cannot revoke another user's link or share (404) and nothing changes", async () => {
    const own = appWith('OWN');
    const link = await request(own)
      .post(`/v1/upload-links/${LINK_THEIRS}/revocation`)
      .set('Idempotency-Key', nextKey())
      .send({});
    expect(link.status).toBe(404);
    const share = await request(own)
      .post(`/v1/shares/${SHARE_THEIRS}/revocation`)
      .set('Idempotency-Key', nextKey())
      .send({});
    expect(share.status).toBe(404);
    const rows = await env.admin.query(
      `select (select revoked_at from app.upload_link where id = $1) as l, (select revoked_at from app.external_share where id = $2) as s`,
      [LINK_THEIRS, SHARE_THEIRS],
    );
    expect(rows.rows[0]).toEqual({ l: null, s: null });
  });

  it("TEST-DSH-SCOPE-004 an owner-scoped user cannot create an upload link for another user's application (404)", async () => {
    // The scope rule is in the service. The route answers first while it is switched off (PUBLIC_UPLOAD_OPEN = false, DEF-R11-08),
    // so the rule is tested on the service, which stays covered while the route is closed; the route is checked for both states.
    const service = new DocumentSharingService(env.deps);
    const ctx: RequestContext = {
      principal: principalWith('OWN'),
      correlationId: 'corr_dshs_004',
      now: new Date(),
    };
    const create = (applicationId: string) =>
      service.createUploadLink(
        ctx,
        CreateUploadLinkSchema.parse({ applicationId, checklistItemIds: ['chk_x'] }),
        nextKey(),
      );

    await expect(create(THEIRS)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const rows = await env.admin.query(
      `select count(*)::int as n from app.upload_link where application_id = $1`,
      [THEIRS],
    );
    expect(rows.rows[0].n).toBe(1); // only the seeded LINK_THEIRS: nothing was created for them
    // Control: the same user may create one for their own application, so the 404 above is the scope and nothing else.
    const mine = await create(MINE);
    expect(mine.link.applicationId).toBe(MINE);

    const res = await request(appWith('OWN'))
      .post('/v1/upload-links')
      .set('Idempotency-Key', nextKey())
      .send({ applicationId: THEIRS, checklistItemIds: ['chk_x'] });
    if (PUBLIC_UPLOAD_OPEN) expect(res.status).toBe(404);
    else {
      expect(res.status).toBe(503);
      expect(res.body.error.details[0].issue).toBe('PUBLIC_UPLOAD_CLOSED');
    }
  });
});
