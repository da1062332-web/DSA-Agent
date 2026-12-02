// P4-08: what the template editor and the template list know about the fields a channel adds (DLT ids, email subject), the preview with sample
// data, and the six stage messages. Plain tests: the logic has no React in it. Synthetic data only.
import { unknownVariables } from './template-fields';
import {
  DEFAULT_EMAIL_SUBJECT,
  STAGE_TEMPLATE_CODES,
  STAGE_VARIABLES,
  interpolateTemplate,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  SAMPLE_VALUES,
  STAGE_MOMENTS,
  channelFieldProblems,
  channelFieldsPayload,
  isStageCode,
  placeholdersIn,
  previewBody,
  previewSubject,
  previewValues,
  registrationOf,
  smsSize,
  stageHint,
} from './template-fields';

const values = (over: Partial<Parameters<typeof channelFieldProblems>[0]> = {}) => ({
  channel: 'SMS' as const,
  subject: '',
  dltTemplateId: '',
  dltEntityId: '',
  ...over,
});

describe('P4-08 template preview', () => {
  it('TEST-MSG-UI-001 the preview fills the sample value of a known variable and shows an unknown one in brackets, never leaving a placeholder', () => {
    expect(
      previewBody(
        'Dear {{customerName}}, your loan {{applicationId}} of {{loanAmount}} is sanctioned by {{lenderName}}.',
      ),
    ).toBe('Dear Asha Rao, your loan APP-0001 of Rs 5,00,000 is sanctioned by Example Bank.');
    expect(previewBody('Hello {{ customerName }} and {{somethingNew}}')).toBe(
      'Hello Asha Rao and [somethingNew]',
    );
    expect(previewBody('No variables here')).toBe('No variables here');
    expect(previewBody('{{customerName}} {{customerName}}')).toBe('Asha Rao Asha Rao');
    // The same filler the server uses, so the preview is what the customer reads.
    expect(previewBody('Hi {{customerName}}')).toBe(
      interpolateTemplate('Hi {{customerName}}', previewValues(['customerName'])),
    );
  });

  it('TEST-MSG-UI-002 an email subject is previewed with the sample data, and with none written the default subject is shown', () => {
    expect(previewSubject('Your loan {{applicationId}} is sanctioned')).toBe(
      'Your loan APP-0001 is sanctioned',
    );
    expect(previewSubject('   ')).toBe(DEFAULT_EMAIL_SUBJECT);
    expect(previewSubject('')).toBe(DEFAULT_EMAIL_SUBJECT);
  });

  it('TEST-MSG-UI-003 the placeholders of a text are listed once each, in order; the samples are made-up and carry no number that looks like a mobile or a PAN', () => {
    expect(placeholdersIn('{{a}} and {{ b }} and {{a}} {not} {{ also bad }}')).toEqual(['a', 'b']);
    for (const value of Object.values(SAMPLE_VALUES)) {
      expect(value).not.toMatch(/\b[6-9]\d{9}\b/);
      expect(value).not.toMatch(/[A-Z]{5}\d{4}[A-Z]/);
      expect(value).not.toMatch(/@/);
    }
    for (const name of STAGE_VARIABLES) expect(SAMPLE_VALUES[name], name).toBeTruthy();
  });

  it('TEST-MSG-UI-004 an SMS is measured by the rule of the basic set (160, then 153 each) or the shorter Unicode rule (70, then 67)', () => {
    expect(smsSize('')).toEqual({ chars: 0, parts: 0, unicode: false });
    expect(smsSize('a'.repeat(160))).toMatchObject({ parts: 1, unicode: false });
    expect(smsSize('a'.repeat(161))).toMatchObject({ parts: 2 });
    expect(smsSize('a'.repeat(306))).toMatchObject({ parts: 2 });
    expect(smsSize('a'.repeat(307))).toMatchObject({ parts: 3 });
    expect(smsSize('नमस्ते ' + 'a'.repeat(63))).toMatchObject({ unicode: true, parts: 1 });
    expect(smsSize('नमस्ते ' + 'a'.repeat(64))).toMatchObject({ unicode: true, parts: 2 });
  });
});

describe('P4-08 the fields a channel adds', () => {
  it('TEST-MSG-UI-005 DLT ids are checked for an SMS only, an empty one is allowed, and a subject is checked for an email only', () => {
    expect(channelFieldProblems(values())).toEqual({});
    expect(
      channelFieldProblems(
        values({ dltTemplateId: '1107161234567890123', dltEntityId: '1101234567890123456' }),
      ),
    ).toEqual({});
    expect(channelFieldProblems(values({ dltTemplateId: 'short' })).dltTemplateId).toMatch(/8 to 40/);
    expect(channelFieldProblems(values({ dltEntityId: 'has space 123' })).dltEntityId).toMatch(/8 to 40/);
    expect(channelFieldProblems(values({ channel: 'EMAIL', subject: 'a'.repeat(201) })).subject).toMatch(
      /200/,
    );
    expect(channelFieldProblems(values({ channel: 'EMAIL', subject: 'two\nlines' })).subject).toMatch(
      /one line/,
    );
    expect(channelFieldProblems(values({ channel: 'EMAIL', subject: 'Fine subject' }))).toEqual({});
    // A field of another channel is not looked at.
    expect(
      channelFieldProblems(values({ channel: 'WHATSAPP', subject: 'two\nlines', dltTemplateId: 'x' })),
    ).toEqual({});
    expect(channelFieldProblems(values({ channel: 'EMAIL', dltTemplateId: 'x' }))).toEqual({});
  });

  it('TEST-MSG-UI-006 only the fields of the channel are sent with a new template, trimmed, and only when filled in', () => {
    expect(channelFieldsPayload(values({ dltTemplateId: ' 1107161234567890123 ', dltEntityId: '' }))).toEqual(
      { dltTemplateId: '1107161234567890123' },
    );
    expect(channelFieldsPayload(values({ dltTemplateId: '', dltEntityId: '' }))).toEqual({});
    expect(
      channelFieldsPayload(
        values({ channel: 'EMAIL', subject: ' Your loan ', dltTemplateId: '1107161234567890123' }),
      ),
    ).toEqual({ subject: 'Your loan' });
    expect(channelFieldsPayload(values({ channel: 'EMAIL', subject: '  ' }))).toEqual({});
    expect(
      channelFieldsPayload(
        values({ channel: 'WHATSAPP', subject: 'x', dltTemplateId: '1107161234567890123' }),
      ),
    ).toEqual({});
  });

  it('TEST-MSG-UI-007 the template list says what is registered: the DLT id of an SMS, the subject of an email, nothing for WhatsApp', () => {
    expect(registrationOf({ channel: 'SMS', dltTemplateId: '1107161234567890123', subject: null })).toEqual({
      kind: 'DLT_REGISTERED',
      dltTemplateId: '1107161234567890123',
    });
    expect(registrationOf({ channel: 'SMS', dltTemplateId: null, subject: null })).toEqual({
      kind: 'DLT_MISSING',
    });
    expect(registrationOf({ channel: 'SMS', subject: null })).toEqual({ kind: 'DLT_MISSING' });
    expect(registrationOf({ channel: 'EMAIL', dltTemplateId: null, subject: 'Hello' })).toEqual({
      kind: 'SUBJECT',
      subject: 'Hello',
    });
    expect(registrationOf({ channel: 'EMAIL', dltTemplateId: null, subject: null })).toEqual({
      kind: 'SUBJECT',
      subject: null,
    });
    expect(registrationOf({ channel: 'WHATSAPP', dltTemplateId: null, subject: null })).toEqual({
      kind: 'NOT_APPLICABLE',
    });
  });
});

describe('P4-08 stage messages', () => {
  it('TEST-MSG-UI-008 every one of the six stage codes says when it is sent, and no other code is a stage', () => {
    expect(Object.keys(STAGE_MOMENTS).sort()).toEqual([...STAGE_TEMPLATE_CODES].sort());
    for (const code of STAGE_TEMPLATE_CODES) expect(isStageCode(code)).toBe(true);
    expect(isStageCode('stage.unknown')).toBe(false);
    expect(isStageCode('follow-up-one')).toBe(false);
    expect(stageHint('follow-up-one', ['customerName'])).toBeNull();
  });

  it('TEST-MSG-UI-009 a stage template using only variables the system can fill has nothing to warn about; one using any other, or the due date, is warned', () => {
    expect(
      stageHint('stage.sanctioned', [
        'customerName',
        'applicationId',
        'loanAmount',
        'lenderName',
        'companyName',
      ]),
    ).toEqual({
      moment: 'the loan is sanctioned',
      unfillable: [],
    });
    expect(stageHint('stage.rejected', ['customerName', 'dueDate', 'agentName'])?.unfillable).toEqual([
      'dueDate',
      'agentName',
    ]);
    expect(stageHint('stage.lead-created', [])?.moment).toBe('a new lead is created');
  });
});

describe('unknown variables (manual test report 2026-12-02, MSG-02 / DEF-19)', () => {
  it('TEST-UI-MSG-VAR-01 a name the CRM has no value for is flagged, each once; known and stage variables are not', () => {
    expect(
      unknownVariables(
        'Hi {{customerName}}, {{fooBar}} and {{fooBar}} again, {{ loanAmount }}, {{agentName}}',
      ),
    ).toEqual(['fooBar']);
    expect(unknownVariables('Hello {{applicantName}}, status {{status}}.')).toEqual([]);
    expect(unknownVariables('No placeholders at all.')).toEqual([]);
  });
});
