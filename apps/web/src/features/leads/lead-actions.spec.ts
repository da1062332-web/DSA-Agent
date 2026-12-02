import { describe, expect, it } from 'vitest';
import { distinctIds, leadActions, offerHandover, ownerIsRelationshipManager } from './lead-actions';

describe('distinctIds: a lead listed twice is one possible match (TC-LEAD-WF2-018)', () => {
  it('keeps each lead id once, in order', () => {
    expect(distinctIds(['lead_A', 'lead_A', 'lead_B'])).toEqual(['lead_A', 'lead_B']);
  });

  it('returns an empty list when there are no candidates', () => {
    expect(distinctIds(undefined)).toEqual([]);
    expect(distinctIds(null)).toEqual([]);
  });
});

describe('ownerIsRelationshipManager: hand over hidden when the RM already holds the lead (TC-LEAD-WF2-010)', () => {
  it('is true for an owner with the Relationship manager role', () => {
    expect(ownerIsRelationshipManager(['Relationship manager'])).toBe(true);
  });

  it('is false for a telecaller or branch manager owner', () => {
    expect(ownerIsRelationshipManager(['Sales executive'])).toBe(false);
    expect(ownerIsRelationshipManager(['Branch manager'])).toBe(false);
  });

  it('is false when the owner or roles are unknown', () => {
    expect(ownerIsRelationshipManager(undefined)).toBe(false);
    expect(ownerIsRelationshipManager([])).toBe(false);
  });
});

describe('leadActions: reopen capability (LEAD-09)', () => {
  it('offers reopen for DISQUALIFIED lead when user has lead.reopen permission', () => {
    const actions = leadActions('DISQUALIFIED', (code) => code === 'lead.reopen');
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(true);
  });

  it('offers reopen for NOT_CONTACTABLE lead when user has lead.reopen permission', () => {
    const actions = leadActions('NOT_CONTACTABLE', (code) => code === 'lead.reopen');
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(true);
  });

  it('offers reopen with lead.update alone, as the API accepts it (manual test report 2026-12-02, LEAD-09)', () => {
    const actions = leadActions('DISQUALIFIED', (code) => code === 'lead.update');
    expect(actions.reopen).toBe(true);
  });

  it('denies reopen if user lacks lead.reopen and lead.update', () => {
    const actions = leadActions('DISQUALIFIED', () => false);
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(false);
  });

  it('denies reopen if lead is in open state (e.g. NEW or IN_PROGRESS)', () => {
    const actions = leadActions('NEW', () => true);
    expect((actions as unknown as { reopen: boolean }).reopen).toBe(false);
  });
});

describe('leadActions: qualify and disqualify need contact first (TC-LEAD-WF2-017)', () => {
  const allowed = () => true;

  it('hides qualify and disqualify on a NEW lead', () => {
    const actions = leadActions('NEW', allowed);
    expect(actions.qualify).toBe(false);
    expect(actions.disqualify).toBe(false);
  });

  it('shows qualify and disqualify once contact has been attempted', () => {
    expect(leadActions('CONTACT_ATTEMPTED', allowed).qualify).toBe(true);
    expect(leadActions('CONTACT_ATTEMPTED', allowed).disqualify).toBe(true);
    expect(leadActions('IN_PROGRESS', allowed).qualify).toBe(true);
    expect(leadActions('IN_PROGRESS', allowed).disqualify).toBe(true);
  });

  it('still allows disqualify on a QUALIFIED lead', () => {
    expect(leadActions('QUALIFIED', allowed).disqualify).toBe(true);
  });

  it('still needs lead.qualify permission', () => {
    expect(leadActions('IN_PROGRESS', () => false).qualify).toBe(false);
  });
});

describe('offerHandover: no "Hand over to RM" on a lead the RM already holds (TC-LEAD-WF2-010)', () => {
  const rm = { id: 'usr_rm', roles: ['ROLE-RM'] };
  const telecaller = { id: 'usr_tc', roles: ['ROLE-TELECALLER'] };

  it('TC-LEAD-WF2-010 is hidden on the signed-in RM own lead even when the user list is not readable', () => {
    expect(offerHandover({ ownerUserId: 'usr_rm', me: rm, ownerRoleNames: undefined })).toBe(false);
  });

  it('TC-LEAD-WF2-010 is hidden when the user list shows the owner is a relationship manager', () => {
    expect(
      offerHandover({ ownerUserId: 'usr_rm', me: telecaller, ownerRoleNames: ['Relationship Manager'] }),
    ).toBe(false);
  });

  it('TC-LEAD-WF2-010 is offered on the telecaller own lead and on an unowned lead', () => {
    expect(offerHandover({ ownerUserId: 'usr_tc', me: telecaller, ownerRoleNames: undefined })).toBe(true);
    expect(offerHandover({ ownerUserId: null, me: rm, ownerRoleNames: undefined })).toBe(true);
  });
});
