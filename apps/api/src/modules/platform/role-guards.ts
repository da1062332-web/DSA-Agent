// Safeguards shared by the role, assignment and user-status endpoints (owner: Dev 1; Modules 2, 3 and 4: users and access control).
// Both protect the tenant from locking itself out or from handing out realm-restricted permissions.
import { AppError, PLATFORM_TENANT_ID, type Principal, type Tx } from '@dsa/contracts';
import { sql } from 'kysely';

/** The permission that makes a user a tenant administrator for this check: it is what opens user and role management. */
export const ADMINISTRATOR_PERMISSION = 'user.manage';

/**
 * Platform permissions belong to the platform realm. A customer tenant may never put one in a role, whoever asks and whatever the
 * catalogue says (migration 0050 moved them off every customer role; this keeps the API from putting them back).
 */
export function assertNoPlatformPermissionsForTenant(tenantId: string, permissions: readonly string[]): void {
  if (tenantId === PLATFORM_TENANT_ID) return;
  const offending = permissions.filter((p) => p.startsWith('platform.'));
  if (offending.length > 0) {
    throw AppError.of('VALIDATION_ERROR', 'Platform permissions cannot be given to a customer tenant role.', [
      { field: 'permissions', issue: `PLATFORM_PERMISSION_NOT_ALLOWED: ${offending.join(', ')}` },
    ]);
  }
}

/**
 * Privilege escalation: someone who edits roles may put into a role only the permissions they hold themselves, so they cannot give
 * anyone (including themselves, through a second role) more than they already have. Applies to every permission being ADDED.
 * A full tenant administrator (holding ADMINISTRATOR_PERMISSION, i.e., 'user.manage') is authorized to configure customer tenant roles.
 */
export function assertCanGrantPermissions(principal: Principal, permissions: readonly string[]): void {
  // Only a tenant-wide administrator is exempt. A branch manager holds user.manage at BRANCH scope (role audit 2026-12-09): before this,
  // that alone exempted them, so they could build or fill a role with any permission, the DSA owner's included.
  if (isTenantAdministrator(principal)) {
    return;
  }
  const held = new Set<string>(principal.grants.map((g) => g.code));
  const notHeld = permissions.filter((p) => !held.has(p));
  if (notHeld.length > 0) {
    throw AppError.of('FORBIDDEN', 'You can only give a role permissions that you hold yourself.', [
      { field: 'permissions', issue: `PERMISSION_NOT_HELD: ${notHeld.join(', ')}` },
    ]);
  }
}

/** How many ACTIVE users of the tenant currently hold the administrator permission through an assignment that is in force. */
export async function countActiveAdministrators(tx: Tx, tenantId: string): Promise<number> {
  const r = await sql<{ n: number | string }>`
    SELECT count(DISTINCT u.id) AS n
      FROM app.app_user u
      JOIN app.user_role_assignment a ON a.user_id = u.id AND a.tenant_id = u.tenant_id AND a.effective_range @> now()
      JOIN app.role_permission rp ON rp.role_id = a.role_id AND rp.tenant_id = a.tenant_id
     WHERE u.tenant_id = ${tenantId} AND u.status = 'ACTIVE' AND rp.permission_code = ${ADMINISTRATOR_PERMISSION}`.execute(
    tx,
  );
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * Call after a change, inside the same transaction, with the count taken BEFORE it. If the tenant had an administrator and no longer
 * does, the change is refused (the transaction rolls back). A tenant that already had none is not made worse, so it is not blocked.
 */
export async function assertAdministratorRemains(
  tx: Tx,
  tenantId: string,
  administratorsBefore: number,
): Promise<void> {
  if (administratorsBefore === 0) return;
  if ((await countActiveAdministrators(tx, tenantId)) === 0) {
    throw AppError.of(
      'INVALID_STATE',
      'This change would leave the tenant without an administrator. Give the permission to another user first.',
      [{ issue: 'LAST_ADMINISTRATOR' }],
    );
  }
}

/**
 * The role-code namespace reserved for the connector portal. No tenant role may be created in it, and no staff account may hold one.
 * The connector refusal below does not depend on this name: a connector login holds no role at all.
 */
/** Holds the administrator permission for the whole tenant (not only for some branches). */
export function isTenantAdministrator(principal: Principal): boolean {
  return principal.grants.some((g) => g.code === ADMINISTRATOR_PERMISSION && g.scope === 'TENANT');
}

/**
 * The standard staff roles a branch-scoped manager may hand out in their own branches (role audit 2026-12-09). Owner, tenant
 * administrator, finance, compliance and lender-policy roles carry approval or company-wide powers, so only a tenant administrator gives
 * them. A custom role may be given by a branch-scoped manager only if they hold every permission in it.
 */
export const BRANCH_ASSIGNABLE_ROLE_CODES = ['ROLE-RM', 'ROLE-SALES-EXEC', 'ROLE-LOAN-OPS', 'ROLE-TEAM-MGR'] as const;

export interface RoleAssignmentRequest {
  roleId: string;
  roleCode: string;
  /** The role's permission codes, read from the database. */
  permissions: readonly string[];
  isBuiltIn: boolean;
  scopeType: string;
  scopeBranchIds: readonly string[];
  /** The primary branch of the user who receives the role. */
  targetBranchId: string | null;
}

/**
 * Privilege escalation on role assignment (role audit 2026-12-09, finding RA-01). Every path that gives a user a role (invitation,
 * POST /users/:id/roles, PUT /users/:id/role-assignments) calls this. A tenant administrator may give any role. Anyone else who manages
 * users does so for their branches only: a standard staff role from BRANCH_ASSIGNABLE_ROLE_CODES, or a custom role made only of
 * permissions they hold; never at TENANT scope; at BRANCH scope only for their branches; and only to a user whose primary branch is
 * one of theirs. 403 FORBIDDEN otherwise.
 */
export function assertCanAssignRole(principal: Principal, a: RoleAssignmentRequest): void {
  if (isTenantAdministrator(principal)) return;
  const myBranches = new Set(
    principal.grants
      .filter((g) => (g.code === 'user.manage' || g.code === 'user.invite' || g.code === 'role.manage') && g.scope === 'BRANCH')
      .flatMap((g) => g.branchIds),
  );
  const refuse = (issue: string, message: string): never => {
    throw AppError.of('FORBIDDEN', message, [{ field: 'roleId', issue }]);
  };
  // A tenant's copy of a standard role has is_template false (DEF-R11-04), so the standard staff roles are recognised by code. Any other
  // role, standard or custom, needs every one of its permissions held by the giver: an owner, administrator or finance role never passes.
  if (!(BRANCH_ASSIGNABLE_ROLE_CODES as readonly string[]).includes(a.roleCode)) {
    if (a.isBuiltIn) {
      refuse('ROLE_NOT_ASSIGNABLE_BY_BRANCH', 'Only a tenant administrator can give this role.');
    }
    assertCanGrantPermissions(principal, a.permissions);
  }
  if (a.scopeType === 'TENANT') {
    refuse('TENANT_SCOPE_NOT_ALLOWED', 'Only a tenant administrator can give a role for the whole company.');
  }
  if (a.scopeType === 'BRANCH' && a.scopeBranchIds.some((b) => !myBranches.has(b))) {
    refuse('OUT_OF_BRANCH_SCOPE', 'You can give a role only for your own branches.');
  }
  if (!a.targetBranchId || !myBranches.has(a.targetBranchId)) {
    refuse('USER_OUT_OF_BRANCH_SCOPE', 'You can give roles only to users of your own branches.');
  }
}

/** A role as an assignment check needs it: code, whether it is a standard template, and its permissions. Null when not in the tenant. */
export async function loadRoleForAssignment(
  tx: Tx,
  tenantId: string,
  roleId: string,
): Promise<{ code: string; isTemplate: boolean; permissions: string[] } | null> {
  const r = await sql<{ code: string; is_template: boolean; permissions: string[] | null }>`
    SELECT r.code, r.is_template,
           (SELECT array_agg(rp.permission_code) FROM app.role_permission rp
             WHERE rp.role_id = r.id AND rp.tenant_id = r.tenant_id) AS permissions
      FROM app.role r
     WHERE r.id = ${roleId} AND r.tenant_id = ${tenantId}`.execute(tx);
  const row = r.rows[0];
  if (!row) return null;
  return { code: String(row.code), isTemplate: Boolean(row.is_template), permissions: (row.permissions ?? []).map(String) };
}

export const RESERVED_ROLE_CODE_PREFIX = 'ROLE-CONNECTOR';

export const RETIRED_ROLE_CODES = [
  'ROLE-VERIFIER',
  'ROLE-DOC-VERIFIER',
  'ROLE-RULE-AUTHOR',
  'ROLE-RULE-APPROVER',
  'ROLE-COMMISSION-APPROVER',
  'ROLE-TENANT-ADMIN',
] as const;

export function isReservedRoleCode(roleCode: string): boolean {
  return roleCode.startsWith(RESERVED_ROLE_CODE_PREFIX);
}

export function isRetiredRoleCode(roleCode: string): boolean {
  return RETIRED_ROLE_CODES.includes(roleCode as (typeof RETIRED_ROLE_CODES)[number]);
}

/** Creating a role: a tenant administrator cannot name an internal role like a portal role or recreate retired roles. */
export function assertRoleCodeNotReserved(roleCode: string): void {
  if (isRetiredRoleCode(roleCode)) {
    throw AppError.of('VALIDATION_ERROR', 'This role code is retired and cannot be created.', [
      { field: 'code', issue: 'RETIRED_ROLE_CODE' },
    ]);
  }
  if (isReservedRoleCode(roleCode)) {
    throw AppError.of('VALIDATION_ERROR', 'This role code is reserved for the connector portal.', [
      { field: 'code', issue: 'RESERVED_ROLE_CODE' },
    ]);
  }
}

/**
 * Who may hold a role. A connector portal login holds none: portal access is decided by the login's identity and its linked connector
 * (/portal/v1), so no permission can reach it through a role, whatever the role contains or is later edited to contain. An internal
 * staff account holds no reserved role. Every assignment path calls this with the user type and the role code read from the database,
 * never from the request, and migration 0097 enforces the same rule in the database for every writer.
 */
export function assertRoleAllowedForUserType(userType: string, roleCode: string): void {
  if (isRetiredRoleCode(roleCode)) {
    throw AppError.of('VALIDATION_ERROR', 'A user cannot be assigned a retired role.', [
      { field: 'roleId', issue: 'RETIRED_ROLE_NOT_ASSIGNABLE' },
    ]);
  }
  if (userType === 'CONNECTOR') {
    throw AppError.of(
      'VALIDATION_ERROR',
      'A connector portal login cannot hold a role. Portal access does not come from a role.',
      [{ field: 'roleId', issue: 'ROLE_NOT_ALLOWED_FOR_CONNECTOR' }],
    );
  }
  if (userType !== 'STAFF') {
    throw AppError.of('VALIDATION_ERROR', 'This kind of user cannot hold roles.', [
      { field: 'userId', issue: 'USER_TYPE_NOT_ALLOWED' },
    ]);
  }
  if (isReservedRoleCode(roleCode)) {
    throw AppError.of('VALIDATION_ERROR', 'A staff account cannot hold a connector portal role.', [
      { field: 'roleId', issue: 'CONNECTOR_ROLE_NOT_ALLOWED_FOR_STAFF' },
    ]);
  }
}
