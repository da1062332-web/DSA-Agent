// F-09 partner portal switch: the pure rules (which section a route belongs to, what refuses). No database: runs in `npm test`.
import { PARTNER_PORTAL_SECTIONS } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  normaliseSections,
  portalRefusal,
  portalSectionOf,
  type PortalSwitch,
} from '../src/modules/partner-portal/switch';

const on = (over: Partial<PortalSwitch> = {}): PortalSwitch => ({
  enabled: true,
  sections: normaliseSections(Object.fromEntries(PARTNER_PORTAL_SECTIONS.map((s) => [s, true]))),
  platformEnabled: true,
  lockVersion: 0,
  ...over,
});

describe('TEST-PPS-UNIT partner portal switch rules', () => {
  it('TEST-PPS-UNIT-01 every portal route belongs to the section the owner sees in the settings', () => {
    const cases: Array<[string, string, string | null]> = [
      ['GET', '/eligibility', null],
      ['GET', '/referrals', 'trackCases'],
      ['GET', '/referrals/lead_1', 'trackCases'],
      ['POST', '/referrals', 'submitLeads'],
      ['POST', '/referrals/consent-otp', 'submitLeads'],
      ['GET', '/referrals/lead_1/documents', 'documentUpload'],
      ['POST', '/referrals/lead_1/documents/upload-intents', 'documentUpload'],
      ['POST', '/upload-intents/x/completion', 'documentUpload'],
      ['PUT', '/upload-intents/x/content', 'documentUpload'],
      ['GET', '/document-files/tok', 'documentUpload'],
      ['POST', '/applications/app_1/waivers', 'documentUpload'],
      ['GET', '/statements', 'earnings'],
      ['GET', '/rate-card', 'rateCard'],
      ['GET', '/disputes', 'disputes'],
      ['POST', '/disputes', 'disputes'],
      ['POST', '/payout-requests', 'payoutRequests'],
      ['GET', '/unknown', null],
      ['GET', '/referrals/', 'trackCases'],
    ];
    for (const [method, path, section] of cases)
      expect(portalSectionOf(method, path), `${method} ${path}`).toBe(section);
  });

  it('TEST-PPS-UNIT-02 only an explicit true switches a section on', () => {
    const s = normaliseSections({
      earnings: true,
      rateCard: 'true',
      disputes: 1,
      submitLeads: null,
      bogus: true,
    });
    expect(s.earnings).toBe(true);
    expect(s.rateCard).toBe(false);
    expect(s.disputes).toBe(false);
    expect(s.submitLeads).toBe(false);
    expect(Object.keys(s).sort()).toEqual([...PARTNER_PORTAL_SECTIONS].sort());
    expect(Object.values(normaliseSections(null)).every((v) => v === false)).toBe(true);
  });

  it('TEST-PPS-UNIT-03 the platform switch is checked first, then the portal, then the section', () => {
    expect(portalRefusal(on(), 'earnings')).toBeNull();
    expect(portalRefusal(on(), null)).toBeNull();
    expect(portalRefusal(on({ platformEnabled: false }), null)?.details?.[0]).toMatchObject({
      issue: 'MODULE_NOT_ENABLED',
    });
    expect(portalRefusal(on({ enabled: false }), 'earnings')?.details?.[0]).toMatchObject({
      issue: 'PARTNER_PORTAL_OFF',
    });
    expect(portalRefusal(on({ enabled: false }), null)?.code).toBe('MODULE_NOT_ENABLED');
    const noEarnings = on({ sections: normaliseSections({ trackCases: true }) });
    expect(portalRefusal(noEarnings, 'earnings')?.details?.[0]).toMatchObject({
      issue: 'PARTNER_SECTION_OFF',
      meta: { section: 'earnings' },
    });
    expect(portalRefusal(noEarnings, 'trackCases')).toBeNull();
  });
});
