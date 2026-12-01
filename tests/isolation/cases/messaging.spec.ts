// TEST-SEC-001 cases for crm/messaging WhatsApp (owner: Prathamesh, MOD-MSG, task P3-03: MSG-POST-MESSAGE-TEMPLATES-PROVIDER-SYNC
// POST /v1/message-templates/{id}/provider-sync). Tenant B holds every message permission and still must not check, read or change a tenant A
// template, nor use tenant A's WhatsApp connection. Tenant A reaches its own template as a control, so a 404 for B cannot be a route that is
// simply broken. No provider is ever called: tenant A's connection points at a host that cannot resolve (.invalid), and tenant B has none.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv, type TenantFixture } from '../harness';

const MSG: PermissionCode[] = [
  ...ALL_ADMIN,
  'message.send',
  'message_template.manage',
  'integration.manage',
  'integration.read',
];

let env: IsolationEnv;
beforeAll(async () => {
  env = await startIsolationEnv();
  await env.admin.query(
    `insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status, created_by, updated_by)
     values ('itc_iso_wa_a1', $1, 'TWILIO', 'MESSAGING.WHATSAPP', 'SANDBOX', $2, $3::jsonb, 'ACTIVE', $4, $4)`,
    [
      env.A.tenantId,
      `vault://tenants/${env.A.tenantId}/sandbox/twilio/credentials`,
      JSON.stringify({
        whatsappFrom: '+14155238886',
        statusCallbackUrl: 'https://wa.iso.invalid/cb',
        apiEndpoint: 'https://api.iso.invalid',
        contentApiEndpoint: 'https://content.iso.invalid',
      }),
      env.A.userIds[0],
    ],
  );
});
afterAll(async () => {
  await env?.stop();
});

async function seedTemplate(t: TenantFixture, id: string, providerTemplateId: string | null) {
  await env.admin.query(
    `insert into app.message_template (id, tenant_id, code, channel, language, category, body, variables, provider_template_id, version, status,
                                       created_by, updated_by)
     values ($1, $2, $3, 'WHATSAPP', 'en', 'TRANSACTIONAL', 'Hi {{name}}', '[{"name":"name","required":true}]'::jsonb, $4, 1, 'APPROVED', $5, $5)`,
    [id, t.tenantId, `iso-${id}`, providerTemplateId, t.userIds[0]],
  );
}

const providerState = async (id: string) =>
  (
    await env.admin.query(
      'select provider_status, provider_status_at, lock_version from app.message_template where id = $1',
      [id],
    )
  ).rows[0];

describe('TEST-SEC-001 crm/messaging WhatsApp: tenants never cross', () => {
  it('MSG-POST-MESSAGE-TEMPLATES-PROVIDER-SYNC: tenant B cannot check a tenant A template with the provider (404, not 403) and nothing changes', async () => {
    await seedTemplate(env.A, 'tmpl_iso_wa_a1', 'HX00000000000000000000000000000001');
    const before = await providerState('tmpl_iso_wa_a1');
    const b = env.appAs(env.B, MSG);

    const res = await request(b).post('/v1/message-templates/tmpl_iso_wa_a1/provider-sync');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain(env.A.tenantId);
    expect(res.text).not.toContain('HX00000000000000000000000000000001');
    expect(await providerState('tmpl_iso_wa_a1')).toEqual(before);
  });

  it("MSG-POST-MESSAGE-TEMPLATES-PROVIDER-SYNC: tenant B cannot use tenant A's WhatsApp connection: B has a template of its own and no connection, so the answer is 422 NO_ACTIVE_CONNECTION", async () => {
    await seedTemplate(env.B, 'tmpl_iso_wa_b1', 'HX00000000000000000000000000000002');
    const res = await request(env.appAs(env.B, MSG)).post(
      '/v1/message-templates/tmpl_iso_wa_b1/provider-sync',
    );

    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ issue: 'NO_ACTIVE_CONNECTION' })]),
    );
    expect(JSON.stringify(res.body)).not.toContain('iso.invalid');
    expect((await providerState('tmpl_iso_wa_b1')).provider_status).toBe('NOT_SUBMITTED');
  });

  it('MSG-POST-MESSAGE-TEMPLATES-PROVIDER-SYNC: control: tenant A reaches its own template (a template without a provider id is a 422 about that, not a 404)', async () => {
    await seedTemplate(env.A, 'tmpl_iso_wa_a2', null);
    const res = await request(env.appAs(env.A, MSG)).post(
      '/v1/message-templates/tmpl_iso_wa_a2/provider-sync',
    );

    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'providerTemplateId', issue: 'REQUIRED' })]),
    );
  });

  it("tenant B's template list never shows tenant A's templates or their provider state, and a connection list never shows A's callback path", async () => {
    const list = await request(env.appAs(env.B, MSG)).get('/v1/message-templates?channel=WHATSAPP');
    expect(list.status).toBe(200);
    const ids = list.body.data.map((t: { id: string }) => t.id);
    expect(ids).toContain('tmpl_iso_wa_b1');
    expect(ids).not.toContain('tmpl_iso_wa_a1');

    const connections = await request(env.appAs(env.B, MSG)).get('/v1/integrations');
    expect(JSON.stringify(connections.body)).not.toContain('itc_iso_wa_a1');
    expect(JSON.stringify(connections.body)).not.toContain('/public/v1/webhooks/messaging/');
  });

  it('a provider callback is resolved only by its own unguessable path: a path of tenant A with a signature of anything else answers 401 and changes nothing', async () => {
    const entry = await env.admin.query(
      `select connection_path_id from app.public_entry_index where tenant_id = $1 limit 1`,
      [env.A.tenantId],
    );
    const path = entry.rows[0]
      ? `/public/v1/webhooks/messaging/twilio/${entry.rows[0].connection_path_id}`
      : '/public/v1/webhooks/messaging/twilio/wa_none';
    const before = (await env.admin.query(`select count(*)::int as n from app.inbound_webhook`)).rows[0].n;
    const res = await request(env.anonymousApp())
      .post(path)
      .type('form')
      .set('X-Twilio-Signature', 'not-a-signature')
      .send({ MessageSid: 'SM00000000000000000000000000000009', MessageStatus: 'delivered' });
    expect(res.status).toBe(401);
    expect((await env.admin.query(`select count(*)::int as n from app.inbound_webhook`)).rows[0].n).toBe(
      before,
    );
  });
});
