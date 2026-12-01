// apps/api/src/modules/crm/messaging/sender-factory.ts — owner: Prathamesh (P4-08, messaging lane)
// The one place that builds the sender of automatic messages (stage messages and drip steps): a MessagingService wired with the real WhatsApp,
// SMS and email ports and the consent port from the dependencies, so an automatic message goes through exactly the checks a person's send does.
import type { ApiDeps } from '../../types';
import { AutomatedSender } from './automated-send';
import { MessagingService } from './messaging-service';

export function createAutomatedSender(deps: ApiDeps): AutomatedSender {
  return new AutomatedSender(
    new MessagingService(deps.txRunner, undefined, {
      ...(deps.whatsappPort ? { whatsappPort: deps.whatsappPort } : {}),
      ...(deps.channelPort ? { channelPort: deps.channelPort } : {}),
      ...(deps.consentPort ? { consentPort: deps.consentPort } : {}),
    }),
  );
}
