// Migration 0183 static checks (merge ROLE-TENANT-ADMIN into ROLE-ORG-OWNER named "Owner"). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLES, USERS } from '../../../seeds/demo/platform';
import { RETIRED_ROLE_CODES } from '../src/modules/platform/role-guards';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M183 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000183_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M183), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0183/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0183/rollback.sql'), 'utf8');
const manifest = readFileSync(path.join(ROOT, 'supabase/MANIFEST.md'), 'utf8');

describe('migration 0183 merge owner and tenant admin (static)', () => {
  it('TEST-ACL-M183-01 migration merges ROLE-TENANT-ADMIN into ROLE-ORG-OWNER ("Owner"), deletes customer ROLE-TENANT-ADMIN, and updates platform_provision_tenant', () => {
    expect(sql).toContain("r.code = 'ROLE-ORG-OWNER'");
    expect(sql).toContain("SET name = 'Owner'");
    expect(sql).toContain("r.code = 'ROLE-TENANT-ADMIN'");
    expect(sql).toContain("t.tenant_type <> 'PLATFORM'");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION platform_provision_tenant');
    expect(sql).toContain("VALUES (r, t, 'ROLE-ORG-OWNER', 'Owner', false, p_actor)");
    expect(verify).toContain('no customer tenant keeps ROLE-TENANT-ADMIN');
    expect(verify).toContain('platform_provision_tenant creates ROLE-ORG-OWNER named Owner');
    expect(rollback).toContain('dsa_backup.role_pre_m183');
    expect(rollback).toContain('dsa_backup.role_permission_pre_m183');
    expect(rollback).toContain('dsa_backup.user_role_assignment_pre_m183');
  });

  it('TEST-ACL-M183-02 demo seed defines Owner (ROLE-ORG-OWNER) with combined admin+owner permissions and no ROLE-TENANT-ADMIN', () => {
    expect(ROLES.map((r) => r.code)).not.toContain('ROLE-TENANT-ADMIN');
    const owner = ROLES.find((r) => r.code === 'ROLE-ORG-OWNER');
    expect(owner).toBeDefined();
    expect(owner!.name).toBe('Owner');
    expect(owner!.permissions).toEqual(
      expect.arrayContaining([
        'user.manage',
        'user.read',
        'config.manage',
        'role.manage',
        'audit.read',
        'integration.dlq_manage',
        'api.manage',
        'webhook.manage',
        'automation.manage',
        'import.undo',
        'incentive.approve',
      ]),
    );
    for (const u of USERS) {
      expect(u.roles.map((r) => r.code)).not.toContain('ROLE-TENANT-ADMIN');
    }
  });

  it('TEST-ACL-M183-03 ROLE-TENANT-ADMIN is retired in role-guards and M-183 is listed in MANIFEST', () => {
    expect(RETIRED_ROLE_CODES).toContain('ROLE-TENANT-ADMIN');
    expect(manifest).toMatch(/\| M-183 \| `20261001000183_merge_owner_and_tenant_admin\.sql`/);
  });
});
