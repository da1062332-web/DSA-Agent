// apps/api/src/modules/crm/messaging/channel-adapter.ts — owner: Dev 1 / Dev 5
// CMP-MSG.02.2: Channel Adapters (Email, SMS, WhatsApp)
import type {
  ChannelProviderPort,
  ChannelSendOutcome,
  MessageChannel,
  MessageRecipient,
  RequestContext,
  Tx,
  WhatsAppProviderPort,
} from '@dsa/contracts';

export interface SendResult {
  /** The provider's id for the message; null when it never took it (a failed send). */
  providerMessageId: string | null;
  status: 'SENT' | 'QUEUED' | 'FAILED';
  sentAt: string;
  /** The provider that handled it, when the adapter does not know it in advance (a channel served by whichever connection the tenant has). */
  provider?: string;
  metadata?: Record<string, unknown>;
}

export interface SendParams {
  recipient: MessageRecipient;
  body: string;
  templateCode: string;
  correlationId: string;
  /** P3-03: what a provider-template channel (WhatsApp) sends instead of the rendered body. */
  providerTemplateId?: string | null;
  language?: string;
  /** The variable values in the template's declared order (position 1 first). */
  orderedVariables?: string[];
  /** P4-08: an email's subject (already filled in), and the DLT registration of an SMS template. */
  subject?: string | null;
  dltTemplateId?: string | null;
  /** The caller's transaction and context, for an adapter that has to find the tenant's provider connection. */
  tx?: Tx;
  ctx?: RequestContext;
}

export interface ChannelAdapter {
  readonly channel: MessageChannel;
  readonly providerName: string;
  isConfigured(): boolean;
  /**
   * P3-03: for a channel whose provider is configured per tenant. When present, the send-guard asks this instead of isConfigured(), with the
   * caller's transaction and context. Nothing is sent and no provider is called.
   */
  isConfiguredFor?(tx: Tx | undefined, ctx: RequestContext): Promise<boolean>;
  /** True for an adapter that sends provider-approved templates: the guard then also needs the provider's own approval of the template. */
  readonly requiresProviderApproval?: boolean;
  /** P4-08: true when this adapter's channel needs the template's DLT registration right now (an SMS in production). Asked at every send. */
  requiresDltTemplate?(): boolean;
  send(params: SendParams): Promise<SendResult>;
}

/**
 * Unconfigured adapter that safely fails closed without faking success.
 */
export class UnconfiguredAdapter implements ChannelAdapter {
  constructor(
    public readonly channel: MessageChannel,
    public readonly providerName: string = 'NONE',
  ) {}

  isConfigured(): boolean {
    return false;
  }

  async send(): Promise<SendResult> {
    throw new Error(`Provider for channel ${this.channel} is not configured`);
  }
}

/**
 * Test-only rule for the simulated provider: a recipient whose mobile ends in 999, or whose email local part ends in +fail,
 * makes the simulated send FAIL. Synthetic test data only. Nothing is sent to a real customer.
 */
export function isSimulatedFailure(recipient: { email?: string; mobile?: string }): boolean {
  const mobile = recipient.mobile ?? '';
  const local = (recipient.email ?? '').split('@')[0] ?? '';
  return mobile.endsWith('999') || local.endsWith('+fail');
}

/**
 * Configured adapter for testing and approved mock provider setups. It never contacts a real provider. A simulated send
 * succeeds (SENT) unless the recipient is a test failure case (see isSimulatedFailure).
 */
export class ConfiguredTestAdapter implements ChannelAdapter {
  private sentMessages: Array<{
    recipient: MessageRecipient;
    body: string;
    templateCode: string;
    correlationId: string;
    providerMessageId: string;
  }> = [];

  constructor(
    public readonly channel: MessageChannel,
    public readonly providerName: string = 'TEST_GATEWAY',
    private configured = true,
  ) {}

  isConfigured(): boolean {
    return this.configured;
  }

  setConfigured(configured: boolean): void {
    this.configured = configured;
  }

  async send(params: {
    recipient: MessageRecipient;
    body: string;
    templateCode: string;
    correlationId: string;
  }): Promise<SendResult> {
    if (!this.configured) {
      throw new Error(`Provider ${this.providerName} for channel ${this.channel} is not configured`);
    }

    const providerMessageId = `pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    if (isSimulatedFailure(params.recipient)) {
      return {
        providerMessageId,
        status: 'FAILED',
        sentAt: new Date().toISOString(),
        metadata: { reason: 'SIMULATED_PROVIDER_FAILURE' },
      };
    }
    // Only what a test inspects is kept: never the caller's transaction or context.
    this.sentMessages.push({
      recipient: params.recipient,
      body: params.body,
      templateCode: params.templateCode,
      correlationId: params.correlationId,
      providerMessageId,
    });

    return {
      providerMessageId,
      status: 'SENT',
      sentAt: new Date().toISOString(),
    };
  }

  getSentMessages() {
    return [...this.sentMessages];
  }

  clear() {
    this.sentMessages = [];
  }
}

/**
 * The real WhatsApp channel (P3-03). It sends a provider-approved template through the integrations module's WhatsAppProviderPort, to the
 * provider the tenant has configured. It never invents a result: a message the provider took is SENT or QUEUED, a message that surely was
 * not sent is FAILED with the reason, and a send whose outcome is unknown (a timeout) is FAILED with reason OUTCOME_UNKNOWN. A send is
 * attempted once and never repeated automatically.
 */
export class WhatsAppChannelAdapter implements ChannelAdapter {
  readonly channel = 'WHATSAPP' as const;
  readonly providerName = 'WHATSAPP';
  readonly requiresProviderApproval = true;

  constructor(private readonly port: WhatsAppProviderPort | undefined) {}

  /** Without a port WhatsApp is not configured at all. Whether THIS tenant has a provider is isConfiguredFor. */
  isConfigured(): boolean {
    return this.port !== undefined;
  }

  async isConfiguredFor(tx: Tx | undefined, ctx: RequestContext): Promise<boolean> {
    if (!this.port || !tx) return false;
    return this.port.isConfigured(tx, ctx);
  }

  async send(params: SendParams): Promise<SendResult> {
    const sentAt = (params.ctx?.now ?? new Date()).toISOString();
    const failed = (reason: string, provider?: string): SendResult => ({
      providerMessageId: null,
      status: 'FAILED',
      sentAt,
      ...(provider ? { provider } : {}),
      metadata: { reason },
    });
    const { tx, ctx, recipient, providerTemplateId } = params;
    if (!this.port || !tx || !ctx || !recipient.mobile || !providerTemplateId)
      return failed('CONNECTION_UNUSABLE');

    const outcome = await this.port.sendTemplate(tx, ctx, {
      mobile: recipient.mobile,
      providerTemplateId,
      language: params.language ?? 'en',
      variables: params.orderedVariables ?? [],
      correlationId: params.correlationId,
    });
    switch (outcome.kind) {
      case 'ACCEPTED':
        return {
          providerMessageId: outcome.providerMessageId,
          status: outcome.status,
          sentAt,
          provider: outcome.provider,
        };
      case 'NOT_SENT':
        return failed(outcome.reason, outcome.provider ?? undefined);
      case 'UNKNOWN':
        return failed('OUTCOME_UNKNOWN', outcome.provider);
    }
  }
}

/** What the message row records for a send made through the SMS or email port: taken, surely not sent (with why), or unknown. */
function resultOfOutcome(outcome: ChannelSendOutcome, sentAt: string): SendResult {
  switch (outcome.kind) {
    case 'ACCEPTED':
      return {
        providerMessageId: outcome.providerMessageId,
        status: outcome.status,
        sentAt,
        provider: outcome.provider,
      };
    case 'NOT_SENT':
      return {
        providerMessageId: null,
        status: 'FAILED',
        sentAt,
        ...(outcome.provider ? { provider: outcome.provider } : {}),
        metadata: { reason: outcome.reason },
      };
    case 'UNKNOWN':
      return {
        providerMessageId: null,
        status: 'FAILED',
        sentAt,
        provider: outcome.provider,
        metadata: { reason: 'OUTCOME_UNKNOWN' },
      };
  }
}

const unusable = (ctx: RequestContext | undefined): SendResult => ({
  providerMessageId: null,
  status: 'FAILED',
  sentAt: (ctx?.now ?? new Date()).toISOString(),
  metadata: { reason: 'CONNECTION_UNUSABLE' },
});

/**
 * The real SMS channel (P4-08). It sends the finished text through the integrations module's ChannelProviderPort, to the provider the tenant has
 * configured. In production an SMS needs the template's DLT registration (the guard asks requiresDltTemplate). It never invents a result: a send
 * is attempted once and a timeout is FAILED with reason OUTCOME_UNKNOWN. An accepted SMS is SENT: no delivery receipt is read in this task.
 */
export class SmsChannelAdapter implements ChannelAdapter {
  readonly channel = 'SMS' as const;
  readonly providerName = 'SMS';

  constructor(
    private readonly port: ChannelProviderPort | undefined,
    private readonly production: () => boolean = () => process.env.NODE_ENV === 'production',
  ) {}

  isConfigured(): boolean {
    return this.port !== undefined;
  }

  async isConfiguredFor(tx: Tx | undefined, ctx: RequestContext): Promise<boolean> {
    if (!this.port || !tx) return false;
    return this.port.isConfigured(tx, ctx, 'SMS');
  }

  requiresDltTemplate(): boolean {
    return this.production();
  }

  async send(params: SendParams): Promise<SendResult> {
    const { tx, ctx, recipient } = params;
    if (!this.port || !tx || !ctx || !recipient.mobile) return unusable(ctx);
    const outcome = await this.port.sendSms(tx, ctx, {
      mobile: recipient.mobile,
      body: params.body,
      dltTemplateId: params.dltTemplateId ?? null,
      correlationId: params.correlationId,
    });
    return resultOfOutcome(outcome, ctx.now.toISOString());
  }
}

/** The real email channel (P4-08): plain text from the tenant's verified sender, one message per event, attempted once. */
export class EmailChannelAdapter implements ChannelAdapter {
  readonly channel = 'EMAIL' as const;
  readonly providerName = 'EMAIL';

  constructor(private readonly port: ChannelProviderPort | undefined) {}

  isConfigured(): boolean {
    return this.port !== undefined;
  }

  async isConfiguredFor(tx: Tx | undefined, ctx: RequestContext): Promise<boolean> {
    if (!this.port || !tx) return false;
    return this.port.isConfigured(tx, ctx, 'EMAIL');
  }

  async send(params: SendParams): Promise<SendResult> {
    const { tx, ctx, recipient } = params;
    if (!this.port || !tx || !ctx || !recipient.email) return unusable(ctx);
    const outcome = await this.port.sendEmail(tx, ctx, {
      to: recipient.email,
      subject: params.subject ?? '',
      body: params.body,
      correlationId: params.correlationId,
    });
    return resultOfOutcome(outcome, ctx.now.toISOString());
  }
}
