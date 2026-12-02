// P3-03: what the template list says about the PROVIDER's approval of a WhatsApp template, and the words for a failed "Check approval status".
import type { MessageTemplate } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import {
  PROVIDER_STATUS_LABELS,
  canCheckProvider,
  describeSyncError,
  providerStatusColor,
  providerStatusOf,
  sendBlocker,
} from './whatsapp-template';

type T = Pick<
  MessageTemplate,
  'channel' | 'providerStatus' | 'providerTemplateId' | 'providerStatusReason' | 'status'
>;
const wa = (over: Partial<T> = {}): T => ({
  channel: 'WHATSAPP',
  providerStatus: 'APPROVED',
  providerTemplateId: 'HX00000000000000000000000000000001',
  providerStatusReason: null,
  status: 'APPROVED',
  ...over,
});

describe('P3-03 provider approval of a template', () => {
  it('TEST-MSG-WA-060 only a WhatsApp template has a provider approval, and an old template with no state is "not checked"', () => {
    expect(providerStatusOf(wa())).toBe('APPROVED');
    expect(providerStatusOf(wa({ providerStatus: undefined }))).toBe('NOT_SUBMITTED');
    expect(providerStatusOf({ channel: 'EMAIL', providerStatus: 'APPROVED' })).toBeNull();
    expect(providerStatusOf({ channel: 'SMS', providerStatus: undefined })).toBeNull();
  });

  it('TEST-MSG-WA-061 each state has words and a colour; approved is the only green one', () => {
    expect(PROVIDER_STATUS_LABELS).toEqual({
      NOT_SUBMITTED: 'Not checked with the provider',
      PENDING: 'Waiting for the provider',
      APPROVED: 'Approved by the provider',
      REJECTED: 'Rejected by the provider',
    });
    expect(providerStatusColor('APPROVED')).toBe('success');
    expect(providerStatusColor('REJECTED')).toBe('error');
    expect(providerStatusColor('PENDING')).toBe('warning');
    expect(providerStatusColor('NOT_SUBMITTED')).toBe('default');
  });

  it('TEST-MSG-WA-062 "Check approval status" is offered only for a WhatsApp template that has a provider template id', () => {
    expect(canCheckProvider(wa())).toBe(true);
    expect(canCheckProvider(wa({ providerTemplateId: null }))).toBe(false);
    expect(canCheckProvider(wa({ providerTemplateId: '' }))).toBe(false);
    expect(canCheckProvider(wa({ channel: 'EMAIL' }))).toBe(false);
  });

  it('TEST-MSG-WA-063 what stops a WhatsApp template from being sent is said in words, and nothing stops a ready one', () => {
    expect(sendBlocker(wa())).toBeNull();
    expect(
      sendBlocker(wa({ channel: 'EMAIL', providerStatus: undefined, providerTemplateId: null })),
    ).toBeNull();
    expect(sendBlocker(wa({ status: 'DRAFT' }))).toContain('not approved in the CRM');
    expect(sendBlocker(wa({ providerTemplateId: null }))).toContain('no provider template id');
    expect(sendBlocker(wa({ providerStatus: 'PENDING' }))).toContain('has not approved');
    expect(sendBlocker(wa({ providerStatus: 'NOT_SUBMITTED' }))).toContain('Check approval status');
    expect(sendBlocker(wa({ providerStatus: 'REJECTED', providerStatusReason: 'INVALID_FORMAT' }))).toBe(
      'The provider rejected this template: INVALID_FORMAT',
    );
  });

  it('TEST-MSG-WA-064 a failed check tells the person what to do, in words, and never shows a bare code', () => {
    const api = (code: string, httpStatus: number, details: { field?: string; issue: string }[] = []) =>
      new ApiError(code, httpStatus, 'server text', 'corr_1', details);
    expect(
      describeSyncError(
        api('VALIDATION_ERROR', 422, [{ field: 'connection', issue: 'NO_ACTIVE_CONNECTION' }]),
      ),
    ).toContain('Set one up under Integrations');
    expect(
      describeSyncError(api('VALIDATION_ERROR', 422, [{ field: 'providerTemplateId', issue: 'REQUIRED' }])),
    ).toContain('no provider template id');
    expect(describeSyncError(api('NOT_FOUND', 404))).toContain('does not know');
    expect(describeSyncError(api('DEPENDENCY_UNAVAILABLE', 503))).toContain('Nothing was changed');
    expect(describeSyncError(api('RATE_LIMITED', 429))).toContain('limiting requests');
    expect(describeSyncError(api('FORBIDDEN', 403))).not.toBe('');
    expect(describeSyncError(new Error('network down'))).toBe('network down');
  });
});
