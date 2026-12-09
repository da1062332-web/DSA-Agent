// Migration 0161 static checks (owner: Prathamesh; manual test re-test 7 of 2026-12-03, DEF-22). No database: runs in `npm test`.
// The live check is TEST-MTR7-M161-01 in manual-report-2026-12-03.int.spec.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PERMISSION_CODES } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_GRANTS_M161, ROLES } from '../../../seeds/demo/platform';

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATIONS = path.join(ROOT, 'supabase/migrations');
const M161 = readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000161_'))!;
const sql = readFileSync(path.join(MIGRATIONS, M161), 'utf8');
const m045 = readFileSync(
  path.join(
    MIGRATIONS,
    readdirSync(MIGRATIONS).find((f) => f.startsWith('20261001000045_'))!,
  ),
  'utf8',
);
const verify = readFileSync(path.join(ROOT, 'tools/sql/0161/verify.sql'), 'utf8');
const rollback = readFileSync(path.join(ROOT, 'tools/sql/0161/rollback.sql'), 'utf8');

const pairsIn = (text: string): string[] =>
  [...text.matchAll(/\(\s*'(ROLE-[A-Z-]+)'\s*,\s*'(message\.send)'\s*\)/g)]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
const seedPairs = Object.entries(ROLE_GRANTS_M161)
  .flatMap(([role, codes]) => codes.map((c) => `${role} ${c}`))
  .sort();

describe('migration 0161 message.send grants (static)', () => {
  it('TEST-PERM-M161-01 the migration, the demo seed, the verify script and the rollback list the same 7 role/permission pairs', () => {
    expect(seedPairs).toHaveLength(7);
    expect(pairsIn(sql)).toEqual(seedPairs);
    expect(pairsIn(verify)).toEqual(seedPairs);
    expect(pairsIn(rollback)).toEqual(seedPairs);
  });

  it('TEST-PERM-M161-02 the roles are the ones M-045 named', () => {
    const m045Roles = [...m045.matchAll(/'(ROLE-[A-Z-]+)'/g)].map((m) => m[1]).sort();
    expect(Object.keys(ROLE_GRANTS_M161).sort()).toEqual(m045Roles);
  });

  it('TEST-PERM-M161-03 the seeded roles hold message.send, so a newly provisioned tenant gets it too', () => {
    for (const [role, codes] of Object.entries(ROLE_GRANTS_M161)) {
      if (role === 'ROLE-TENANT-ADMIN') continue; // Merged into ROLE-ORG-OWNER ("Owner") by M-183.
      const seeded = ROLES.find((r) => r.code === role);
      expect(seeded, role).toBeDefined();
      for (const c of codes) expect(seeded!.permissions, `${role} ${c}`).toContain(c);
    }
  });

  it('TEST-PERM-M161-04 the code is in the contracts catalogue; the migration only adds grants', () => {
    expect(PERMISSION_CODES as readonly string[]).toContain('message.send');
    expect(sql).not.toMatch(/INSERT INTO app\.permission/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b|\bDROP\b|\bALTER TABLE\b|\bGRANT\b/i);
    expect(sql).toMatch(/tenant_type <> 'PLATFORM'/);
    expect(sql).toMatch(/ON CONFLICT DO NOTHING;/);
  });
});
