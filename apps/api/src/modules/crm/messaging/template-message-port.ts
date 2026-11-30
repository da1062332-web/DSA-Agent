// apps/api/src/modules/crm/messaging/template-message-port.ts — owner: Prathamesh (P4-08, messaging lane)
// Gives the automation step SEND_TEMPLATE_MESSAGE a real way to send: the same AutomatedSender a stage message uses, so a step goes through the
// guard exactly as a person's send does (consent, opt-out, quiet hours, hourly cap, approved template, configured provider).
import type {
  ChannelProviderPort,
  ConsentPort,
  TemplateMessageOutcome,
  TemplateMessagePort,
  TxRunner,
  WhatsAppProviderPort,
} from '@dsa/contracts';
import { AutomatedSender } from './automated-send';
import { MessagingService } from './messaging-service';

export interface TemplateMessagePortOptions {
  txRunner: TxRunner;
  whatsappPort?: WhatsAppProviderPort | undefined;
  channelPort?: ChannelProviderPort | undefined;
  consentPort?: ConsentPort | undefined;
}

export function createTemplateMessagePort(options: TemplateMessagePortOptions): TemplateMessagePort {
  const messaging = new MessagingService(options.txRunner, undefined, {
    ...(options.whatsappPort ? { whatsappPort: options.whatsappPort } : {}),
    ...(options.channelPort ? { channelPort: options.channelPort } : {}),
    ...(options.consentPort ? { consentPort: options.consentPort } : {}),
  });
  const sender = new AutomatedSender(messaging);
  return {
    async sendTemplate(tx, ctx, request): Promise<TemplateMessageOutcome> {
      const result = await sender.send(tx, {
        tenantId: ctx.principal.tenantId as string,
        subjectType: request.subjectType,
        subjectId: request.subjectId,
        channel: request.channel,
        templateCode: request.templateCode,
        idempotencyKey: request.idempotencyKey,
        correlationId: request.correlationId,
        now: ctx.now,
      });
      if (result.kind === 'SENT') {
        return {
          kind: 'SENT',
          messageId: result.messageId,
          status: result.status,
          failureReason: result.failureReason,
          replayed: result.replayed,
        };
      }
      return result;
    },
  };
}
