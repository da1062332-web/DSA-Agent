// OpenAPI paths for the partner portal switch (task F-09, owner Bhushan), registered by src/openapi.ts. Every /v1 operation here needs an
// isolation case naming its operationId (tests/isolation/cases/partner-portal.spec.ts).
import {
  CreatePartnerInviteSchema,
  DecidePartnerSignupSchema,
  ListPartnerSignupsQuerySchema,
  PartnerInviteInfoSchema,
  PartnerInviteSchema,
  PartnerReferralLinkSchema,
  PartnerPortalSettingsSchema,
  PartnerSignupSchema,
  SubmitPartnerSignupSchema,
  UpdatePartnerPortalSettingsSchema,
} from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
import { z } from 'zod';
import { registerOperation } from '../../http/openapi-op';

const tag = 'MOD-CPT Partner portal';

export function registerPaths(registry: OpenAPIRegistry): void {
  registerOperation(registry, {
    method: 'get',
    path: '/v1/partner-portal/settings',
    operationId: 'PPS-GET-PARTNER-PORTAL-SETTINGS',
    summary: 'GET /v1/partner-portal/settings (the owner’s partner portal switch and sections)',
    tag,
    response: PartnerPortalSettingsSchema,
  });
  registerOperation(registry, {
    method: 'put',
    path: '/v1/partner-portal/settings',
    operationId: 'PPS-PUT-PARTNER-PORTAL-SETTINGS',
    summary: 'PUT /v1/partner-portal/settings (switch the portal and its sections; DSA owner)',
    tag,
    body: UpdatePartnerPortalSettingsSchema,
    response: PartnerPortalSettingsSchema,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/partner-invites',
    operationId: 'PPS-POST-PARTNER-INVITES',
    summary: 'POST /v1/partner-invites (a single-use, expiring sign-up link for a partner; connector.manage)',
    tag,
    body: CreatePartnerInviteSchema,
    response: PartnerInviteSchema,
    status: 201,
    idempotent: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/partner-signups',
    operationId: 'PPS-GET-PARTNER-SIGNUPS',
    summary: 'GET /v1/partner-signups (the sign-up queue; mobile and e-mail masked)',
    tag,
    query: ListPartnerSignupsQuerySchema,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/v1/partner-signups/:id',
    operationId: 'PPS-GET-PARTNER-SIGNUPS-BY-ID',
    summary: 'GET /v1/partner-signups/{id} (one sign-up; PAN and account always masked)',
    tag,
    response: PartnerSignupSchema,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/v1/partner-signups/:id/approval',
    operationId: 'PPS-POST-PARTNER-SIGNUPS-BY-ID-APPROVAL',
    summary:
      'POST /v1/partner-signups/{id}/approval (approve: creates the connector and its login; reject: needs a reason)',
    tag,
    body: DecidePartnerSignupSchema,
    response: PartnerSignupSchema,
    idempotent: true,
    ifMatch: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/public/v1/partner-signups/:token',
    operationId: 'PPS-GET-PUBLIC-PARTNER-SIGNUP',
    summary:
      'GET /public/v1/partner-signups/{token} (the DSA name and agreement version while the invite is open)',
    tag,
    response: PartnerInviteInfoSchema,
    public: true,
  });
  registerOperation(registry, {
    method: 'post',
    path: '/public/v1/partner-signups',
    operationId: 'PPS-POST-PUBLIC-PARTNER-SIGNUPS',
    summary:
      'POST /public/v1/partner-signups (the sign-up behind an invite link; rate limited; honeypot; no one-time code)',
    tag,
    body: SubmitPartnerSignupSchema,
    status: 201,
    public: true,
  });
  registerOperation(registry, {
    method: 'get',
    path: '/portal/v1/sections',
    operationId: 'PPS-GET-PORTAL-SECTIONS',
    summary: 'GET /portal/v1/sections (the partner portal sections the DSA owner has switched on)',
    tag,
    response: z.object({ sections: PartnerPortalSettingsSchema.shape.sections }),
  });
  registerOperation(registry, {
    method: 'get',
    path: '/portal/v1/referral-link',
    operationId: 'PPS-GET-PORTAL-REFERRAL-LINK',
    summary:
      'GET /portal/v1/referral-link (the partner’s own referral link for customers; made on first use)',
    tag,
    response: PartnerReferralLinkSchema,
  });
}
