// A live-database environment for tests of automatic messages (drip campaigns): the whole API on a Testcontainers PostgreSQL with FAKE SMS and
// email providers (a scripted fetch, no network). Synthetic data only: every number, name and address below is invented.
import crypto from 'node:crypto';
import request from 'supertest';
import { expect } from 'vitest';
import type { RequestContext } from '@dsa/contracts';
import {
  startIsolationEnv,
  type IsolationEnv,
  type TenantFixture,
} from '../../../../tests/isolation/harness';
import { createTemplateMessagePort } from '../../src/modules/crm/messaging/template-message-port';
import { createChannelProviderPort } from '../../src/modules/integrations/channel-port';
import { IntegrationRegistry } from '../../src/modules/integrations/integration-registry';
import { ResendAdapter } from '../../src/modules/integrations/providers/resend-adapter';
import { TwilioAdapter } from '../../src/modules/integrations/providers/twilio-adapter';
import { DevelopmentVaultAdapter } from '../../src/modules/integrations/vault-port';
import { testPrincipal } from './fake-auth';

export interface Sent {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface MessagingLiveEnv {
  env: IsolationEnv;
  admin: IsolationEnv['admin'];
  /** Every provider call since the last reset. */
  sent: Sent[];
  /** Replies for the next provider calls, used once each, in order; otherwise a call is accepted. */
  queued: Array<() => { status: number; body?: string } | Error>;
  smsCalls(): Sent[];
  emailCalls(): Sent[];
  reset(): void;
  uid(prefix: string): string;
  ctxOf(t: TenantFixture): RequestContext;
  inTenant<T>(
    t: TenantFixture,
    fn: Parameters<IsolationEnv['deps']['txRunner']['withTenantTx']>[1],
  ): Promise<T>;
  setZone(zone: string): Promise<unknown>;
  seedLead(t: TenantFixture, opts?: { consent?: boolean; state?: string }): Promise<Person>;
  seedConsent(t: TenantFixture, subjectType: 'LEAD' | 'CUSTOMER', subjectId: string): Promise<void>;
  seedTemplate(
    t: TenantFixture,
    code: string,
    channel: 'SMS' | 'EMAIL' | 'WHATSAPP',
    body: string,
    variables: string[],
    version?: number,
  ): Promise<void>;
  stop(): Promise<void>;
}

export interface Person {
  leadId: string;
  mobile: string;
  email: string;
  name: string;
}

/** A time zone where it is `hour` o'clock now, so the quiet hours (21:00 to 09:00 local) are or are not in force as a test needs. */
export function zoneAt(hour: number): string {
  const utcHour = new Date().getUTCHours();
  const offset = ((((hour - utcHour + 12) % 24) + 24) % 24) - 12;
  if (offset === 0) return 'UTC';
  return `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}

const sha = (text: string) => crypto.createHash('sha256').update(text).digest();

export async function startMessagingLiveEnv(): Promise<MessagingLiveEnv> {
  const env = await startIsolationEnv();
  const admin = env.admin;
  const vault = new DevelopmentVaultAdapter();
  let counter = 0;
  let seq = 0;
  let mobileSeq = 0;

  const live: MessagingLiveEnv = {
    env,
    admin,
    sent: [],
    queued: [],
    smsCalls: () => live.sent.filter((s) => s.url.includes('twilio.com')),
    emailCalls: () => live.sent.filter((s) => s.url.includes('resend.com')),
    reset() {
      live.sent = [];
      live.queued = [];
    },
    uid: (prefix) => `${prefix}_live_${Date.now().toString(36)}${(seq += 1)}`,
    ctxOf: (t) => ({
      principal: testPrincipal({
        tenantId: t.tenantId,
        id: t.userIds[0],
        primaryBranchId: t.branchId,
        grants: [],
      }),
      correlationId: `corr_live_${(seq += 1)}`,
      now: new Date(),
    }),
    inTenant: <T>(t: TenantFixture, fn: Parameters<IsolationEnv['deps']['txRunner']['withTenantTx']>[1]) =>
      env.deps.txRunner.withTenantTx(live.ctxOf(t), fn) as Promise<T>,
    setZone: (zone) =>
      admin.query(`update app.tenant set timezone = $1 where id in ($2, $3)`, [
        zone,
        env.A.tenantId,
        env.B.tenantId,
      ]),
    async seedLead(t, opts = {}) {
      mobileSeq += 1;
      const person: Person = {
        leadId: live.uid('lead'),
        mobile: `+9198763${String(10000 + mobileSeq).slice(-5)}`,
        email: `meera.drip${mobileSeq}@example.test`,
        name: `Meera Synthetic${mobileSeq}`,
      };
      await admin.query(
        `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, email, product_category, source, state, owner_user_id, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $7, 'PL', 'WALK_IN', $9, $8, $8, $8)`,
        [
          person.leadId,
          t.tenantId,
          t.branchId,
          person.name,
          person.mobile,
          sha(person.mobile),
          person.email,
          t.userIds[0],
          opts.state ?? 'NEW',
        ],
      );
      if (opts.consent !== false) await live.seedConsent(t, 'LEAD', person.leadId);
      return person;
    },
    async seedConsent(t, subjectType, subjectId) {
      await admin.query(
        `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
         values ($1, $2, $3, $4, 'CONTACT', 'V1', 'IN_PERSON', $5, now())`,
        [live.uid('cnst'), t.tenantId, subjectType, subjectId, t.userIds[0]],
      );
    },
    async seedTemplate(t, code, channel, body, variables, version = 1) {
      await admin.query(
        `insert into app.message_template (id, tenant_id, code, channel, language, category, body, variables, version, status, created_by, updated_by)
         values ($1, $2, $3, $4, 'en', 'TRANSACTIONAL', $5, $6::jsonb, $7, 'APPROVED', $8, $8)`,
        [
          live.uid('tmpl'),
          t.tenantId,
          code,
          channel,
          body,
          JSON.stringify(variables.map((name) => ({ name, required: true }))),
          version,
          t.userIds[0],
        ],
      );
    },
    stop: () => env.stop(),
  };

  const fakeFetch = async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    live.sent.push({ url, headers: init.headers, body: init.body ?? '' });
    const next = live.queued.shift();
    if (next) {
      const reply = next();
      if (reply instanceof Error) throw reply;
      return { status: reply.status, text: async () => reply.body ?? '{}' };
    }
    counter += 1;
    if (url.includes('resend.com')) {
      return {
        status: 200,
        text: async () => JSON.stringify({ id: `em_live_${String(counter).padStart(12, '0')}` }),
      };
    }
    return {
      status: 201,
      text: async () => JSON.stringify({ sid: `SM${String(counter).padStart(32, '0')}`, status: 'queued' }),
    };
  };

  for (const t of [env.A, env.B]) {
    vault.setSecret(`vault://tenants/${t.tenantId}/sandbox/twilio/credentials`, {
      accountSid: 'AC00000000000000000000000000000003',
      authToken: 'twilio-live-token-0001',
    });
    vault.setSecret(`vault://tenants/${t.tenantId}/sandbox/resend/credentials`, {
      apiKey: 're_live_synthetic_key_0001',
    });
  }
  const registry = new IntegrationRegistry(vault, { nodeEnv: () => 'test' });
  registry.registerAdapter(new TwilioAdapter({ nodeEnv: () => 'test', fetchImpl: fakeFetch as never }));
  registry.registerAdapter(new ResendAdapter({ fetchImpl: fakeFetch as never }));
  env.deps.channelPort = createChannelProviderPort({ registry });
  env.deps.templateMessagePort = createTemplateMessagePort({
    txRunner: env.deps.txRunner,
    channelPort: env.deps.channelPort,
    consentPort: env.deps.consentPort,
  });
  await live.setZone(zoneAt(12));

  // Tenant A has an SMS and an email connection; tenant B has none.
  const api = env.appAs(env.A, ['integration.manage', 'integration.read']);
  const sms = await request(api)
    .put('/v1/integrations/TWILIO')
    .send({
      capability: 'MESSAGING.SMS',
      environment: 'SANDBOX',
      credentialRef: `vault://tenants/${env.A.tenantId}/sandbox/twilio/credentials`,
      config: { senderId: 'DSACRM', dltEntityId: '1101234567890123456' },
      status: 'ACTIVE',
    });
  expect([200, 201], JSON.stringify(sms.body)).toContain(sms.status);
  const mail = await request(api)
    .put('/v1/integrations/RESEND')
    .send({
      capability: 'MESSAGING.EMAIL',
      environment: 'SANDBOX',
      credentialRef: `vault://tenants/${env.A.tenantId}/sandbox/resend/credentials`,
      config: { fromAddress: 'Loans <loans@mail.example.test>' },
      status: 'ACTIVE',
    });
  expect([200, 201], JSON.stringify(mail.body)).toContain(mail.status);
  return live;
}
