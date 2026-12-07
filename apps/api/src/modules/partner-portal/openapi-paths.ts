// OpenAPI paths for the partner portal switch (task F-09, owner Bhushan), registered by src/openapi.ts. Every /v1 operation here needs an
// isolation case naming its operationId (tests/isolation/cases/partner-portal.spec.ts).
import { PartnerPortalSettingsSchema, UpdatePartnerPortalSettingsSchema } from '@dsa/contracts';
import type { OpenAPIRegistry } from '@dsa/contracts/openapi';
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
}
