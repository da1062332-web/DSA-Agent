// TEST-CUST-PHONE-INT POST /v1/customers/{id}/phone-reveal against a real database, with the production wiring (2026-12-15). Synthetic
// data only. The customer page's Show number: the primary mobile for the person about to dial it, audited, never in the audit row.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startIsolationEnv, type IsolationEnv } from '../../../tests/isolation/harness';

let env: IsolationEnv;
const WORKER: PermissionCode[] = ['customer.read', 'customer.create', 'customer.update', 'consent.record'];
const READER: PermissionCode[] = ['customer.read'];
const key = () => `ph_${Math.random().toString(36).slice(2, 10)}`;
const MOBILE = '9876500311';
const ids = {} as Record<'ok' | 'noConsent' | 'noMobile' | 'withdrawn' | 'other', string>;

const NOON_IST = new Date('2026-12-07T06:30:00.000Z');
const EIGHT_PM_IST = new Date('2026-12-07T14:30:00.000Z');

async function create(tenant: IsolationEnv['A'], fullName: string, primaryMobile?: string) {
  const res = await request(env.appAs(tenant, WORKER))
    .post('/v1/customers')
    .set('Idempotency-Key', key())
    .send({
      partyType: 'INDIVIDUAL',
      fullName,
      homeBranchId: tenant.branchId,
      ...(primaryMobile ? { primaryMobile } : {}),
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}
const consent = (tenant: IsolationEnv['A'], customerId: string, purpose = 'CONTACT') =>
  request(env.appAs(tenant, WORKER))
    .post(`/v1/customers/${customerId}/consents`)
    .set('Idempotency-Key', key())
    .send({ purpose, noticeVersion: 'NV-2026.1', channel: 'IN_PERSON' });
const reveal = (tenant: IsolationEnv['A'], customerId: string, codes: PermissionCode[] = WORKER) =>
  request(env.appAs(tenant, codes)).post(`/v1/customers/${customerId}/phone-reveal`).send({});
const audits = async (customerId: string) =>
  (
    await env.admin.query(
      `select actor_id, after::text as after from app.audit_event where entity_id = $1 and action = 'customer.phone_revealed'`,
      [customerId],
    )
  ).rows;

beforeAll(async () => {
  env = await startIsolationEnv();
  ids.ok = await create(env.A, 'Phone Synthetic Consented', MOBILE);
  expect((await consent(env.A, ids.ok)).status).toBe(201);
  ids.noConsent = await create(env.A, 'Phone Synthetic NoConsent', '9876500312');
  ids.noMobile = await create(env.A, 'Phone Synthetic NoMobile');
  expect((await consent(env.A, ids.noMobile)).status).toBe(201);
  ids.withdrawn = await create(env.A, 'Phone Synthetic Withdrawn', '9876500313');
  const given = await consent(env.A, ids.withdrawn);
  expect(given.status).toBe(201);
  await env.admin.query(
    `update app.consent_record set status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by = 'iso', withdrawal_reason = 'Test' where id = $1`,
    [given.body.id],
  );
  ids.other = await create(env.B, 'Phone Synthetic OtherTenant', '9876500314');
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-CUST-PHONE-INT customer phone reveal', () => {
  it('TEST-CUST-PHONE-INT-01 the primary mobile is shown with a tel: link, no-store, and audited without the number', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(NOON_IST);
    try {
      const res = await reveal(env.A, ids.ok);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        customerId: ids.ok,
        mobile: `+91${MOBILE}`,
        telUri: `tel:+91${MOBILE}`,
      });
      // The customer resource and the search stay masked.
      const detail = await request(env.appAs(env.A, WORKER)).get(`/v1/customers/${ids.ok}`);
      expect(JSON.stringify(detail.body)).not.toContain(MOBILE);
      const rows = await audits(ids.ok);
      expect(rows).toHaveLength(1);
      expect(rows[0].after).toContain('CALL');
      expect(rows[0].after).not.toContain(MOBILE);
    } finally {
      vi.useRealTimers();
    }
  });

  it('TEST-CUST-PHONE-INT-02 customer.update is needed: a reader gets 403, and an unknown id or another tenant gets 404', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(NOON_IST);
    try {
      const reader = await reveal(env.A, ids.ok, READER);
      expect(reader.status).toBe(403);
      expect(JSON.stringify(reader.body)).not.toContain(MOBILE);
      expect((await reveal(env.A, 'cust_does_not_exist')).status).toBe(404);
      const cross = await reveal(env.B, ids.ok);
      expect(cross.status).toBe(404);
      expect(JSON.stringify(cross.body)).not.toContain(MOBILE);
      expect(await audits(ids.ok)).toHaveLength(1); // only the success of -01
    } finally {
      vi.useRealTimers();
    }
  });

  it('TEST-CUST-PHONE-INT-03 no contact consent, or a withdrawn one, refuses with CONSENT_REQUIRED and audits nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(NOON_IST);
    try {
      for (const id of [ids.noConsent, ids.withdrawn]) {
        const res = await reveal(env.A, id);
        expect(res.status, id).toBe(422);
        expect(res.body.error.code).toBe('CONSENT_REQUIRED');
        expect(JSON.stringify(res.body)).not.toMatch(/\+?91\d{10}|98765003/);
        expect(await audits(id)).toEqual([]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('TEST-CUST-PHONE-INT-04 a customer with no mobile on file gets a plain refusal', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(NOON_IST);
    try {
      const res = await reveal(env.A, ids.noMobile);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.details[0]).toMatchObject({ field: 'mobile', issue: 'MISSING' });
      expect(await audits(ids.noMobile)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('TEST-CUST-PHONE-INT-05 RBI 101N: at 20:00 IST the number is not shown (409 OUTSIDE_CONTACT_HOURS) and nothing is audited', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(EIGHT_PM_IST);
    try {
      const res = await reveal(env.A, ids.ok);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error.details[0].issue).toBe('OUTSIDE_CONTACT_HOURS');
      expect(JSON.stringify(res.body)).not.toContain(MOBILE);
      expect(await audits(ids.ok)).toHaveLength(1); // still only the success of -01
    } finally {
      vi.useRealTimers();
    }
  });
});
