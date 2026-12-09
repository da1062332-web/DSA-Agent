// Unit and regression tests for role guards (privilege escalation, tenant administrator grants, and platform permission bounds).
import { PLATFORM_TENANT_ID, type PermissionCode, type Principal } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  ADMINISTRATOR_PERMISSION,
  assertCanAssignRole,
  assertCanGrantPermissions,
  assertNoPlatformPermissionsForTenant,
} from '../src/modules/platform/role-guards';

function principalWith(grants: string[], tenantId = 'ten_customer_01'): Principal {
  return {
    kind: 'USER',
    id: 'usr_test_01',
    tenantId,
    primaryBranchId: 'br_ho',
    managedTeamMemberIds: [],
    queueIds: [],
    authTime: new Date().toISOString(),
    grants: grants.map((code) => ({
      code: code as PermissionCode,
      scope: 'TENANT',
      branchIds: [],
    })),
  };
}

describe('assertCanGrantPermissions (Privilege Escalation & Tenant Administrator Policy)', () => {
  const verifierPermissions = [
    'application.read',
    'document.review',
    'verification.perform',
    'verification.create',
    'verification.update',
    'verification.complete',
    'verification.read',
  ];

  it('allows Tenant Administrator holding ADMINISTRATOR_PERMISSION (user.manage) to grant permissions they do not personally hold, e.g. for ROLE-DOC-VERIFIER', () => {
    // A Tenant Admin who only has management permissions and not personal verifier/lender permissions
    const tenantAdmin = principalWith(['user.manage', 'role.manage', 'config.manage']);

    expect(() => {
      assertCanGrantPermissions(tenantAdmin, verifierPermissions);
    }).not.toThrow();

    expect(() => {
      assertCanGrantPermissions(tenantAdmin, ['lender.manage', 'finance.reconcile', 'sanction.record']);
    }).not.toThrow();
  });

  it('allows a limited role editor (role.manage without user.manage) to grant only permissions they hold themselves', () => {
    const limitedEditor = principalWith(['role.manage', 'lead.read', 'task.read']);

    expect(() => {
      assertCanGrantPermissions(limitedEditor, ['lead.read', 'task.read']);
    }).not.toThrow();
  });

  it('blocks a limited role editor from granting permissions they do not hold with the exact error message', () => {
    const limitedEditor = principalWith(['role.manage', 'lead.read', 'task.read']);

    expect(() => {
      assertCanGrantPermissions(limitedEditor, ['lead.read', 'lender.manage']);
    }).toThrowError('You can only give a role permissions that you hold yourself.');

    expect(() => {
      assertCanGrantPermissions(limitedEditor, verifierPermissions);
    }).toThrowError('You can only give a role permissions that you hold yourself.');
  });

  it('blocks permissionless users from granting any permissions', () => {
    const regularUser = principalWith([]);

    expect(() => {
      assertCanGrantPermissions(regularUser, ['lead.read']);
    }).toThrowError('You can only give a role permissions that you hold yourself.');
  });
});

describe('assertNoPlatformPermissionsForTenant (Platform Boundary)', () => {
  it('strictly blocks customer tenant administrators from granting platform.* permissions', () => {
    expect(() => {
      assertNoPlatformPermissionsForTenant('ten_customer_01', ['platform.console', 'lead.read']);
    }).toThrowError('Platform permissions cannot be given to a customer tenant role.');
  });

  it('allows customer tenant administrators to grant customer permissions', () => {
    expect(() => {
      assertNoPlatformPermissionsForTenant('ten_customer_01', ['lead.read', 'verification.perform']);
    }).not.toThrow();
  });

  it('allows platform realm tenant to hold platform permissions', () => {
    expect(() => {
      assertNoPlatformPermissionsForTenant(PLATFORM_TENANT_ID, ['platform.console', 'platform.flags']);
    }).not.toThrow();
  });
});

// Role audit 2026-12-09, finding RA-01: a branch manager (user.manage at BRANCH scope) could give the DSA owner role, or build a role
// with any permission, because holding user.manage at any scope counted as being a tenant administrator.
describe('TEST-RA-01 role assignment by a branch-scoped manager', () => {
  const BR = 'br_mum01';
  const OTHER = 'br_pune01';
  const branchManager: Principal = {
    ...principalWith([]),
    grants: (['user.manage', 'user.invite', 'lead.read', 'task.read'] as PermissionCode[]).map((code) => ({
      code,
      scope: 'BRANCH' as const,
      branchIds: [BR],
    })),
  };
  const base = {
    roleId: 'role_x',
    permissions: ['payout.approve', 'user.manage', 'role.manage'],
    isBuiltIn: false,
    scopeBranchIds: [] as string[],
    targetBranchId: BR,
  };
  const issueOf = (fn: () => void): string | undefined => {
    try {
      fn();
      return undefined;
    } catch (e) {
      return (e as { details?: { issue?: string }[] }).details?.[0]?.issue;
    }
  };

  it('TEST-RA-01a refuses the DSA owner role at any scope', () => {
    for (const scopeType of ['TENANT', 'BRANCH', 'OWN']) {
      expect(() =>
        assertCanAssignRole(branchManager, { ...base, roleCode: 'ROLE-ORG-OWNER', isBuiltIn: true, scopeType, scopeBranchIds: [BR] }),
      ).toThrow();
    }
  });

  it('TEST-RA-01b refuses a custom role holding permissions the manager does not hold', () => {
    expect(issueOf(() => assertCanAssignRole(branchManager, { ...base, roleCode: 'ROLE-CUSTOM', scopeType: 'OWN' }))).toMatch(
      /^PERMISSION_NOT_HELD/,
    );
  });

  it('TEST-RA-01c allows a standard staff role (RM) for the own branch or own records', () => {
    expect(() =>
      assertCanAssignRole(branchManager, { ...base, roleCode: 'ROLE-RM', scopeType: 'OWN', permissions: ['application.create'] }),
    ).not.toThrow();
    expect(() =>
      assertCanAssignRole(branchManager, {
        ...base,
        roleCode: 'ROLE-RM',
        scopeType: 'BRANCH',
        scopeBranchIds: [BR],
        permissions: ['application.create'],
      }),
    ).not.toThrow();
  });

  it('TEST-RA-01d refuses company-wide scope, another branch, or a user of another branch', () => {
    const rm = { ...base, roleCode: 'ROLE-RM', permissions: ['application.create'] };
    expect(issueOf(() => assertCanAssignRole(branchManager, { ...rm, scopeType: 'TENANT' }))).toBe('TENANT_SCOPE_NOT_ALLOWED');
    expect(issueOf(() => assertCanAssignRole(branchManager, { ...rm, scopeType: 'BRANCH', scopeBranchIds: [OTHER] }))).toBe(
      'OUT_OF_BRANCH_SCOPE',
    );
    expect(issueOf(() => assertCanAssignRole(branchManager, { ...rm, scopeType: 'OWN', targetBranchId: OTHER }))).toBe(
      'USER_OUT_OF_BRANCH_SCOPE',
    );
  });

  it('TEST-RA-01e a branch-scoped user.manage no longer exempts the holder from assertCanGrantPermissions', () => {
    expect(() => assertCanGrantPermissions(branchManager, ['payout.approve'])).toThrow();
  });

  it('TEST-RA-01f a tenant administrator may still give any role at any scope', () => {
    const admin = principalWith(['user.manage']);
    expect(() =>
      assertCanAssignRole(admin, { ...base, roleCode: 'ROLE-ORG-OWNER', isBuiltIn: true, scopeType: 'TENANT', targetBranchId: null }),
    ).not.toThrow();
  });
});
