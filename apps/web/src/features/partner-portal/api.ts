// apps/web/src/features/partner-portal/api.ts — the partner portal switch (task F-09): the API client for Settings > Partner portal.
import type {
  CreatePartnerInviteInput,
  DecidePartnerSignupInput,
  PartnerInvite,
  PartnerInviteInfo,
  PartnerPortalSettings,
  PartnerReferralLink,
  PartnerSignup,
  UpdatePartnerPortalSettingsInput,
} from '@dsa/contracts';
import { apiFetch } from '../../api/client';

export function getPartnerPortalSettings(): Promise<PartnerPortalSettings> {
  return apiFetch<PartnerPortalSettings>('/v1/partner-portal/settings');
}

/** The whole setting is sent, against the version the screen read. */
export function savePartnerPortalSettings(
  version: number,
  input: UpdatePartnerPortalSettingsInput,
): Promise<PartnerPortalSettings> {
  return apiFetch<PartnerPortalSettings>('/v1/partner-portal/settings', {
    method: 'PUT',
    body: input,
    version,
  });
}

// ---- sign-up: invite, public form, approval queue ---------------------------------------------------------------------------------------

export function createPartnerInvite(input: CreatePartnerInviteInput): Promise<PartnerInvite> {
  return apiFetch<PartnerInvite>('/v1/partner-invites', { method: 'POST', body: input });
}

export function getInviteInfo(token: string): Promise<PartnerInviteInfo> {
  return apiFetch<PartnerInviteInfo>(`/public/v1/partner-signups/${encodeURIComponent(token)}`);
}

export function submitPartnerSignup(body: object): Promise<{ status: string; reference: string }> {
  return apiFetch<{ status: string; reference: string }>('/public/v1/partner-signups', {
    method: 'POST',
    body,
  });
}

export function listPartnerSignups(status?: PartnerSignup['status']) {
  return apiFetch<{ data: PartnerSignup[]; meta: { nextCursor: string | null; limit: number } }>(
    '/v1/partner-signups',
    { query: { status, limit: 100 } },
  );
}

export function getPartnerSignup(id: string): Promise<PartnerSignup> {
  return apiFetch<PartnerSignup>(`/v1/partner-signups/${id}`);
}

export function decidePartnerSignup(
  id: string,
  version: number,
  input: DecidePartnerSignupInput,
): Promise<PartnerSignup> {
  return apiFetch<PartnerSignup>(`/v1/partner-signups/${id}/approval`, {
    method: 'POST',
    body: input,
    version,
  });
}

// ---- the partner's own referral link, and the customer's enquiry form behind it -------------------------------------------------------

/** GET /portal/v1/referral-link: made on first use. */
export function getReferralLink(): Promise<PartnerReferralLink> {
  return apiFetch<PartnerReferralLink>('/portal/v1/referral-link');
}

/** POST /public/v1/apply/{token}: a customer's enquiry through a link. */
export function submitEnquiry(token: string, body: object): Promise<{ status: string; reference?: string }> {
  return apiFetch<{ status: string; reference?: string }>(`/public/v1/apply/${encodeURIComponent(token)}`, {
    method: 'POST',
    body,
  });
}
