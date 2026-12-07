// apps/web/src/features/partner-portal/api.ts — the partner portal switch (task F-09): the API client for Settings > Partner portal.
import type { PartnerPortalSettings, UpdatePartnerPortalSettingsInput } from '@dsa/contracts';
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
