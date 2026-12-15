import { describe, expect, it } from 'vitest';
import {
  canLogActivityOnLead,
  convertsInsteadOfCall,
  isEligibleLeadAssignee,
  isInterestedLead,
  leadActions,
  logBlockedCaption,
  offerHandover,
  ownerIsRelationshipManager,
} from './lead-actions';

describe('isEligibleLeadAssignee: who the Assign picker offers (TC-LEAD-WF2-021)', () => {
  it('offers a telecaller, so routed telecallers can be assigned', () => {
    expect(isEligibleLeadAssignee({ assignedRoles: ['Telecaller'], primaryBranchId: 'br_1' }, 'br_1')).toBe(
      true,
    );
  });

  it('offers a relationship manager and a branch manager', () => {
    expect(isEligibleLeadAssignee({ assignedRoles: ['Relationship manager'] }, 'br_1')).toBe(true);
    expect(isEligibleLeadAssignee({ assignedRoles: ['Branch manager'] }, 'br_1')).toBe(true);
  });

  it('hides a user from another branch unless tenant-wide', () => {
    expect(isEligibleLeadAssignee({ assignedRoles: ['Telecaller'], primaryBranchId: 'br_2' }, 'br_1')).toBe(
      false,
    );
    expect(
      isEligibleLeadAssignee({ assignedRoles: ['Tenant administrator'], primaryBranchId: 'br_2' }, 'br_1'),
    ).toBe(true);
  });

  it('hides a user whose roles do not include a lead role', () => {
    expect(isEligibleLeadAssignee({ assignedRoles: ['Rule approver'] }, 'br_1')).toBe(false);
  });

  it('offers a user whose roles are not loaded', () => {
    expect(isEligibleLeadAssignee({ assignedRoles: [] }, 'br_1')).toBe(true);
    expect(isEligibleLeadAssignee({}, undefined)).toBe(true);
  });

  it('TEST-LEAD-OWNER-001 never offers a partner portal login, even though it holds no roles', () => {
    expect(
      isEligibleLeadAssignee({ userType: 'CONNECTOR', assignedRoles: [], primaryBranchId: 'br_1' }, 'br_1'),
    ).toBe(false);
    expect(isEligibleLeadAssignee({ userType: 'CONNECTOR' }, undefined)).toBe(false);
    expect(isEligibleLeadAssignee({ userType: 'STAFF', assignedRoles: [] }, 'br_1')).toBe(true);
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

describe('an interested lead converts instead of being called (2026-12-15)', () => {
  const allowed = () => true;
  const applyLink = { source: 'WEBSITE', subSource: 'APPLY_LINK', enquiryOutcome: null };

  it('TEST-LEAD-CONVNOW-01 an apply-link lead and a lead marked Interested are interested; others are not', () => {
    expect(isInterestedLead(applyLink)).toBe(true);
    expect(
      isInterestedLead({ source: 'PHONE', subSource: 'CALLING_LIST', enquiryOutcome: 'INTERESTED' }),
    ).toBe(true);
    expect(isInterestedLead({ source: 'WEBSITE', subSource: 'CONTACT_FORM', enquiryOutcome: null })).toBe(
      false,
    );
    expect(isInterestedLead({ source: 'PHONE', subSource: null, enquiryOutcome: 'FOLLOW_UP' })).toBe(false);
  });

  it('TEST-LEAD-CONVNOW-02 convertNow is offered on a New, contacted or in-progress lead, with all three permissions', () => {
    for (const state of ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS']) {
      expect(leadActions(state, allowed).convertNow).toBe(true);
    }
    expect(leadActions('QUALIFIED', allowed).convertNow).toBe(false);
    expect(leadActions('CONVERTED', allowed).convertNow).toBe(false);
    for (const missing of ['lead.update', 'lead.qualify', 'application.create']) {
      expect(leadActions('NEW', (code) => code !== missing).convertNow).toBe(false);
    }
  });

  it('TEST-LEAD-CONVNOW-03 Call gives way to Convert only for an interested lead the user can convert', () => {
    expect(convertsInsteadOfCall(applyLink, leadActions('NEW', allowed))).toBe(true);
    expect(convertsInsteadOfCall(applyLink, leadActions('QUALIFIED', allowed))).toBe(true);
    // No application.create: the user cannot convert, so the lead keeps its Call button.
    expect(
      convertsInsteadOfCall(
        applyLink,
        leadActions('NEW', (c) => c !== 'application.create'),
      ),
    ).toBe(false);
    // Not interested: Call stays.
    expect(convertsInsteadOfCall({ source: 'WALK_IN', subSource: null }, leadActions('NEW', allowed))).toBe(
      false,
    );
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

  it('TC-LEAD-WF2-010 is offered on the telecaller own lead', () => {
    expect(offerHandover({ ownerUserId: 'usr_tc', me: telecaller, ownerRoleNames: undefined })).toBe(true);
  });

  it('is hidden on an unassigned lead, since there is nothing to hand over until someone holds it', () => {
    expect(offerHandover({ ownerUserId: null, me: rm, ownerRoleNames: undefined })).toBe(false);
    expect(offerHandover({ ownerUserId: undefined, me: telecaller, ownerRoleNames: undefined })).toBe(false);
  });
});

describe("offerHandover: someone else's lead whose owner roles are unknown is not offered (TC-LEAD-WF2-010)", () => {
  const telecaller = { id: 'usr_tc', roles: ['ROLE-TELECALLER'] };

  it('is hidden when the owner is not in a readable user list, since the owner may already be an RM', () => {
    expect(offerHandover({ ownerUserId: 'usr_rm2', me: telecaller, ownerRoleNames: undefined })).toBe(false);
  });

  it("is still offered on the signed-in user's own lead when their roles are not in the user list", () => {
    expect(offerHandover({ ownerUserId: 'usr_tc', me: telecaller, ownerRoleNames: undefined })).toBe(true);
  });

  it("is offered on someone else's lead once the owner's roles are known and are not an RM", () => {
    expect(offerHandover({ ownerUserId: 'usr_tc2', me: telecaller, ownerRoleNames: ['Telecaller'] })).toBe(
      true,
    );
  });
});

describe('canLogActivityOnLead: a queue-owned lead can be logged by a grant that covers its branch (TC-LEAD-WF2-032)', () => {
  const queueLead = { ownerUserId: null, ownerQueueId: 'que_1', branchId: 'br_1' };
  const tenantWide = { primaryBranchId: 'br_9', grants: [{ code: 'activity.create', scope: 'TENANT' }] };
  const branchUser = {
    primaryBranchId: 'br_1',
    grants: [{ code: 'activity.create', scope: 'BRANCH', branchIds: [] }],
  };
  const otherBranch = {
    primaryBranchId: 'br_2',
    grants: [{ code: 'activity.create', scope: 'BRANCH', branchIds: [] }],
  };
  const ownOnly = { primaryBranchId: 'br_1', grants: [{ code: 'activity.create', scope: 'OWN' }] };

  it('is offered on a queue-owned lead to a tenant-wide grant and to a branch grant for that branch', () => {
    expect(canLogActivityOnLead({ ...queueLead, me: tenantWide })).toBe(true);
    expect(canLogActivityOnLead({ ...queueLead, me: branchUser })).toBe(true);
  });

  it('is not offered to a branch grant for another branch, or to an OWN grant that has no owner to match', () => {
    expect(canLogActivityOnLead({ ...queueLead, me: otherBranch })).toBe(false);
    expect(canLogActivityOnLead({ ...queueLead, me: ownOnly })).toBe(false);
  });

  it('TC-LEAD-WF2-032 the blocked-log note on a queue-owned lead does not say to assign it', () => {
    expect(logBlockedCaption(true)).not.toMatch(/assign/i);
    expect(logBlockedCaption(true)).toMatch(/work queue/i);
    expect(logBlockedCaption(false)).toBe('Assign the lead before logging an activity.');
  });

  it('a person-owned lead is left to the server, and an unassigned lead with no queue is not offered', () => {
    expect(
      canLogActivityOnLead({ ownerUserId: 'usr_tc', ownerQueueId: null, branchId: 'br_1', me: ownOnly }),
    ).toBe(true);
    expect(
      canLogActivityOnLead({ ownerUserId: null, ownerQueueId: null, branchId: 'br_1', me: tenantWide }),
    ).toBe(false);
  });
});
