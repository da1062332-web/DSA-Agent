// apps/api/test/notifications-events.spec.ts
// Module 12 (MOD-NTF / CMP-NTF.01.1): notifications from domain events, the no-duplicate rule for retried events, and
// marking every unread notification as read on the server.
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DomainEventEnvelope, RequestContext } from '@dsa/contracts';
import type { ApiDeps } from '../src/modules/types';
import { errorHandler } from '../src/http/error-handler';
import { NotificationService } from '../src/modules/crm/notifications/notification-service';
import {
  createNotificationSubscriber,
  holderNoticesFor,
  lenderCaseNoticesFor,
  noticesFor,
} from '../src/modules/crm/notifications/event-subscriber';
import { createRouter } from '../src/modules/crm/notifications/router';
import { NotificationStreamHub } from '../src/modules/crm/notifications/stream-hub';
import { fakeAuth, testPrincipal, createTestDeps } from './support/fake-auth';

const tenant = 'ten_01JTESTTENANT00000000000000';
const owner = 'usr_01JTESTUSER0000000000000001';

function event(
  type: string,
  subjectId: string,
  data: Record<string, unknown>,
  id = 'evt_01JTEST0000000000000000001',
) {
  return {
    id,
    type,
    version: 1,
    tenantId: tenant,
    occurredAt: '2026-10-24T06:00:00.000Z',
    correlationId: 'corr_1',
    causationId: null,
    chainDepth: 0,
    subject: { type: 'X', id: subjectId },
    data,
  } as unknown as DomainEventEnvelope;
}

describe('MOD-NTF domain-event notifications (CMP-NTF.01.1)', () => {
  beforeEach(() => {
    NotificationService.resetMemoryStore();
    NotificationStreamHub.getInstance().reset();
  });

  it('TEST-NTF-EV-001 a lead assigned to a person notifies that person, with a link to the lead', () => {
    const notices = noticesFor(event('lead.assigned', 'led_1', { ownerUserId: owner }));
    expect(notices).toEqual([
      { userId: owner, category: 'LEAD', title: 'A lead has been assigned to you', deepLink: '/leads/led_1' },
    ]);
  });

  it('TEST-NTF-EV-002 a lead routed to a queue notifies nobody (no person is named)', () => {
    expect(noticesFor(event('lead.assigned', 'led_1', { ownerUserId: null, ownerQueueId: 'q_1' }))).toEqual(
      [],
    );
  });

  // The payloads below are the ones the services write, as they come back from the jsonb column (undefined keys are dropped).
  it.each(['lead.assigned', 'lead.reassigned'])(
    'TEST-NTF-EV-008 the Assign action (%s with toUserId) notifies the new owner once',
    (type) => {
      const written = JSON.parse(JSON.stringify({ leadId: 'led_1', toUserId: owner, toQueueId: undefined }));
      for (const data of [written, { leadId: 'led_1', toUserId: owner, toQueueId: null }]) {
        expect(noticesFor(event(type, 'led_1', data))).toEqual([
          {
            userId: owner,
            category: 'LEAD',
            title: 'A lead has been assigned to you',
            deepLink: '/leads/led_1',
          },
        ]);
      }
    },
  );

  it.each(['lead.assigned', 'lead.reassigned'])(
    'TEST-NTF-EV-009 the Assign action to a queue (%s with toQueueId) notifies nobody',
    (type) => {
      expect(noticesFor(event(type, 'led_1', { leadId: 'led_1', toQueueId: 'q_1' }))).toEqual([]);
      expect(noticesFor(event(type, 'led_1', { leadId: 'led_1', toUserId: null, toQueueId: 'q_1' }))).toEqual(
        [],
      );
    },
  );

  it('TEST-NTF-EV-010 reroute and handover (lead.assigned with ownerUserId) notify the new owner once', () => {
    const data = { leadId: 'led_1', ownerUserId: owner, ownerQueueId: null };
    expect(noticesFor(event('lead.assigned', 'led_1', data))).toHaveLength(1);
    // A handover also writes lead.handed_over, which must not add a second notification.
    const handedOver = { leadId: 'led_1', fromUserId: 'usr_old', fromQueueId: null, toUserId: owner };
    expect(noticesFor(event('lead.handed_over', 'led_1', handedOver))).toEqual([]);
  });

  it('TEST-NTF-EV-003 a new task notifies its owner', () => {
    const notices = noticesFor(
      event('task.created', 'tsk_1', { ownerUserId: owner, title: 'Collect salary slip' }),
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      userId: owner,
      category: 'TASK',
      title: 'New task: Collect salary slip',
    });
  });

  it('TEST-NTF-EV-004 an application with the same sales and operations owner tells that person once', () => {
    const notices = noticesFor(
      event('application.assigned', 'app_1', { salesOwnerId: owner, opsOwnerId: owner, opsQueueId: null }),
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      userId: owner,
      category: 'APPLICATION',
      deepLink: '/applications/app_1',
    });
  });

  it('TEST-NTF-EV-011 a lead created by one person and routed to another notifies the owner, with a link to the lead', () => {
    const creator = 'usr_01JTESTUSER0000000000000002';
    const notices = noticesFor(
      event('lead.created', 'led_9', { leadId: 'led_9', ownerUserId: owner, createdByUserId: creator }),
    );
    expect(notices).toEqual([
      {
        userId: owner,
        category: 'LEAD',
        title: 'A new lead has been assigned to you',
        deepLink: '/leads/led_9',
      },
    ]);
  });

  it('TEST-NTF-EV-012 a lead the creator owns, or one routed to a queue, notifies nobody', () => {
    expect(
      noticesFor(event('lead.created', 'led_9', { ownerUserId: owner, createdByUserId: owner })),
    ).toEqual([]);
    expect(
      noticesFor(
        event('lead.created', 'led_9', { ownerUserId: null, ownerQueueId: 'q_1', createdByUserId: owner }),
      ),
    ).toEqual([]);
  });

  it('TEST-NTF-EV-013 leads put on calling lists notify each named telecaller once, with a link to the calling list', () => {
    const other = 'usr_01JTESTUSER0000000000000003';
    const notices = noticesFor(
      event('calling_list.assigned', 'cl_1', { listId: 'cl_1', assigned: 6, userIds: [owner, other, owner] }),
    );
    expect(notices.map((n) => n.userId)).toEqual([owner, other]);
    expect(notices[0]).toMatchObject({ category: 'LEAD', deepLink: '/leads/calling-list' });
    expect(noticesFor(event('calling_list.assigned', 'cl_1', { listId: 'cl_1', assigned: 0 }))).toEqual([]);
  });

  it('TEST-NTF-EV-014 a new payout request waits for the approvers, and its requester is not one of them', () => {
    const [notice] = holderNoticesFor(
      event('payout.created', 'prq_1', { payoutId: 'prq_1', createdByUserId: owner, total: '2500.00' }),
    );
    expect(notice).toEqual({
      holdersOf: 'payout.approve',
      except: [owner],
      category: 'TASK',
      title: 'A payout is waiting for your approval',
      deepLink: '/payouts',
    });
  });

  it('TEST-NTF-EV-015 an approved payout waits for whoever records payment, and a rejection or failure tells the requester', () => {
    const approved = holderNoticesFor(
      event('payout.approved', 'prq_1', { payoutId: 'prq_1', approverId: owner, createdByUserId: 'usr_2' }),
    );
    expect(approved).toMatchObject([
      { holdersOf: 'payout.record_payment', except: [owner], deepLink: '/payouts' },
    ]);

    expect(
      noticesFor(event('payout.rejected', 'prq_1', { payoutId: 'prq_1', createdByUserId: 'usr_2' })),
    ).toEqual([
      {
        userId: 'usr_2',
        category: 'SYSTEM',
        title: 'Your payout request was rejected',
        deepLink: '/payouts',
      },
    ]);
    expect(noticesFor(event('payout.failed', 'prq_1', { createdByUserId: 'usr_2' }))).toEqual([
      { userId: 'usr_2', category: 'ALERT', title: 'A payout payment failed', deepLink: '/payouts' },
    ]);
    // Events written before the requester was recorded name nobody.
    expect(noticesFor(event('payout.rejected', 'prq_1', { payoutId: 'prq_1' }))).toEqual([]);
  });

  it('TEST-NTF-EV-016 a clean document that waits for review notifies the reviewers, not the uploader; an accepted or infected one nobody', () => {
    const waiting = {
      documentId: 'doc_1',
      scanStatus: 'CLEAN',
      reviewStatus: 'PENDING',
      uploadedByUserId: owner,
    };
    expect(holderNoticesFor(event('document.scanned', 'doc_1', waiting))).toEqual([
      {
        holdersOf: 'document.review',
        except: [owner],
        category: 'TASK',
        title: 'A document is waiting for review',
        deepLink: '/documents',
      },
    ]);
    expect(
      holderNoticesFor(event('document.scanned', 'doc_1', { ...waiting, reviewStatus: 'ACCEPTED' })),
    ).toEqual([]);
    expect(
      holderNoticesFor(event('document.scanned', 'doc_1', { ...waiting, scanStatus: 'INFECTED' })),
    ).toEqual([]);
    expect(holderNoticesFor(event('document.scanned', 'doc_1', { documentId: 'doc_1' }))).toEqual([]);
  });

  it('TEST-NTF-EV-017 a banking partner case moving to a new status tells the sales owner of its application', async () => {
    const lookup = async (caseId: string, applicationId: string | null) => ({
      applicationId: applicationId ?? 'app_7',
      ownerUserId: caseId === 'lc_1' ? owner : null,
    });
    const moved = event('lender_case.state_changed', 'lc_1', {
      lenderCaseId: 'lc_1',
      fromStatus: 'PACKAGE_READY',
      toStatus: 'SUBMITTED',
    });
    expect(await lenderCaseNoticesFor(moved, lookup)).toEqual([
      {
        userId: owner,
        category: 'APPLICATION',
        title: 'A banking partner case moved to submitted',
        deepLink: '/applications/app_7',
      },
    ]);
    const draft = event('lender_case.state_changed', 'lc_1', { lenderCaseId: 'lc_1', toStatus: 'DRAFT' });
    const same = event('lender_case.state_changed', 'lc_1', {
      lenderCaseId: 'lc_1',
      fromStatus: 'QUERY',
      toStatus: 'QUERY',
    });
    const noOwner = event('lender_case.state_changed', 'lc_2', {
      lenderCaseId: 'lc_2',
      toStatus: 'APPROVED',
    });
    expect(await lenderCaseNoticesFor(draft, lookup)).toEqual([]);
    expect(await lenderCaseNoticesFor(same, lookup)).toEqual([]);
    expect(await lenderCaseNoticesFor(noOwner, lookup)).toEqual([]);
  });

  it('TEST-NTF-EV-018 the subscriber tells each current holder once and leaves out the requester', async () => {
    const approver1 = 'usr_01JTESTUSER00000000000000A1';
    const approver2 = 'usr_01JTESTUSER00000000000000A2';
    const asked: string[] = [];
    const deps = {
      txRunner: { withTenantTx: async (_ctx: unknown, fn: (tx: unknown) => unknown) => fn({}) },
      userDirectory: {
        listUsersWithPermission: async (_tx: unknown, permission: string) => {
          asked.push(permission);
          return [
            { userId: approver1, displayName: 'A' },
            { userId: owner, displayName: 'Requester' },
            { userId: approver2, displayName: 'B' },
          ];
        },
      },
    } as unknown as ApiDeps;
    const service = new NotificationService(undefined, NotificationStreamHub.getInstance());
    const subscriber = createNotificationSubscriber(deps, service);
    const ctx = {
      principal: testPrincipal({ id: owner, tenantId: tenant }),
      now: new Date(),
    } as unknown as RequestContext;
    const created = event('payout.created', 'prq_1', { payoutId: 'prq_1', createdByUserId: owner });

    await subscriber(ctx, created);
    await subscriber(ctx, created); // a retried delivery creates nothing new

    expect(asked).toEqual(['payout.approve', 'payout.approve']);
    const told = async (userId: string) =>
      (
        await service.listNotifications(
          {
            principal: testPrincipal({ id: userId, tenantId: tenant }),
            now: new Date(),
          } as unknown as RequestContext,
          { limit: 20, status: 'ALL' },
        )
      ).data;
    expect(await told(approver1)).toHaveLength(1);
    expect((await told(approver2))[0]).toMatchObject({
      category: 'TASK',
      title: 'A payout is waiting for your approval',
      deepLink: '/payouts',
    });
    expect(await told(owner)).toHaveLength(0);
  });

  it('TEST-NTF-EV-005 events without a named recipient notify nobody', () => {
    expect(noticesFor(event('lender_case.state_changed', 'lc_1', { lenderCaseId: 'lc_1' }))).toEqual([]);
    expect(noticesFor(event('lead.created', 'led_2', {}))).toEqual([]);
  });

  it('TEST-NTF-EV-006 the same source event creates one notification per user, even if delivered twice', async () => {
    const ctx = {
      principal: testPrincipal({ id: owner, tenantId: tenant }),
      now: new Date(),
    } as unknown as RequestContext;
    const service = new NotificationService(undefined, NotificationStreamHub.getInstance());
    const input = {
      userId: owner,
      category: 'TASK' as const,
      title: 'New task',
      deepLink: '/tasks',
      sourceEventId: 'evt_9',
    };

    expect(await service.createNotification(ctx, input)).not.toBeNull();
    expect(await service.createNotification(ctx, input)).toBeNull(); // the retry creates nothing
    expect(await service.createNotification(ctx, { ...input, sourceEventId: 'evt_10' })).not.toBeNull();
  });

  it('TEST-NTF-EV-007 mark all read clears every unread notification of the signed-in user, not only a page of them', async () => {
    const principal = testPrincipal({ id: owner, tenantId: tenant });
    const service = new NotificationService(undefined, NotificationStreamHub.getInstance());
    const ctx = { principal, now: new Date() } as unknown as RequestContext;
    for (let i = 0; i < 30; i += 1) {
      await service.createNotification(ctx, {
        userId: owner,
        category: 'SYSTEM',
        title: `Item ${i}`,
        deepLink: '/notifications',
        sourceEventId: `evt_bulk_${i}`,
      });
    }
    const app = express();
    app.use(express.json());
    app.use(fakeAuth(principal));
    app.use(
      '/v1',
      createRouter(
        createTestDeps({ txRunner: undefined as never }),
        service,
        NotificationStreamHub.getInstance(),
      ),
    );
    app.use(errorHandler());

    const res = await request(app).post('/v1/notifications/read-all').send({});
    expect(res.status).toBe(200);
    expect(res.body.newlyMarkedRead).toBe(30);

    const again = await request(app).post('/v1/notifications/read-all').send({});
    expect(again.body.newlyMarkedRead).toBe(0);
  });
});
