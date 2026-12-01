// P4-08: what the Campaigns tab knows about drip campaigns: the words, the delays, the allowed actions and the form with its checks. Plain tests: the
// logic has no React in it. Synthetic data only.
import {
  CreateDripCampaignSchema,
  DRIP_STOP_REASONS,
  UpdateDripCampaignSchema,
  type DripCampaign,
} from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_STATUS_LABELS,
  ENROLMENT_STATUS_LABELS,
  STOP_REASON_LABELS,
  approvedTemplateCodes,
  campaignStatusColor,
  canActivate,
  canChangeSettings,
  canChangeSteps,
  canPause,
  describeSteps,
  emptyForm,
  enrolmentSummary,
  formFromCampaign,
  formProblems,
  formatDelay,
  splitDelay,
  stepMinutes,
  toCreateInput,
  toUpdateInput,
  type CampaignForm,
} from './campaigns';

const templates = [
  { code: 'follow-up-one', channel: 'SMS' as const, language: 'en', status: 'APPROVED' as const },
  { code: 'follow-up-one', channel: 'SMS' as const, language: 'en', status: 'APPROVED' as const },
  { code: 'follow-up-two', channel: 'EMAIL' as const, language: 'en', status: 'APPROVED' as const },
  { code: 'draft-only', channel: 'SMS' as const, language: 'en', status: 'DRAFT' as const },
  { code: 'hindi-only', channel: 'SMS' as const, language: 'hi', status: 'APPROVED' as const },
];
const form = (over: Partial<CampaignForm> = {}): CampaignForm => ({
  code: 'new-lead-nudge',
  name: 'New lead nudge',
  stopOnReply: true,
  stopOnStageChange: true,
  steps: [{ delayValue: '0', delayUnit: 'MINUTES', channel: 'SMS', templateCode: 'follow-up-one' }],
  ...over,
});
const campaign = (over: Partial<DripCampaign> = {}): DripCampaign => ({
  id: 'drp_1',
  tenantId: 'ten_1',
  code: 'new-lead-nudge',
  name: 'New lead nudge',
  status: 'DRAFT',
  entryEventType: 'lead.created',
  stopOnReply: true,
  stopOnStageChange: true,
  steps: [
    { position: 1, delayMinutes: 0, channel: 'SMS', templateCode: 'follow-up-one' },
    { position: 2, delayMinutes: 90, channel: 'EMAIL', templateCode: 'follow-up-two' },
    { position: 3, delayMinutes: 2880, channel: 'SMS', templateCode: 'follow-up-one' },
  ],
  activeEnrolments: 0,
  lockVersion: 4,
  createdAt: '2026-11-30T00:00:00.000Z',
  createdBy: 'usr_1',
  updatedAt: '2026-11-30T00:00:00.000Z',
  updatedBy: 'usr_1',
  ...over,
});

describe('P4-08 campaign words', () => {
  it('TEST-MSG-UI-020 every status and every stop reason has words, and the words say what happened rather than a code', () => {
    for (const status of ['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED'] as const)
      expect(CAMPAIGN_STATUS_LABELS[status]).toBeTruthy();
    for (const reason of DRIP_STOP_REASONS) {
      expect(STOP_REASON_LABELS[reason], reason).toBeTruthy();
      expect(STOP_REASON_LABELS[reason], reason).not.toMatch(/^[A-Z_]+$/);
    }
    expect(Object.keys(STOP_REASON_LABELS).sort()).toEqual([...DRIP_STOP_REASONS].sort());
    expect(Object.keys(ENROLMENT_STATUS_LABELS).sort()).toEqual(['ACTIVE', 'COMPLETED', 'STOPPED']);
    expect(campaignStatusColor('ACTIVE')).toBe('success');
    expect(campaignStatusColor('PAUSED')).toBe('warning');
    expect(campaignStatusColor('DRAFT')).toBe('default');
  });

  it('TEST-MSG-UI-021 a delay is written as days, hours and minutes, and the steps read as lines', () => {
    expect(formatDelay(0)).toBe('right away');
    expect(formatDelay(1)).toBe('1 minute');
    expect(formatDelay(90)).toBe('1 hour 30 minutes');
    expect(formatDelay(1440)).toBe('1 day');
    expect(formatDelay(2 * 1440 + 3 * 60 + 5)).toBe('2 days 3 hours 5 minutes');
    expect(describeSteps(campaign().steps)).toEqual([
      '1. SMS "follow-up-one", right away',
      '2. EMAIL "follow-up-two", 1 hour 30 minutes after the step before',
      '3. SMS "follow-up-one", 2 days after the step before',
    ]);
    expect(
      describeSteps([{ position: 2, delayMinutes: 0, channel: 'SMS', templateCode: 'x-code' }])[0],
    ).toContain('straight after the step before');
  });

  it('TEST-MSG-UI-022 an enrolment says where it is or why it stopped, in words', () => {
    expect(enrolmentSummary({ status: 'ACTIVE', stopReason: null, nextStepPosition: 2 })).toBe(
      'Running, step 2 is next',
    );
    expect(enrolmentSummary({ status: 'COMPLETED', stopReason: null, nextStepPosition: null })).toBe(
      'Finished all steps',
    );
    expect(enrolmentSummary({ status: 'STOPPED', stopReason: 'REPLIED', nextStepPosition: null })).toBe(
      'Stopped: The customer replied',
    );
    expect(enrolmentSummary({ status: 'STOPPED', stopReason: null, nextStepPosition: null })).toBe(
      'Stopped: no reason recorded',
    );
    for (const reason of DRIP_STOP_REASONS) {
      expect(enrolmentSummary({ status: 'STOPPED', stopReason: reason, nextStepPosition: null })).toContain(
        STOP_REASON_LABELS[reason],
      );
    }
  });

  it('TEST-MSG-UI-023 the allowed changes match the server: steps only in a draft, name and switches in a draft or paused, activate a draft or paused, pause a running one', () => {
    const table: Array<[DripCampaign['status'], boolean, boolean, boolean, boolean]> = [
      // status, steps, settings, activate, pause
      ['DRAFT', true, true, true, false],
      ['ACTIVE', false, false, false, true],
      ['PAUSED', false, true, true, false],
      ['ARCHIVED', false, false, false, false],
    ];
    for (const [status, steps, settings, activate, pause] of table) {
      expect(
        [canChangeSteps(status), canChangeSettings(status), canActivate(status), canPause(status)],
        status,
      ).toEqual([steps, settings, activate, pause]);
    }
  });
});

describe('P4-08 the campaign form', () => {
  it('TEST-MSG-UI-024 a delay typed as a number and a unit becomes minutes; anything else is not a delay', () => {
    expect(stepMinutes({ delayValue: '90', delayUnit: 'MINUTES' })).toBe(90);
    expect(stepMinutes({ delayValue: '2', delayUnit: 'HOURS' })).toBe(120);
    expect(stepMinutes({ delayValue: '3', delayUnit: 'DAYS' })).toBe(4320);
    expect(stepMinutes({ delayValue: '0', delayUnit: 'DAYS' })).toBe(0);
    for (const bad of ['', ' ', '-1', '1.5', 'abc', '123456'])
      expect(stepMinutes({ delayValue: bad, delayUnit: 'MINUTES' }), bad).toBeNull();
    expect(splitDelay(0)).toEqual({ delayValue: '0', delayUnit: 'MINUTES' });
    expect(splitDelay(90)).toEqual({ delayValue: '90', delayUnit: 'MINUTES' });
    expect(splitDelay(120)).toEqual({ delayValue: '2', delayUnit: 'HOURS' });
    expect(splitDelay(2880)).toEqual({ delayValue: '2', delayUnit: 'DAYS' });
  });

  it('TEST-MSG-UI-025 only approved English templates of the channel can be chosen, once each', () => {
    expect(approvedTemplateCodes(templates, 'SMS')).toEqual(['follow-up-one']);
    expect(approvedTemplateCodes(templates, 'EMAIL')).toEqual(['follow-up-two']);
    expect(approvedTemplateCodes(templates, 'WHATSAPP')).toEqual([]);
  });

  it('TEST-MSG-UI-026 the checks tell the person early, in plain words, what the server would refuse', () => {
    const creating = { creating: true, stepsEditable: true };
    expect(formProblems(form(), templates, creating)).toEqual([]);
    expect(formProblems(form({ code: 'AB' }), templates, creating)[0]).toMatch(/code is 3 to 50/);
    expect(formProblems(form({ name: '  ' }), templates, creating)).toEqual(['Give the campaign a name.']);
    expect(formProblems(form({ steps: [] }), templates, creating)).toEqual(['Add at least one step.']);
    expect(
      formProblems(form({ steps: Array.from({ length: 8 }, () => form().steps[0]!) }), templates, creating),
    ).toEqual(['A campaign has at most 7 steps.']);
    expect(
      formProblems(form({ steps: [{ ...form().steps[0]!, templateCode: '' }] }), templates, creating),
    ).toEqual(['Step 1: choose a template.']);
    expect(
      formProblems(
        form({ steps: [{ ...form().steps[0]!, templateCode: 'draft-only' }] }),
        templates,
        creating,
      ),
    ).toEqual(['Step 1: "draft-only" is not an approved English SMS template.']);
    expect(
      formProblems(
        form({ steps: [{ ...form().steps[0]!, templateCode: 'follow-up-two' }] }),
        templates,
        creating,
      ),
    ).toHaveLength(1); // an email template on an SMS step
    expect(
      formProblems(form({ steps: [{ ...form().steps[0]!, delayValue: 'x' }] }), templates, creating),
    ).toEqual(['Step 1: the delay must be a whole number, zero or more.']);
    const tooLong = form({
      steps: [
        { ...form().steps[0]!, delayValue: '5', delayUnit: 'DAYS' },
        { ...form().steps[0]!, delayValue: '3', delayUnit: 'DAYS' },
      ],
    });
    expect(formProblems(tooLong, templates, creating)).toEqual([
      'All the steps must be sent within 7 days (now 8 days).',
    ]);
    const exactly = form({ steps: [{ ...form().steps[0]!, delayValue: '7', delayUnit: 'DAYS' }] });
    expect(formProblems(exactly, templates, creating)).toEqual([]);
  });

  it('TEST-MSG-UI-027 when only the name and switches can change, the steps are not checked and the code is not asked for', () => {
    expect(
      formProblems(form({ code: '', steps: [] }), templates, { creating: false, stepsEditable: false }),
    ).toEqual([]);
    expect(formProblems(form({ name: '' }), templates, { creating: false, stepsEditable: false })).toEqual([
      'Give the campaign a name.',
    ]);
  });

  it('TEST-MSG-UI-028 what is sent to the server is accepted by the same schemas the server uses, and an update carries the steps only for a draft', () => {
    const create = toCreateInput(
      form({
        steps: [{ delayValue: '2', delayUnit: 'HOURS', channel: 'EMAIL', templateCode: 'follow-up-two' }],
      }),
    );
    expect(create).toEqual({
      code: 'new-lead-nudge',
      name: 'New lead nudge',
      entryEventType: 'lead.created',
      stopOnReply: true,
      stopOnStageChange: true,
      steps: [{ delayMinutes: 120, channel: 'EMAIL', templateCode: 'follow-up-two' }],
    });
    expect(CreateDripCampaignSchema.safeParse(create).success).toBe(true);
    const draft = toUpdateInput(formFromCampaign(campaign()), 'DRAFT');
    expect(draft.steps).toHaveLength(3);
    expect(UpdateDripCampaignSchema.safeParse(draft).success).toBe(true);
    const paused = toUpdateInput(formFromCampaign(campaign({ status: 'PAUSED' })), 'PAUSED');
    expect(paused).toEqual({ name: 'New lead nudge', stopOnReply: true, stopOnStageChange: true });
    expect(UpdateDripCampaignSchema.safeParse(paused).success).toBe(true);
    // A campaign read from the server and put back in the form gives the same steps.
    expect(toCreateInput({ ...formFromCampaign(campaign()), code: 'new-lead-nudge' }).steps).toEqual(
      campaign().steps.map(({ delayMinutes, channel, templateCode }) => ({
        delayMinutes,
        channel,
        templateCode,
      })),
    );
    expect(emptyForm().steps).toHaveLength(1);
  });
});
