// TEST-RSN: P4-01 enquiry outcome and reasons on a lead (owner: Bhushan; migration 0113), with the in-memory lead repository.
// A Not interested outcome needs an active reason of the Not interested list; a retired reason is refused on a new pick but still
// shows on the lead that carries it; Follow up needs a future time and books one task; Disqualify takes a reason from the lists and
// derives the coarse code; each recorded outcome writes one thread row and one event; another tenant's reason or thread is never
// reachable. Synthetic data only.
import type { RequestContext, Tx, TxRunner } from '@dsa/contracts';
import {
  FakeApplicationPort,
  FakeDecisionPort,
  FakeTaskPort,
  FakeUserDirectoryPort,
} from '@dsa/contracts/fakes';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryLeadRepository, type ReasonRow } from '../src/modules/crm/leads/repository';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const txRunner: TxRunner = {
  async withTenantTx<T>(_ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return fn({} as Tx);
  },
};

const TENANT_A = 'ten_01JTESTTENANTA0000000000000';
const TENANT_B = 'ten_01JTESTTENANTB0000000000000';
const id26 = (seed: string) => seed.padEnd(26, '0');
const RATE = `rsn_${id26('01JRATE')}`;
const RETIRED = `rsn_${id26('01JRETXRED')}`;
const LOW_CIBIL = `rsn_${id26('01JC1B1')}`;
const DUPLICATE = `rsn_${id26('01JDVP')}`;
const LENDER = `rsn_${id26('01JKENDER')}`;
const OTHER_TENANT = `rsn_${id26('01JTENANTB')}`;

const grantsAll = ['lead.create', 'lead.read', 'lead.update', 'lead.qualify', 'lead.reopen'] as const;
const principal = (tenantId: string, codes: readonly string[] = grantsAll) =>
  testPrincipal({
    tenantId,
    grants: codes.map((code) => ({ code, scope: 'TENANT', branchIds: [] })) as never,
  });

let repo: InMemoryLeadRepository;
let tasks: FakeTaskPort;

function reason(
  id: string,
  tenantId: string,
  reasonType: string,
  code: string,
  label: string,
  active = true,
): ReasonRow {
  const now = new Date('2026-12-01T00:00:00Z');
  return {
    id,
    tenant_id: tenantId,
    reason_type: reasonType,
    code,
    label,
    active,
    sort_order: 10,
    lock_version: 1,
    created_at: now,
    updated_at: now,
  };
}

function app(p = principal(TENANT_A)) {
  return createTestApp({
    auth: fakeAuth(p),
    deps: {
      txRunner,
      leadRepository: repo,
      applicationPort: new FakeApplicationPort(),
      decisionPort: new FakeDecisionPort(),
      taskPort: tasks,
      userDirectoryPort: new FakeUserDirectoryPort(),
    },
  });
}

let seq = 0;
async function newLead(a = app()): Promise<{ id: string; etag: string }> {
  seq += 1;
  const res = await request(a)
    .post('/v1/leads')
    .set('Idempotency-Key', `p401_lead_${seq}_${Math.random().toString(36).slice(2, 8)}`)
    .send({
      fullName: 'Synthetic Enquiry',
      mobile: `98765${String(10000 + seq).slice(-5)}`,
      productCategory: 'PL',
      branchId: 'br_blr_01',
      source: 'WALK_IN',
      consent: { purpose: 'CONTACT', noticeVersion: 'v1.0', channel: 'IN_PERSON' },
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.id, etag: res.headers.etag as string };
}

const patch = (a: ReturnType<typeof app>, id: string, etag: string, body: object) =>
  request(a).patch(`/v1/leads/${id}`).set('If-Match', etag).send(body);
const transition = (a: ReturnType<typeof app>, id: string, etag: string, body: object) =>
  request(a)
    .post(`/v1/leads/${id}/transitions`)
    .set('If-Match', etag)
    .set('Idempotency-Key', `p401_t_${Math.random().toString(36).slice(2, 10)}`)
    .send(body);

/** TC-LEAD-WF2-017: disqualifying needs contact attempted, so the new lead is first worked (T-LEAD-02, IN_PROGRESS). */
async function workedLead(a = app()): Promise<{ id: string; etag: string }> {
  const lead = await newLead(a);
  const res = await transition(a, lead.id, lead.etag, { transitionCode: 'T-LEAD-02' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { id: lead.id, etag: res.headers.etag as string };
}

beforeEach(() => {
  repo = new InMemoryLeadRepository();
  tasks = new FakeTaskPort();
  for (const r of [
    reason(RATE, TENANT_A, 'NOT_INTERESTED', 'RATE_TOO_HIGH', 'Rate too high'),
    reason(RETIRED, TENANT_A, 'NOT_INTERESTED', 'OLD_REASON', 'Old reason', false),
    reason(LOW_CIBIL, TENANT_A, 'DISQUALIFIED', 'LOW_CIBIL', 'Low CIBIL score'),
    reason(DUPLICATE, TENANT_A, 'DISQUALIFIED', 'DUPLICATE', 'Duplicate lead'),
    reason(LENDER, TENANT_A, 'LENDER_REJECT', 'POLICY_MISMATCH', 'Outside lender policy'),
    reason(OTHER_TENANT, TENANT_B, 'NOT_INTERESTED', 'RATE_TOO_HIGH', 'Rate too high'),
  ])
    repo.reasons.set(r.id, r);
});

describe('TEST-RSN P4-01 enquiry outcome on a lead', () => {
  it('TEST-RSN-L01 Not interested with an active reason records outcome, reason, one thread row and one event', async () => {
    const a = app();
    const lead = await newLead(a);
    const res = await patch(a, lead.id, lead.etag, {
      enquiryOutcome: 'NOT_INTERESTED',
      reasonId: RATE,
      enquiryNote: 'Wants a lower rate',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ enquiryOutcome: 'NOT_INTERESTED', reasonId: RATE, state: 'NEW' });
    expect(repo.enquiryHistory).toHaveLength(1);
    expect(repo.enquiryHistory[0]).toMatchObject({
      lead_id: lead.id,
      outcome: 'NOT_INTERESTED',
      reason_id: RATE,
      note: 'Wants a lower rate',
      source: 'LEAD_UPDATE',
    });
    const events = repo.outboxEvents.filter((e) => e.event_type === 'lead.enquiry_recorded');
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ outcome: 'NOT_INTERESTED', reasonCode: 'RATE_TOO_HIGH' });
    expect(JSON.stringify(events[0]!.payload)).not.toContain('Synthetic Enquiry');

    const thread = await request(a).get(`/v1/leads/${lead.id}/enquiry-history`);
    expect(thread.status).toBe(200);
    expect(thread.body.data[0]).toMatchObject({ outcome: 'NOT_INTERESTED', reasonLabel: 'Rate too high' });
  });

  it('TEST-RSN-L02 a retired reason is refused on a new pick (422) but stays visible on a lead that already carries it', async () => {
    const a = app();
    const lead = await newLead(a);
    const refused = await patch(a, lead.id, lead.etag, {
      enquiryOutcome: 'NOT_INTERESTED',
      reasonId: RETIRED,
    });
    expect(refused.status).toBe(422);
    expect(refused.body.error.details[0]).toMatchObject({ field: 'reasonId', issue: 'RETIRED' });
    expect(repo.enquiryHistory).toHaveLength(0);

    // Picked while active, retired afterwards: the lead and its thread keep it.
    const ok = await patch(a, lead.id, lead.etag, { enquiryOutcome: 'NOT_INTERESTED', reasonId: RATE });
    expect(ok.status).toBe(200);
    repo.reasons.set(RATE, { ...repo.reasons.get(RATE)!, active: false });
    const detail = await request(a).get(`/v1/leads/${lead.id}`);
    expect(detail.body.reasonId).toBe(RATE);
    const thread = await request(a).get(`/v1/leads/${lead.id}/enquiry-history`);
    expect(thread.body.data[0]).toMatchObject({ reasonId: RATE, reasonLabel: 'Rate too high' });
    // Re-sending the reason the lead already carries is not a new pick.
    const again = await patch(a, lead.id, ok.headers.etag as string, {
      enquiryOutcome: 'NOT_INTERESTED',
      reasonId: RATE,
    });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
  });

  it('TEST-RSN-L03 reasons of the wrong list, unknown or of another tenant are refused (422)', async () => {
    const a = app();
    const lead = await newLead(a);
    for (const [reasonId, issue] of [
      [LOW_CIBIL, 'WRONG_REASON_TYPE'],
      [LENDER, 'WRONG_REASON_TYPE'],
      [OTHER_TENANT, 'UNKNOWN'],
      [`rsn_${id26('01JNVNKNWN')}`, 'UNKNOWN'],
    ] as const) {
      const res = await patch(a, lead.id, lead.etag, { enquiryOutcome: 'NOT_INTERESTED', reasonId });
      expect(res.status, reasonId).toBe(422);
      expect(res.body.error.details[0]).toMatchObject({ field: 'reasonId', issue });
    }
    const missing = await patch(a, lead.id, lead.etag, { enquiryOutcome: 'NOT_INTERESTED' });
    expect(missing.status).toBe(422);
    expect(missing.body.error.details[0]).toMatchObject({ field: 'reasonId', issue: 'REQUIRED' });
    const withInterested = await patch(a, lead.id, lead.etag, {
      enquiryOutcome: 'INTERESTED',
      reasonId: RATE,
    });
    expect(withInterested.status).toBe(422);
    const noOutcome = await patch(a, lead.id, lead.etag, { reasonId: RATE });
    expect(noOutcome.status).toBe(422);
    expect(repo.enquiryHistory).toHaveLength(0);
  });

  it('TEST-RSN-L04 Follow up needs a future time, sets next follow-up and books one FOLLOW_UP task', async () => {
    const a = app();
    const lead = await newLead(a);
    const none = await patch(a, lead.id, lead.etag, { enquiryOutcome: 'FOLLOW_UP' });
    expect(none.status).toBe(422);
    const past = await patch(a, lead.id, lead.etag, {
      enquiryOutcome: 'FOLLOW_UP',
      nextFollowUpAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    expect(past.status).toBe(422);
    expect(past.body.error.details[0]).toMatchObject({ field: 'nextFollowUpAt', issue: 'IN_PAST' });

    const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const res = await patch(a, lead.id, lead.etag, { enquiryOutcome: 'FOLLOW_UP', nextFollowUpAt: at });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ enquiryOutcome: 'FOLLOW_UP', reasonId: null, nextFollowUpAt: at });
    const followUps = tasks.commands.filter((c) => c.idempotencyKey?.includes('enquiry-follow-up'));
    expect(followUps).toHaveLength(1);
    expect(followUps[0]).toMatchObject({
      type: 'FOLLOW_UP',
      dueAt: at,
      linked: { type: 'LEAD', id: lead.id },
    });
    expect(repo.enquiryHistory[0]).toMatchObject({ outcome: 'FOLLOW_UP', reason_id: null });
  });

  it('TEST-RSN-L05 Interested clears an earlier Not interested reason', async () => {
    const a = app();
    const lead = await newLead(a);
    const first = await patch(a, lead.id, lead.etag, { enquiryOutcome: 'NOT_INTERESTED', reasonId: RATE });
    const res = await patch(a, lead.id, first.headers.etag as string, { enquiryOutcome: 'INTERESTED' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enquiryOutcome: 'INTERESTED', reasonId: null });
    expect(repo.enquiryHistory.map((h) => h.outcome)).toEqual(['NOT_INTERESTED', 'INTERESTED']);
  });

  it('TEST-RSN-L06 Disqualify with a reason derives the coarse code, writes the status history and the thread', async () => {
    const a = app();
    const lead = await workedLead(a);
    const res = await transition(a, lead.id, lead.etag, { transitionCode: 'T-LEAD-05', reasonId: LOW_CIBIL });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      state: 'DISQUALIFIED',
      disqualificationReason: 'NOT_ELIGIBLE',
      reasonId: LOW_CIBIL,
    });
    const history = repo.statusHistories.filter(
      (h) => h.lead_id === lead.id && h.transition_code === 'T-LEAD-05',
    );
    expect(history).toHaveLength(1);
    expect(history[0]!.reason_code).toBe('LOW_CIBIL');
    expect(repo.enquiryHistory).toHaveLength(1);
    expect(repo.enquiryHistory[0]).toMatchObject({
      outcome: 'DISQUALIFIED',
      reason_id: LOW_CIBIL,
      source: 'TRANSITION',
    });

    const dup = await workedLead(a);
    const res2 = await transition(a, dup.id, dup.etag, { transitionCode: 'T-LEAD-05', reasonId: DUPLICATE });
    expect(res2.body.disqualificationReason).toBe('DUPLICATE');
    const ni = await workedLead(a);
    const res3 = await transition(a, ni.id, ni.etag, { transitionCode: 'T-LEAD-05', reasonId: RATE });
    expect(res3.body).toMatchObject({
      disqualificationReason: 'NOT_INTERESTED',
      enquiryOutcome: 'NOT_INTERESTED',
    });
  });

  it('TEST-RSN-L07 Disqualify refuses a retired or lender-reject reason, and a reason on any other transition', async () => {
    const a = app();
    const lead = await newLead(a);
    const retired = await transition(a, lead.id, lead.etag, {
      transitionCode: 'T-LEAD-05',
      reasonId: RETIRED,
    });
    expect(retired.status).toBe(422);
    const lender = await transition(a, lead.id, lead.etag, { transitionCode: 'T-LEAD-05', reasonId: LENDER });
    expect(lender.status).toBe(422);
    const other = await transition(a, lead.id, lead.etag, {
      transitionCode: 'T-LEAD-02',
      reasonId: LOW_CIBIL,
    });
    expect(other.status).toBe(422);
    expect(other.body.error.details[0]).toMatchObject({ field: 'reasonId', issue: 'NOT_ALLOWED' });
    expect((await request(a).get(`/v1/leads/${lead.id}`)).body.state).toBe('NEW');
  });

  it('TEST-RSN-L08 reopening a disqualified lead clears its loss reason; the thread keeps it', async () => {
    const a = app();
    const lead = await workedLead(a);
    const disq = await transition(a, lead.id, lead.etag, { transitionCode: 'T-LEAD-05', reasonId: RATE });
    const reopen = await transition(a, lead.id, disq.headers.etag as string, {
      transitionCode: 'T-LEAD-06',
      reasonCode: 'CUSTOMER_RECONNECTED',
    });
    expect(reopen.status, JSON.stringify(reopen.body)).toBe(200);
    expect(reopen.body).toMatchObject({ state: 'NEW', reasonId: null, enquiryOutcome: null });
    expect(repo.enquiryHistory).toHaveLength(1);
  });

  it('TEST-RSN-L09 a closed lead takes no outcome (409), and a user without lead.update is refused (403)', async () => {
    const a = app();
    const lead = await workedLead(a);
    const disq = await transition(a, lead.id, lead.etag, {
      transitionCode: 'T-LEAD-05',
      reasonId: LOW_CIBIL,
    });
    const res = await patch(a, lead.id, disq.headers.etag as string, { enquiryOutcome: 'INTERESTED' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');

    const open = await newLead(a);
    const reader = app(principal(TENANT_A, ['lead.read']));
    const denied = await patch(reader, open.id, open.etag, { enquiryOutcome: 'INTERESTED' });
    expect(denied.status).toBe(403);
  });

  it('TEST-RSN-L10 another tenant cannot read a lead’s follow-up thread (404)', async () => {
    const a = app();
    const lead = await newLead(a);
    await patch(a, lead.id, lead.etag, { enquiryOutcome: 'NOT_INTERESTED', reasonId: RATE });
    const res = await request(app(principal(TENANT_B))).get(`/v1/leads/${lead.id}/enquiry-history`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(RATE);
  });

  it('TEST-RSN-L11 an enquiry note refuses a PAN (422) and nothing is written', async () => {
    const a = app();
    const lead = await newLead(a);
    const res = await patch(a, lead.id, lead.etag, {
      enquiryOutcome: 'INTERESTED',
      enquiryNote: 'PAN ABCDE1234F',
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain('ABCDE1234F');
    expect(repo.enquiryHistory).toHaveLength(0);
  });
});
