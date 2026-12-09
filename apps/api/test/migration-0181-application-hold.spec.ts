// Migration 0181 static checks (TC-WF3-010: application.hold for the manager roles). No database: runs in `npm test`.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M181, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M181 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000181_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M181), 'utf8');
const verify = readFileSync(path.join(ROOT, 'tools/sql/0181/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0181/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(application\.hold)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M181)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0181 application.hold grants (static)', () => {
  it('TEST-PERM-M181-01 the migration, the demo seed, the verify script and the rollback list the same three role/permission pairs', () => {
    expect(seedPairs).toEqual([
      'ROLE-BRANCH-MGR application.hold',
      'ROLE-ORG-OWNER application.hold',
      'ROLE-TEAM-MGR application.hold',
    ]);
    expect(pairsIn(sql)).toEqual(seedPairs);
    // The verify script checks the three roles in IN-lists, not as pairs, so it is checked by name.
    expect(verify).toContain('application.hold');
    for (const role of Object.keys(ROLE_GRANTS_M181)) expect(verify).toContain(role);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M181-02 the seeded manager roles hold application.hold, and the RM does not', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M181)) {
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
    const rm = ROLES.find((r) => r.code === 'ROLE-RM');
    expect(rm?.permissions).not.toContain('application.hold');
  });

  it('TEST-PERM-M181-03 the code is in the contracts catalogue; the migration adds the catalogue row and grants only', () => {
    expect(PERMISSION_CODES as readonly string[]).toContain('application.hold');
    expect(sql).toMatch(/INSERT INTO app\.permission/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b|\bGRANT\b/i);
    expect(sql).toMatch(/ON CONFLICT DO NOTHING;/);
  });
});
