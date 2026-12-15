// Which action buttons the lead page shows (audit F-12): the lead's state decides which actions make sense, and the permission the API
// requires for that action decides whether this user is offered it. States and permissions mirror the lead service
// (apps/api/src/modules/crm/leads: state-machine.ts per transition, lead-service.ts for assign and convert, lead-extras.ts for
// reroute and restore). The API refuses the request without it either way; hiding the button only stops the screen from offering
// something that cannot work.
export interface LeadActions {
  edit: boolean; // API-LEAD-004 correct the details of a lead that is not converted, merged or archived, needs lead.update
  attemptContact: boolean; // T-LEAD-01 from NEW or CONTACT_ATTEMPTED, needs lead.update
  markInProgress: boolean; // T-LEAD-02 from NEW or CONTACT_ATTEMPTED, needs lead.update
  qualify: boolean; // T-LEAD-04 from an open, unqualified state, needs lead.qualify
  disqualify: boolean; // T-LEAD-05 from any state that is not closed, needs lead.qualify
  reopen: boolean; // T-LEAD-06 from DISQUALIFIED or NOT_CONTACTABLE, needs lead.reopen, or lead.update when the user holds no lead.reopen
  archive: boolean; // T-LEAD-07, needs lead.archive (SUB-LEAD.10)
  restore: boolean; // API-LEAD-014 from ARCHIVED, needs lead.archive
  convert: boolean; // API-LEAD-007 from QUALIFIED, needs application.create
  // A lead not yet qualified: mark in progress (T-LEAD-02), qualify (T-LEAD-04) and convert in one go, so it needs all three permissions.
  convertNow: boolean;
  assign: boolean; // API-LEAD-006 on a lead that is still worked, needs lead.assign
  reroute: boolean; // API-LEAD-012 re-runs DK-lead.assignment on an open lead, needs lead.assign
}

const CLOSED = ['CONVERTED', 'MERGED', 'ARCHIVED'];
const OPEN = ['NEW', 'CONTACT_ATTEMPTED', 'IN_PROGRESS', 'QUALIFIED'];

export interface AssigneeCandidate {
  assignedRoles?: readonly string[] | null;
  primaryBranchId?: string | null;
  /** STAFF, or CONNECTOR for a partner portal login. A portal login holds no roles and never owns a lead. */
  userType?: string | null;
}

/**
 * Who the Assign and Reassign pickers offer for a lead. A user from another branch is hidden unless tenant-wide. A user with no roles
 * loaded is offered. Otherwise the user must hold a sales, telecaller, relationship manager, manager or admin role.
 * TC-LEAD-WF2-021: the telecaller role is named "Telecaller", so it has to be listed here, or routed telecallers cannot be assigned.
 */
export function isEligibleLeadAssignee(
  user: AssigneeCandidate,
  leadBranchId: string | null | undefined,
): boolean {
  if (user.userType && user.userType !== 'STAFF') return false;
  const roles = (user.assignedRoles ?? []).map((r) => r.toLowerCase());
  const isTenantWide = roles.some(
    (r) => r.includes('owner') || r.includes('tenant administrator') || r.includes('tenant admin'),
  );
  if (leadBranchId && user.primaryBranchId && user.primaryBranchId !== leadBranchId && !isTenantWide) {
    return false;
  }
  if (roles.length === 0) return true;
  return roles.some(
    (r) =>
      r.includes('sales') ||
      r.includes('telecaller') ||
      r.includes('relationship') ||
      r.includes('rm') ||
      r.includes('team manager') ||
      r.includes('team mgr') ||
      r.includes('branch manager') ||
      r.includes('branch mgr') ||
      r.includes('owner') ||
      r.includes('admin'),
  );
}

/**
 * True when the lead's owner already holds a relationship manager role. TC-LEAD-WF2-010: such a lead is already with the RM, so
 * "Hand over to RM" is not offered again.
 */
export function ownerIsRelationshipManager(roles: readonly string[] | undefined): boolean {
  return (roles ?? []).some((role) => role.toLowerCase().includes('relationship'));
}

/** The role code the API hands a lead over to (HANDOVER_ROLE in crm/leads/telecalling.ts). /v1/me lists role codes. */
const RM_ROLE_CODE = 'ROLE-RM';

/**
 * Whether "Hand over to RM" is offered (TC-LEAD-WF2-010). Not when the lead is already with a relationship manager. When the
 * signed-in user owns the lead, their own role codes from /v1/me decide: an RM cannot read the user list, so the owner's role
 * names from /v1/users are missing for them, and the button used to show on the RM's own lead.
 */
export function offerHandover(input: {
  ownerUserId: string | null | undefined;
  me: { id: string; roles?: readonly string[] } | undefined;
  ownerRoleNames: readonly string[] | undefined;
}): boolean {
  const { ownerUserId, me, ownerRoleNames } = input;
  // A handover moves a lead someone holds. An unassigned lead has nothing to hand over: assign it first.
  if (!ownerUserId) return false;
  if (ownerUserId && me && ownerUserId === me.id && (me.roles ?? []).includes(RM_ROLE_CODE)) return false;
  // TC-LEAD-WF2-010: someone else's lead whose owner's roles cannot be read (not in a readable user list) may already be with an RM,
  // so the button is not offered until the roles are known. The signed-in user's own lead is decided by their roles above.
  const ownLead = !!me && ownerUserId === me.id;
  if (!ownLead && ownerRoleNames === undefined) return false;
  return !ownerIsRelationshipManager(ownerRoleNames);
}

/**
 * Whether the signed-in user may log an activity on a lead (TC-LEAD-WF2-032). A lead with a person owner is left to the server's scope
 * check, as before. A lead held by a team queue has no person, so the server only lets a grant that covers the lead's branch log on
 * it: a TENANT grant, or a BRANCH grant for one of the user's branches. OWN and TEAM grants need an owner to match, so they cannot.
 * An unassigned lead with no queue is not offered.
 */
export function canLogActivityOnLead(input: {
  ownerUserId: string | null | undefined;
  ownerQueueId: string | null | undefined;
  branchId: string | null | undefined;
  me:
    | {
        primaryBranchId?: string | null;
        grants?: readonly { code: string; scope: string; branchIds?: readonly string[] }[];
      }
    | undefined;
}): boolean {
  const { ownerUserId, ownerQueueId, branchId, me } = input;
  if (ownerUserId) return true;
  if (!ownerQueueId) return false;
  // As the API's covers(): a BRANCH grant reaches its own branches and the user's primary branch.
  return (me?.grants ?? []).some((g) => {
    if (g.code !== 'activity.create') return false;
    if (g.scope === 'TENANT') return true;
    if (g.scope !== 'BRANCH' || !branchId) return false;
    return [...(g.branchIds ?? []), ...(me?.primaryBranchId ? [me.primaryBranchId] : [])].includes(branchId);
  });
}

/**
 * The note shown in place of "Log call or visit" when the user cannot log here (TC-LEAD-WF2-032). Assigning the lead only helps when
 * it has no owner yet. On a queue-owned lead the block is the user's grant for the branch, so assigning would not help.
 */
export function logBlockedCaption(queueOwned: boolean): string {
  return queueOwned
    ? 'Held by a work queue. Only a user whose activity access covers this branch can log here.'
    : 'Assign the lead before logging an activity.';
}

/**
 * A lead that has already said yes: the customer applied through an apply link (source WEBSITE, sub-source APPLY_LINK; this includes a
 * partner's referral link) or a call recorded "Interested". Such a lead is not called again, so the page offers Convert to Loan
 * Application in place of Call (2026-12-15, project owner).
 */
export function isInterestedLead(lead: {
  source?: string | null;
  subSource?: string | null;
  enquiryOutcome?: string | null;
}): boolean {
  return (
    lead.enquiryOutcome === 'INTERESTED' || (lead.source === 'WEBSITE' && lead.subSource === 'APPLY_LINK')
  );
}

/** True when an interested lead can be converted from this page by this user, so Call (and Qualify) are not shown. */
export function convertsInsteadOfCall(
  lead: Parameters<typeof isInterestedLead>[0],
  actions: Pick<LeadActions, 'convert' | 'convertNow'>,
): boolean {
  return isInterestedLead(lead) && (actions.convert || actions.convertNow);
}

export function leadActions(state: string, can: (code: string) => boolean): LeadActions {
  const early = state === 'NEW' || state === 'CONTACT_ATTEMPTED';
  const contacted = state === 'CONTACT_ATTEMPTED' || state === 'IN_PROGRESS';
  return {
    edit: !CLOSED.includes(state) && can('lead.update'),
    attemptContact: early && can('lead.update'),
    markInProgress: early && can('lead.update'),
    // TC-LEAD-WF2-017: qualifying and disqualifying need contact to have been attempted, so not from a NEW lead.
    qualify: contacted && can('lead.qualify'),
    disqualify: (contacted || state === 'QUALIFIED') && can('lead.qualify'),
    // The API (leads/authz-helper.ts requireLeadAccess) accepts lead.update when the user holds no lead.reopen. Asking for lead.reopen
    // alone hid the button from users the API lets reopen (manual test report 2026-12-02, LEAD-09 / DEF-01).
    reopen:
      (state === 'DISQUALIFIED' || state === 'NOT_CONTACTABLE') && (can('lead.reopen') || can('lead.update')),
    archive: !CLOSED.includes(state) && can('lead.archive'),
    restore: state === 'ARCHIVED' && can('lead.archive'),
    convert: state === 'QUALIFIED' && can('application.create'),
    convertNow:
      (early || state === 'IN_PROGRESS') &&
      can('lead.update') &&
      can('lead.qualify') &&
      can('application.create'),
    assign: !CLOSED.includes(state) && can('lead.assign'),
    reroute: OPEN.includes(state) && can('lead.assign'),
  };
}

/** The states in which a lead is still worked by phone; the server (telecalling.ts OPEN_STATES) refuses to show the number or call outside them. */
export const CALLABLE_LEAD_STATES: readonly string[] = [
  'NEW',
  'CONTACT_ATTEMPTED',
  'IN_PROGRESS',
  'QUALIFIED',
];
export const isCallableLeadState = (state: string): boolean => CALLABLE_LEAD_STATES.includes(state);
