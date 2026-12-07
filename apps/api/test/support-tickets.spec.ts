// P4-12 support desk routes, unit level (owner: Dipanshu). Permission, header and body checks run before any database call (the test
// app has no database), and who is notified is a pure function. Database behaviour, visibility, transitions and the SLA job are in
// support-tickets.int.spec.ts.
import { ErrorEnvelope, type DomainEventEnvelope, type PermissionCode } from '@dsa/contracts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { noticesFor } from '../src/modules/crm/notifications/event-subscriber';
import { createTestApp, fakeAuth, testPrincipal } from './support/fake-auth';

const as = (codes: PermissionCode[]) =>
  createTestApp({
    auth: fakeAuth(
      testPrincipal({ grants: codes.map((code) => ({ code, scope: 'TENANT' as const, branchIds: [] })) }),
    ),
  });
const code = (res: request.Response) => ErrorEnvelope.parse(res.body).error.code;
const TICKET = 'stk_01JD8Y3Z4K5M6N7P8Q9R0S1T2V';
const report = {
  referenceType: 'GENERAL',
  referenceId: null,
  issueType: 'BUG',
  priority: 'P2',
  title: 'Dashboard will not load',
  description: 'The home page shows a spinner forever.',
};
const event = (type: string, data: Record<string, unknown>): DomainEventEnvelope =>
  ({
    id: 'evt_1',
    type,
    subject: { type: 'SUPPORT_TICKET', id: TICKET },
    data,
  }) as unknown as DomainEventEnvelope;

describe('P4-12 support desk: permissions and requests', () => {
  it('TEST-SUP-001 without support_ticket.create or manage, every support endpoint is 403', async () => {
    const app = as(['lead.read']);
    const calls = [
      request(app).get('/v1/support-tickets'),
      request(app).post('/v1/support-tickets').set('Idempotency-Key', 'sup-unit-0001').send(report),
      request(app).get(`/v1/support-tickets/${TICKET}`),
      request(app).patch(`/v1/support-tickets/${TICKET}`).set('If-Match', '"0"').send({ priority: 'P1' }),
      request(app)
        .post(`/v1/support-tickets/${TICKET}/transitions`)
        .set('Idempotency-Key', 'sup-unit-0002')
        .set('If-Match', '"0"')
        .send({ toStatus: 'IN_PROGRESS' }),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(403);
      expect(code(res)).toBe('FORBIDDEN');
    }
  });

  it('TEST-SUP-002 the SLA settings need support_ticket.manage; a reporter is refused', async () => {
    const app = as(['support_ticket.create']);
    expect((await request(app).get('/v1/support-tickets/sla-settings')).status).toBe(403);
    const put = await request(app)
      .put('/v1/support-tickets/sla-settings')
      .set('If-Match', '"0"')
      .send({ hours: { P1: 2, P2: 24, P3: 72 } });
    expect(put.status).toBe(403);
  });

  it('TEST-SUP-003 reporting needs an Idempotency-Key; changing needs If-Match', async () => {
    const app = as(['support_ticket.create', 'support_ticket.manage']);
    const post = await request(app).post('/v1/support-tickets').send(report);
    expect(post.status).toBe(400);
    expect(code(post)).toBe('MALFORMED_REQUEST');
    const patch = await request(app).patch(`/v1/support-tickets/${TICKET}`).send({ priority: 'P1' });
    expect(patch.status).toBe(400);
    const move = await request(app)
      .post(`/v1/support-tickets/${TICKET}/transitions`)
      .set('Idempotency-Key', 'sup-unit-0003')
      .send({ toStatus: 'IN_PROGRESS' });
    expect(move.status).toBe(400);
    const sla = await request(app)
      .put('/v1/support-tickets/sla-settings')
      .send({ hours: { P1: 2, P2: 24, P3: 72 } });
    expect(sla.status).toBe(400);
  });

  it('TEST-SUP-004 PAN-like or Aadhaar-like text is refused with 422, in the report and in a root cause', async () => {
    const app = as(['support_ticket.create', 'support_ticket.manage']);
    const pan = await request(app)
      .post('/v1/support-tickets')
      .set('Idempotency-Key', 'sup-unit-0004')
      .send({ ...report, description: 'Customer ABCDE1234F cannot be found' });
    expect(pan.status).toBe(422);
    expect(code(pan)).toBe('VALIDATION_ERROR');
    const root = await request(app)
      .post(`/v1/support-tickets/${TICKET}/transitions`)
      .set('Idempotency-Key', 'sup-unit-0005')
      .set('If-Match', '"1"')
      .send({ toStatus: 'RESOLVED', rootCause: 'Aadhaar 2345 6789 0123 was mistyped' });
    expect(root.status).toBe(422);
  });

  it('TEST-SUP-005 a report must name its record, or be GENERAL with none; extra fields are refused', async () => {
    const app = as(['support_ticket.create']);
    for (const body of [
      { ...report, referenceType: 'LOAN_APPLICATION', referenceId: null },
      { ...report, referenceId: 'app_01JSYNTHETIC' },
      { ...report, reporterId: 'usr_someone_else' },
      { ...report, priority: 'P0' },
    ]) {
      const res = await request(app)
        .post('/v1/support-tickets')
        .set('Idempotency-Key', 'sup-unit-0006')
        .send(body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
  });
});

describe('P4-12 support desk: who is notified', () => {
  it('TEST-SUP-006 the reporter hears when their ticket is resolved, and only then', () => {
    expect(
      noticesFor(event('support_ticket.status_changed', { toStatus: 'RESOLVED', reporterId: 'usr_rep' })),
    ).toEqual([
      {
        userId: 'usr_rep',
        category: 'SYSTEM',
        title: 'Your support ticket was resolved',
        deepLink: `/support/${TICKET}`,
      },
    ]);
    for (const toStatus of ['IN_PROGRESS', 'CLOSED']) {
      expect(noticesFor(event('support_ticket.status_changed', { toStatus, reporterId: 'usr_rep' }))).toEqual(
        [],
      );
    }
  });

  it('TEST-SUP-007 a missed SLA is an alert only when no task carries it', () => {
    expect(
      noticesFor(
        event('support_ticket.sla_breached', { priority: 'P1', via: 'ALERT', alertUserId: 'usr_owner' }),
      ),
    ).toEqual([
      {
        userId: 'usr_owner',
        category: 'ALERT',
        title: 'A P1 ticket missed its SLA',
        deepLink: `/support-desk/${TICKET}`,
      },
    ]);
    expect(
      noticesFor(event('support_ticket.sla_breached', { priority: 'P1', via: 'TASK', alertUserId: null })),
    ).toEqual([]);
  });
});

describe('P4-12 support desk: the SLA job', () => {
  it('TEST-SUP-008 every process that runs jobs registers the SLA handler: the API server and the dedicated worker', () => {
    for (const file of ['server.ts', 'worker.ts']) {
      const source = readFileSync(path.resolve(__dirname, '../src', file), 'utf8');
      expect(source, file).toContain(
        'globalJobQueue.registerHandler(SUPPORT_SLA_JOB, createSupportSlaJobHandler(deps));',
      );
    }
  });
});
