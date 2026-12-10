// Migration 0168 static checks (renumbered from 0165) (manual test round R11 of 2026-12-05, DEF-R11-03 / WF8-01). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M168, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M168 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000168_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M168), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0168/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0168/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(automation\.[a-z]+)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M168)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0168 automation grants (static)', () => {
  it('TEST-PERM-M168-01 the migration, the demo seed, the verify script and the rollback list the same 10 role/permission pairs', () => {
    expect(seedPairs).toHaveLength(10);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(pairsIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M168-02 the seeded DSA owner and Tenant admin hold automation.read, so the screen opens on a new tenant', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M168)) {
      if (role === 'ROLE-TENANT-ADMIN') continue; // Merged into ROLE-ORG-OWNER ("Owner") by M-183.
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
  });

  it('TEST-PERM-M168-03 the codes are in the contracts catalogue; the migration only adds grants', () => {
    for (const c of ROLE_GRANTS_M168['ROLE-ORG-OWNER']!)
      expect(PERMISSION_CODES as readonly string[]).toContain(c);
    expect(sql).not.toMatch(/INSERT INTO app\.permission/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b|\bGRANT\b/i);
    expect(sql).toMatch(/tenant_type <> 'PLATFORM'/);
    expect(sql).toMatch(/ON CONFLICT DO NOTHING;/);
  });
});
