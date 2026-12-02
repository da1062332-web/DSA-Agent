// TEST-SEC-001 cases for crm/messaging drip campaigns (owner: Prathamesh, MOD-MSG, task P4-08). Tenant B holds every message permission and still
// must not read, change, activate, pause or list the enrolments of a tenant A campaign, nor use a tenant A template in its own campaign, nor see
// its own new leads enrolled in a tenant A campaign. Tenant A reaches its own campaign as a control, so a 404 for B cannot be a route that is
// simply broken. No provider is called in this file.
import type { DomainEventEnvelope, PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDripSubscriber } from '../../../apps/api/src/modules/crm/messaging/drip-engine';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv, type TenantFixture } from '../harness';
import { testPrincipal } from '../../../apps/api/test/support/fake-auth';

const MSG: PermissionCode[] = [...ALL_ADMIN, 'message.send', 'message_template.manage'];

let env: IsolationEnv;
const A_CAMPAIGN = 'drp_iso_a1';
const A_ACTIVE = 'drp_iso_a2';
const A_ENROLMENT = 'dre_iso_a2';
const B_CAMPAIGN = 'drp_iso_b1';

async function seedTemplate(t: TenantFixture, code: string) {
  await env.admin.query(
    `insert into app.message_template (id, tenant_id, code, channel, language, category, body, variables, version, status, created_by, updated_by)
     values ($1, $2, $3, 'SMS', 'en', 'TRANSACTIONAL', 'Hi {{name}}', '[{"name":"name","required":true}]'::jsonb, 1, 'APPROVED', $4, $4)`,
    [`tmpl_iso_${code}`, t.tenantId, code, t.userIds[0]],
  );
}
async function seedCampaign(t: TenantFixture, id: string, code: string, status: string, template: string) {
  await env.admin.query(
    `insert into app.drip_campaign (id, tenant_id, code, name, status, entry_event_type, created_by, updated_by)
     values ($1, $2, $3, 'Isolation campaign', $4, 'lead.created', $5, $5)`,
    [id, t.tenantId, code, status, t.userIds[0]],
  );
  await env.admin.query(
    `insert into app.drip_step (id, tenant_id, campaign_id, position, delay_minutes, channel, template_code) values ($1, $2, $3, 1, 0, 'SMS', $4)`,
    [`dst_${id}`, t.tenantId, id, template],
  );
}
async function seedLead(t: TenantFixture, id: string, mobile: string) {
  await env.admin.query(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, state, owner_user_id, created_by, updated_by)
     values ($1, $2, $3, 'Isolation Lead', $4, decode(md5($4), 'hex'), 'PL', 'PHONE', 'NEW', $5, $5, $5)`,
    [id, t.tenantId, t.branchId, mobile, t.userIds[0]],
  );
}

beforeAll(async () => {
  env = await startIsolationEnv();
  await seedTemplate(env.A, 'iso-tenant-a-only');
  await seedTemplate(env.B, 'iso-tenant-b-own');
  await seedCampaign(env.A, A_CAMPAIGN, 'iso-a-draft', 'DRAFT', 'iso-tenant-a-only');
  await seedCampaign(env.A, A_ACTIVE, 'iso-a-active', 'ACTIVE', 'iso-tenant-a-only');
  await seedCampaign(env.B, B_CAMPAIGN, 'iso-b-own', 'DRAFT', 'iso-tenant-b-own');
  await seedLead(env.A, 'lead_iso_drip_a1', '+919876500201');
  await env.admin.query(
    `insert into app.drip_enrolment (id, tenant_id, campaign_id, subject_type, subject_id, entry_event_id, status, next_step_position, next_run_at, enrolled_state)
     values ($1, $2, $3, 'LEAD', 'lead_iso_drip_a1', 'evt_iso_drip_a1', 'ACTIVE', 1, now() + interval '1 hour', 'NEW')`,
    [A_ENROLMENT, env.A.tenantId, A_ACTIVE],
  );
}, 300_000);

afterAll(async () => {
  await env?.stop();
});

const rowOf = async (id: string) =>
  (await env.admin.query('select status, name, lock_version from app.drip_campaign where id = $1', [id]))
    .rows[0];
const enrolmentState = async () =>
  (
    await env.admin.query(
      'select status, stop_reason, next_step_position from app.drip_enrolment where id = $1',
      [A_ENROLMENT],
    )
  ).rows[0];
const asB = () => request(env.appAs(env.B, MSG));
const asA = () => request(env.appAs(env.A, MSG));

describe('TEST-SEC-001 crm/messaging drip campaigns: tenants never cross', () => {
  it("MSG-GET-DRIP-CAMPAIGNS-BY-ID: tenant B cannot read a tenant A campaign (404, not 403), and the answer names nothing of A's", async () => {
    const res = await asB().get(`/v1/drip-campaigns/${A_CAMPAIGN}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain(env.A.tenantId);
    expect(res.text).not.toContain('iso-a-draft');
    expect(res.text).not.toContain('iso-tenant-a-only');
  });

  it('MSG-GET-DRIP-CAMPAIGNS-BY-ID: control: tenant A reads its own campaign with its steps and an ETag', async () => {
    const res = await asA().get(`/v1/drip-campaigns/${A_CAMPAIGN}`);
    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe('"0"');
    expect(res.body).toMatchObject({
      id: A_CAMPAIGN,
      code: 'iso-a-draft',
      steps: [{ position: 1, templateCode: 'iso-tenant-a-only' }],
    });
  });

  it('MSG-PATCH-DRIP-CAMPAIGNS-BY-ID: tenant B cannot change a tenant A campaign (404) and nothing changes', async () => {
    const before = await rowOf(A_CAMPAIGN);
    const res = await asB()
      .patch(`/v1/drip-campaigns/${A_CAMPAIGN}`)
      .set('If-Match', '"0"')
      .send({ name: 'Hijacked' });
    expect(res.status).toBe(404);
    expect(await rowOf(A_CAMPAIGN)).toEqual(before);
  });

  it('MSG-POST-DRIP-CAMPAIGNS-ACTIVATION: tenant B cannot activate a tenant A campaign (404) and it stays a draft', async () => {
    const res = await asB().post(`/v1/drip-campaigns/${A_CAMPAIGN}/activation`).set('If-Match', '"0"');
    expect(res.status).toBe(404);
    expect((await rowOf(A_CAMPAIGN)).status).toBe('DRAFT');
  });

  it("MSG-POST-DRIP-CAMPAIGNS-PAUSE: tenant B cannot pause a tenant A campaign (404): it stays active and A's running enrolment is untouched", async () => {
    const before = await enrolmentState();
    const res = await asB().post(`/v1/drip-campaigns/${A_ACTIVE}/pause`).set('If-Match', '"0"');
    expect(res.status).toBe(404);
    expect((await rowOf(A_ACTIVE)).status).toBe('ACTIVE');
    expect(await enrolmentState()).toEqual(before);
    expect(before).toMatchObject({ status: 'ACTIVE', stop_reason: null, next_step_position: 1 });
  });

  it('MSG-GET-DRIP-CAMPAIGNS-ENROLMENTS: tenant B cannot list the enrolments of a tenant A campaign (404) and no lead id leaks; tenant A sees its own', async () => {
    const res = await asB().get(`/v1/drip-campaigns/${A_ACTIVE}/enrolments`);
    expect(res.status).toBe(404);
    expect(res.text).not.toContain('lead_iso_drip_a1');
    expect(res.text).not.toContain(A_ENROLMENT);
    const own = await asA().get(`/v1/drip-campaigns/${A_ACTIVE}/enrolments`);
    expect(own.status).toBe(200);
    expect(own.body.data).toEqual([
      expect.objectContaining({ id: A_ENROLMENT, subjectId: 'lead_iso_drip_a1', status: 'ACTIVE' }),
    ]);
  });

  it("MSG-GET-DRIP-CAMPAIGNS: tenant B's list holds its own campaign and none of tenant A's, with the running count of its own only", async () => {
    const res = await asB().get('/v1/drip-campaigns?limit=200');
    expect(res.status).toBe(200);
    const ids = res.body.data.map((c: { id: string }) => c.id);
    expect(ids).toContain(B_CAMPAIGN);
    expect(ids).not.toContain(A_CAMPAIGN);
    expect(ids).not.toContain(A_ACTIVE);
    expect(res.text).not.toContain(env.A.tenantId);
    expect(res.text).not.toContain('iso-tenant-a-only');
    const a = await asA().get('/v1/drip-campaigns?limit=200');
    const active = a.body.data.find((c: { id: string }) => c.id === A_ACTIVE);
    expect(active.activeEnrolments).toBe(1);
  });

  it("MSG-POST-DRIP-CAMPAIGNS: tenant B cannot build a campaign on tenant A's template (422, as if it did not exist); its own template and a code tenant A already uses are fine", async () => {
    const withA = await asB()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', 'idem_iso_drip_b_0001')
      .send({
        code: 'iso-b-new',
        name: 'Mine',
        steps: [{ delayMinutes: 0, channel: 'SMS', templateCode: 'iso-tenant-a-only' }],
      });
    expect(withA.status).toBe(422);
    expect(withA.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'steps[0].templateCode', issue: 'TEMPLATE_NOT_APPROVED' }),
      ]),
    );
    const own = await asB()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', 'idem_iso_drip_b_0002')
      .send({
        code: 'iso-a-draft',
        name: 'Same code as tenant A, in tenant B',
        steps: [{ delayMinutes: 0, channel: 'SMS', templateCode: 'iso-tenant-b-own' }],
      });
    expect(own.status).toBe(201);
    expect(own.body.tenantId).toBe(env.B.tenantId);
    // The same Idempotency-Key from tenant A is its own request, not B's answer.
    const sameKeyA = await asA()
      .post('/v1/drip-campaigns')
      .set('Idempotency-Key', 'idem_iso_drip_b_0002')
      .send({
        code: 'iso-a-second',
        name: 'Tenant A second',
        steps: [{ delayMinutes: 0, channel: 'SMS', templateCode: 'iso-tenant-a-only' }],
      });
    expect(sameKeyA.status).toBe(201);
    expect(sameKeyA.body.tenantId).toBe(env.A.tenantId);
    expect(sameKeyA.body.id).not.toBe(own.body.id);
  });

  it("a new lead of tenant B is never enrolled in tenant A's active campaign, while tenant A's own new lead is (control)", async () => {
    await seedLead(env.B, 'lead_iso_drip_b1', '+919876500202');
    await seedLead(env.A, 'lead_iso_drip_a2', '+919876500203');
    const event = (leadId: string, id: string) =>
      ({
        id,
        type: 'lead.created',
        data: { leadId },
        subject: { type: 'lead', id: leadId },
      }) as unknown as DomainEventEnvelope;
    const ctxOf = (t: TenantFixture) => ({
      principal: testPrincipal({
        tenantId: t.tenantId,
        id: t.userIds[0],
        primaryBranchId: t.branchId,
        grants: [],
      }),
      correlationId: `corr_iso_drip_${t.tenantId}`,
      now: new Date(),
    });
    const subscriber = createDripSubscriber(env.deps);
    await subscriber(ctxOf(env.B), event('lead_iso_drip_b1', 'evt_iso_drip_b1'));
    await subscriber(ctxOf(env.A), event('lead_iso_drip_a2', 'evt_iso_drip_a2'));
    const enrolled = async (leadId: string) =>
      (
        await env.admin.query('select tenant_id, campaign_id from app.drip_enrolment where subject_id = $1', [
          leadId,
        ])
      ).rows;
    expect(await enrolled('lead_iso_drip_b1')).toEqual([]);
    expect(await enrolled('lead_iso_drip_a2')).toEqual([
      { tenant_id: env.A.tenantId, campaign_id: A_ACTIVE },
    ]);
  });

  it('a tenant A event that names a tenant B lead (a forged subject id) stops nothing of B and enrols nothing', async () => {
    const ctxA = {
      principal: testPrincipal({
        tenantId: env.A.tenantId,
        id: env.A.userIds[0],
        primaryBranchId: env.A.branchId,
        grants: [],
      }),
      correlationId: 'corr_iso_drip_forged',
      now: new Date(),
    };
    await env.admin.query(
      `insert into app.drip_enrolment (id, tenant_id, campaign_id, subject_type, subject_id, entry_event_id, status, next_step_position, next_run_at, enrolled_state)
       values ('dre_iso_b1', $1, $2, 'LEAD', 'lead_iso_drip_b1', 'evt_iso_drip_b9', 'ACTIVE', 1, now() + interval '1 hour', 'NEW')`,
      [env.B.tenantId, B_CAMPAIGN],
    );
    const forged = {
      id: 'evt_iso_drip_forged',
      type: 'message.reply_received',
      data: { subjectId: 'lead_iso_drip_b1', subjectType: 'LEAD', messageId: 'msg_x' },
      subject: { type: 'message', id: 'msg_x' },
    } as unknown as DomainEventEnvelope;
    await createDripSubscriber(env.deps)(ctxA, forged);
    const row = (await env.admin.query(`select status from app.drip_enrolment where id = 'dre_iso_b1'`))
      .rows[0];
    expect(row.status).toBe('ACTIVE');
  });
});
