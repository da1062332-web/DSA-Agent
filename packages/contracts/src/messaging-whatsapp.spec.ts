// P3-03: the additive contract changes for WhatsApp (Contracts §15, 2026-11-30): the READ status, the provider approval of a template, the
// redacted reply on a message, the callback path of a connection, the three message events, and the one definition of an E.164 number.
import { describe, expect, it } from 'vitest';
import { DOMAIN_EVENT_TYPES } from './events';
import { IntegrationConnectionSchema, STANDARD_CAPABILITY_DESCRIPTORS } from './integrations';
import {
  MESSAGE_STATUSES,
  MessageRecordSchema,
  MessageTemplateSchema,
  TEMPLATE_PROVIDER_STATUSES,
  toE164Mobile,
} from './messaging';

const baseMessage = {
  id: 'msg_01JTESTMSG0000000000000001',
  tenantId: 'ten_1',
  direction: 'INBOUND',
  channel: 'WHATSAPP',
  subjectType: 'CUSTOMER',
  subjectId: 'cust_1',
  templateVersionId: null,
  recipientHash: 'a'.repeat(64),
  recipientMasked: '+919****210',
  variablesRedacted: {},
  provider: 'TWILIO',
  providerMessageId: 'SM1',
  status: 'READ',
  statusHistory: [{ status: 'READ', timestamp: '2026-11-30T10:00:00.000Z', providerEventId: 'SM1:read' }],
  blockedReason: null,
  bodyRedacted: 'Thanks',
  lockVersion: 0,
  createdAt: '2026-11-30T10:00:00.000Z',
  createdBy: 'SYSTEM:whatsapp-webhook',
  updatedAt: '2026-11-30T10:00:00.000Z',
  updatedBy: 'SYSTEM:whatsapp-webhook',
};

describe('P3-03 contracts for WhatsApp', () => {
  it('TEST-MSG-WA-090 READ is the last message status and every earlier one is kept in its place', () => {
    expect([...MESSAGE_STATUSES]).toEqual([
      'BLOCKED',
      'QUEUED',
      'SENT',
      'DELIVERED',
      'FAILED',
      'UNDELIVERED',
      'READ',
    ]);
  });

  it('TEST-MSG-WA-091 a reply parses: no template, a redacted text; an old message without the new fields still parses', () => {
    const parsed = MessageRecordSchema.parse(baseMessage);
    expect(parsed).toMatchObject({ templateVersionId: null, bodyRedacted: 'Thanks', status: 'READ' });
    const { bodyRedacted: _omitted, ...old } = baseMessage;
    expect(
      MessageRecordSchema.parse({ ...old, direction: 'OUTBOUND', templateVersionId: 'tmpl_1' }).bodyRedacted,
    ).toBeUndefined();
    expect(MessageRecordSchema.safeParse({ ...baseMessage, status: 'SEEN' }).success).toBe(false);
  });

  it('TEST-MSG-WA-092 a template carries the provider approval as an optional, additive state', () => {
    expect([...TEMPLATE_PROVIDER_STATUSES]).toEqual(['NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED']);
    const template = {
      id: 'tmpl_01JTESTTMP0000000000000001',
      tenantId: 'ten_1',
      code: 'loan-sanctioned',
      channel: 'WHATSAPP',
      language: 'en',
      category: 'TRANSACTIONAL',
      body: 'Hi {{name}}',
      variables: [{ name: 'name', required: true }],
      version: 1,
      status: 'APPROVED',
      lockVersion: 0,
      createdAt: 't',
      createdBy: 'u',
      updatedAt: 't',
      updatedBy: 'u',
    };
    expect(MessageTemplateSchema.parse(template).providerStatus).toBeUndefined();
    expect(
      MessageTemplateSchema.parse({
        ...template,
        providerStatus: 'APPROVED',
        providerStatusReason: null,
        providerStatusAt: null,
      }).providerStatus,
    ).toBe('APPROVED');
    expect(MessageTemplateSchema.safeParse({ ...template, providerStatus: 'MAYBE' }).success).toBe(false);
  });

  it('TEST-MSG-WA-093 a connection may report its callback path, and the WhatsApp capability asks for the settings the adapter needs', () => {
    const connection = {
      id: 'itc_01JTESTCNX0000000000000001',
      tenantId: 'ten_1',
      provider: 'TWILIO',
      capability: 'MESSAGING.WHATSAPP',
      environment: 'SANDBOX',
      credentialRef: 'vault://tenants/ten_1/sandbox/twilio/credentials',
      config: {},
      status: 'ACTIVE',
      lockVersion: 1,
      createdAt: '2026-11-30T10:00:00.000Z',
      createdBy: 'u',
      updatedAt: '2026-11-30T10:00:00.000Z',
      updatedBy: 'u',
    };
    expect(IntegrationConnectionSchema.parse(connection).webhookPath).toBeUndefined();
    expect(
      IntegrationConnectionSchema.parse({
        ...connection,
        webhookPath: '/public/v1/webhooks/messaging/twilio/wa_x',
      }).webhookPath,
    ).toBe('/public/v1/webhooks/messaging/twilio/wa_x');
    const whatsapp = STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'MESSAGING.WHATSAPP');
    expect(whatsapp?.requiredConfigFields).toEqual(['whatsappFrom', 'statusCallbackUrl']);
  });

  it('TEST-MSG-WA-094 the three message events are registered, and no event name carries a number or a text', () => {
    for (const type of ['message.status_changed', 'message.reply_received', 'message.opted_out']) {
      expect(DOMAIN_EVENT_TYPES).toContain(type);
      expect(type).toMatch(/^[a-z_]+\.[a-z_]+$/); // the outbox CHECK
    }
  });

  it('TEST-MSG-WA-095 an E.164 number is one definition: the same customer however it was typed, and null for what cannot be a number', () => {
    expect(toE164Mobile('98765 43210')).toBe('+919876543210');
    expect(toE164Mobile('+91 98765 43210')).toBe('+919876543210');
    expect(toE164Mobile('+14155238886')).toBe('+14155238886');
    expect(toE164Mobile('0')).toBeNull();
    expect(toE164Mobile('+91')).toBeNull();
  });
});
