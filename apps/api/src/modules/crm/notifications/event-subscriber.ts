// Notifications from domain events (owner: Dev 1; DSA Notion CMP-NTF.01.1). The outbox relay hands every published event to
// this subscriber. Only the events listed in noticesFor() notify anyone, and each one names its recipient in its own data.
// Events that carry no recipient (for example a lender case status change) notify nobody until a recipient is defined.
import type { DomainEventEnvelope, RequestContext, Tx } from '@dsa/contracts';
import type { ApiDeps } from '../../types';
import { NotificationService } from './notification-service';

export interface Notice {
  userId: string;
  category: 'TASK' | 'LEAD' | 'APPLICATION' | 'SYSTEM' | 'ALERT';
  title: string;
  deepLink: string;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Who is told about a domain event, and what they are told. Pure: no database, no clock. */
export function noticesFor(event: DomainEventEnvelope): Notice[] {
  const data = event.data as Record<string, unknown>;
  // As a string: the Assign action also writes lead.reassigned, which is not in the DomainEventType list in @dsa/contracts.
  switch (event.type as string) {
    case 'lead.assigned':
    case 'lead.reassigned': {
      // Reroute and handover name the new owner ownerUserId; the Assign action (API-LEAD-006) names them toUserId.
      const owner = text(data.ownerUserId) ?? text(data.toUserId);
      if (!owner) return []; // assigned to a queue: queue members are not named, so nobody is told here
      return [
        {
          userId: owner,
          category: 'LEAD',
          title: 'A lead has been assigned to you',
          deepLink: `/leads/${event.subject.id}`,
        },
      ];
    }
    // A lead created and routed to a person (a Relationship Manager picked by the rules, a lead source, a partner referral): that
    // person is told. The creator is not told about a lead they own themselves. A lead routed to a queue names no person.
    case 'lead.created': {
      const owner = text(data.ownerUserId);
      if (!owner || owner === text(data.createdByUserId)) return [];
      return [
        {
          userId: owner,
          category: 'LEAD',
          title: 'A new lead has been assigned to you',
          deepLink: `/leads/${event.subject.id}`,
        },
      ];
    }
    // Leads put on calling lists: each named telecaller is told, with a link to the calling list.
    case 'calling_list.assigned': {
      const users = Array.isArray(data.userIds) ? data.userIds : [];
      return [...new Set(users.filter((u): u is string => typeof u === 'string' && u.length > 0))].map(
        (userId) => ({
          userId,
          category: 'LEAD' as const,
          title: 'New leads have been added to your calling list',
          deepLink: '/leads/calling-list',
        }),
      );
    }
    case 'task.created': {
      const owner = text(data.ownerUserId);
      if (!owner) return [];
      return [
        {
          userId: owner,
          category: 'TASK',
          title: `New task: ${text(data.title) ?? 'follow-up'}`,
          deepLink: '/tasks',
        },
      ];
    }
    case 'application.assigned': {
      const owners = [
        ...new Set([text(data.salesOwnerId), text(data.opsOwnerId)].filter((v): v is string => v !== null)),
      ];
      return owners.map((userId) => ({
        userId,
        category: 'APPLICATION' as const,
        title: 'A loan application has been assigned to you',
        deepLink: `/applications/${event.subject.id}`,
      }));
    }
    // P4-12 (Dipanshu): the reporter hears when their support ticket is resolved; a missed SLA no task carries is an alert.
    case 'support_ticket.status_changed': {
      const reporter = text(data.reporterId);
      if (!reporter || data.toStatus !== 'RESOLVED') return [];
      const deepLink = `/support/${event.subject.id}`;
      return [{ userId: reporter, category: 'SYSTEM', title: 'Your support ticket was resolved', deepLink }];
    }
    case 'support_ticket.sla_breached': {
      const to = text(data.alertUserId);
      if (!to) return [];
      const title = `A ${text(data.priority) ?? 'support'} ticket missed its SLA`;
      return [{ userId: to, category: 'ALERT', title, deepLink: `/support-desk/${event.subject.id}` }];
    }
    // Finance (MOD-PAY): the person who asked for a payout hears that it was rejected, or that its payment failed. Approval of a
    // payout and payment recording are told to the holders of those permissions (holderNoticesFor).
    case 'payout.rejected': {
      const requester = text(data.createdByUserId);
      if (!requester) return [];
      return [
        {
          userId: requester,
          category: 'SYSTEM',
          title: 'Your payout request was rejected',
          deepLink: '/payouts',
        },
      ];
    }
    case 'payout.failed': {
      const requester = text(data.createdByUserId);
      if (!requester) return [];
      return [
        { userId: requester, category: 'ALERT', title: 'A payout payment failed', deepLink: '/payouts' },
      ];
    }
    default:
      return [];
  }
}

/** A notice for everyone who holds a permission, except the named people: the approvers of a payout, the reviewers of a document. */
export interface HolderNotice {
  holdersOf: string;
  except: string[];
  category: Notice['category'];
  title: string;
  deepLink: string;
}

const named = (...ids: unknown[]): string[] =>
  ids.filter((v): v is string => typeof v === 'string' && v.length > 0);

/** Who is told because of a permission they hold. Pure; the subscriber turns each into the people who hold it now. */
export function holderNoticesFor(event: DomainEventEnvelope): HolderNotice[] {
  const data = event.data as Record<string, unknown>;
  switch (event.type as string) {
    // A new payout request waits for an approver. The requester cannot approve it (SOD-03), so is not told.
    case 'payout.created':
      return [
        {
          holdersOf: 'payout.approve',
          except: named(data.createdByUserId),
          category: 'TASK',
          title: 'A payout is waiting for your approval',
          deepLink: '/payouts',
        },
      ];
    // An approved payout waits for someone to record the payment.
    case 'payout.approved':
      return [
        {
          holdersOf: 'payout.record_payment',
          except: named(data.approverId),
          category: 'TASK',
          title: 'A payout has been approved and is ready for payment',
          deepLink: '/payouts',
        },
      ];
    // A clean file that no rule accepted waits for a reviewer. The uploader is not told about their own upload.
    case 'document.scanned': {
      if (data.scanStatus !== 'CLEAN' || data.reviewStatus !== 'PENDING') return [];
      return [
        {
          holdersOf: 'document.review',
          except: named(data.uploadedByUserId),
          category: 'TASK',
          title: 'A document is waiting for review',
          deepLink: '/documents',
        },
      ];
    }
    default:
      return [];
  }
}

const statusLabel = (status: string) => status.toLowerCase().replace(/_/g, ' ');

/**
 * A banking partner case that moves to a new status (not the DRAFT it starts in) tells the sales owner (RM) of its application, as the
 * push subscriber does. Only the event that opens a case names the application, so the application and its owner are looked up.
 */
export async function lenderCaseNoticesFor(
  event: DomainEventEnvelope,
  lookup: (
    lenderCaseId: string,
    applicationId: string | null,
  ) => Promise<{ applicationId: string; ownerUserId: string | null } | null>,
): Promise<Notice[]> {
  if ((event.type as string) !== 'lender_case.state_changed') return [];
  const data = event.data as Record<string, unknown>;
  const to = text(data.toStatus);
  if (!to || to === 'DRAFT' || to === text(data.fromStatus)) return [];
  const found = await lookup(text(data.lenderCaseId) ?? event.subject.id, text(data.applicationId));
  if (!found?.ownerUserId) return [];
  return [
    {
      userId: found.ownerUserId,
      category: 'APPLICATION',
      title: `A banking partner case moved to ${statusLabel(to)}`,
      deepLink: `/applications/${found.applicationId}`,
    },
  ];
}

/**
 * The subscriber the relay calls. Each notice carries the event id, so a retried delivery of the same event creates nothing
 * new (migration 0090). An error here makes the relay retry the event, which is safe for that reason.
 */
export function createNotificationSubscriber(
  deps: ApiDeps,
  service: NotificationService = new NotificationService(deps.txRunner),
) {
  const lookupCase = async (ctx: RequestContext, lenderCaseId: string, applicationId: string | null) =>
    deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const id =
        applicationId ?? (await deps.lenderCaseApiPort?.findById(tx, lenderCaseId))?.applicationId ?? null;
      if (!id || !deps.applicationPort) return null;
      const app = await deps.applicationPort.getApplicationSummary(tx, ctx, id);
      return { applicationId: id, ownerUserId: app?.salesOwnerId ?? null };
    });
  const holders = async (ctx: RequestContext, permission: string): Promise<string[]> =>
    deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
      const users = (await deps.userDirectory.listUsersWithPermission?.(tx, permission)) ?? [];
      return users.map((u) => u.userId);
    });
  return async (ctx: RequestContext, event: DomainEventEnvelope): Promise<void> => {
    const notices: Notice[] = [...noticesFor(event)];
    for (const h of holderNoticesFor(event)) {
      for (const userId of await holders(ctx, h.holdersOf)) {
        if (!h.except.includes(userId)) {
          notices.push({ userId, category: h.category, title: h.title, deepLink: h.deepLink });
        }
      }
    }
    notices.push(...(await lenderCaseNoticesFor(event, (caseId, appId) => lookupCase(ctx, caseId, appId))));
    for (const notice of notices) {
      await service.createNotification(ctx, {
        userId: notice.userId,
        category: notice.category,
        title: notice.title,
        deepLink: notice.deepLink,
        sourceEventId: event.id,
      });
    }
  };
}
