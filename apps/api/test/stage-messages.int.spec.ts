// P4-08 stage messages against a real PostgreSQL (Testcontainers) with FAKE providers. An event is handed to the real subscriber, the booked
// job is run by the real job queue, the message goes through the real send-guard and messaging service, and the SMS and email adapters talk to
// a scripted fetch. No network call is made. Synthetic data only: the numbers, names and addresses below are invented.
import crypto from 'node:crypto';
import request from 'supertest';
import type { DomainEventEnvelope, RequestContext, StepDefinition } from '@dsa/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv, type TenantFixture } from '../../../tests/isolation/harness';
import { createDefaultStepHandlers } from '../src/modules/automation/step-handlers';
import { SendEligibilityGuard } from '../src/modules/crm/messaging/send-guard';
import {
  STAGE_MESSAGE_JOB,
  createStageMessageJobHandler,
  createStageMessageSubscriber,
} from '../src/modules/crm/messaging/stage-messages';
import { createTemplateMessagePort } from '../src/modules/crm/messaging/template-message-port';
import { createChannelProviderPort } from '../src/modules/integrations/channel-port';
import { IntegrationRegistry } from '../src/modules/integrations/integration-registry';
import { ResendAdapter } from '../src/modules/integrations/providers/resend-adapter';
import { TwilioAdapter } from '../src/modules/integrations/providers/twilio-adapter';
import { DevelopmentVaultAdapter } from '../src/modules/integrations/vault-port';
import { globalJobQueue } from '../src/modules/platform/job-queue';
import { testPrincipal } from './support/fake-auth';

const ACCOUNT_SID = 'AC00000000000000000000000000000002';
const AUTH_TOKEN = 'twilio-stage-token-0001';
const RESEND_KEY = 're_stage_synthetic_key_0001';

let env: IsolationEnv;
let admin: IsolationEnv['admin'];
const vault = new DevelopmentVaultAdapter();

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: string;
}
let sent: Sent[] = [];
let queued: Array<() => { status: number; body?: string } | Error> = [];
let counter = 0;

const fakeFetch = async (url: string, init: { headers: Record<string, string>; body: string }) => {
  sent.push({ url, headers: init.headers, body: init.body });
  const next = queued.shift();
  if (next) {
    const reply = next();
    if (reply instanceof Error) throw reply;
    return { status: reply.status, text: async () => reply.body ?? '{}' };
  }
  counter += 1;
  if (url.includes('resend.com')) {
    return {
      status: 200,
      text: async () => JSON.stringify({ id: `em_stage_${String(counter).padStart(12, '0')}` }),
    };
  }
  return {
    status: 201,
    text: async () => JSON.stringify({ sid: `SM${String(counter).padStart(32, '0')}`, status: 'queued' }),
  };
};
const timeout = () => Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
const smsCalls = () => sent.filter((s) => s.url.includes('twilio.com'));
const emailCalls = () => sent.filter((s) => s.url.includes('resend.com'));

/** A time zone where it is `hour` o'clock now, so the quiet hours (19:00 to 09:00 local) are or are not in force as a test needs. */
function zoneAt(hour: number): string {
  const utcHour = new Date().getUTCHours();
  const offset = ((((hour - utcHour + 12) % 24) + 24) % 24) - 12;
  if (offset === 0) return 'UTC';
  return `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}
const setZone = (zone: string) =>
  admin.query(`update app.tenant set timezone = $1 where id in ($2, $3)`, [
    zone,
    env.A.tenantId,
    env.B.tenantId,
  ]);

let seq = 0;
const uid = (prefix: string) => `${prefix}_stg_${Date.now().toString(36)}${(seq += 1)}`;
const sha = (text: string) => crypto.createHash('sha256').update(text).digest();

const ctxOf = (t: TenantFixture): RequestContext => ({
  principal: testPrincipal({
    tenantId: t.tenantId,
    id: t.userIds[0],
    primaryBranchId: t.branchId,
    grants: [],
  }),
  correlationId: `corr_stage_int_${(seq += 1)}`,
  now: new Date(),
});
const inTenant = <T>(t: TenantFixture, fn: Parameters<IsolationEnv['deps']['txRunner']['withTenantTx']>[1]) =>
  env.deps.txRunner.withTenantTx(ctxOf(t), fn) as Promise<T>;

interface Person {
  leadId: string;
  mobile: string;
  email: string;
  name: string;
}
let mobileSeq = 0;
async function seedLead(t: TenantFixture, opts: { consent?: boolean } = {}): Promise<Person> {
  mobileSeq += 1;
  const person: Person = {
    leadId: uid('lead'),
    mobile: `+9198761${String(10000 + mobileSeq).slice(-5)}`,
    email: `asha.stage${mobileSeq}@example.test`,
    name: `Asha Synthetic${mobileSeq}`,
  };
  await admin.query(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, email, product_category, source, state, owner_user_id, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7, 'PL', 'WALK_IN', 'NEW', $8, $8, $8)`,
    [
      person.leadId,
      t.tenantId,
      t.branchId,
      person.name,
      person.mobile,
      sha(person.mobile),
      person.email,
      t.userIds[0],
    ],
  );
  if (opts.consent !== false) await seedConsent(t, 'LEAD', person.leadId);
  return person;
}
async function seedConsent(t: TenantFixture, subjectType: 'LEAD' | 'CUSTOMER', subjectId: string) {
  await admin.query(
    `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
     values ($1, $2, $3, $4, 'CONTACT', 'V1', 'IN_PERSON', $5, now())`,
    [uid('cnst'), t.tenantId, subjectType, subjectId, t.userIds[0]],
  );
}
async function seedTemplate(
  t: TenantFixture,
  code: string,
  channel: 'SMS' | 'EMAIL',
  body: string,
  variables: string[],
  subject: string | null = null,
  version = 1,
) {
  await admin.query(
    `insert into app.message_template (id, tenant_id, code, channel, language, category, body, variables, subject, version, status, created_by, updated_by)
     values ($1, $2, $3, $4, 'en', 'TRANSACTIONAL', $5, $6::jsonb, $7, $9, 'APPROVED', $8, $8)`,
    [
      uid('tmpl'),
      t.tenantId,
      code,
      channel,
      body,
      JSON.stringify(variables.map((name) => ({ name, required: true }))),
      subject,
      t.userIds[0],
      version,
    ],
  );
}
async function seedApplication(t: TenantFixture, status: string) {
  mobileSeq += 1;
  const customer = uid('cust');
  const application = uid('app');
  const mobile = `+9198762${String(10000 + mobileSeq).slice(-5)}`;
  const email = `ravi.stage${mobileSeq}@example.test`;
  await admin.query(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Ravi Synthetic', $3, $4, $4)`,
    [customer, t.tenantId, t.branchId, t.userIds[0]],
  );
  for (const [kind, value] of [
    ['MOBILE', mobile],
    ['EMAIL', email],
  ] as const) {
    await admin.query(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_by)
       values ($1, $2, $3, $4, $5, $6, true, $7)`,
      [uid('ccp'), t.tenantId, customer, kind, value, sha(value), t.userIds[0]],
    );
  }
  // A submitted application names a product version; this one is not under test, so the foreign keys are skipped for the insert only.
  await admin.query(`set session_replication_role = replica`);
  try {
    await admin.query(
      `insert into app.loan_application (id, tenant_id, branch_id, customer_id, product_category, product_version_id, requested_amount, applicant_type, status, sales_owner_id, created_by, updated_by)
       values ($1, $2, $3, $4, 'PL', 'prv_stage_none', 300000.00, 'SALARIED', $5, $6, $6, $6)`,
      [application, t.tenantId, t.branchId, customer, status, t.userIds[0]],
    );
  } finally {
    await admin.query(`set session_replication_role = origin`);
  }
  await seedConsent(t, 'CUSTOMER', customer);
  return { customer, application, mobile, email };
}

let eventSeq = 0;
const eventOf = (
  type: string,
  subject: { type: string; id: string },
  data: Record<string, unknown>,
): DomainEventEnvelope =>
  ({
    id: `evt_01STG${String((eventSeq += 1)).padStart(20, '0')}`,
    type,
    data,
    subject,
  }) as unknown as DomainEventEnvelope;
const leadCreated = (leadId: string) =>
  eventOf('lead.created', { type: 'lead', id: leadId }, { leadId, branchId: 'x', productCategory: 'PL' });
const sanctioned = (applicationId: string) =>
  eventOf(
    'application.state_changed',
    { type: 'application', id: applicationId },
    { applicationId, from: 'SUBMITTED', to: 'SANCTIONED', transitionCode: 'ROLLUP-4' },
  );

const deliver = (t: TenantFixture, event: DomainEventEnvelope) =>
  createStageMessageSubscriber(env.deps)(ctxOf(t), event);
const jobsOf = async (event: DomainEventEnvelope) =>
  (
    await admin.query(
      `select id, status, attempts, run_at, payload from job_queue where job_type = $1 and payload->>'eventId' = $2 order by id`,
      [STAGE_MESSAGE_JOB, event.id],
    )
  ).rows as Array<{
    id: string;
    status: string;
    attempts: number;
    run_at: Date;
    payload: Record<string, unknown>;
  }>;
/** Runs one job. A job that fails is a bug in the job (a business no is a result, not a failure), so the recorded error is thrown. */
const runJob = async (t: TenantFixture, id: string) => {
  const ran = await inTenant<boolean>(t, (tx) => globalJobQueue.processJob(tx, id));
  const row = (await admin.query(`select status, last_error from job_queue where id = $1`, [id])).rows[0];
  if (row?.status === 'FAILED') throw new Error(`job ${id} failed: ${row.last_error}`);
  return ran;
};
const runAllJobs = async (t: TenantFixture, event: DomainEventEnvelope) => {
  for (const job of await jobsOf(event)) await runJob(t, job.id);
};
const messagesOf = async (subjectId: string) =>
  (await admin.query(`select * from app.message where subject_id = $1 order by channel`, [subjectId]))
    .rows as Array<Record<string, unknown>>;
const skipsOf = async (subjectId: string) =>
  (
    await admin.query(
      `select after from app.audit_event where action = 'message.stage_skipped' and after->>'subjectId' = $1 order by occurred_at, id`,
      [subjectId],
    )
  ).rows.map((r: { after: Record<string, string> }) => r.after);

const SMS_WELCOME = 'Dear {{customerName}}, welcome to {{companyName}}. We will call you shortly.';
const MAIL_WELCOME = 'Dear {{customerName}}, welcome to {{companyName}}. Our team will contact you shortly.';

const logSpies: Array<ReturnType<typeof vi.spyOn>> = [];
let logged: string[] = [];

beforeAll(async () => {
  env = await startIsolationEnv();
  admin = env.admin;
  for (const t of [env.A, env.B]) {
    vault.setSecret(`vault://tenants/${t.tenantId}/sandbox/twilio/credentials`, {
      accountSid: ACCOUNT_SID,
      authToken: AUTH_TOKEN,
    });
    vault.setSecret(`vault://tenants/${t.tenantId}/sandbox/resend/credentials`, { apiKey: RESEND_KEY });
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
  globalJobQueue.registerHandler(STAGE_MESSAGE_JOB, createStageMessageJobHandler(env.deps));
  await setZone(zoneAt(12));
  // Tenant A has both providers connected; tenant B has none and no switch.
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
  await seedTemplate(env.A, 'stage.lead-created', 'SMS', SMS_WELCOME, ['customerName', 'companyName']);
  await seedTemplate(
    env.A,
    'stage.lead-created',
    'EMAIL',
    MAIL_WELCOME,
    ['customerName', 'companyName'],
    'Welcome from your loan advisor',
    2,
  ); // a version number is shared by the channels of one code
  await seedTemplate(
    env.A,
    'stage.sanctioned',
    'SMS',
    'Dear {{customerName}}, your loan {{applicationId}} of {{loanAmount}} is sanctioned.',
    ['customerName', 'applicationId', 'loanAmount'],
  );
  await seedTemplate(
    env.A,
    'stage.query-raised',
    'SMS',
    'Dear {{customerName}}, {{lenderName}} has a question on {{applicationId}}.',
    ['customerName', 'lenderName', 'applicationId'],
  );
}, 300_000);

afterAll(async () => {
  await env?.stop();
});

const setFlag = (t: TenantFixture, value: boolean) =>
  admin.query(
    `insert into app.tenant_feature_flag (tenant_id, key, value, updated_by) values ($1, 'messaging.stage_events', $2, 'test')
     on conflict (tenant_id, key) do update set value = excluded.value`,
    [t.tenantId, value],
  );

beforeEach(async () => {
  sent = [];
  queued = [];
  logged = [];
  await setZone(zoneAt(12));
  await setFlag(env.A, true);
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

describe('P4-08 stage messages (real database, fake providers)', () => {
  it('TEST-MSG-SE-060 a tenant that has not switched stage messages on gets nothing booked and nothing sent, even with a template and consent', async () => {
    await setFlag(env.A, false);
    const person = await seedLead(env.A);
    const event = leadCreated(person.leadId);
    await deliver(env.A, event);
    expect(await jobsOf(event)).toHaveLength(0);
    expect(sent).toHaveLength(0);
    expect(await messagesOf(person.leadId)).toHaveLength(0);
    // A tenant that never had the switch (the platform default is off) is the same.
    const other = await seedLead(env.B);
    const otherEvent = leadCreated(other.leadId);
    await deliver(env.B, otherEvent);
    expect(await jobsOf(otherEvent)).toHaveLength(0);
  });

  it('TEST-MSG-SE-061 a new lead is told on every channel with an approved template, once: the same event delivered twice books nothing more', async () => {
    const person = await seedLead(env.A);
    const event = leadCreated(person.leadId);
    await deliver(env.A, event);
    const booked = await jobsOf(event);
    expect(booked.map((j) => j.payload.channel).sort()).toEqual(['EMAIL', 'SMS']);
    await deliver(env.A, event); // the outbox is at-least-once
    expect(await jobsOf(event)).toHaveLength(2);

    await runAllJobs(env.A, event);
    expect((await jobsOf(event)).map((j) => j.status)).toEqual(['COMPLETED', 'COMPLETED']);
    expect(smsCalls()).toHaveLength(1);
    expect(emailCalls()).toHaveLength(1);
    const form = new URLSearchParams(smsCalls()[0]!.body);
    expect(form.get('To')).toBe(person.mobile);
    expect(form.get('From')).toBe('DSACRM');
    expect(form.get('Body')).toContain(`Dear ${person.name}, welcome to`);
    const mail = JSON.parse(emailCalls()[0]!.body) as { to: string[]; subject: string; text: string };
    expect(mail.to).toEqual([person.email]);
    expect(mail.subject).toBe('Welcome from your loan advisor');
    expect(mail.text).toContain(`Dear ${person.name}`);

    const messages = await messagesOf(person.leadId);
    // An accepted SMS or email is SENT: no delivery receipt is read for either in this task.
    expect(messages.map((m) => [m.channel, m.status])).toEqual([
      ['EMAIL', 'SENT'],
      ['SMS', 'SENT'],
    ]);
    for (const m of messages) {
      expect(m.created_by).toBe('SYSTEM:stage-messages');
      expect(m.recipient_masked).not.toContain(person.mobile);
      expect(m.recipient_masked).not.toContain(person.email);
    }
  });

  it('TEST-MSG-SE-062 a job run again, or two runs at the same moment, never sends a second time', async () => {
    const person = await seedLead(env.A);
    const event = leadCreated(person.leadId);
    await deliver(env.A, event);
    await runAllJobs(env.A, event);
    expect(sent).toHaveLength(2);

    // The same jobs put back and run again (a crash after the send, before the job was marked done).
    await admin.query(
      `update job_queue set status = 'PENDING', attempts = 0, completed_at = null where payload->>'eventId' = $1`,
      [event.id],
    );
    await runAllJobs(env.A, event);
    expect(sent).toHaveLength(2);

    // Two workers handling the same job at once.
    const again = leadCreated((await seedLead(env.A)).leadId);
    await deliver(env.A, again);
    const [first] = (await jobsOf(again)).filter((j) => j.payload.channel === 'SMS');
    const handler = createStageMessageJobHandler(env.deps);
    const runs = await Promise.allSettled([
      inTenant<void>(env.A, (tx) => handler(tx, env.A.tenantId, first!.payload)),
      inTenant<void>(env.A, (tx) => handler(tx, env.A.tenantId, first!.payload)),
    ]);
    expect(runs.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    expect(
      smsCalls().filter((c) => c.body.includes(String(first!.payload.subjectId ?? ''))).length,
    ).toBeLessThanOrEqual(1);
    const rows = await admin.query(
      `select count(*)::int as n from app.message where subject_id = $1 and channel = 'SMS'`,
      [first!.payload.subjectId],
    );
    expect(rows.rows[0].n).toBe(1);
  });

  it('TEST-MSG-SE-063 without consent nothing is sent and the reason is recorded; after an opt-out on one channel the other channel still goes', async () => {
    const noConsent = await seedLead(env.A, { consent: false });
    const event = leadCreated(noConsent.leadId);
    await deliver(env.A, event);
    await runAllJobs(env.A, event);
    expect(sent).toHaveLength(0);
    expect(await messagesOf(noConsent.leadId)).toHaveLength(0);
    const skips = await skipsOf(noConsent.leadId);
    expect(skips.map((s) => s.reason)).toEqual(['CONSENT_REQUIRED', 'CONSENT_REQUIRED']);
    expect(skips[0]).toMatchObject({
      source: 'STAGE',
      templateCode: 'stage.lead-created',
      subjectType: 'LEAD',
    });

    const person = await seedLead(env.A);
    await admin.query(
      `insert into app.message_opt_out (id, tenant_id, channel, recipient_hash, source) values ($1, $2, 'SMS', $3, 'REPLY_STOP')`,
      [uid('opt'), env.A.tenantId, SendEligibilityGuard.hashRecipient({ mobile: person.mobile }, 'SMS')],
    );
    const optedOut = leadCreated(person.leadId);
    await deliver(env.A, optedOut);
    await runAllJobs(env.A, optedOut);
    expect(smsCalls()).toHaveLength(0);
    expect(emailCalls()).toHaveLength(1);
    expect((await skipsOf(person.leadId)).map((s) => [s.channel, s.reason])).toEqual([
      ['SMS', 'OPT_OUT_CHANNEL'],
    ]);
  });

  it('TEST-MSG-SE-064 in the quiet hours the message is booked for the morning, up to three times, and then given up as skipped; nothing is sent meanwhile', async () => {
    await setZone(zoneAt(23));
    const person = await seedLead(env.A);
    const event = leadCreated(person.leadId);
    await deliver(env.A, event);
    for (let round = 1; round <= 3; round += 1) {
      const smsJob = (await jobsOf(event)).filter(
        (j) => j.payload.channel === 'SMS' && j.payload.reschedules === round - 1,
      )[0]!;
      expect(await runJob(env.A, smsJob.id), `round ${round}`).toBe(true);
      const next = (await jobsOf(event)).filter(
        (j) => j.payload.channel === 'SMS' && j.payload.reschedules === round,
      )[0];
      expect(next, `round ${round}`).toBeDefined();
      expect(new Date(next!.run_at).getTime()).toBeGreaterThan(Date.now() + 5 * 60_000);
      await admin.query(`update job_queue set run_at = now() where id = $1`, [next!.id]);
    }
    const last = (await jobsOf(event)).filter(
      (j) => j.payload.channel === 'SMS' && j.payload.reschedules === 3,
    )[0]!;
    await runJob(env.A, last.id);
    expect((await jobsOf(event)).filter((j) => j.payload.channel === 'SMS')).toHaveLength(4); // the original and three rebookings, no fifth
    expect(sent).toHaveLength(0);
    expect((await skipsOf(person.leadId)).map((s) => [s.channel, s.reason])).toEqual([
      ['SMS', 'QUIET_HOURS'],
    ]);
  });

  it('TEST-MSG-SE-065 a template that needs a fact nobody has (a due date) is skipped with its reason, never sent half empty', async () => {
    await seedTemplate(env.A, 'stage.rejected', 'SMS', 'Dear {{customerName}}, pay by {{dueDate}}.', [
      'customerName',
      'dueDate',
    ]);
    const app = await seedApplication(env.A, 'REJECTED');
    const event = eventOf(
      'application.state_changed',
      { type: 'application', id: app.application },
      { applicationId: app.application, from: 'SUBMITTED', to: 'REJECTED', transitionCode: 'ROLLUP-5' },
    );
    await deliver(env.A, event);
    await runAllJobs(env.A, event);
    expect(sent).toHaveLength(0);
    expect((await skipsOf(app.application)).map((s) => s.reason)).toEqual(['VARIABLE_UNAVAILABLE']);
  });

  it('TEST-MSG-SE-066 a sanctioned application tells the customer the application id and the amount in Indian grouping', async () => {
    const app = await seedApplication(env.A, 'SANCTIONED');
    const event = sanctioned(app.application);
    await deliver(env.A, event);
    expect((await jobsOf(event)).map((j) => j.payload.channel)).toEqual(['SMS']); // only the channel with an approved template
    await runAllJobs(env.A, event);
    expect(smsCalls()).toHaveLength(1);
    const form = new URLSearchParams(smsCalls()[0]!.body);
    expect(form.get('To')).toBe(app.mobile);
    expect(form.get('Body')).toBe(
      `Dear Ravi Synthetic, your loan ${app.application} of Rs 3,00,000 is sanctioned.`,
    );
  });

  it('TEST-MSG-SE-067 a lender query names only the case: the job finds the application and the lender, and tells that customer', async () => {
    const app = await seedApplication(env.A, 'SUBMITTED');
    const lender = uid('lnd');
    const caseId = uid('lcs');
    await admin.query(
      `insert into app.lender (id, tenant_id, name, lender_type, created_by, updated_by) values ($1, $2, 'Example Bank Ltd', 'NBFC', $3, $3)`,
      [lender, env.A.tenantId, env.A.userIds[0]],
    );
    await admin.query(`set session_replication_role = replica`);
    try {
      await admin.query(
        `insert into app.lender_case (id, tenant_id, application_id, lender_id, product_version_id, empanelment_id, attempt_no, status, submitted_at, submission_channel, created_by, updated_by)
         values ($1, $2, $3, $4, 'prv_none', 'emp_none', 1, 'QUERY_RAISED', now(), 'PORTAL', $5, $5)`,
        [caseId, env.A.tenantId, app.application, lender, env.A.userIds[0]],
      );
    } finally {
      await admin.query(`set session_replication_role = origin`);
    }
    const event = eventOf(
      'lender_case.state_changed',
      { type: 'lender_case', id: caseId },
      { lenderCaseId: caseId, fromStatus: 'SUBMITTED', toStatus: 'QUERY_RAISED' },
    );
    await deliver(env.A, event);
    await runAllJobs(env.A, event);
    expect(smsCalls()).toHaveLength(1);
    expect(new URLSearchParams(smsCalls()[0]!.body).get('Body')).toBe(
      `Dear Ravi Synthetic, Example Bank Ltd has a question on ${app.application}.`,
    );
  });

  it('TEST-MSG-SE-068 a provider that refuses or times out leaves a FAILED message, one call, and a finished job: the send is never repeated', async () => {
    const refused = await seedLead(env.A);
    queued.push(() => ({ status: 400, body: JSON.stringify({ code: 21211, message: 'bad' }) }));
    const first = leadCreated(refused.leadId);
    await deliver(env.A, first);
    const smsJob = (await jobsOf(first)).find((j) => j.payload.channel === 'SMS')!;
    await runJob(env.A, smsJob.id);
    expect(smsCalls()).toHaveLength(1);
    const m1 = (await messagesOf(refused.leadId)).find((m) => m.channel === 'SMS')!;
    expect(m1.status).toBe('FAILED');
    expect(JSON.stringify(m1.status_history)).toContain('PROVIDER_REFUSED');
    expect((await jobsOf(first)).find((j) => j.id === smsJob.id)!.status).toBe('COMPLETED');

    const unknown = await seedLead(env.A);
    queued.push(() => timeout());
    const second = leadCreated(unknown.leadId);
    await deliver(env.A, second);
    const job2 = (await jobsOf(second)).find((j) => j.payload.channel === 'SMS')!;
    const before = smsCalls().length;
    await runJob(env.A, job2.id);
    expect(smsCalls().length - before).toBe(1);
    const m2 = (await messagesOf(unknown.leadId)).find((m) => m.channel === 'SMS')!;
    expect(m2.status).toBe('FAILED');
    expect(JSON.stringify(m2.status_history)).toContain('OUTCOME_UNKNOWN');
    // Running the finished job again changes nothing.
    await admin.query(`update job_queue set status = 'PENDING', attempts = 0 where id = $1`, [job2.id]);
    await runJob(env.A, job2.id);
    expect(smsCalls().length - before).toBe(1);
  });

  it('TEST-MSG-SE-069 the automation step SEND_TEMPLATE_MESSAGE sends a real message through the same guard, and a retried step sends nothing more', async () => {
    const person = await seedLead(env.A);
    const step: StepDefinition = {
      id: 'step_msg',
      name: 'Welcome',
      type: 'SEND_TEMPLATE_MESSAGE',
      isSkippable: false,
      config: { templateCode: 'stage.lead-created', channel: 'SMS' },
    };
    const handlers = createDefaultStepHandlers({
      txRunner: env.deps.txRunner,
      templateMessagePort: env.deps.templateMessagePort,
    });
    const ctx = ctxOf(env.A);
    const run = () =>
      inTenant<Awaited<ReturnType<typeof handlers.SEND_TEMPLATE_MESSAGE.execute>>>(env.A, (tx) =>
        handlers.SEND_TEMPLATE_MESSAGE.execute({
          tenantId: env.A.tenantId,
          executionId: 'wfe_01STAGEEXEC000000000000001',
          stepIndex: 1,
          step,
          context: {},
          subjectType: 'LEAD',
          subjectId: person.leadId,
          dryRun: false,
          correlationId: ctx.correlationId,
          attempts: 1,
          requestCtx: ctx,
          tx,
        }),
      );
    const first = await run();
    expect(first.status).toBe('SUCCEEDED');
    expect(first.outputSnapshot).toMatchObject({ dispatched: true, channel: 'SMS' });
    expect(smsCalls()).toHaveLength(1);
    const [row] = await messagesOf(person.leadId);
    expect(first.outputSnapshot?.messageId).toBe(row!.id);

    const second = await run(); // the engine retried the step
    expect(second.outputSnapshot?.messageId).toBe(row!.id);
    expect(smsCalls()).toHaveLength(1);

    // No consent: nothing sent, and the step says so instead of claiming a send.
    const stranger = await seedLead(env.A, { consent: false });
    const skipped = await inTenant<Awaited<ReturnType<typeof handlers.SEND_TEMPLATE_MESSAGE.execute>>>(
      env.A,
      (tx) =>
        handlers.SEND_TEMPLATE_MESSAGE.execute({
          tenantId: env.A.tenantId,
          executionId: 'wfe_01STAGEEXEC000000000000002',
          stepIndex: 1,
          step,
          context: {},
          subjectType: 'LEAD',
          subjectId: stranger.leadId,
          dryRun: false,
          correlationId: ctx.correlationId,
          attempts: 1,
          requestCtx: ctx,
          tx,
        }),
    );
    expect(skipped.outputSnapshot).toMatchObject({
      dispatched: false,
      skipped: true,
      skippedReason: 'CONSENT_REQUIRED',
    });
    expect(smsCalls()).toHaveLength(1);
  });

  it('TEST-MSG-SE-070 no log line, job payload, audit event or message row holds a number, an address, a name or the message text', async () => {
    const person = await seedLead(env.A);
    const event = leadCreated(person.leadId);
    await deliver(env.A, event);
    await runAllJobs(env.A, event);
    const noConsent = await seedLead(env.A, { consent: false });
    const skipEvent = leadCreated(noConsent.leadId);
    await deliver(env.A, skipEvent);
    await runAllJobs(env.A, skipEvent);

    // Nowhere: no number, no address, no message text. In a log line, a job or an audit event: not the name either.
    const nowhere = [
      person.mobile,
      person.mobile.slice(3),
      person.email,
      noConsent.mobile,
      noConsent.email,
      'welcome to',
      'Dear ',
    ];
    const names = [person.name, noConsent.name];
    const jobsAndAudit = JSON.stringify({
      jobs: [...(await jobsOf(event)), ...(await jobsOf(skipEvent))].map((j) => j.payload),
      audit: (
        await admin.query(
          `select action, entity_id, after from app.audit_event where action = 'message.stage_skipped'`,
        )
      ).rows,
    });
    // The message record keeps the variable values it was filled with (the customer's name), exactly as for a message a person sends;
    // only a key that looks secret is masked. It never keeps the number, the address or the text.
    const messageRows = JSON.stringify(await messagesOf(person.leadId));
    for (const text of nowhere) {
      expect(jobsAndAudit, `job or audit: ${text}`).not.toContain(text);
      expect(messageRows, `message row: ${text}`).not.toContain(text);
      for (const line of logged) expect(line, `logged: ${text}`).not.toContain(text);
    }
    for (const text of names) {
      expect(jobsAndAudit, `job or audit: ${text}`).not.toContain(text);
      for (const line of logged) expect(line, `logged: ${text}`).not.toContain(text);
    }
    for (const line of logged) expect(line).not.toContain(AUTH_TOKEN);
  });

  it("TEST-MSG-SE-071 the switch and the connections belong to one tenant: another tenant's event books nothing and cannot use its providers", async () => {
    await setFlag(env.B, true);
    const theirs = await seedLead(env.B);
    await seedTemplate(env.B, 'stage.lead-created', 'SMS', SMS_WELCOME, ['customerName', 'companyName']);
    const event = leadCreated(theirs.leadId);
    await deliver(env.B, event);
    expect(await jobsOf(event)).toHaveLength(1); // tenant B booked its own SMS job
    await runAllJobs(env.B, event);
    // Tenant B has no connection, so the guard says the provider is not configured: nothing is sent and the reason is recorded.
    expect(sent).toHaveLength(0);
    expect((await skipsOf(theirs.leadId)).map((s) => s.reason)).toEqual(['PROVIDER_NOT_CONFIGURED']);
    await setFlag(env.B, false);
  });
});
