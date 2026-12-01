// P4-08: the Campaigns tab and the new template fields, drawn on the server (the web workspace has no browser). The pieces that read and write
// through the API are covered by the API tests; here: what a person sees in each state, and what they are not offered. Synthetic data only.
import type { DripCampaign, DripEnrolment, MessageTemplate } from '@dsa/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CampaignFormFields } from './CampaignForm';
import { CampaignList } from './CampaignList';
import { EnrolmentList } from './EnrolmentList';
import { MessagingPage } from './MessagingPage';
import { TemplateChannelFields } from './TemplateChannelFields';
import { TemplatePreview } from './TemplatePreview';
import { TemplateRegistrationCell } from './TemplateRegistrationCell';
import { emptyForm, formFromCampaign } from './campaigns';

vi.mock('../../api/useMe', () => ({
  useMe: () => ({
    data: {
      id: 'usr_test',
      tenantId: 'ten_default',
      displayName: 'Test User',
      grants: [{ code: 'message.send', scope: 'TENANT', branchIds: [] }],
    },
    isLoading: false,
    isError: false,
  }),
  hasPermission: () => true,
}));

const inQuery = (node: React.ReactNode) =>
  renderToString(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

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
    { position: 2, delayMinutes: 60, channel: 'EMAIL', templateCode: 'follow-up-two' },
  ],
  activeEnrolments: 2,
  lockVersion: 0,
  createdAt: '2026-11-30T00:00:00.000Z',
  createdBy: 'usr_1',
  updatedAt: '2026-11-30T00:00:00.000Z',
  updatedBy: 'usr_1',
  ...over,
});
const listProps = (over: Partial<Parameters<typeof CampaignList>[0]> = {}) => ({
  campaigns: [campaign()],
  loading: false,
  error: null,
  onRetry: () => undefined,
  canManage: true,
  busyId: null,
  onEdit: () => undefined,
  onActivate: () => undefined,
  onPause: () => undefined,
  onEnrolments: () => undefined,
  ...over,
});
const template = (over: Partial<MessageTemplate> = {}): MessageTemplate => ({
  id: 'tmpl_1' as MessageTemplate['id'],
  tenantId: 'ten_1',
  code: 'stage.sanctioned',
  channel: 'SMS',
  language: 'en',
  category: 'TRANSACTIONAL',
  body: 'Hi',
  variables: [],
  providerTemplateId: null,
  version: 1,
  status: 'APPROVED',
  lockVersion: 0,
  createdAt: '2026-11-30T00:00:00.000Z',
  createdBy: 'usr_1',
  updatedAt: '2026-11-30T00:00:00.000Z',
  updatedBy: 'usr_1',
  ...over,
});

describe('P4-08 the Campaigns tab list', () => {
  it('TEST-MSG-UI-040 a campaign shows its status, its steps in words and how many are running, with the actions its status allows', () => {
    const html = renderToString(<CampaignList {...listProps()} />);
    expect(html).toContain('New lead nudge');
    expect(html).toContain('data-testid="messaging.campaign.status.drp_1"');
    expect(html).toContain('Draft');
    expect(html).toContain('1. SMS &quot;follow-up-one&quot;, right away');
    expect(html).toContain('2. EMAIL &quot;follow-up-two&quot;, 1 hour after the step before');
    for (const id of ['edit', 'activate', 'enrolments'])
      expect(html).toContain(`data-testid="messaging.campaign.${id}.drp_1"`);
    expect(html).not.toContain('messaging.campaign.pause.drp_1');
    expect(html).toContain('Activate');
  });

  it('TEST-MSG-UI-041 a running campaign can be paused, not activated or edited; a paused one can be started again and edited', () => {
    const running = renderToString(
      <CampaignList {...listProps({ campaigns: [campaign({ status: 'ACTIVE' })] })} />,
    );
    expect(running).toContain('messaging.campaign.pause.drp_1');
    expect(running).not.toContain('messaging.campaign.activate.drp_1');
    expect(running).not.toContain('messaging.campaign.edit.drp_1');
    expect(running).toContain('Running');
    const paused = renderToString(
      <CampaignList {...listProps({ campaigns: [campaign({ status: 'PAUSED' })] })} />,
    );
    expect(paused).toContain('Start again');
    expect(paused).toContain('messaging.campaign.edit.drp_1');
    expect(paused).not.toContain('messaging.campaign.pause.drp_1');
  });

  it('TEST-MSG-UI-042 without permission to manage templates nobody is offered an action that changes a campaign, but can see who is in it', () => {
    const html = renderToString(
      <CampaignList
        {...listProps({
          canManage: false,
          campaigns: [campaign(), campaign({ id: 'drp_2', status: 'ACTIVE' })],
        })}
      />,
    );
    for (const id of ['edit', 'activate', 'pause']) expect(html).not.toContain(`messaging.campaign.${id}.`);
    expect(html).toContain('messaging.campaign.enrolments.drp_1');
    expect(html).toContain('messaging.campaign.enrolments.drp_2');
  });

  it('TEST-MSG-UI-043 a list that could not be read is an error with Retry, never an empty list; loading and empty each look like themselves', () => {
    const failed = renderToString(
      <CampaignList {...listProps({ campaigns: [], error: 'The server did not answer.' })} />,
    );
    expect(failed).toContain('data-testid="messaging.campaigns.error"');
    expect(failed).toContain('The server did not answer.');
    expect(failed).toContain('Retry');
    expect(failed).not.toContain('No drip campaigns yet');
    // A failed read that still holds an older list shows the error, not the old list as if it were current.
    const stale = renderToString(<CampaignList {...listProps({ error: 'Offline' })} />);
    expect(stale).toContain('messaging.campaigns.error');
    expect(stale).not.toContain('New lead nudge');
    expect(renderToString(<CampaignList {...listProps({ campaigns: [], loading: true })} />)).toContain(
      'messaging.campaigns.loading',
    );
    const empty = renderToString(<CampaignList {...listProps({ campaigns: [] })} />);
    expect(empty).toContain('messaging.campaigns.empty');
    expect(empty).toContain('No drip campaigns yet');
    expect(empty).toContain('New campaign');
    expect(renderToString(<CampaignList {...listProps({ campaigns: [], canManage: false })} />)).toContain(
      'Someone who manages message templates can make one',
    );
  });

  it('TEST-MSG-UI-044 the Messaging page has a Campaigns tab', () => {
    const html = inQuery(<MessagingPage />);
    expect(html).toContain('Campaigns');
    expect(html).toContain('data-testid="messaging.tab.campaigns"');
  });
});

describe('P4-08 the campaign form', () => {
  const formProps = (over: Partial<Parameters<typeof CampaignFormFields>[0]> = {}) => ({
    form: emptyForm(),
    onChange: () => undefined,
    templates: [template({ code: 'follow-up-one' })],
    creating: true,
    status: 'DRAFT' as const,
    ...over,
  });

  it('TEST-MSG-UI-045 a new campaign asks for a code, a name, the two stop switches and its steps, and can add a step', () => {
    const html = renderToString(<CampaignFormFields {...formProps()} />);
    for (const id of ['code', 'name', 'stop-on-reply', 'stop-on-stage'])
      expect(html).toContain(`data-testid="messaging.campaign.${id}"`);
    expect(html).toContain('data-testid="messaging.campaign.step.1"');
    expect(html).toContain('data-testid="messaging.campaign.add-step"');
    expect(html).toContain('Replies to SMS and email are not read');
    expect(html).not.toContain('messaging.campaign.steps-locked');
    // One step cannot be removed (a campaign has at least one).
    expect(html).toMatch(
      /data-testid="messaging.campaign.step-remove.1"[^>]*disabled|disabled[^>]*data-testid="messaging.campaign.step-remove.1"/,
    );
  });

  it('TEST-MSG-UI-046 the steps of a campaign that has started are shown but cannot be changed or added to, and the code is fixed', () => {
    const c = campaign({ status: 'PAUSED' });
    const html = renderToString(
      <CampaignFormFields {...formProps({ form: formFromCampaign(c), creating: false, status: 'PAUSED' })} />,
    );
    expect(html).toContain('data-testid="messaging.campaign.steps-locked"');
    expect(html).not.toContain('messaging.campaign.add-step');
    expect(html).not.toContain('messaging.campaign.step-remove');
    expect(html).toContain('data-testid="messaging.campaign.step.2"');
    expect(html).toContain('The code cannot be changed.');
  });
});

describe('P4-08 who is in a campaign', () => {
  const enrolment = (over: Partial<DripEnrolment> = {}): DripEnrolment => ({
    id: 'dre_1',
    campaignId: 'drp_1',
    subjectType: 'LEAD',
    subjectId: 'lead_1',
    status: 'STOPPED',
    stopReason: 'REPLIED',
    nextStepPosition: null,
    nextRunAt: null,
    enrolledState: 'NEW',
    createdAt: '2026-11-30T00:00:00.000Z',
    finishedAt: '2026-11-30T01:00:00.000Z',
    ...over,
  });
  const props = (over: Partial<Parameters<typeof EnrolmentList>[0]> = {}) => ({
    enrolments: [enrolment()],
    loading: false,
    error: null,
    onRetry: () => undefined,
    hasMore: false,
    loadingMore: false,
    onMore: () => undefined,
    ...over,
  });

  it('TEST-MSG-UI-047 a stopped run says why in words, a running one says which step is next, and nothing shows a number or an address', () => {
    const html = inQuery(
      <EnrolmentList
        {...props({
          enrolments: [
            enrolment(),
            enrolment({
              id: 'dre_2',
              subjectId: 'lead_2',
              status: 'ACTIVE',
              stopReason: null,
              nextStepPosition: 2,
              nextRunAt: '2026-12-01T04:00:00.000Z',
              finishedAt: null,
            }),
          ],
        })}
      />,
    );
    expect(html).toContain('data-testid="messaging.enrolment.summary.dre_1"');
    expect(html).toContain('Stopped: The customer replied');
    expect(html).toContain('Running, step 2 is next');
    expect(html).not.toMatch(/[6-9]\d{9}/);
    expect(html).not.toMatch(/[w.+-]+@[w-]+.[w.]+/); // no email address (the page's own style rules contain @keyframes)
  });

  it('TEST-MSG-UI-048 a list that could not be read is an error with Retry, never "nobody is in it"; more can be loaded', () => {
    const failed = inQuery(
      <EnrolmentList {...props({ enrolments: [], error: 'The server did not answer.' })} />,
    );
    expect(failed).toContain('data-testid="messaging.enrolments.error"');
    expect(failed).toContain('Retry');
    expect(failed).not.toContain('Nobody is in this campaign yet');
    expect(inQuery(<EnrolmentList {...props({ enrolments: [] })} />)).toContain(
      'Nobody is in this campaign yet',
    );
    expect(inQuery(<EnrolmentList {...props({ hasMore: true })} />)).toContain(
      'data-testid="messaging.enrolments.more"',
    );
    expect(inQuery(<EnrolmentList {...props({ hasMore: false })} />)).not.toContain(
      'messaging.enrolments.more',
    );
  });
});

describe('P4-08 the template editor fields, preview and list cell', () => {
  const noProblems = {};
  const change = () => undefined;

  it('TEST-MSG-UI-050 an SMS template asks for its DLT ids, an email template for its subject, and WhatsApp for neither', () => {
    const sms = renderToString(
      <TemplateChannelFields
        values={{ channel: 'SMS', subject: '', dltTemplateId: '', dltEntityId: '' }}
        problems={noProblems}
        onChange={change}
      />,
    );
    expect(sms).toContain('data-testid="messaging.template.dlt-template-id"');
    expect(sms).toContain('data-testid="messaging.template.dlt-entity-id"');
    expect(sms).not.toContain('messaging.template.subject');
    const email = renderToString(
      <TemplateChannelFields
        values={{ channel: 'EMAIL', subject: '', dltTemplateId: '', dltEntityId: '' }}
        problems={noProblems}
        onChange={change}
      />,
    );
    expect(email).toContain('data-testid="messaging.template.subject"');
    expect(email).not.toContain('messaging.template.dlt');
    expect(
      renderToString(
        <TemplateChannelFields
          values={{ channel: 'WHATSAPP', subject: '', dltTemplateId: '', dltEntityId: '' }}
          problems={noProblems}
          onChange={change}
        />,
      ),
    ).toBe('');
    const bad = renderToString(
      <TemplateChannelFields
        values={{ channel: 'SMS', subject: '', dltTemplateId: 'x', dltEntityId: '' }}
        problems={{ dltTemplateId: 'The DLT template id is 8 to 40 letters or digits.' }}
        onChange={change}
      />,
    );
    expect(bad).toContain('The DLT template id is 8 to 40 letters or digits.');
  });

  it('TEST-MSG-UI-051 the preview shows the message with sample data, the subject of an email and the size of an SMS, and says the values are made up', () => {
    const sms = renderToString(
      <TemplatePreview
        channel="SMS"
        code="follow-up"
        subject=""
        body="Dear {{customerName}}, your loan {{applicationId}} is sanctioned."
      />,
    );
    expect(sms).toContain('data-testid="messaging.template.preview"');
    expect(sms).toContain('Dear Asha Rao, your loan APP-0001 is sanctioned.');
    expect(sms).toContain('data-testid="messaging.template.sms-size"');
    expect(sms).toContain('Sample values are made up');
    expect(sms).not.toContain('messaging.template.stage-hint');
    const email = renderToString(
      <TemplatePreview
        channel="EMAIL"
        code="follow-up"
        subject="Loan {{applicationId}}"
        body="Hi {{customerName}}"
      />,
    );
    expect(email).toContain('Subject: Loan APP-0001');
    expect(email).not.toContain('messaging.template.sms-size');
    expect(renderToString(<TemplatePreview channel="EMAIL" code="x-code" subject="" body="Hi" />)).toContain(
      'Subject: An update about your loan enquiry',
    );
  });

  it('TEST-MSG-UI-052 a template with a stage code says when it is sent, and warns about a variable the system cannot fill', () => {
    const fine = renderToString(
      <TemplatePreview
        channel="SMS"
        code="stage.sanctioned"
        subject=""
        body="Dear {{customerName}}, {{loanAmount}} is sanctioned."
      />,
    );
    expect(fine).toContain('data-testid="messaging.template.stage-hint"');
    expect(fine).toContain('the loan is sanctioned');
    expect(fine).not.toContain('cannot fill');
    const warned = renderToString(
      <TemplatePreview
        channel="SMS"
        code="stage.rejected"
        subject=""
        body="Pay by {{dueDate}}, {{agentName}}."
      />,
    );
    expect(warned).toContain('cannot fill');
    expect(warned).toContain('{{dueDate}}, {{agentName}}');
  });

  it('TEST-MSG-UI-053 the template list says whether an SMS can be sent in production, and what subject an email has', () => {
    const cell = (t: MessageTemplate) => renderToString(<TemplateRegistrationCell template={t} />);
    expect(cell(template({ dltTemplateId: '1107161234567890123' }))).toContain('DLT registered');
    expect(cell(template({ dltTemplateId: '1107161234567890123' }))).toContain('1107161234567890123');
    const missing = cell(template());
    expect(missing).toContain('No DLT id');
    expect(missing).toContain('Cannot be sent in production');
    expect(cell(template({ channel: 'EMAIL', subject: 'Your loan is sanctioned' }))).toContain(
      'Your loan is sanctioned',
    );
    expect(cell(template({ channel: 'EMAIL' }))).toContain('Default subject');
    expect(cell(template({ channel: 'WHATSAPP' }))).toContain('Not applicable');
    expect(cell(template())).toContain('data-testid="messaging.template.registration.tmpl_1"');
  });
});
