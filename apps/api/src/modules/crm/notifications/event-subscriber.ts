// Notifications from domain events (owner: Dev 1; DSA Notion CMP-NTF.01.1). The outbox relay hands every published event to
// this subscriber. Only the events listed in noticesFor() notify anyone, and each one names its recipient in its own data.
// Events that carry no recipient (for example a lender case status change) notify nobody until a recipient is defined.
import type { DomainEventEnvelope, RequestContext } from '@dsa/contracts';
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
    default:
      return [];
  }
}

/**
 * The subscriber the relay calls. Each notice carries the event id, so a retried delivery of the same event creates nothing
 * new (migration 0090). An error here makes the relay retry the event, which is safe for that reason.
 */
export function createNotificationSubscriber(deps: ApiDeps) {
  const service = new NotificationService(deps.txRunner);
  return async (ctx: RequestContext, event: DomainEventEnvelope): Promise<void> => {
    for (const notice of noticesFor(event)) {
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
