// F-09 Settings > Partner portal: the plain rules behind the screen.
import { describe, expect, it } from 'vitest';
import { draftOf, isDirty, offConsequences, saveBlock, sectionsOn } from './settings-model';

const SECTIONS = {
  submitLeads: true,
  trackCases: true,
  earnings: true,
  rateCard: false,
  disputes: false,
  payoutRequests: false,
  documentUpload: false,
  selfSignUp: false,
};
const settings = {
  enabled: true,
  sections: SECTIONS,
  platformEnabled: true,
  activePartners: 12,
  portalLogins: 9,
  lockVersion: 3,
};

describe('TEST-PPS-WEB-06 partner portal settings model', () => {
  it('a draft is a copy, so editing it never changes what was read', () => {
    const d = draftOf(settings);
    d.sections.rateCard = true;
    expect(settings.sections.rateCard).toBe(false);
  });

  it('it is dirty when the switch or any one section differs', () => {
    const saved = draftOf(settings);
    expect(isDirty(saved, draftOf(settings))).toBe(false);
    expect(isDirty(saved, { ...saved, enabled: false })).toBe(true);
    expect(isDirty(saved, { ...saved, sections: { ...saved.sections, disputes: true } })).toBe(true);
  });

  it('it lists the sections that are on in the order the screen shows them', () => {
    expect(sectionsOn(draftOf(settings))).toEqual(['submitLeads', 'trackCases', 'earnings']);
  });

  it('it tells the owner what stops and what keeps working when the portal is switched off', () => {
    const c = offConsequences(settings);
    expect(c.stops[0]).toContain('9 partner logins');
    expect(c.keeps[0]).toContain('12 active partners');
    expect(offConsequences({ activePartners: 1, portalLogins: 1 }).keeps[0]).toContain(
      'Your 1 active partner stays',
    );
    expect(c.keeps.join(' ')).toMatch(/Payouts and the bank file keep running/);
    expect(offConsequences({ activePartners: 1, portalLogins: 1 }).stops[0]).toContain('1 partner login ');
  });

  it('Save is blocked for anyone but the owner, when nothing changed, and when the platform has the portal closed', () => {
    const saved = draftOf(settings);
    const changed = { ...saved, enabled: false };
    expect(saveBlock(settings, saved, changed, false)).toMatch(/Only the DSA owner/);
    expect(saveBlock(settings, saved, saved, true)).toBe('Nothing has changed.');
    expect(saveBlock(settings, saved, changed, true)).toBeNull();
    const closed = { ...settings, platformEnabled: false };
    const turnOn = { ...draftOf({ ...settings, enabled: false }), enabled: true };
    expect(saveBlock(closed, draftOf({ ...settings, enabled: false }), turnOn, true)).toMatch(
      /not part of this plan/,
    );
    // Switching off is always allowed, even when the platform has it closed.
    expect(saveBlock(closed, saved, changed, true)).toBeNull();
  });
});
