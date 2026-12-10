// Migration 0139 static checks (owner: Prathamesh; manual test report of 2026-12-02, DEF-01 and ADM-02). No database: runs in `npm test`.
// The live check is migration-0139-grant-repairs.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M139, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M139 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000139_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M139), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0139/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0139/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'((?:complaint|lead)\.[a-z]+)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M139)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0139 grant repairs (static)', () => {
  it('TEST-PERM-M139-01 the migration, the demo seed, the verify script and the rollback list the same 22 role/permission pairs', () => {
    expect(seedPairs).toHaveLength(22);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(pairsIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M139-02 the seeded roles hold the codes, so a newly provisioned tenant gets them too', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M139)) {
      if (role === 'ROLE-TENANT-ADMIN') continue; // Merged into ROLE-ORG-OWNER ("Owner") by M-183.
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
  });

  it('TEST-PERM-M139-03 every code granted is in the contracts catalogue; the migration defines none of its own', () => {
    for (const code of new Set(seedPairs.map((p) => p.split(' ')[1]!))) {
      expect(PERMISSION_CODES as readonly string[], code).toContain(code);
    }
    expect(sql).not.toMatch(/INSERT INTO app\.permission/i);
  });

  it('TEST-PERM-M139-04 dsa_app gets UPDATE on tenant.timezone only: no other tenant column, no table-wide UPDATE, no DELETE', () => {
    expect(sql).toMatch(/GRANT UPDATE \(timezone\) ON tenant TO dsa_app;/);
    expect(sql).not.toMatch(/GRANT\s+UPDATE\s+ON\s+tenant/i);
    expect(sql).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b/i);
  });

  it('TEST-PERM-M139-05 Telecaller and RM may log a complaint but not handle one; only the four handling roles and Compliance get complaint.manage', () => {
    expect(seedPairs.filter((p) => p.endsWith('complaint.manage'))).toEqual([
      'ROLE-BRANCH-MGR complaint.manage',
      'ROLE-COMPLIANCE complaint.manage',
      'ROLE-ORG-OWNER complaint.manage',
      'ROLE-TEAM-MGR complaint.manage',
      'ROLE-TENANT-ADMIN complaint.manage',
    ]);
  });
});
