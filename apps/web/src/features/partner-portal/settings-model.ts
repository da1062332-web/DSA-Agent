// apps/web/src/features/partner-portal/settings-model.ts — the plain rules behind Settings > Partner portal (task F-09), kept out of the
// component so they can be tested without rendering.
import {
  PARTNER_PORTAL_SECTIONS,
  type PartnerPortalSection,
  type PartnerPortalSettings,
  type UpdatePartnerPortalSettingsInput,
} from '@dsa/contracts';

export type Draft = UpdatePartnerPortalSettingsInput;

/** What the screen edits, from what the server sent. */
export const draftOf = (s: Pick<PartnerPortalSettings, 'enabled' | 'sections'>): Draft => ({
  enabled: s.enabled,
  sections: { ...s.sections },
});

/** Has the owner changed anything since the last save? */
export function isDirty(saved: Draft, draft: Draft): boolean {
  return (
    saved.enabled !== draft.enabled ||
    PARTNER_PORTAL_SECTIONS.some((k) => saved.sections[k] !== draft.sections[k])
  );
}

/** The sections that are on, in the order the screen shows them. */
export const sectionsOn = (d: Draft): PartnerPortalSection[] =>
  PARTNER_PORTAL_SECTIONS.filter((k) => d.sections[k]);

/**
 * What changes when the portal is switched off, in words an owner can read. It says what stops and what keeps going, because the second
 * half is what an owner worries about.
 */
export function offConsequences(s: Pick<PartnerPortalSettings, 'activePartners' | 'portalLogins'>): {
  stops: string[];
  keeps: string[];
} {
  const logins = s.portalLogins === 1 ? '1 partner login' : `${s.portalLogins} partner logins`;
  return {
    stops: [
      `${logins} will see "Your DSA has switched off the partner portal" at their next request, and nothing else.`,
      'Partners can no longer refer customers, see cases or statements, raise disputes, request payouts or upload documents.',
      'Partner notifications stop.',
    ],
    keeps: [
      `${s.activePartners === 1 ? 'Your 1 active partner stays' : `All ${s.activePartners} active partners stay`} on record, with agreements and bank accounts.`,
      'Leads already attributed to a partner stay attributed, and commission is still worked out and split.',
      'Payouts and the bank file keep running, and your staff can still send a partner their statement.',
    ],
  };
}

/** Why the Save button is disabled, or null when it can be pressed. */
export function saveBlock(
  s: Pick<PartnerPortalSettings, 'platformEnabled'>,
  saved: Draft,
  draft: Draft,
  canManage: boolean,
): string | null {
  if (!canManage) return 'Only the DSA owner can change this.';
  if (!isDirty(saved, draft)) return 'Nothing has changed.';
  if (draft.enabled && !s.platformEnabled)
    return 'The partner portal is not part of this plan, so it cannot be switched on.';
  return null;
}
