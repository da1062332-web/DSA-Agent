// P4-08: the parts of stage messages that need no database: when the quiet hours are over, which event is which stage, how an amount and the
// variables are written, the ids that make a send happen once, the SMS and email channels, the send-guard's DLT and address checks, and the
// automation step SEND_TEMPLATE_MESSAGE. The whole path through a real database is stage-messages.int.spec.ts. Synthetic data only.
import type {
  ChannelProviderPort,
  ChannelSendOutcome,
  DomainEventEnvelope,
  MessageTemplate,
  RequestContext,
  SendMessageInput,
  StageTemplateCode,
  StepDefinition,
  TemplateMessageOutcome,
  TemplateMessagePort,
  Tx,
} from '@dsa/contracts';
import { STAGE_TEMPLATE_CODES, STAGE_VARIABLES } from '@dsa/contracts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_RESCHEDULES,
  SYSTEM_SENDER_ID,
  factsToVariables,
  nextHour,
  systemContext,
} from '../src/modules/crm/messaging/automated-send';
import {
  EmailChannelAdapter,
  SmsChannelAdapter,
  type ChannelAdapter,
} from '../src/modules/crm/messaging/channel-adapter';
import { isQuietAt, nextOpenTime } from '../src/modules/crm/messaging/quiet-hours';
import { SendEligibilityGuard } from '../src/modules/crm/messaging/send-guard';
import { STAGE_CHANNELS, isSanctionStage, stagesFor } from '../src/modules/crm/messaging/stage-catalogue';
import { stageIdempotencyKey, stageJobId } from '../src/modules/crm/messaging/stage-messages';
import { formatAmount } from '../src/modules/crm/messaging/subject-contact';
import { createDefaultStepHandlers } from '../src/modules/automation/step-handlers';
import type { StepExecutionContext } from '../src/modules/automation/types';
import { testPrincipal } from './support/fake-auth';

const TENANT = 'ten_01JTESTTENANT00000000000000';
const tx = {} as Tx;

describe('P4-08 quiet hours', () => {
  // 2026-11-30 is a Monday. Asia/Kolkata is UTC+5:30.
  const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 30, h - 6, m + 30));

  it('TEST-MSG-SE-030 the quiet window is 19:00 to 09:00 in the tenant time zone (RBI 101N), and the first minute of each side is exact', () => {
    expect(isQuietAt(ist(18, 59))).toBe(false);
    expect(isQuietAt(ist(19, 0))).toBe(true);
    // 19:00 to 21:00 was allowed before 2026-12-07 (the window was 21:00 to 09:00); it is quiet now.
    expect(isQuietAt(ist(20, 0))).toBe(true);
    expect(isQuietAt(ist(21, 0))).toBe(true);
    expect(isQuietAt(ist(23, 30))).toBe(true);
    expect(isQuietAt(ist(0, 5))).toBe(true);
    expect(isQuietAt(ist(8, 59))).toBe(true);
    expect(isQuietAt(ist(9, 0))).toBe(false);
    expect(isQuietAt(ist(12, 0))).toBe(false);
    // The same instant is a different local time elsewhere.
    expect(isQuietAt(ist(12, 0), 'Asia/Dubai')).toBe(false);
    expect(isQuietAt(ist(12, 0), 'America/New_York')).toBe(true);
  });

  it('TEST-MSG-SE-031 a time zone that cannot be read fails closed (quiet), and the next open time is never before now, on a five-minute mark, and ends the quiet', () => {
    expect(isQuietAt(ist(12, 0), 'Not/AZone')).toBe(true);
    const open = ist(12, 0);
    expect(nextOpenTime(open)).toEqual(open);
    const late = ist(22, 17);
    const next = nextOpenTime(late);
    expect(next.getTime()).toBeGreaterThan(late.getTime());
    expect(next.getTime() % (5 * 60_000)).toBe(0);
    expect(isQuietAt(next)).toBe(false);
    // 22:17 to 09:00 next day is 10h43m; the answer is at most five minutes after that.
    expect(next.getTime() - late.getTime()).toBeLessThanOrEqual((10 * 60 + 48) * 60_000);
    expect(next.getTime() - late.getTime()).toBeGreaterThanOrEqual((10 * 60 + 43) * 60_000);
    // A zone that never opens does not loop: it answers a day later.
    const bad = nextOpenTime(late, 'Not/AZone');
    expect(bad.getTime() - late.getTime()).toBe(24 * 60 * 60_000);
  });

  it('TEST-MSG-SE-032 the hourly cap is booked again after the start of the next clock hour', () => {
    const now = new Date('2026-11-30T10:42:11.000Z');
    expect(nextHour(now).toISOString()).toBe('2026-11-30T11:01:00.000Z');
    expect(MAX_RESCHEDULES).toBe(3);
  });
});

describe('P4-08 which event is which stage', () => {
  const event = (
    type: string,
    data: Record<string, unknown>,
    subject = { type: 'application', id: 'app_01JTESTAPP0000000000000001' },
  ) => ({ id: 'evt_01JTESTEVENT000000000000001', type, data, subject }) as unknown as DomainEventEnvelope;

  it('TEST-MSG-SE-033 each of the six stages comes from its real event payload', () => {
    expect(
      stagesFor(
        event(
          'lead.created',
          { leadId: 'lead_01JTESTLEAD000000000001' },
          { type: 'lead', id: 'lead_01JTESTLEAD000000000001' },
        ),
      ),
    ).toEqual([
      { stage: 'stage.lead-created', subjectType: 'LEAD', subjectId: 'lead_01JTESTLEAD000000000001' },
    ]);
    const to = (status: string, from = 'DRAFT') =>
      stagesFor(
        event('application.state_changed', {
          applicationId: 'app_01JTESTAPP0000000000000001',
          from,
          to: status,
        }),
      );
    expect(to('SUBMITTED')[0]).toMatchObject({
      stage: 'stage.application-login',
      subjectType: 'LOAN_APPLICATION',
    });
    expect(to('SANCTIONED', 'SUBMITTED')[0]).toMatchObject({
      stage: 'stage.sanctioned',
      subjectId: 'app_01JTESTAPP0000000000000001',
    });
    expect(to('REJECTED', 'SUBMITTED')[0]).toMatchObject({ stage: 'stage.rejected' });
    expect(to('DISBURSED', 'SANCTIONED')[0]).toMatchObject({ stage: 'stage.disbursed' });
    // The query event names the case only: the job finds the application.
    expect(
      stagesFor(
        event('lender_case.state_changed', {
          lenderCaseId: 'lcs_01JTESTCASE00000000000001',
          fromStatus: 'SUBMITTED',
          toStatus: 'QUERY_RAISED',
        }),
      ),
    ).toEqual([
      {
        stage: 'stage.query-raised',
        subjectType: 'LOAN_APPLICATION',
        subjectId: null,
        lenderCaseId: 'lcs_01JTESTCASE00000000000001',
      },
    ]);
    // All six codes are the contract's six.
    const produced = new Set<StageTemplateCode>([
      'stage.lead-created',
      ...['SUBMITTED', 'SANCTIONED', 'REJECTED', 'DISBURSED'].map((s) => to(s)[0]!.stage),
      'stage.query-raised',
    ]);
    expect([...produced].sort()).toEqual([...STAGE_TEMPLATE_CODES].sort());
  });

  it('TEST-MSG-SE-034 every other event, transition or a repeated status says nothing to the customer', () => {
    const app = (from: string, to: string) =>
      stagesFor(
        event('application.state_changed', { applicationId: 'app_01JTESTAPP0000000000000001', from, to }),
      );
    for (const to of [
      'DRAFT',
      'DOCUMENTS_PENDING',
      'UNDER_REVIEW',
      'READY_FOR_SUBMISSION',
      'PARTIALLY_DISBURSED',
      'CLOSED',
      'WITHDRAWN',
      'CANCELLED',
    ]) {
      expect(app('SUBMITTED', to), to).toEqual([]);
    }
    expect(app('SANCTIONED', 'SANCTIONED')).toEqual([]);
    expect(
      stagesFor(
        event('lender_case.state_changed', {
          lenderCaseId: 'lcs_01JTESTCASE00000000000001',
          toStatus: 'SANCTIONED',
        }),
      ),
    ).toEqual([]);
    for (const type of [
      'lead.updated',
      'customer.created',
      'task.created',
      'consent.withdrawn',
      'document.uploaded',
    ]) {
      expect(stagesFor(event(type, {})), type).toEqual([]);
    }
    expect(STAGE_CHANNELS).toEqual(['SMS', 'EMAIL', 'WHATSAPP']);
    expect(isSanctionStage('stage.sanctioned')).toBe(true);
    expect(isSanctionStage('stage.disbursed')).toBe(true);
    expect(isSanctionStage('stage.rejected')).toBe(false);
  });
});

describe('P4-08 what a stage message says and how it is named', () => {
  it('TEST-MSG-SE-035 an amount is written in Indian grouping, paise only when there are some', () => {
    expect(formatAmount('500000.00')).toBe('Rs 5,00,000');
    expect(formatAmount('300000')).toBe('Rs 3,00,000');
    expect(formatAmount('1250000.50')).toBe('Rs 12,50,000.50');
    expect(formatAmount('999')).toBe('Rs 999');
    expect(formatAmount('1000')).toBe('Rs 1,000');
    expect(formatAmount('12345678.07')).toBe('Rs 1,23,45,678.07');
    expect(formatAmount('0.00')).toBe('Rs 0');
    expect(formatAmount('2500.00', 'USD')).toBe('USD 2,500');
  });

  it('TEST-MSG-SE-036 the variables are the fixed list only; a fact that does not exist is left out; a due date is never invented', () => {
    const vars = factsToVariables('  Asha Rao ', {
      companyName: 'Example Finance Pvt Ltd',
      applicationId: 'app_01JTESTAPP0000000000000001',
      lenderName: 'Example Bank',
      loanAmount: 'Rs 5,00,000',
    });
    expect(vars).toEqual({
      customerName: 'Asha Rao',
      companyName: 'Example Finance Pvt Ltd',
      applicationId: 'app_01JTESTAPP0000000000000001',
      lenderName: 'Example Bank',
      loanAmount: 'Rs 5,00,000',
    });
    expect('dueDate' in vars).toBe(false);
    const sparse = factsToVariables('   ', {
      companyName: null,
      applicationId: null,
      lenderName: null,
      loanAmount: null,
    });
    expect(sparse).toEqual({});
    for (const name of Object.keys(vars)) expect([...STAGE_VARIABLES] as string[]).toContain(name);
  });

  it('TEST-MSG-SE-037 one event, channel and stage is one job id and one message key, always; a different channel or stage is a different one', () => {
    const e = 'evt_01JTESTEVENT000000000000001';
    expect(stageJobId(e, 'SMS', 'stage.sanctioned')).toBe(stageJobId(e, 'SMS', 'stage.sanctioned'));
    expect(stageJobId(e, 'SMS', 'stage.sanctioned')).not.toBe(stageJobId(e, 'EMAIL', 'stage.sanctioned'));
    expect(stageJobId(e, 'SMS', 'stage.sanctioned')).not.toBe(stageJobId(e, 'SMS', 'stage.rejected'));
    expect(stageJobId(e, 'SMS', 'stage.sanctioned', 1)).not.toBe(stageJobId(e, 'SMS', 'stage.sanctioned'));
    expect(stageJobId(e, 'SMS', 'stage.sanctioned')).toMatch(/^job_[A-Za-z0-9_-]+$/);
    expect(stageJobId(e, 'WHATSAPP', 'stage.application-login', 3)).toMatch(/^job_[A-Za-z0-9_-]+$/);
    const key = stageIdempotencyKey(e, 'WHATSAPP', 'stage.application-login');
    expect(key).toBe(`stage_${e}_WHATSAPP_stage-application-login`);
    // The database accepts only A-Z a-z 0-9 _ - in a key, 8 to 128 characters.
    expect(key).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    for (const channel of STAGE_CHANNELS) {
      for (const stage of STAGE_TEMPLATE_CODES)
        expect(stageIdempotencyKey(e, channel, stage)).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    }
    // Different stages and channels never share a key.
    const keys = new Set(
      STAGE_CHANNELS.flatMap((c) => STAGE_TEMPLATE_CODES.map((s) => stageIdempotencyKey(e, c, s))),
    );
    expect(keys.size).toBe(STAGE_CHANNELS.length * STAGE_TEMPLATE_CODES.length);
    // The job id carries no event, subject or channel text: it is a hash.
    expect(stageJobId(e, 'SMS', 'stage.sanctioned')).not.toContain('SMS');
  });

  it('TEST-MSG-SE-038 the system sends as a service with exactly one grant, message.send for the whole tenant, and nothing else', () => {
    const ctx = systemContext(TENANT, 'corr_x', new Date('2026-11-30T05:00:00.000Z'));
    expect(ctx.principal.kind).toBe('SERVICE');
    expect(ctx.principal.id).toBe(SYSTEM_SENDER_ID);
    expect(ctx.principal.tenantId).toBe(TENANT);
    expect(ctx.principal.grants).toEqual([{ code: 'message.send', scope: 'TENANT', branchIds: [] }]);
  });
});

describe('P4-08 SMS and email channels', () => {
  const callContext: RequestContext = {
    principal: testPrincipal({
      tenantId: TENANT,
      grants: [{ code: 'message.send', scope: 'TENANT', branchIds: [] }],
    }),
    correlationId: 'corr_chan',
    now: new Date('2026-11-30T05:00:00.000Z'),
  };
  function fakePort(outcome: ChannelSendOutcome, configured = true) {
    const sms: unknown[] = [];
    const mail: unknown[] = [];
    const port: ChannelProviderPort = {
      isConfigured: async () => configured,
      sendSms: async (_t, _c, request) => {
        sms.push(request);
        return outcome;
      },
      sendEmail: async (_t, _c, request) => {
        mail.push(request);
        return outcome;
      },
    };
    return { port, sms, mail };
  }
  const accepted: ChannelSendOutcome = {
    kind: 'ACCEPTED',
    provider: 'TWILIO',
    providerMessageId: 'SM1234567890',
    status: 'QUEUED',
  };

  it('TEST-MSG-SE-040 an SMS goes through the port with its DLT template id, an accepted one keeps the provider id, and no port means not configured', async () => {
    const { port, sms } = fakePort(accepted);
    const adapter = new SmsChannelAdapter(port, () => true);
    expect(await adapter.isConfiguredFor(tx, callContext)).toBe(true);
    expect(adapter.requiresDltTemplate()).toBe(true);
    const result = await adapter.send({
      recipient: { mobile: '+919876543210' },
      body: 'Dear Asha, your loan is sanctioned.',
      templateCode: 'stage.sanctioned',
      correlationId: 'corr_chan',
      dltTemplateId: '1107161234567890123',
      tx,
      ctx: callContext,
    });
    expect(result).toMatchObject({ providerMessageId: 'SM1234567890', status: 'QUEUED', provider: 'TWILIO' });
    expect(sms).toEqual([
      {
        mobile: '+919876543210',
        body: 'Dear Asha, your loan is sanctioned.',
        dltTemplateId: '1107161234567890123',
        correlationId: 'corr_chan',
      },
    ]);
    expect(new SmsChannelAdapter(undefined).isConfigured()).toBe(false);
    expect(await new SmsChannelAdapter(undefined).isConfiguredFor(tx, callContext)).toBe(false);
    expect(await new SmsChannelAdapter(fakePort(accepted, false).port).isConfiguredFor(tx, callContext)).toBe(
      false,
    );
    expect(new SmsChannelAdapter(port, () => false).requiresDltTemplate()).toBe(false);
  });

  it('TEST-MSG-SE-041 an email goes through the port with its subject; a refusal is FAILED with its reason, a timeout is FAILED as OUTCOME_UNKNOWN, never SENT', async () => {
    const params = {
      recipient: { email: 'asha@example.test' },
      body: 'Dear Asha, your loan is sanctioned.',
      templateCode: 'stage.sanctioned',
      correlationId: 'corr_chan',
      subject: 'Your loan is sanctioned',
      tx,
      ctx: callContext,
    };
    const ok = fakePort({
      kind: 'ACCEPTED',
      provider: 'RESEND',
      providerMessageId: 'em_000000000001',
      status: 'SENT',
    });
    expect(await new EmailChannelAdapter(ok.port).send(params)).toMatchObject({
      status: 'SENT',
      providerMessageId: 'em_000000000001',
      provider: 'RESEND',
    });
    expect(ok.mail).toEqual([
      {
        to: 'asha@example.test',
        subject: 'Your loan is sanctioned',
        body: 'Dear Asha, your loan is sanctioned.',
        correlationId: 'corr_chan',
      },
    ]);
    for (const [outcome, reason] of [
      [{ kind: 'NOT_SENT', provider: 'RESEND', reason: 'PROVIDER_REFUSED' }, 'PROVIDER_REFUSED'],
      [{ kind: 'NOT_SENT', provider: 'RESEND', reason: 'RATE_LIMITED' }, 'RATE_LIMITED'],
      [{ kind: 'NOT_SENT', provider: null, reason: 'NO_ACTIVE_CONNECTION' }, 'NO_ACTIVE_CONNECTION'],
      [{ kind: 'UNKNOWN', provider: 'RESEND' }, 'OUTCOME_UNKNOWN'],
    ] as Array<[ChannelSendOutcome, string]>) {
      const { port, mail } = fakePort(outcome);
      const result = await new EmailChannelAdapter(port).send(params);
      expect(result.status, reason).toBe('FAILED');
      expect(result.providerMessageId, reason).toBeNull();
      expect(result.metadata, reason).toEqual({ reason });
      expect(mail, reason).toHaveLength(1); // attempted once
    }
    // No address, no call.
    const none = fakePort(accepted);
    const empty = await new EmailChannelAdapter(none.port).send({ ...params, recipient: {} });
    expect(empty.status).toBe('FAILED');
    expect(none.mail).toHaveLength(0);
  });
});

describe('P4-08 the send-guard for SMS and email', () => {
  const principal = testPrincipal({
    tenantId: TENANT,
    grants: [{ code: 'message.send', scope: 'TENANT', branchIds: [] }],
  });
  const ctx: RequestContext = {
    principal,
    correlationId: 'corr_guard',
    now: new Date('2026-11-30T06:30:00.000Z'),
  };
  const template = (over: Record<string, unknown> = {}) =>
    ({
      id: 'tpl_01JTESTTEMPLATE0000000001',
      tenantId: TENANT,
      code: 'stage.sanctioned',
      version: 1,
      channel: 'SMS',
      language: 'en',
      category: 'TRANSACTIONAL',
      body: 'Dear {{customerName}}, your loan is sanctioned.',
      variables: [{ name: 'customerName', required: true }],
      status: 'APPROVED',
      lockVersion: 1,
      ...over,
    }) as unknown as MessageTemplate;
  const input = (over: Partial<SendMessageInput> = {}): SendMessageInput =>
    ({
      subjectType: 'LEAD',
      subjectId: 'lead_01JTESTLEAD000000000001',
      channel: 'SMS',
      templateCode: 'stage.sanctioned',
      templateVersion: 1,
      recipient: { mobile: '+919876543210' },
      variables: { customerName: 'Asha' },
      correlationId: 'corr_guard',
      ...over,
    }) as SendMessageInput;
  const adapter = (channel: 'SMS' | 'EMAIL', needsDlt: boolean): ChannelAdapter => ({
    channel,
    providerName: 'TEST',
    isConfigured: () => true,
    ...(channel === 'SMS' ? { requiresDltTemplate: () => needsDlt } : {}),
    send: async () => {
      throw new Error('the guard never sends');
    },
  });
  const guard = new SendEligibilityGuard({ bypassQuietHoursForTest: true });

  it('TEST-MSG-SE-042 in production an SMS template with no DLT template id is blocked as not approved; with one it gets past that check; outside production it is not asked', async () => {
    const blocked = await guard.evaluate(
      ctx,
      input(),
      adapter('SMS', true),
      undefined,
      template(),
      new Set(),
    );
    expect(blocked.eligible).toBe(false);
    expect(blocked.blockedReason).toBe('TEMPLATE_NOT_APPROVED');
    expect(blocked.blockedMessage).toContain('DLT');
    const withDlt = await guard.evaluate(
      ctx,
      input(),
      adapter('SMS', true),
      undefined,
      template({ dltTemplateId: '1107161234567890123' }),
      new Set(),
    );
    expect(withDlt.blockedMessage ?? '').not.toContain('DLT');
    const dev = await guard.evaluate(ctx, input(), adapter('SMS', false), undefined, template(), new Set());
    expect(dev.blockedMessage ?? '').not.toContain('DLT');
  });

  it('TEST-MSG-SE-043 an email with no address is blocked as an invalid recipient before anything else is looked at', async () => {
    const result = await guard.evaluate(
      ctx,
      input({ channel: 'EMAIL', recipient: {} }),
      adapter('EMAIL', false),
      undefined,
      template({ channel: 'EMAIL' }),
      new Set(),
    );
    expect(result.eligible).toBe(false);
    expect(result.blockedReason).toBe('RECIPIENT_INVALID');
    // What the guard records about the recipient is a hash and a mask, never the address.
    const masked = await guard.evaluate(
      ctx,
      input({ channel: 'EMAIL', recipient: { email: 'asha@example.test' } }),
      adapter('EMAIL', false),
      undefined,
      template({ channel: 'EMAIL', status: 'DRAFT' }),
      new Set(),
    );
    expect(JSON.stringify(masked)).not.toContain('asha@example.test');
  });
});

describe('P4-08 the automation step SEND_TEMPLATE_MESSAGE sends for real or fails, and never reports a send that did not happen', () => {
  const requestCtx: RequestContext = {
    principal: testPrincipal({
      tenantId: TENANT,
      grants: [{ code: 'automation.execute', scope: 'TENANT', branchIds: [] }],
    }),
    correlationId: 'corr_step',
    now: new Date('2026-11-30T05:00:00.000Z'),
  };
  const step: StepDefinition = {
    id: 'step_msg',
    name: 'Send welcome',
    type: 'SEND_TEMPLATE_MESSAGE',
    isSkippable: false,
    config: { templateCode: 'stage.lead-created', channel: 'SMS' },
  };
  const context = (over: Partial<StepExecutionContext> = {}): StepExecutionContext => ({
    tenantId: TENANT,
    executionId: 'wfe_01JTESTEXEC00000000000001',
    stepIndex: 2,
    step,
    context: {},
    subjectType: 'LEAD',
    subjectId: 'lead_01JTESTLEAD000000000001',
    dryRun: false,
    correlationId: 'corr_step',
    attempts: 1,
    requestCtx,
    tx,
    ...over,
  });
  function portReturning(outcome: TemplateMessageOutcome | Error) {
    const requests: Array<Parameters<TemplateMessagePort['sendTemplate']>[2]> = [];
    const port: TemplateMessagePort = {
      sendTemplate: async (_tx, _ctx, request) => {
        requests.push(request);
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    };
    return { port, requests };
  }
  const run = (port: TemplateMessagePort | undefined, ctx = context()) =>
    createDefaultStepHandlers(port ? { templateMessagePort: port } : {}).SEND_TEMPLATE_MESSAGE.execute(ctx);

  it('TEST-MSG-SE-050 a sent message is reported with its real id and status, and the request carries a stable key', async () => {
    const { port, requests } = portReturning({
      kind: 'SENT',
      messageId: 'msg_01JTESTMSG0000000000000001',
      status: 'QUEUED',
      failureReason: null,
      replayed: false,
    });
    const result = await run(port);
    expect(result.status).toBe('SUCCEEDED');
    expect(result.outputSnapshot).toMatchObject({
      dispatched: true,
      messageId: 'msg_01JTESTMSG0000000000000001',
      messageStatus: 'QUEUED',
      channel: 'SMS',
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      subjectType: 'LEAD',
      subjectId: 'lead_01JTESTLEAD000000000001',
      channel: 'SMS',
      templateCode: 'stage.lead-created',
    });
    expect(requests[0]!.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    // The same step run again (a retry) names the same message; another step or channel names another.
    await run(port);
    expect(requests[1]!.idempotencyKey).toBe(requests[0]!.idempotencyKey);
    await run(port, context({ stepIndex: 3 }));
    expect(requests[2]!.idempotencyKey).not.toBe(requests[0]!.idempotencyKey);
  });

  it('TEST-MSG-SE-051 a message the provider refused is a permanent failure; one whose outcome is unknown is ambiguous and never retried; neither says dispatched', async () => {
    const refused = await run(
      portReturning({
        kind: 'SENT',
        messageId: 'msg_01JTESTMSG0000000000000002',
        status: 'FAILED',
        failureReason: 'PROVIDER_REFUSED',
        replayed: false,
      }).port,
    );
    expect(refused.status).toBe('FAILED');
    expect(refused.error).toMatchObject({ code: 'MESSAGE_NOT_SENT', classification: 'PERMANENT' });
    expect(refused.outputSnapshot).toBeUndefined();
    const unknown = await run(
      portReturning({
        kind: 'SENT',
        messageId: 'msg_01JTESTMSG0000000000000003',
        status: 'FAILED',
        failureReason: 'OUTCOME_UNKNOWN',
        replayed: false,
      }).port,
    );
    expect(unknown.status).toBe('FAILED');
    expect(unknown.error).toMatchObject({ code: 'MESSAGE_OUTCOME_UNKNOWN', classification: 'AMBIGUOUS' });
  });

  it('TEST-MSG-SE-052 quiet hours or the hourly cap retry the step later, at least a minute away; a skip (no consent, opted out, no template) succeeds as dispatched false with its reason', async () => {
    const runAt = new Date(Date.now() + 3 * 60 * 60_000);
    const later = await run(portReturning({ kind: 'RESCHEDULE', runAt, reason: 'QUIET_HOURS' }).port);
    expect(later.status).toBe('FAILED');
    expect(later.error).toMatchObject({ code: 'MESSAGE_QUIET_HOURS', classification: 'RETRYABLE' });
    expect(later.error!.retryAfterMs).toBeGreaterThan(2.9 * 60 * 60_000);
    const soon = await run(
      portReturning({ kind: 'RESCHEDULE', runAt: new Date(Date.now() - 1000), reason: 'FREQUENCY_CAPPED' })
        .port,
    );
    expect(soon.error).toMatchObject({ code: 'MESSAGE_FREQUENCY_CAPPED', classification: 'RETRYABLE' });
    expect(soon.error!.retryAfterMs).toBe(60_000);
    for (const reason of ['CONSENT_REQUIRED', 'OPT_OUT_CHANNEL', 'NO_TEMPLATE', 'NO_CONTACT']) {
      const skipped = await run(portReturning({ kind: 'SKIPPED', reason }).port);
      expect(skipped.status).toBe('SUCCEEDED');
      expect(skipped.outputSnapshot).toMatchObject({
        dispatched: false,
        skipped: true,
        skippedReason: reason,
      });
      expect(skipped.outputSnapshot).not.toHaveProperty('messageId');
    }
  });

  it('TEST-MSG-SE-053 without a messaging service, a request context or a transaction the step fails closed, and a database error is retried', async () => {
    const none = await run(undefined);
    expect(none.status).toBe('FAILED');
    expect(none.error).toMatchObject({ code: 'MESSAGING_NOT_AVAILABLE', classification: 'PERMANENT' });
    expect(none.outputSnapshot).toBeUndefined();
    const { port } = portReturning({ kind: 'SKIPPED', reason: 'X' });
    expect((await run(port, context({ requestCtx: undefined }))).error?.code).toBe('MESSAGING_NOT_AVAILABLE');
    expect((await run(port, context({ tx: undefined }))).error?.code).toBe('MESSAGING_NOT_AVAILABLE');
    const broken = await run(portReturning(new Error('connection reset 9876543210')).port);
    expect(broken.status).toBe('FAILED');
    expect(broken.error).toMatchObject({ code: 'MESSAGE_DISPATCH_FAILED', classification: 'RETRYABLE' });
    expect(JSON.stringify(broken)).not.toContain('9876543210');
  });

  it('TEST-MSG-SE-054 a step for a subject that cannot be messaged, or with a channel that does not exist, fails without calling the service; a dry run calls nothing and says simulated', async () => {
    const { port, requests } = portReturning({ kind: 'SKIPPED', reason: 'X' });
    const task = await run(port, context({ subjectType: 'TASK' }));
    expect(task.error).toMatchObject({ code: 'MESSAGE_SUBJECT_UNSUPPORTED', classification: 'PERMANENT' });
    const fax = await run(
      port,
      context({ step: { ...step, config: { templateCode: 'stage.lead-created', channel: 'FAX' } } }),
    );
    expect(fax.error).toMatchObject({ code: 'TEMPLATE_CONFIG_INVALID' });
    const missing = await run(port, context({ step: { ...step, config: {} } }));
    expect(missing.error).toMatchObject({ code: 'TEMPLATE_CONFIG_INVALID' });
    const dry = await run(port, context({ dryRun: true }));
    expect(dry.status).toBe('SUCCEEDED');
    expect(dry.outputSnapshot).toMatchObject({ dispatched: false, dryRun: true, simulated: true });
    expect(requests).toHaveLength(0);
  });
});

describe('P4-08 the pieces are connected where the processes start', () => {
  const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, '..', file), 'utf8');

  it('TEST-MSG-SE-056 both the API process and the worker register the stage job, and the outbox relay hands every event to the stage subscriber', () => {
    for (const file of ['src/server.ts', 'src/worker.ts']) {
      expect(read(file), file).toMatch(
        /registerHandler\(STAGE_MESSAGE_JOB, createStageMessageJobHandler\(deps\)\)/,
      );
    }
    expect(read('src/wiring.ts')).toMatch(/createStageMessageSubscriber\(deps\)/);
    // The automation engine gets the messaging port from the same dependencies in both places it is built.
    expect(read('src/wiring.ts')).toMatch(/templateMessagePort: deps\.templateMessagePort/);
    expect(read('src/modules/automation/router.ts')).toMatch(
      /templateMessagePort: deps\.templateMessagePort/,
    );
  });

  it('TEST-MSG-SE-057 no step reports a send it did not make: the invented message id is gone from the automation handlers', () => {
    const handlers = read('src/modules/automation/step-handlers.ts');
    expect(handlers).not.toMatch(/msg_\$\{ctx\.executionId/);
    expect(handlers).not.toMatch(/messageId:\s*`msg_/);
  });
});
