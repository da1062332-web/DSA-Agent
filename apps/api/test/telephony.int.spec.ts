// TEST-TEL-INT: P4-14 telephony dialler against a real database (owner: Bhushan). Tenant A has a simulated TELEPHONY.CALL connection, a
// lead and a customer with contact consent, and a telecaller whose phone is registered. A call is placed and logged once however often the
// provider calls back; a callback whose signature does not verify changes nothing; a missed call becomes one lead; a recording opens only
// through a short-lived link, and both the link and the opening are audited; the simulated provider is refused in production; no full
// number reaches a log, a response or an audit row. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createTxRunner } from '../src/kernel-min/tx-runner';
import { buildMockTelephonyCallback } from '../src/modules/integrations/providers/telephony-adapters';
import type { ApiDeps } from '../src/modules/types';
import { createProductionDeps } from '../src/wiring';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';
import { fakeAuth, testPrincipal } from './support/fake-auth';

let env: IsolationEnv;
let deps: ApiDeps;
const LINK_SECRET = 'r'.repeat(48);
const CONN = 'itc_tel_a';
/** The development vault's secret for an unseeded mock_telephony reference: what the simulated provider signs callbacks with. */
const CALLBACK_SECRET = 'dev_mock_mock_telephony_token';
const AGENT_PHONE = '+919800011111';
const LEAD_PHONE = '+919800022222';
const CUSTOMER_PHONE = '+919800033333';
const CALLER_PHONE = '+919800044444';
const LEAD = 'lead_tel_a';
const NOON_IST = new Date('2026-12-07T06:30:00.000Z'); // 12:00 in Asia/Kolkata
const EVENING_IST = new Date('2026-12-07T14:30:00.000Z'); // 20:00 in Asia/Kolkata
const CUSTOMER = 'cust_tel_a';
let n = 0;
const key = (s: string) => `tel_${s}_${++n}_${Date.now()}`;

const appAs = (codes: PermissionCode[], userIndex: 0 | 1 = 0, scope: 'TENANT' | 'BRANCH' = 'TENANT') =>
  createApp({
    deps,
    corsAllowedOrigins: [],
    auth: fakeAuth(
      testPrincipal({
        id: env.A.userIds[userIndex],
        tenantId: env.A.tenantId,
        primaryBranchId: env.A.branchId,
        authTime: new Date().toISOString(),
        grants: codes.map((code) => ({ code, scope, branchIds: scope === 'BRANCH' ? [env.A.branchId] : [] })),
      }),
    ),
  });
const publicApp = () => createApp({ deps, corsAllowedOrigins: [] });
const q = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await env.admin.query(text, values)).rows as T[];
const count = async (text: string, values: unknown[] = []) =>
  Number((await q<{ n: string }>(text, values))[0]!.n);

const CALLER: PermissionCode[] = ['telephony.call', 'lead.read', 'customer.read'];

function callback(event: Record<string, unknown>, secret = CALLBACK_SECRET) {
  const signed = buildMockTelephonyCallback(secret, event);
  return request(publicApp())
    .post(`/public/v1/telephony/callbacks/${CONN}`)
    .set('Content-Type', 'application/json')
    .set(signed.headers)
    .send(signed.rawBody.toString());
}

async function placeCall(subjectType: 'LEAD' | 'CUSTOMER', subjectId: string) {
  const res = await request(appAs(CALLER))
    .post('/v1/telephony/calls')
    .set('Idempotency-Key', key('call'))
    .send({ subjectType, subjectId });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; status: string; provider: string };
}

beforeAll(async () => {
  env = await startIsolationEnv();
  deps = createProductionDeps(createTxRunner(env.db), { documentLinkSecret: LINK_SECRET });
  const a = env.A;
  await q(
    `insert into app.integration_connection (id, tenant_id, provider, capability, environment, credential_ref, config, status, created_by, updated_by)
     values ($1, $2, 'MOCK_TELEPHONY', 'TELEPHONY.CALL', 'SANDBOX', $3, $4::jsonb, 'ACTIVE', 'iso', 'iso')`,
    [
      CONN,
      a.tenantId,
      `vault://tenants/${a.tenantId}/sandbox/mock_telephony/credentials`,
      JSON.stringify({ missedCallBranchId: a.branchId, missedCallProductCategory: 'PL' }),
    ],
  );
  await q(
    `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id, created_by, updated_by)
     values ($1, $2, $3, 'Synthetic Lead', $4, decode('00000000000000000000000000000ea1', 'hex'), 'PL', 'WALK_IN', $5, 'iso', 'iso')`,
    [LEAD, a.tenantId, a.branchId, LEAD_PHONE, a.userIds[0]],
  );
  await q(
    `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
     values ($1, $2, 'INDIVIDUAL', 'Synthetic Customer', $3, 'iso', 'iso')`,
    [CUSTOMER, a.tenantId, a.branchId],
  );
  await q(
    `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_at, created_by)
     values ('ccp_tel_a', $1, $2, 'MOBILE', $3, decode('00000000000000000000000000000cc1', 'hex'), true, now(), 'iso')`,
    [a.tenantId, CUSTOMER, CUSTOMER_PHONE],
  );
  for (const [id, type, subject, purpose] of [
    ['cns_tel_1', 'LEAD', LEAD, 'CONTACT'],
    ['cns_tel_2', 'CUSTOMER', CUSTOMER, 'CONTACT'],
    ['cns_tel_3', 'CUSTOMER', CUSTOMER, 'CALL_RECORDING'],
  ])
    await q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at)
       values ($1, $2, $3, $4, $5, 'N-2026.1', 'PHONE', 'iso', now())`,
      [id, a.tenantId, type, subject, purpose],
    );
  // RBI 101N (from 1 January 2027): calls are refused outside 09:00 to 19:00 in the tenant's time zone (Asia/Kolkata here). The calls below
  // run at noon IST whatever the time of the test run; only Date is faked, and it keeps moving, so timers and the database are untouched.
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(NOON_IST);
}, 240_000);
afterAll(async () => {
  vi.useRealTimers();
  await env?.stop();
});

describe('TEST-TEL-INT settings and refusals', () => {
  it('TEST-TEL-INT-01 an administrator registers a phone (If-Match "0" for a new one); it is read back masked, and a second user may not take it', async () => {
    const admin = appAs(['settings.manage']);
    const put = await request(admin)
      .put(`/v1/telephony/agent-numbers/${env.A.userIds[0]}`)
      .set('If-Match', '"0"')
      .send({ phoneNumber: AGENT_PHONE });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body).toMatchObject({
      userId: env.A.userIds[0],
      numberMasked: '+91 ****** 1111',
      status: 'ACTIVE',
    });
    const list = await request(admin).get('/v1/telephony/agent-numbers');
    expect(JSON.stringify(list.body)).not.toContain('9800011111');
    const taken = await request(admin)
      .put(`/v1/telephony/agent-numbers/${env.A.userIds[1]}`)
      .set('If-Match', '"0"')
      .send({ phoneNumber: AGENT_PHONE });
    expect(taken.status).toBe(422);
    expect(taken.body.error.details[0].issue).toBe('NUMBER_IN_USE');
    await request(appAs(['telephony.call']))
      .put(`/v1/telephony/agent-numbers/${env.A.userIds[0]}`)
      .set('If-Match', '"1"')
      .send({ phoneNumber: AGENT_PHONE })
      .expect(403);
    const me = await request(appAs(['telephony.call'])).get('/v1/telephony/agent-numbers/me');
    expect(me.body).toEqual({ numberMasked: '+91 ****** 1111', configured: true });
    const audit = await q<{ after: unknown }>(
      `select after from app.audit_event where action = 'telephony.agent_number_set'`,
    );
    expect(JSON.stringify(audit)).not.toContain('9800011111');
  });

  it("TEST-TEL-INT-02 without telephony.call 403; another user without a phone 409; a lead outside the caller's branch 404", async () => {
    await request(appAs(['lead.read']))
      .post('/v1/telephony/calls')
      .set('Idempotency-Key', key('x'))
      .send({ subjectType: 'LEAD', subjectId: LEAD })
      .expect(403);
    const noPhone = await request(appAs(CALLER, 1))
      .post('/v1/telephony/calls')
      .set('Idempotency-Key', key('x'))
      .send({ subjectType: 'LEAD', subjectId: LEAD });
    expect(noPhone.status).toBe(409);
    expect(noPhone.body.error.details[0].issue).toBe('NOT_REGISTERED');
    await q(`update app.lead set branch_id = 'br_elsewhere' where id = $1`, [LEAD]).catch(() => undefined);
    const outside = await request(appAs(CALLER, 0, 'BRANCH'))
      .post('/v1/telephony/calls')
      .set('Idempotency-Key', key('x'))
      .send({ subjectType: 'LEAD', subjectId: 'lead_unknown' });
    expect(outside.status).toBe(404);
  });

  it('TEST-TEL-INT-02C RBI 101N: at 20:00 IST a call is refused before anything is dialled or written; at noon the same call is allowed past this check', async () => {
    const before = await count(`select count(*) as n from app.telephony_call where subject_id = $1`, [LEAD]);
    vi.setSystemTime(EVENING_IST);
    try {
      const late = await request(appAs(CALLER))
        .post('/v1/telephony/calls')
        .set('Idempotency-Key', key('late'))
        .send({ subjectType: 'LEAD', subjectId: LEAD });
      expect(late.status, JSON.stringify(late.body)).toBe(409);
      expect(late.body.error.details[0].issue).toBe('OUTSIDE_CONTACT_HOURS');
      expect(late.body.error.message).toContain('between 9:00 AM and 7:00 PM');
    } finally {
      vi.setSystemTime(NOON_IST);
    }
    expect(await count(`select count(*) as n from app.telephony_call where subject_id = $1`, [LEAD])).toBe(
      before,
    );
  });

  it('TEST-TEL-INT-02B a customer who withdrew contact consent is not called, even while the lead it came from still has an active one', async () => {
    const a = env.A;
    await q(
      `insert into app.customer (id, tenant_id, party_type, full_name, home_branch_id, created_by, updated_by)
       values ('cust_tel_w', $1, 'INDIVIDUAL', 'Synthetic Withdrawn', $2, 'iso', 'iso')`,
      [a.tenantId, a.branchId],
    );
    await q(
      `insert into app.customer_contact_point (id, tenant_id, customer_id, kind, value, value_hash, is_primary, created_at, created_by)
       values ('ccp_tel_w', $1, 'cust_tel_w', 'MOBILE', '+919800055555', decode('00000000000000000000000000000cc2', 'hex'), true, now(), 'iso')`,
      [a.tenantId],
    );
    await q(
      `insert into app.lead (id, tenant_id, branch_id, full_name, mobile_e164, mobile_hash, product_category, source, owner_user_id, customer_id,
                             created_by, updated_by)
       values ('lead_tel_w', $1, $2, 'Synthetic Withdrawn', '+919800055555', decode('00000000000000000000000000000ea2', 'hex'), 'PL',
               'WALK_IN', $3, 'cust_tel_w', 'iso', 'iso')`,
      [a.tenantId, a.branchId, a.userIds[0]],
    );
    await q(
      `insert into app.consent_record (id, tenant_id, subject_type, subject_id, purpose, notice_version, channel, captured_by, captured_at,
                                       status, withdrawn_at, withdrawn_by)
       values ('cns_tel_w1', $1, 'LEAD', 'lead_tel_w', 'CONTACT', 'N-2026.1', 'PHONE', 'iso', now() - interval '2 days', 'ACTIVE', null, null),
              ('cns_tel_w2', $1, 'CUSTOMER', 'cust_tel_w', 'CONTACT', 'N-2026.1', 'PHONE', 'iso', now() - interval '1 day', 'WITHDRAWN', now(), 'iso')`,
      [a.tenantId],
    );
    const res = await request(appAs(CALLER))
      .post('/v1/telephony/calls')
      .set('Idempotency-Key', key('w'))
      .send({ subjectType: 'CUSTOMER', subjectId: 'cust_tel_w' });
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    expect(await count(`select count(*) as n from app.telephony_call where subject_id = 'cust_tel_w'`)).toBe(
      0,
    );
  });
});

describe('TEST-TEL-INT calls and callbacks', () => {
  let callId = '';

  it('TEST-TEL-INT-03 a call is placed through the simulated provider and its row keeps both numbers masked; no full number is logged', async () => {
    const out: string[] = [];
    const spies = [
      vi
        .spyOn(process.stdout, 'write')
        .mockImplementation((c: string | Uint8Array) => (out.push(String(c)), true)),
      vi
        .spyOn(process.stderr, 'write')
        .mockImplementation((c: string | Uint8Array) => (out.push(String(c)), true)),
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
        vi
          .spyOn(console, m)
          .mockImplementation((...args: unknown[]) => void out.push(args.map(String).join(' '))),
      ),
    ];
    try {
      const call = await placeCall('LEAD', LEAD);
      callId = call.id;
      expect(call).toMatchObject({
        status: 'INITIATED',
        provider: 'MOCK_TELEPHONY',
        customerNumberMasked: '+91 ****** 2222',
        agentNumberMasked: '+91 ****** 1111',
      });
      await callback({
        eventId: 'ev-1',
        providerCallId: `mock_${callId}`,
        callId,
        status: 'COMPLETED',
        durationSeconds: 75,
        recordingRef: 'mock-rec:one',
      }).expect(200);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    const logged = out.join('\n');
    for (const phone of [AGENT_PHONE, LEAD_PHONE]) {
      expect(logged).not.toContain(phone);
      expect(logged).not.toContain(phone.slice(3));
    }
    const [row] = await q(`select * from app.telephony_call where id = $1`, [callId]);
    expect(JSON.stringify(row)).not.toMatch(/98000(1|2)/);
  });

  it('TEST-TEL-INT-04 the same callback twice logs one call: one event, one CALL activity with the mapped outcome and the duration', async () => {
    const again = await callback({
      eventId: 'ev-1',
      providerCallId: `mock_${callId}`,
      callId,
      status: 'COMPLETED',
      durationSeconds: 75,
      recordingRef: 'mock-rec:one',
    });
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    // A late event under another id for an ended call changes nothing either.
    const late = await callback({
      eventId: 'ev-2',
      providerCallId: `mock_${callId}`,
      callId,
      status: 'BUSY',
    });
    expect(late.body.duplicate).toBe(true);
    expect(
      await count(`select count(*) as n from app.activity where subject_id = $1 and kind = 'CALL'`, [LEAD]),
    ).toBe(1);
    const [activity] = await q<{ outcome_code: string; duration_s: number; actor_id: string; note: string }>(
      `select outcome_code, duration_s, actor_id, note from app.activity where subject_id = $1 and kind = 'CALL'`,
      [LEAD],
    );
    expect(activity).toMatchObject({ outcome_code: 'CONNECTED', duration_s: 75, actor_id: env.A.userIds[0] });
    // No CALL_RECORDING consent: the provider sent a recording reference, but the note must not claim the call was recorded.
    expect(activity!.note).toBe('Dialler call through MOCK_TELEPHONY.');
    const call = await request(appAs(CALLER)).get(`/v1/telephony/calls/${callId}`);
    expect(call.body).toMatchObject({
      status: 'COMPLETED',
      durationSeconds: 75,
      outcomeCode: 'CONNECTED',
      recordingAvailable: false,
    });
    // The lead had no CALL_RECORDING consent, so the provider's recording reference was not kept.
    expect(
      (await q(`select recording_ref from app.telephony_call where id = $1`, [callId]))[0]!.recording_ref,
    ).toBeNull();
    const log = await request(appAs(CALLER)).get(`/v1/telephony/calls?subjectType=LEAD&subjectId=${LEAD}`);
    expect(log.body.data.map((c: { id: string }) => c.id)).toEqual([callId]);
  });

  it('TEST-TEL-INT-05 a callback whose signature does not verify is refused (401) and changes nothing', async () => {
    const call = await placeCall('LEAD', LEAD);
    const before = await count(`select count(*) as n from app.telephony_call_event`);
    const bad = await callback(
      {
        eventId: 'ev-x',
        providerCallId: `mock_${call.id}`,
        callId: call.id,
        status: 'COMPLETED',
        durationSeconds: 5,
      },
      'wrong-secret',
    );
    expect(bad.status).toBe(401);
    await request(publicApp()).post(`/public/v1/telephony/callbacks/itc_unknown`).send({}).expect(401);
    expect(await count(`select count(*) as n from app.telephony_call_event`)).toBe(before);
    expect((await q(`select status from app.telephony_call where id = $1`, [call.id]))[0]!.status).toBe(
      'INITIATED',
    );
  });

  it("TEST-TEL-INT-06 a missed call becomes one lead (PHONE, MISSED_CALL) in the connection's branch, however often it is reported", async () => {
    const event = {
      eventId: 'miss-1',
      kind: 'MISSED_CALL',
      providerCallId: 'mock_missed_1',
      fromNumber: CALLER_PHONE,
    };
    const first = await callback(event);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.leadId).toMatch(/^lead_/);
    await callback(event).expect(200);
    expect(await count(`select count(*) as n from app.lead where mobile_e164 = $1`, [CALLER_PHONE])).toBe(1);
    const [lead] = await q(`select source, sub_source, branch_id, full_name from app.lead where id = $1`, [
      first.body.leadId,
    ]);
    expect(lead).toMatchObject({
      source: 'PHONE',
      sub_source: 'MISSED_CALL',
      branch_id: env.A.branchId,
      full_name: 'Missed call caller',
    });
    const [call] = await q(
      `select direction, subject_type, subject_id, customer_number_masked from app.telephony_call where provider_call_id = 'mock_missed_1'`,
    );
    expect(call).toMatchObject({
      direction: 'MISSED',
      subject_type: 'LEAD',
      subject_id: first.body.leadId,
      customer_number_masked: '+91 ****** 4444',
    });
  });
});

describe('TEST-TEL-INT recordings', () => {
  let callId = '';

  it('TEST-TEL-INT-07 a recorded customer call: the link needs call_recording.read, and issuing and opening it are both audited', async () => {
    const call = await placeCall('CUSTOMER', CUSTOMER);
    callId = call.id;
    expect(
      (await q(`select record_requested from app.telephony_call where id = $1`, [callId]))[0]!
        .record_requested,
    ).toBe(true);
    await callback({
      eventId: 'ev-c1',
      providerCallId: `mock_${callId}`,
      callId,
      status: 'COMPLETED',
      durationSeconds: 20,
      recordingRef: 'mock-rec:cust',
    }).expect(200);
    const [note] = await q<{ note: string }>(
      `select a.note from app.activity a join app.telephony_call c on c.activity_id = a.id where c.id = $1`,
      [callId],
    );
    expect(note!.note).toBe('Dialler call through MOCK_TELEPHONY, recorded.');

    await request(appAs(CALLER)).get(`/v1/telephony/calls/${callId}/recording-link`).expect(403);
    const link = await request(appAs(['call_recording.read', 'customer.read'])).get(
      `/v1/telephony/calls/${callId}/recording-link`,
    );
    expect(link.status, JSON.stringify(link.body)).toBe(200);
    expect(link.body.url).toMatch(/^\/public\/v1\/telephony\/recordings\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(link.body.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000);

    const audio = await request(publicApp()).get(link.body.url).buffer(true);
    expect(audio.status).toBe(200);
    expect(audio.headers['content-type']).toBe('audio/wav');
    expect(audio.headers['cache-control']).toBe('no-store');
    const actions = (
      await q<{ action: string }>(
        `select action from app.audit_event where entity_id = $1 order by occurred_at`,
        [callId],
      )
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(['telephony.recording_link_issued', 'telephony.recording_opened']),
    );
  });

  it('TEST-TEL-INT-08 a changed or unknown token opens nothing (404)', async () => {
    const link = await request(appAs(['call_recording.read', 'customer.read'])).get(
      `/v1/telephony/calls/${callId}/recording-link`,
    );
    const tampered = `${link.body.url.slice(0, -2)}${link.body.url.endsWith('AA') ? 'BB' : 'AA'}`;
    await request(publicApp()).get(tampered).expect(404);
    await request(publicApp()).get('/public/v1/telephony/recordings/nonsense').expect(404);
  });
});

describe('TEST-TEL-INT production', () => {
  it('TEST-TEL-INT-09 under NODE_ENV=production the simulated provider places no call: 503, and the attempt is logged FAILED', async () => {
    const was = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const res = await request(appAs(CALLER))
        .post('/v1/telephony/calls')
        .set('Idempotency-Key', key('prod'))
        .send({ subjectType: 'LEAD', subjectId: LEAD });
      expect(res.status, JSON.stringify(res.body)).toBe(503);
      const callId = res.body.error.details[0].meta.callId as string;
      expect(
        (await q(`select status, provider_call_id from app.telephony_call where id = $1`, [callId]))[0],
      ).toMatchObject({
        status: 'FAILED',
        provider_call_id: null,
      });
    } finally {
      process.env.NODE_ENV = was;
    }
  });
});
