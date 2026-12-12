// apps/web/src/features/messaging/template-fields.ts — P4-08. What the template editor and the template list know about the fields a channel adds:
// the DLT registration of an SMS template, the subject of an email, a preview filled with sample data, and the six stage messages the system sends
// by itself. React-free so plain tests can check it. The sample data is invented: no real person is ever shown in a preview.
import {
  DEFAULT_EMAIL_SUBJECT,
  STAGE_TEMPLATE_CODES,
  STAGE_VARIABLES,
  interpolateTemplate,
  type MessageChannel,
  type MessageTemplate,
  type StageTemplateCode,
} from '@dsa/contracts';

/** Made-up values for the variables a template may use. An unknown variable is shown as its own name in brackets. */
export const SAMPLE_VALUES: Record<string, string> = {
  customerName: 'Asha Rao',
  applicantName: 'Asha Rao',
  leadName: 'Asha Rao',
  companyName: 'Example Finance Pvt Ltd',
  applicationId: 'APP-0001',
  lenderName: 'Example Bank',
  loanAmount: 'Rs 5,00,000',
  paymentAmount: 'Rs 12,500',
  dueDate: '15/12/2026',
  status: 'Sanctioned',
  productName: 'Personal Loan',
  branchName: 'Example Branch',
  agentName: 'Ravi Kumar',
  agentMobile: '1800-000-0001',
  supportPhone: '1800-000-0000',
  documentName: 'Address proof',
};

/** The values a preview fills in: the sample for a known name, `[name]` for any other. */
export function previewValues(names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, SAMPLE_VALUES[n] ?? `[${n}]`]));
}

/** The names of the {{placeholders}} in a text, in order, once each. */
export function placeholdersIn(text: string): string[] {
  return Array.from(new Set(Array.from(text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g), (m) => m[1]!)));
}

/**
 * The placeholders the CRM has no value for: not a common lending variable and not a stage-message variable. Such a name is usually a
 * typing mistake (manual test report 2026-12-02, MSG-02 / DEF-19: {{fooBar}} was declared silently and only showed as [fooBar] in the preview).
 */
export function unknownVariables(text: string): string[] {
  return placeholdersIn(text).filter((n) => !(n in SAMPLE_VALUES));
}

/** The body as a customer would read it, with sample data (the same filler the server uses). */
export function previewBody(body: string): string {
  return interpolateTemplate(body, previewValues(placeholdersIn(body)));
}

/** The subject of an email as the customer would read it; with none written, the one the system uses. */
export function previewSubject(subject: string): string {
  const text = subject.trim();
  return text ? interpolateTemplate(text, previewValues(placeholdersIn(text))) : DEFAULT_EMAIL_SUBJECT;
}

export interface SmsSize {
  chars: number;
  /** How many SMS the text is sent as. A text with a character outside the basic set is counted by the shorter Unicode rule. */
  parts: number;
  unicode: boolean;
}

/** An approximate SMS length: 160 characters for one SMS, 153 each when it is split; 70 and 67 for Unicode. */
export function smsSize(text: string): SmsSize {
  const unicode = /[^\x20-\x7E\n\r]/.test(text);
  const chars = text.length;
  const [single, multi] = unicode ? [70, 67] : [160, 153];
  return { chars, unicode, parts: chars === 0 ? 0 : chars <= single ? 1 : Math.ceil(chars / multi) };
}

export interface ChannelFieldValues {
  channel: MessageChannel;
  subject: string;
  dltTemplateId: string;
  dltEntityId: string;
}

const DLT = /^[A-Za-z0-9]{8,40}$/;

export interface ChannelFieldProblems {
  subject?: string;
  dltTemplateId?: string;
  dltEntityId?: string;
}

/** What is wrong with the fields of the channel, in plain words. Empty fields are allowed: the server and the guard decide what is needed to send. */
export function channelFieldProblems(v: ChannelFieldValues): ChannelFieldProblems {
  const out: ChannelFieldProblems = {};
  if (v.channel === 'EMAIL') {
    const s = v.subject.trim();
    if (s.length > 200) out.subject = 'The subject can be at most 200 characters.';
    else if (/[\r\n]/.test(v.subject)) out.subject = 'The subject must be one line.';
  }
  if (v.channel === 'SMS') {
    if (v.dltTemplateId.trim() && !DLT.test(v.dltTemplateId.trim())) {
      out.dltTemplateId =
        'The DLT template id is 8 to 40 letters or digits, as registered with the operator.';
    }
    if (v.dltEntityId.trim() && !DLT.test(v.dltEntityId.trim())) {
      out.dltEntityId = 'The DLT entity id is 8 to 40 letters or digits, as registered with the operator.';
    }
  }
  return out;
}

/** The fields to send with a new template: only those of its channel, and only when filled in. */
export function channelFieldsPayload(v: ChannelFieldValues): {
  subject?: string;
  dltTemplateId?: string;
  dltEntityId?: string;
} {
  const out: { subject?: string; dltTemplateId?: string; dltEntityId?: string } = {};
  if (v.channel === 'EMAIL' && v.subject.trim()) out.subject = v.subject.trim();
  if (v.channel === 'SMS') {
    if (v.dltTemplateId.trim()) out.dltTemplateId = v.dltTemplateId.trim();
    if (v.dltEntityId.trim()) out.dltEntityId = v.dltEntityId.trim();
  }
  return out;
}

export type RegistrationView =
  | { kind: 'NOT_APPLICABLE' }
  | { kind: 'DLT_REGISTERED'; dltTemplateId: string }
  | { kind: 'DLT_MISSING' }
  | { kind: 'SUBJECT'; subject: string | null };

/** What the template list says about the registration of a template: the DLT id of an SMS, the subject of an email. */
export function registrationOf(
  t: Pick<MessageTemplate, 'channel' | 'dltTemplateId' | 'subject'>,
): RegistrationView {
  if (t.channel === 'SMS')
    return t.dltTemplateId
      ? { kind: 'DLT_REGISTERED', dltTemplateId: t.dltTemplateId }
      : { kind: 'DLT_MISSING' };
  if (t.channel === 'EMAIL') return { kind: 'SUBJECT', subject: t.subject ?? null };
  return { kind: 'NOT_APPLICABLE' };
}

/** When each stage message is sent. Shown when a template's code is one of the six. */
export const STAGE_MOMENTS: Record<StageTemplateCode, string> = {
  'stage.lead-created': 'a new lead is created',
  'stage.application-login': 'an application is sent to a banking partner',
  'stage.query-raised': 'a banking partner raises a query on the case',
  'stage.sanctioned': 'the loan is sanctioned',
  'stage.rejected': 'the application is rejected',
  'stage.disbursed': 'the loan is fully disbursed',
};

export const isStageCode = (code: string): code is StageTemplateCode =>
  (STAGE_TEMPLATE_CODES as readonly string[]).includes(code);

export interface StageHint {
  moment: string;
  /** The variables of the template that a stage message cannot fill: such a message is skipped, never sent half empty. */
  unfillable: string[];
}

/** For a template whose code is a stage code: when it is sent, and which of its variables cannot be filled. Null for any other code. */
export function stageHint(code: string, variableNames: string[]): StageHint | null {
  if (!isStageCode(code)) return null;
  const fillable = (STAGE_VARIABLES as readonly string[]).filter((v) => v !== 'dueDate');
  return { moment: STAGE_MOMENTS[code], unfillable: variableNames.filter((n) => !fillable.includes(n)) };
}
