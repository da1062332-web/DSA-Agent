// apps/web/src/features/messaging/campaigns.ts — P4-08. What the Campaigns tab knows about drip campaigns: the words for statuses and stop reasons,
// how a delay is written and read, which actions a campaign allows, and the form (with its checks in plain words). React-free so plain tests can
// check it. The server checks everything again; these checks only tell the person early.
import {
  MAX_DRIP_STEPS,
  MAX_DRIP_TOTAL_MINUTES,
  type CreateDripCampaignInput,
  type DripCampaign,
  type DripCampaignStatus,
  type DripEnrolment,
  type DripStopReason,
  type MessageChannel,
  type MessageTemplate,
  type UpdateDripCampaignInput,
} from '@dsa/contracts';

export const CAMPAIGN_STATUS_LABELS: Record<DripCampaignStatus, string> = {
  DRAFT: 'Draft',
  ACTIVE: 'Running',
  PAUSED: 'Paused',
  ARCHIVED: 'Archived',
};

export type ChipColor = 'default' | 'success' | 'warning';
export const campaignStatusColor = (status: DripCampaignStatus): ChipColor =>
  status === 'ACTIVE' ? 'success' : status === 'PAUSED' ? 'warning' : 'default';

/** Why a run stopped, in words a person can act on. */
export const STOP_REASON_LABELS: Record<DripStopReason, string> = {
  REPLIED: 'The customer replied',
  OPTED_OUT: 'The customer opted out',
  CONSENT_WITHDRAWN: 'No live consent from the customer',
  STAGE_CHANGED: 'The lead moved to another stage',
  CAMPAIGN_PAUSED: 'The campaign was paused',
  NO_CONTACT: 'No number or address for the step',
  STEP_UNAVAILABLE:
    'The step could not be sent (no approved template, a missing value, or the provider is not connected)',
};

export const ENROLMENT_STATUS_LABELS: Record<DripEnrolment['status'], string> = {
  ACTIVE: 'Running',
  COMPLETED: 'Finished all steps',
  STOPPED: 'Stopped',
};

/** Which changes a campaign allows (the server enforces the same). */
export const canChangeSteps = (status: DripCampaignStatus): boolean => status === 'DRAFT';
export const canChangeSettings = (status: DripCampaignStatus): boolean =>
  status === 'DRAFT' || status === 'PAUSED';
export const canActivate = (status: DripCampaignStatus): boolean => status === 'DRAFT' || status === 'PAUSED';
export const canPause = (status: DripCampaignStatus): boolean => status === 'ACTIVE';

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** A delay in words: "right away", "1 hour 30 minutes", "2 days". */
export function formatDelay(minutes: number): string {
  if (minutes <= 0) return 'right away';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  return [days && plural(days, 'day'), hours && plural(hours, 'hour'), mins && plural(mins, 'minute')]
    .filter(Boolean)
    .join(' ');
}

/** The steps of a campaign as lines: `1. SMS "follow-up-one", right away`, `2. EMAIL "follow-up-two", 1 hour after the step before`. */
export function describeSteps(steps: DripCampaign['steps']): string[] {
  return steps.map(
    (s) =>
      `${s.position}. ${s.channel} "${s.templateCode}", ${s.delayMinutes <= 0 ? (s.position === 1 ? 'right away' : 'straight after the step before') : `${formatDelay(s.delayMinutes)} after ${s.position === 1 ? 'the lead is created' : 'the step before'}`}`,
  );
}

/** One line about an enrolment: where it is, or why it stopped. */
export function enrolmentSummary(
  e: Pick<DripEnrolment, 'status' | 'stopReason' | 'nextStepPosition'>,
): string {
  if (e.status === 'STOPPED')
    return `Stopped: ${e.stopReason ? STOP_REASON_LABELS[e.stopReason] : 'no reason recorded'}`;
  if (e.status === 'COMPLETED') return ENROLMENT_STATUS_LABELS.COMPLETED;
  return e.nextStepPosition ? `Running, step ${e.nextStepPosition} is next` : 'Running';
}

// ── the form ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type DelayUnit = 'MINUTES' | 'HOURS' | 'DAYS';
const UNIT_MINUTES: Record<DelayUnit, number> = { MINUTES: 1, HOURS: 60, DAYS: 1440 };
export const DELAY_UNITS: { value: DelayUnit; label: string }[] = [
  { value: 'MINUTES', label: 'minutes' },
  { value: 'HOURS', label: 'hours' },
  { value: 'DAYS', label: 'days' },
];

export interface FormStep {
  delayValue: string;
  delayUnit: DelayUnit;
  channel: MessageChannel;
  templateCode: string;
}

export interface CampaignForm {
  code: string;
  name: string;
  stopOnReply: boolean;
  stopOnStageChange: boolean;
  steps: FormStep[];
}

export const emptyStep = (): FormStep => ({
  delayValue: '0',
  delayUnit: 'MINUTES',
  channel: 'SMS',
  templateCode: '',
});
export const emptyForm = (): CampaignForm => ({
  code: '',
  name: '',
  stopOnReply: true,
  stopOnStageChange: true,
  steps: [emptyStep()],
});

/** A delay in the largest unit that holds it exactly. */
export function splitDelay(minutes: number): { delayValue: string; delayUnit: DelayUnit } {
  if (minutes > 0 && minutes % 1440 === 0) return { delayValue: String(minutes / 1440), delayUnit: 'DAYS' };
  if (minutes > 0 && minutes % 60 === 0) return { delayValue: String(minutes / 60), delayUnit: 'HOURS' };
  return { delayValue: String(minutes), delayUnit: 'MINUTES' };
}

export function formFromCampaign(c: DripCampaign): CampaignForm {
  return {
    code: c.code,
    name: c.name,
    stopOnReply: c.stopOnReply,
    stopOnStageChange: c.stopOnStageChange,
    steps: c.steps.map((s) => ({
      ...splitDelay(s.delayMinutes),
      channel: s.channel,
      templateCode: s.templateCode,
    })),
  };
}

/** The delay of a step in minutes, or null when what was typed is not a whole number of at least zero. */
export function stepMinutes(step: Pick<FormStep, 'delayValue' | 'delayUnit'>): number | null {
  const text = step.delayValue.trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  return Number(text) * UNIT_MINUTES[step.delayUnit];
}

/** The codes of the templates a step on this channel may use: approved, English, once each. */
export function approvedTemplateCodes(
  templates: Pick<MessageTemplate, 'code' | 'channel' | 'language' | 'status'>[],
  channel: MessageChannel,
): string[] {
  return Array.from(
    new Set(
      templates
        .filter((t) => t.channel === channel && t.language === 'en' && t.status === 'APPROVED')
        .map((t) => t.code),
    ),
  ).sort();
}

const CODE = /^[a-z0-9._-]{3,50}$/;

/** What is wrong with the form, in plain words. Empty means it can be sent to the server. */
export function formProblems(
  form: CampaignForm,
  templates: Pick<MessageTemplate, 'code' | 'channel' | 'language' | 'status'>[],
  options: { creating: boolean; stepsEditable: boolean },
): string[] {
  const out: string[] = [];
  if (options.creating && !CODE.test(form.code))
    out.push('The code is 3 to 50 lowercase letters, digits, dots, dashes or underscores.');
  if (!form.name.trim()) out.push('Give the campaign a name.');
  else if (form.name.trim().length > 120) out.push('The name can be at most 120 characters.');
  if (!options.stepsEditable) return out;
  if (form.steps.length < 1) out.push('Add at least one step.');
  if (form.steps.length > MAX_DRIP_STEPS) out.push(`A campaign has at most ${MAX_DRIP_STEPS} steps.`);
  let total = 0;
  form.steps.forEach((step, index) => {
    const label = `Step ${index + 1}`;
    const minutes = stepMinutes(step);
    if (minutes === null) out.push(`${label}: the delay must be a whole number, zero or more.`);
    else total += minutes;
    if (!step.templateCode) out.push(`${label}: choose a template.`);
    else if (!approvedTemplateCodes(templates, step.channel).includes(step.templateCode)) {
      out.push(`${label}: "${step.templateCode}" is not an approved English ${step.channel} template.`);
    }
  });
  if (total > MAX_DRIP_TOTAL_MINUTES)
    out.push(`All the steps must be sent within 7 days (now ${formatDelay(total)}).`);
  return out;
}

export function toCreateInput(form: CampaignForm): CreateDripCampaignInput {
  return {
    code: form.code.trim(),
    name: form.name.trim(),
    entryEventType: 'lead.created',
    stopOnReply: form.stopOnReply,
    stopOnStageChange: form.stopOnStageChange,
    steps: form.steps.map((s) => ({
      delayMinutes: stepMinutes(s) ?? 0,
      channel: s.channel,
      templateCode: s.templateCode,
    })),
  };
}

/** What to PATCH: the name and switches always, the steps only while the campaign is a draft. */
export function toUpdateInput(form: CampaignForm, status: DripCampaignStatus): UpdateDripCampaignInput {
  return {
    name: form.name.trim(),
    stopOnReply: form.stopOnReply,
    stopOnStageChange: form.stopOnStageChange,
    ...(canChangeSteps(status)
      ? {
          steps: form.steps.map((s) => ({
            delayMinutes: stepMinutes(s) ?? 0,
            channel: s.channel,
            templateCode: s.templateCode,
          })),
        }
      : {}),
  };
}
