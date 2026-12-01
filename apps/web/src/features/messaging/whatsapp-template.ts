// apps/web/src/features/messaging/whatsapp-template.ts — P3-03. What the template list says about the PROVIDER's approval of a WhatsApp template.
// A template has two approvals: this CRM's own (DRAFT, then APPROVED by a second person) and, for WhatsApp, the provider's. A business-
// initiated WhatsApp message can only use a template the provider has approved, so the list shows both. React-free so plain tests can check it.
import type { MessageTemplate, TemplateProviderStatus } from '@dsa/contracts';
import { ApiError, errorText } from '../../api/client';

export const PROVIDER_STATUS_LABELS: Record<TemplateProviderStatus, string> = {
  NOT_SUBMITTED: 'Not checked with the provider',
  PENDING: 'Waiting for the provider',
  APPROVED: 'Approved by the provider',
  REJECTED: 'Rejected by the provider',
};

export type ChipColor = 'default' | 'success' | 'warning' | 'error';

export const providerStatusColor = (status: TemplateProviderStatus): ChipColor =>
  status === 'APPROVED'
    ? 'success'
    : status === 'REJECTED'
      ? 'error'
      : status === 'PENDING'
        ? 'warning'
        : 'default';

type TemplateView = Pick<
  MessageTemplate,
  'channel' | 'providerStatus' | 'providerTemplateId' | 'providerStatusReason' | 'status'
>;

/** The provider's approval of a template; null for a channel that has none (email, SMS). A template written before the field existed is NOT_SUBMITTED. */
export function providerStatusOf(
  t: Pick<TemplateView, 'channel' | 'providerStatus'>,
): TemplateProviderStatus | null {
  return t.channel === 'WHATSAPP' ? (t.providerStatus ?? 'NOT_SUBMITTED') : null;
}

/** Whether "Check approval status" makes sense: a WhatsApp template that names its provider template id. */
export const canCheckProvider = (t: Pick<TemplateView, 'channel' | 'providerTemplateId'>): boolean =>
  t.channel === 'WHATSAPP' && !!t.providerTemplateId;

/** Why a WhatsApp template cannot be sent yet, or null when nothing in the template stops it. Words for a person, not codes. */
export function sendBlocker(t: TemplateView): string | null {
  if (t.channel !== 'WHATSAPP') return null;
  if (t.status !== 'APPROVED') return 'This template is not approved in the CRM yet.';
  if (!t.providerTemplateId) return 'This template has no provider template id.';
  const status = providerStatusOf(t);
  if (status === 'APPROVED') return null;
  return status === 'REJECTED'
    ? `The provider rejected this template${t.providerStatusReason ? `: ${t.providerStatusReason}` : '.'}`
    : status === 'PENDING'
      ? 'The provider has not approved this template yet.'
      : 'This template has not been checked with the provider. Use "Check approval status".';
}

/** What the person is told when "Check approval status" fails. The server's own answer is kept for the cases that are not a known one. */
export function describeSyncError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'VALIDATION_ERROR' && err.details.some((d) => d.issue === 'NO_ACTIVE_CONNECTION')) {
      return 'No WhatsApp connection is active for this account. Set one up under Integrations first.';
    }
    if (err.code === 'VALIDATION_ERROR' && err.details.some((d) => d.issue === 'REQUIRED')) {
      return 'This template has no provider template id to check.';
    }
    if (err.code === 'NOT_FOUND')
      return 'The provider does not know this template id, or the template no longer exists.';
    if (err.code === 'DEPENDENCY_UNAVAILABLE' || err.httpStatus === 503) {
      return 'The provider could not be reached. Nothing was changed. Try again in a moment.';
    }
    if (err.code === 'RATE_LIMITED') return 'The provider is limiting requests. Try again in a minute.';
  }
  return errorText(err);
}
