// P4-08: the additive contract changes for stage messages and drip campaigns (Contracts section 15, 2026-11-30): the DLT ids and the subject
// of a template, the shared template filler, the six stage template codes, the email capability, and the drip campaign schemas.
import { describe, expect, it } from 'vitest';
import {
  CreateDripCampaignSchema,
  DRIP_ENTRY_EVENTS,
  DRIP_STOP_REASONS,
  MAX_DRIP_STEPS,
  MAX_DRIP_TOTAL_MINUTES,
  UpdateDripCampaignSchema,
} from './drip';
import { STANDARD_CAPABILITY_DESCRIPTORS } from './integrations';
import {
  CreateTemplateSchema,
  DEFAULT_EMAIL_SUBJECT,
  STAGE_TEMPLATE_CODES,
  STAGE_VARIABLES,
  interpolateTemplate,
} from './messaging';

const step = (over: Record<string, unknown> = {}) => ({
  delayMinutes: 60,
  channel: 'WHATSAPP',
  templateCode: 'follow-up-one',
  ...over,
});
const campaign = (over: Record<string, unknown> = {}) => ({
  code: 'new-lead-nudge',
  name: 'New lead nudge',
  steps: [step()],
  ...over,
});

describe('P4-08 template fields and the shared template filler', () => {
  const template = (over: Record<string, unknown> = {}) => ({
    code: 'stage.sanctioned',
    channel: 'SMS',
    body: 'Hello {{customerName}}, your loan is sanctioned.',
    variables: [{ name: 'customerName', required: true }],
    ...over,
  });

  it('TEST-MSG-SE-001 a template may carry a DLT registration and an email subject; both are optional and checked', () => {
    expect(CreateTemplateSchema.safeParse(template()).success).toBe(true);
    const full = CreateTemplateSchema.parse(
      template({
        dltEntityId: '1101234567890123456',
        dltTemplateId: '1107161234567890123',
        subject: 'Your loan is sanctioned',
      }),
    );
    expect(full).toMatchObject({
      dltEntityId: '1101234567890123456',
      dltTemplateId: '1107161234567890123',
      subject: 'Your loan is sanctioned',
    });
    expect(
      CreateTemplateSchema.safeParse(template({ dltTemplateId: null, dltEntityId: null, subject: null }))
        .success,
    ).toBe(true);
    for (const bad of [
      { dltEntityId: 'short' },
      { dltTemplateId: '11 07 16 12 34' },
      { subject: 'two\nlines' },
      { subject: 'carriage\rreturn' },
      { subject: '' },
      { subject: 'a'.repeat(201) },
    ]) {
      expect(CreateTemplateSchema.safeParse(template(bad)).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('TEST-MSG-SE-002 interpolateTemplate fills every placeholder, leaves a missing one empty, and never changes a value', () => {
    expect(
      interpolateTemplate('Hi {{name}}, {{ amount }} for {{name}}.', { name: 'Asha', amount: 'Rs 5,00,000' }),
    ).toBe('Hi Asha, Rs 5,00,000 for Asha.');
    expect(interpolateTemplate('Hi {{name}}{{missing}}!', { name: 'Asha', other: 1 })).toBe('Hi Asha!');
    expect(interpolateTemplate('{{a}}|{{b}}|{{c}}', { a: 0, b: false, c: null })).toBe('0|false|');
    expect(interpolateTemplate('{{x}}', { x: '<b>& "q"</b>' })).toBe('<b>& "q"</b>');
    expect(interpolateTemplate('no placeholders {single} {{ bad name }}', {})).toBe(
      'no placeholders {single} {{ bad name }}',
    );
  });

  it('TEST-MSG-SE-003 the six stage codes are valid template codes, and the fixed variable list names no personal identifier', () => {
    expect([...STAGE_TEMPLATE_CODES]).toEqual([
      'stage.lead-created',
      'stage.application-login',
      'stage.query-raised',
      'stage.sanctioned',
      'stage.rejected',
      'stage.disbursed',
    ]);
    for (const code of STAGE_TEMPLATE_CODES) expect(code).toMatch(/^[a-z0-9._-]{3,50}$/);
    expect([...STAGE_VARIABLES]).toEqual([
      'customerName',
      'companyName',
      'applicationId',
      'lenderName',
      'loanAmount',
      'dueDate',
    ]);
    const identifiers = [
      'pan',
      'aadhaar',
      'accountnumber',
      'bankaccount',
      'dob',
      'dateofbirth',
      'mobile',
      'email',
      'password',
      'otp',
    ];
    for (const variable of STAGE_VARIABLES) expect(identifiers).not.toContain(variable.toLowerCase());
    expect(DEFAULT_EMAIL_SUBJECT.length).toBeGreaterThan(5);
  });

  it('TEST-MSG-SE-004 email is a standard capability with its own descriptor', () => {
    const email = STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'MESSAGING.EMAIL');
    expect(email).toMatchObject({ category: 'MESSAGING', requiredConfigFields: ['fromAddress'] });
    expect(email?.supportedProviders).toEqual(['RESEND', 'MOCK']);
    // The earlier two are unchanged.
    expect(
      STANDARD_CAPABILITY_DESCRIPTORS.find((d) => d.capability === 'MESSAGING.SMS')?.requiredConfigFields,
    ).toEqual(['senderId']);
  });
});

describe('P4-08 drip campaign schemas', () => {
  it('TEST-MSG-SE-005 a campaign has 1 to 7 steps, defaults to a new-lead entry and both stop switches on', () => {
    const parsed = CreateDripCampaignSchema.parse(campaign());
    expect(parsed).toMatchObject({
      entryEventType: 'lead.created',
      stopOnReply: true,
      stopOnStageChange: true,
    });
    expect([...DRIP_ENTRY_EVENTS]).toEqual(['lead.created']);
    expect(CreateDripCampaignSchema.safeParse(campaign({ steps: [] })).success).toBe(false);
    const seven = Array.from({ length: MAX_DRIP_STEPS }, () => step({ delayMinutes: 60 }));
    expect(CreateDripCampaignSchema.safeParse(campaign({ steps: seven })).success).toBe(true);
    expect(CreateDripCampaignSchema.safeParse(campaign({ steps: [...seven, step()] })).success).toBe(false);
  });

  it('TEST-MSG-SE-006 every step is sent within 7 days of the enrolment: a single delay or a total over that is refused', () => {
    expect(
      CreateDripCampaignSchema.safeParse(
        campaign({ steps: [step({ delayMinutes: MAX_DRIP_TOTAL_MINUTES })] }),
      ).success,
    ).toBe(true);
    expect(
      CreateDripCampaignSchema.safeParse(
        campaign({ steps: [step({ delayMinutes: MAX_DRIP_TOTAL_MINUTES + 1 })] }),
      ).success,
    ).toBe(false);
    const result = CreateDripCampaignSchema.safeParse(
      campaign({ steps: [step({ delayMinutes: 6000 }), step({ delayMinutes: 6000 })] }),
    );
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('within 7 days');
  });

  it('TEST-MSG-SE-007 codes, channels and template codes are checked; an entry event other than a new lead is refused', () => {
    expect(CreateDripCampaignSchema.safeParse(campaign({ code: 'AB' })).success).toBe(false);
    expect(CreateDripCampaignSchema.safeParse(campaign({ name: '   ' })).success).toBe(false);
    expect(CreateDripCampaignSchema.safeParse(campaign({ steps: [step({ channel: 'FAX' })] })).success).toBe(
      false,
    );
    expect(
      CreateDripCampaignSchema.safeParse(campaign({ steps: [step({ templateCode: 'Bad Code' })] })).success,
    ).toBe(false);
    expect(
      CreateDripCampaignSchema.safeParse(campaign({ steps: [step({ delayMinutes: -1 })] })).success,
    ).toBe(false);
    expect(CreateDripCampaignSchema.safeParse(campaign({ entryEventType: 'lead.updated' })).success).toBe(
      false,
    );
  });

  it('TEST-MSG-SE-008 an update changes something, and its steps follow the same limits', () => {
    expect(UpdateDripCampaignSchema.safeParse({}).success).toBe(false);
    expect(UpdateDripCampaignSchema.safeParse({ name: 'New name' }).success).toBe(true);
    expect(UpdateDripCampaignSchema.safeParse({ stopOnReply: false, stopOnStageChange: false }).success).toBe(
      true,
    );
    expect(UpdateDripCampaignSchema.safeParse({ steps: [] }).success).toBe(false);
    expect(
      UpdateDripCampaignSchema.safeParse({
        steps: [step({ delayMinutes: 6000 }), step({ delayMinutes: 6000 })],
      }).success,
    ).toBe(false);
  });

  it('TEST-MSG-SE-009 every stop reason has a name the API and the screen share', () => {
    expect([...DRIP_STOP_REASONS]).toEqual([
      'REPLIED',
      'OPTED_OUT',
      'CONSENT_WITHDRAWN',
      'STAGE_CHANGED',
      'CAMPAIGN_PAUSED',
      'NO_CONTACT',
      'STEP_UNAVAILABLE',
    ]);
  });
});
