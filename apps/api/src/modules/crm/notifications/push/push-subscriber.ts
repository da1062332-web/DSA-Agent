// P3-02 web push from domain events (owner: Dipanshu; guest folder in MOD-NTF, reviewed by Dev 1). The outbox relay hands every
// published event here, next to the in-app notification subscriber. Two kinds of event push:
//   lead.created, lead.assigned or lead.reassigned with an owner → that owner ("A lead has been assigned to you"). Routing and
//   handover name the owner as ownerUserId; the Assign action (API-LEAD-007) names it as toUserId;
//   lender_case.state_changed to a new status (not the DRAFT a new case starts in) → the application's sales owner (RM). Only the
//   event that opens a case names the application, so the others are looked up from the case through LenderCaseApiPort.
// The payload carries no name, mobile or amount (it shows on a lock screen). Each (event, subscription) is logged once in
// push_delivery before sending, so a retried event pushes nothing twice; the same rows enforce the hourly limits. A failed send is
// logged and never thrown, so push can never hold up the relay.
import {
  PUSH_MAX_PER_TENANT_PER_HOUR,
  PUSH_MAX_PER_USER_PER_HOUR,
  type DomainEventEnvelope,
  type IdGenerator,
  type PushPayload,
  type RequestContext,
  type Tx,
  type TxRunner,
  type ApplicationPort,
  type LenderCaseApiPort,
} from '@dsa/contracts';
import {
  claimDelivery,
  deleteSubscriptionById,
  listUserSubscriptions,
  recentDeliveryCounts,
  settleDelivery,
  touchSubscription,
} from './push-store';
import type { PushTransport } from './push-transport';

export interface PushNotice {
  userId: string;
  payload: PushPayload;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const label = (status: string) => status.toLowerCase().replace(/_/g, ' ');

/** Who gets a push for an event, and what it says. Async only because a lender case names its application and RM through ports. */
export async function pushNoticesFor(
  event: DomainEventEnvelope,
  lookupSalesOwner: (applicationId: string) => Promise<string | null>,
  lookupCaseApplication: (lenderCaseId: string) => Promise<string | null> = async () => null,
): Promise<PushNotice[]> {
  const data = event.data as Record<string, unknown>;
  // As a string: the Assign action also writes lead.reassigned, which is not in the DomainEventType list in @dsa/contracts.
  switch (event.type as string) {
    case 'lead.created':
    case 'lead.assigned':
    case 'lead.reassigned': {
      const owner = text(data.ownerUserId) ?? text(data.toUserId);
      if (!owner) return [];
      return [
        {
          userId: owner,
          payload: {
            title: 'New lead assigned',
            body: 'A lead has been assigned to you.',
            deepLink: `/leads/${event.subject.id}`,
            tag: `lead-${event.subject.id}`,
          },
        },
      ];
    }
    case 'lender_case.state_changed': {
      const to = text(data.toStatus);
      if (!to || to === 'DRAFT' || to === text(data.fromStatus)) return [];
      const lenderCaseId = text(data.lenderCaseId) ?? event.subject.id;
      const applicationId = text(data.applicationId) ?? (await lookupCaseApplication(lenderCaseId));
      if (!applicationId) return [];
      const owner = await lookupSalesOwner(applicationId);
      if (!owner) return [];
      return [
        {
          userId: owner,
          payload: {
            title: 'Lender case update',
            body: `A lender case moved to ${label(to)}.`,
            deepLink: `/applications/${applicationId}`,
            tag: `lender-case-${lenderCaseId}`,
          },
        },
      ];
    }
    default:
      return [];
  }
}

export interface PushSubscriberDeps {
  txRunner: TxRunner;
  ids: IdGenerator;
  applicationPort?: ApplicationPort;
  lenderCaseApiPort?: LenderCaseApiPort;
}

/** The relay subscriber. Off (does nothing) without a transport, that is without VAPID keys. */
export function createPushSubscriber(deps: PushSubscriberDeps, transport: PushTransport | null) {
  return async (ctx: RequestContext, event: DomainEventEnvelope): Promise<void> => {
    if (!transport) return;
    const lookupSalesOwner = async (applicationId: string) =>
      deps.applicationPort
        ? deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
            const app = await deps.applicationPort!.getApplicationSummary(tx, ctx, applicationId);
            return app?.salesOwnerId ?? null;
          })
        : null;
    const lookupCaseApplication = async (lenderCaseId: string) =>
      deps.lenderCaseApiPort
        ? deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
            const found = await deps.lenderCaseApiPort!.findById(tx, lenderCaseId);
            return found?.applicationId ?? null;
          })
        : null;
    let notices: PushNotice[];
    try {
      notices = await pushNoticesFor(event, lookupSalesOwner, lookupCaseApplication);
    } catch {
      return; // push is best effort: never make the relay retry an event for it
    }
    for (const notice of notices) {
      // Claim the deliveries in one transaction, send after it commits, then record the outcomes.
      const claimed = await deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
        const subs = await listUserSubscriptions(tx, ctx, notice.userId);
        const counts = await recentDeliveryCounts(tx, ctx, notice.userId);
        let userLeft = PUSH_MAX_PER_USER_PER_HOUR - counts.user;
        let tenantLeft = PUSH_MAX_PER_TENANT_PER_HOUR - counts.tenant;
        const out: { deliveryId: string; sub: (typeof subs)[number] }[] = [];
        for (const sub of subs) {
          const throttled = userLeft <= 0 || tenantLeft <= 0;
          const deliveryId = deps.ids.next('pdl');
          const fresh = await claimDelivery(tx, ctx, {
            id: deliveryId,
            eventId: event.id,
            subscriptionId: sub.id,
            userId: notice.userId,
            status: throttled ? 'THROTTLED' : 'PENDING',
          });
          if (fresh && !throttled) {
            out.push({ deliveryId, sub });
            userLeft -= 1;
            tenantLeft -= 1;
          }
        }
        return out;
      });
      if (claimed.length === 0) continue;
      const outcomes = await Promise.all(
        claimed.map(async (c) => ({ ...c, outcome: await transport.send(c.sub, notice.payload) })),
      );
      await deps.txRunner.withTenantTx(ctx, async (tx: Tx) => {
        for (const o of outcomes) {
          await settleDelivery(tx, ctx, o.deliveryId, o.outcome);
          if (o.outcome === 'GONE') await deleteSubscriptionById(tx, ctx, o.sub.id);
          if (o.outcome === 'SENT') await touchSubscription(tx, ctx, o.sub.id);
        }
      });
    }
  };
}
