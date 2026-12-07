// Partner portal switch (task F-09; owner Bhushan; migration 0172). The DSA owner switches the partner (connector) portal on or off and picks
// which sections partners see. Shared by the API (settings, the portal gate) and the web app (Settings > Partner portal, the portal page).
import { z } from 'zod';

/** The sections the owner can switch, in the order the settings screen shows them. */
export const PARTNER_PORTAL_SECTIONS = [
  'submitLeads',
  'trackCases',
  'earnings',
  'rateCard',
  'disputes',
  'payoutRequests',
  'documentUpload',
  'selfSignUp',
] as const;
export type PartnerPortalSection = (typeof PARTNER_PORTAL_SECTIONS)[number];

/** What each section is called to the owner, and what it opens for a partner. */
export const PARTNER_PORTAL_SECTION_INFO: Record<
  PartnerPortalSection,
  { label: string; description: string }
> = {
  submitLeads: {
    label: 'Refer a customer',
    description: 'Partners submit leads, with the customer’s consent.',
  },
  trackCases: {
    label: 'My cases',
    description: 'Partners see the stage of their own referrals (name and mobile masked).',
  },
  earnings: {
    label: 'Earnings and statements',
    description: 'Partners see their commission statement lines.',
  },
  rateCard: { label: 'Rate card', description: 'Partners see the terms of their own agreement.' },
  disputes: {
    label: 'Disputes',
    description: 'Partners raise and follow disputes on statement lines and payouts.',
  },
  payoutRequests: {
    label: 'Payout requests',
    description: 'Partners request payout of their eligible lines.',
  },
  documentUpload: {
    label: 'Document upload',
    description: 'Partners upload documents for their own referrals.',
  },
  selfSignUp: {
    label: 'Self sign-up',
    description: 'Partners you invite can sign up from the invite link, for you to approve.',
  },
};

// Strict: a key that is not a section is an error, not something quietly dropped.
const SectionsSchema = z
  .object(
    Object.fromEntries(PARTNER_PORTAL_SECTIONS.map((s) => [s, z.boolean()])) as Record<
      PartnerPortalSection,
      z.ZodBoolean
    >,
  )
  .strict();
export type PartnerPortalSections = z.infer<typeof SectionsSchema>;

/** PUT /v1/partner-portal/settings: the whole setting, so a screen never half-saves it. */
export const UpdatePartnerPortalSettingsSchema = z
  .object({ enabled: z.boolean(), sections: SectionsSchema })
  .strict();
export type UpdatePartnerPortalSettingsInput = z.infer<typeof UpdatePartnerPortalSettingsSchema>;

/** GET and PUT /v1/partner-portal/settings. */
export const PartnerPortalSettingsSchema = z.object({
  enabled: z.boolean(),
  sections: SectionsSchema,
  /** The platform operator's own switch (the MOD-CPT entitlement). When false the owner cannot switch the portal on. */
  platformEnabled: z.boolean(),
  /** Active partners (connectors), and how many of them can sign in to the portal: what switching it off affects. */
  activePartners: z.number().int().nonnegative(),
  portalLogins: z.number().int().nonnegative(),
  lockVersion: z.number().int().nonnegative(),
});
export type PartnerPortalSettings = z.infer<typeof PartnerPortalSettingsSchema>;

/** What a partner's login page shows when the portal is off. */
export const PARTNER_PORTAL_OFF_MESSAGE =
  'Your DSA has switched off the partner portal; contact them for your statement.';
export const PARTNER_PORTAL_SECTION_OFF_MESSAGE =
  'This part of the partner portal is switched off by your DSA.';
