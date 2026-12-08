// TEST-SEC-001 cases for the DPDP breach register (API-PRV-BRC-001..004; migration 0176), with the register's own rules shown in tenant A:
// the 72-hour deadline, notices recorded once, CONTAINED needs a containment note, CLOSED needs both Board notices and the people told.
// Tenant B holds every privacy and admin permission and can neither see nor change tenant A's breach. Synthetic data only.
import type { PermissionCode } from '@dsa/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_ADMIN, startIsolationEnv, type IsolationEnv } from '../harness';

let env: IsolationEnv;
const CODES: PermissionCode[] = [...ALL_ADMIN, 'privacy.manage', 'privacy.read'];
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
let breachId = '';

beforeAll(async () => {
  env = await startIsolationEnv();
}, 240_000);
afterAll(async () => {
  await env?.stop();
});

describe('TEST-SEC-001 data breach register', () => {
  it('API-PRV-BRC-001 and API-PRV-BRC-002: tenant A records a breach and sees it overdue after 72 hours; tenant B sees nothing', async () => {
    const created = await request(env.appAs(env.A, CODES))
      .post('/v1/data-breaches')
      .set('Idempotency-Key', 'iso-brc-a-0001')
      .send({
        title: 'Shared drive link exposed',
        description: 'A folder of synthetic salary slips was shared by link by mistake.',
        severity: 'HIGH',
        dataCategories: ['DOCUMENTS', 'FINANCIAL'],
        affectedEstimate: 12,
        detectedAt: hoursAgo(80),
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    breachId = created.body.id;
    expect(created.body).toMatchObject({ status: 'DETECTED', boardReportOverdue: true, version: 0 });
    expect(created.headers.etag).toBe('"0"');

    const listA = await request(env.appAs(env.A, CODES)).get('/v1/data-breaches');
    expect(listA.body.data.map((b: { id: string }) => b.id)).toEqual([breachId]);
    const listB = await request(env.appAs(env.B, CODES)).get('/v1/data-breaches');
    expect(listB.status).toBe(200);
    expect(listB.body.data).toEqual([]);
    expect((await request(env.appAs(env.B, CODES)).get(`/v1/data-breaches/${breachId}`)).status).toBe(404);
    expect((await request(env.appAs(env.A, ['lead.read'])).get('/v1/data-breaches')).status).toBe(403);
  });

  it('API-PRV-BRC-003 and API-PRV-BRC-004: tenant B cannot change it; tenant A contains, records the notices and closes', async () => {
    const other = await request(env.appAs(env.B, CODES))
      .patch(`/v1/data-breaches/${breachId}`)
      .set('If-Match', '"0"')
      .send({ status: 'CONTAINED', containmentNote: 'Link revoked' });
    expect(other.status).toBe(404);

    const a = () => env.appAs(env.A, CODES);
    const noNote = await request(a())
      .patch(`/v1/data-breaches/${breachId}`)
      .set('If-Match', '"0"')
      .send({ status: 'CONTAINED' });
    expect(noNote.status).toBe(422);
    const contained = await request(a())
      .patch(`/v1/data-breaches/${breachId}`)
      .set('If-Match', '"0"')
      .send({
        status: 'CONTAINED',
        containmentNote: 'Link revoked and access log reviewed',
        boardIntimatedAt: hoursAgo(79),
      });
    expect(contained.status, JSON.stringify(contained.body)).toBe(200);
    expect(contained.body).toMatchObject({ status: 'CONTAINED', version: 1 });

    const early = await request(a()).patch(`/v1/data-breaches/${breachId}`).set('If-Match', '"1"').send({
      status: 'CLOSED',
      closureNote: 'All steps done.',
    });
    expect(early.status).toBe(409);
    expect(early.body.error.details.map((d: { field: string }) => d.field)).toEqual([
      'BOARD_REPORT',
      'PRINCIPALS_NOTICE',
    ]);

    const moved = await request(a())
      .patch(`/v1/data-breaches/${breachId}`)
      .set('If-Match', '"1"')
      .send({ boardIntimatedAt: hoursAgo(10) });
    expect(moved.status).toBe(409);
    expect(moved.body.error.details?.[0]).toMatchObject({ issue: 'ALREADY_RECORDED' });

    const closed = await request(a())
      .patch(`/v1/data-breaches/${breachId}`)
      .set('If-Match', '"1"')
      .send({
        boardReportAt: hoursAgo(60),
        principalsNotifiedAt: hoursAgo(50),
        lendersNotifiedAt: hoursAgo(50),
        status: 'CLOSED',
        closureNote: 'Board report filed; customers and the lender informed.',
      });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({ status: 'CLOSED', boardReportOverdue: false });
    expect(closed.body.closedAt).toBeTruthy();

    const after = await request(a())
      .patch(`/v1/data-breaches/${breachId}`)
      .set('If-Match', '"2"')
      .send({ severity: 'LOW' });
    expect(after.status).toBe(409);
  });
});
